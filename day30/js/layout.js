// LAYOUT: the playfield in table units. x grows to the right, y grows up the table (away from the player).
// The ball radius is 0.5. Everything here is plain data used by both the physics and the renderer.
window.TH = window.TH || {};
(function () {
  'use strict';
  const L = {
    ballR: 0.5,
    bounds: { minX: -9.4, maxX: 11.0, minY: -2.0, maxY: 43.2 },
    rails: [],      // visual walls: { pts, h, kind }
    walls: [],      // physics segments: { ax, ay, bx, by, r, e, kick, oneWay, tag }
    bumpers: [],
    slings: [],
    flippers: [],
    targets: [],
    holes: [],
    sensors: {},
    plunger: { x: 10.2, restY: 0.6, laneMinX: 9.4 },
    drainY: -1.6,
  };

  function arc(cx, cy, r, a0, a1, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }
  function seg(a, b, o) {
    const w = Object.assign({ ax: a[0], ay: a[1], bx: b[0], by: b[1], r: 0.12, e: 0.45, kick: 0 }, o || {});
    L.walls.push(w);
    return w;
  }
  // A visual rail plus its physics segments.
  function rail(pts, o) {
    o = o || {};
    L.rails.push({ pts, h: o.h || 1.3, kind: o.kind || 'rail', w: o.w || 0.24 });
    for (let i = 0; i < pts.length - 1; i++) seg(pts[i], pts[i + 1], o.phys);
  }
  const mirror = (pts) => pts.map(p => [-p[0], p[1]]);

  // Outer cabinet wall: left side, the top arch, right side of the plunger lane.
  const outer = [[-9.4, -2], [-9.4, 33]].concat(arc(0.8, 33, 10.2, Math.PI, 0, 40).slice(1, -1)).concat([[11.0, 33], [11.0, -2]]);
  rail(outer, { kind: 'outer', h: 1.6 });
  // Plunger lane divider (also the outer wall of the right orbit).
  rail([[9.4, -2], [9.4, 33]], { kind: 'rail' });
  // One-way gate at the top of the plunger lane: the ball leaves the lane but cannot fall back in.
  const gn = Math.SQRT1_2;
  seg([9.4, 33.0], [11.0, 34.6], { r: 0.08, e: 0.3, oneWay: { nx: -gn, ny: gn }, tag: 'gate' });
  L.gate = { a: [9.4, 33.0], b: [11.0, 34.6] };

  // Orbit inner walls.
  rail([[-7.4, 22.6], [-7.4, 31.5]], { kind: 'rail' });
  rail([[7.4, 22.6], [7.4, 31.5]], { kind: 'rail' });
  // One-way deflectors under the orbit exits: a ball shot up an orbit passes through them,
  // a ball coming down an orbit is sent back into the playfield instead of straight into the outlane.
  const dn = 1 / Math.hypot(1.6, 2.5);
  rail([[-9.4, 20.2], [-6.9, 18.6]], { kind: 'deflector', h: 0.6, w: 0.16, phys: { r: 0.08, e: 0.3, oneWay: { nx: 1.6 * dn, ny: 2.5 * dn } } });
  rail([[9.4, 20.2], [6.9, 18.6]], { kind: 'deflector', h: 0.6, w: 0.16, phys: { r: 0.08, e: 0.3, oneWay: { nx: -1.6 * dn, ny: 2.5 * dn } } });

  // Inlane / outlane guides.
  const guideL = [[-7.95, 14.2], [-7.95, 11.6], [-4.95, 5.75]];
  rail(guideL, { kind: 'guide', h: 1.1 });
  rail(mirror(guideL), { kind: 'guide', h: 1.1 });

  // Slingshots: the face toward the playfield kicks the ball.
  function sling(T, Lp, R, side) {
    const s = { pts: [T, Lp, R], side, flash: 0 };
    seg(T, Lp, { r: 0.16, e: 0.55, tag: 'slingBack' });
    seg(Lp, R, { r: 0.16, e: 0.55, tag: 'slingBack' });
    s.face = seg(R, T, { r: 0.16, e: 0.5, kick: 24, tag: 'sling', sling: s });
    L.slings.push(s);
  }
  sling([-6.2, 14.75], [-6.2, 11.55], [-4.2, 9.15], 'L');
  sling([6.2, 14.75], [6.2, 11.55], [4.2, 9.15], 'R');

  // Top lane guides (short posts).
  for (const x of [-3.4, -1.15, 1.15, 3.4]) rail([[x, 36.2], [x, 38.4]], { kind: 'post', h: 1.0, w: 0.3, phys: { r: 0.16, e: 0.5 } });

  // Pop bumpers.
  L.bumpers.push({ x: -2.9, y: 30.6, r: 1.15, kick: 22 }, { x: 2.9, y: 30.6, r: 1.15, kick: 22 }, { x: 0, y: 27.1, r: 1.15, kick: 22 });

  // Flippers: angles in radians, counter-clockwise from +x.
  const D = Math.PI / 180;
  function flipper(px, py, len, r1, r2, rest, up, side, upper) {
    L.flippers.push({ px, py, len, r1, r2, rest, up, angle: rest, omega: 0, pressed: false, side, upper,
      speedUp: 26, speedDown: 14, e: 0.3, enabled: true, pvx: 0, pvy: 0 });
  }
  flipper(-4.4, 5.2, 3.5, 0.55, 0.28, -30 * D, 30 * D, 'L', false);
  flipper(4.4, 5.2, 3.5, 0.55, 0.28, 210 * D, 150 * D, 'R', false);
  flipper(-7.1, 21.5, 2.8, 0.45, 0.24, -25 * D, 28 * D, 'L', true);
  flipper(7.1, 21.5, 2.8, 0.45, 0.24, 205 * D, 152 * D, 'R', true);

  // O-P-P-D drop targets on a gentle arch (so a ball cannot rest on top of them).
  'OPPD'.split('').forEach((ch, i) => {
    const x = -1.8 + 1.2 * i, y = 22.2 - 0.14 * x * x;
    const a = Math.atan(-0.28 * x);
    const c = Math.cos(a) * 0.5, s = Math.sin(a) * 0.5;
    L.targets.push({ ch, x, y, angle: a, ax: x - c, ay: y - s, bx: x + c, by: y + s, r: 0.24, down: false, anim: 0 });
  });

  // Saucers: they capture the ball, then kick it out along (ex, ey).
  L.holes.push({ id: 'H1', x: -5.3, y: 31.6, r: 0.72, ex: 0.42, ey: -0.9, power: 30 });
  L.holes.push({ id: 'H2', x: 5.5, y: 16.6, r: 0.72, ex: -0.55, ey: -0.83, power: 27 });

  // Rollover sensors.
  const S = L.sensors;
  S.lane0 = { x: -2.27, y: 37.4, r: 0.6 };
  S.lane1 = { x: 0, y: 37.4, r: 0.6 };
  S.lane2 = { x: 2.27, y: 37.4, r: 0.6 };
  S.orbitL = { x: -8.4, y: 27, r: 0.7 };
  S.orbitR = { x: 8.4, y: 27, r: 0.7 };
  S.inL = { x: -7.08, y: 12.8, r: 0.6 };
  S.inR = { x: 7.08, y: 12.8, r: 0.6 };
  S.outL = { x: -8.68, y: 12.4, r: 0.55 };
  S.outR = { x: 8.68, y: 12.4, r: 0.55 };

  TH.layout = L;
})();
