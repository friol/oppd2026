// PHYSICS: 2D ball dynamics on the inclined playfield (table units, seconds).
// Balls collide with capsule segments, circles, moving flippers, drop targets, movers and each other.
(function () {
  'use strict';
  const P = { G: 75, MAXV: 150, R: 0.5 };

  function clampT(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

  // Push the ball out along n and reflect its velocity relative to a surface moving at (svx, svy).
  // Returns the impact speed (0 if the ball was separating).
  function resolve(b, nx, ny, pen, e, svx, svy, kick, fr) {
    b.x += nx * pen; b.y += ny * pen;
    const rvx = b.vx - svx, rvy = b.vy - svy;
    const vn = rvx * nx + rvy * ny;
    if (vn >= 0) return 0;
    const ee = vn > -2.5 ? 0 : e;
    b.vx -= (1 + ee) * vn * nx; b.vy -= (1 + ee) * vn * ny;
    if (fr && vn < -2.5) {
      const vt = -rvx * ny + rvy * nx;
      b.vx -= -ny * vt * fr; b.vy -= nx * vt * fr;
    }
    if (kick && vn < -1) { b.vx += nx * kick; b.vy += ny * kick; }
    return -vn;
  }

  function segHit(b, ax, ay, bx, by, r) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? clampT(((b.x - ax) * dx + (b.y - ay) * dy) / l2) : 0;
    const cx = ax + dx * t, cy = ay + dy * t;
    const ox = b.x - cx, oy = b.y - cy;
    const d2 = ox * ox + oy * oy, rr = r + P.R;
    if (d2 >= rr * rr) return null;
    const d = Math.sqrt(d2) || 1e-6;
    return { nx: ox / d, ny: oy / d, pen: rr - d, t };
  }

  function updateFlipper(f, dt) {
    const prev = f.angle;
    if (f.enabled) {
      const target = f.pressed ? f.up : f.rest;
      const d = target - f.angle;
      const sp = (f.pressed ? f.speedUp : f.speedDown) * dt;
      f.angle = Math.abs(d) <= sp ? target : f.angle + Math.sign(d) * sp;
    }
    f.omega = (f.angle - prev) / dt;
  }

  function hitFlipper(b, f, ev) {
    const ca = Math.cos(f.angle), sa = Math.sin(f.angle);
    const dx = ca * f.len, dy = sa * f.len;
    const t = clampT(((b.x - f.px) * dx + (b.y - f.py) * dy) / (f.len * f.len));
    const cx = f.px + dx * t, cy = f.py + dy * t;
    const rr = f.r1 + (f.r2 - f.r1) * t;
    const ox = b.x - cx, oy = b.y - cy;
    const d2 = ox * ox + oy * oy, lim = rr + P.R;
    if (d2 >= lim * lim) return;
    const d = Math.sqrt(d2) || 1e-6;
    const nx = ox / d, ny = oy / d;
    const qx = cx + nx * rr, qy = cy + ny * rr;
    const svx = -f.omega * (qy - f.py) + f.pvx, svy = f.omega * (qx - f.px) + f.pvy;
    const imp = resolve(b, nx, ny, lim - d, f.e, svx, svy, 0, 0.05);
    if (imp > 6) ev('flipper', f, b, imp);
  }

  // One fixed sub-step. W = { balls, walls, bumpers, flippers, targets, movers, plungerTop }.
  P.step = function (W, dt, ev) {
    for (const f of W.flippers) if (f.active !== false) updateFlipper(f, dt);
    const balls = W.balls;
    for (const b of balls) {
      if (!b.free) continue;
      const bdt = dt * (b.timeScale || 1);
      b.vy -= P.G * bdt;
      b.vx *= 1 - 0.12 * bdt; b.vy *= 1 - 0.12 * bdt;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > P.MAXV) { b.vx *= P.MAXV / sp; b.vy *= P.MAXV / sp; }
      b.x += b.vx * bdt; b.y += b.vy * bdt;

      // Static walls.
      for (const w of W.walls) {
        const h = segHit(b, w.ax, w.ay, w.bx, w.by, w.r);
        if (!h) continue;
        if (w.oneWay) {
          const side = (b.x - w.ax) * w.oneWay.nx + (b.y - w.ay) * w.oneWay.ny;
          if (side < 0 || b.vx * w.oneWay.nx + b.vy * w.oneWay.ny > 0) continue;
        }
        const imp = resolve(b, h.nx, h.ny, h.pen, w.e, 0, 0, w.kick, 0.02);
        if (imp > 0) ev(w.tag || 'wall', w, b, imp);
      }
      // Pop bumpers: any touch fires them.
      for (const p of W.bumpers) {
        const ox = b.x - p.x, oy = b.y - p.y, rr = p.r + P.R;
        const d2 = ox * ox + oy * oy;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2) || 1e-6;
        const imp = resolve(b, ox / d, oy / d, rr - d, 0.45, 0, 0, 0, 0);
        if (imp > 0) {
          b.vx += ox / d * p.kick; b.vy += oy / d * p.kick;
          ev('bumper', p, b, imp);
        }
      }
      // Drop targets.
      for (const tg of W.targets) {
        if (tg.down) continue;
        const h = segHit(b, tg.ax, tg.ay, tg.bx, tg.by, tg.r);
        if (!h) continue;
        const imp = resolve(b, h.nx, h.ny, h.pen, 0.35, 0, 0, 0, 0.02);
        if (imp > 3) ev('target', tg, b, imp);
      }
      // Solid movers (destructible objects).
      for (const m of W.movers) {
        if (!m.solid || m.dead) continue;
        const ox = b.x - m.x, oy = b.y - m.y, rr = m.r + P.R;
        const d2 = ox * ox + oy * oy;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2) || 1e-6;
        const imp = resolve(b, ox / d, oy / d, rr - d, 0.6, m.vx, m.vy, 6, 0);
        ev('mover', m, b, imp);
      }
      for (const f of W.flippers) if (f.active !== false) hitFlipper(b, f, ev);

      // Plunger tip.
      if (b.x > 9.45 && b.y - P.R < W.plungerTop) {
        b.y = W.plungerTop + P.R;
        if (b.vy < 0) b.vy = -b.vy * 0.15;
        b.vx *= 0.9;
      }
      if (!isFinite(b.x) || !isFinite(b.y)) { b.x = 10.2; b.y = 2; b.vx = 0; b.vy = 0; }
    }
    // Ball against ball.
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (!a.free) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const c = balls[j];
        if (!c.free) continue;
        const ox = c.x - a.x, oy = c.y - a.y, d2 = ox * ox + oy * oy;
        if (d2 >= 4 * P.R * P.R) continue;
        const d = Math.sqrt(d2) || 1e-6, nx = ox / d, ny = oy / d, pen = (2 * P.R - d) / 2;
        a.x -= nx * pen; a.y -= ny * pen; c.x += nx * pen; c.y += ny * pen;
        const vn = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (vn < 0) {
          const j2 = -vn * 0.95;
          a.vx -= nx * j2; a.vy -= ny * j2; c.vx += nx * j2; c.vy += ny * j2;
          if (-vn > 4) ev('ballball', null, a, -vn);
        }
      }
    }
  };

  TH.phys = P;
})();
