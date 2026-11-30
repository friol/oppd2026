// GAME: rules, scoring, modes (lock, multiball, mystery), penalties, movers, tilt and level progression.
(function () {
  'use strict';
  const L = TH.layout, P = TH.phys, A = TH.audio;
  const V = () => TH.view;
  const LEVEL_SCORE = 100000;
  const SUB = 1 / 600;
  const LANE_LETTERS = [['N', 'E', 'O'], ['H', 'O', 'T'], ['I', 'C', 'E']];

  const G = {
    mode: 'title', balls: [], movers: [], lamps: {}, plungerTop: L.plunger.restY, plungerPull: 0, charging: false,
    score: 0, ballNo: 1, maxBalls: 3, level: 0, bonus: 0, bonusX: 1, lanes: [false, false, false], laneLevel: 0,
    lockLit: false, locks: 0, multiball: false, ballSave: 0, tiltMeter: 0, tilted: false, extraBalls: 0,
    pen: { reverse: 0, speed: 0, rogue: 0 }, msgs: [], freeze: 0, timeScale: 1, combo: 0, comboT: 0, skillLane: -1, skillT: 0,
    hi: +(localStorage.getItem('tilthappens.hi') || 0), events: [], bonusCount: null, autoLaunch: [], spawnT: 8, stuckT: 0,
    justLaunched: false,
  };
  G.levelScore = LEVEL_SCORE;

  // Rogue flipper (penalty): a flipper that slides under the ball and swats it toward an outlane.
  const rogue = { px: 0, py: 16, len: 2.6, r1: 0.45, r2: 0.25, rest: 150 * Math.PI / 180, up: 220 * Math.PI / 180, angle: 150 * Math.PI / 180,
    omega: 0, pressed: false, speedUp: 22, speedDown: 10, e: 0.35, enabled: true, active: false, pvx: 0, pvy: 0, dir: -1, hold: 0, cool: 0 };
  G.rogue = rogue;

  const W = {
    balls: G.balls, walls: L.walls, bumpers: L.bumpers, flippers: L.flippers.concat([rogue]), targets: L.targets, movers: G.movers, plungerTop: G.plungerTop,
  };

  // --- Lamps registered with the view (positions in table units) ---------------
  G.registerLamps = function () {
    const add = (d) => { V().addLamp(d); G.lampDefs.push(d); };
    ['lane0', 'lane1', 'lane2'].forEach((id, i) => add({ id, x: L.sensors[id].x, y: L.sensors[id].y, kind: 'circle', size: 1.5, label: LANE_LETTERS.map(l => l[i]), lsize: 0.55 }));
    add({ id: 'h1', x: -5.3, y: 29.4, kind: 'arrow', size: 1.6 });
    add({ id: 'lock0', x: -6.5, y: 28.4, kind: 'circle', size: 0.8 });
    add({ id: 'lock1', x: -4.1, y: 28.4, kind: 'circle', size: 0.8 });
    add({ id: 'h2', x: 4.85, y: 14.5, kind: 'arrow', size: 1.5, rot: 0.3 });
    add({ id: 'orbitL', x: -8.4, y: 19.2, kind: 'arrow', size: 1.4 });
    add({ id: 'orbitR', x: 8.4, y: 19.2, kind: 'arrow', size: 1.4 });
    L.targets.forEach((t, i) => add({ id: 't' + i, x: t.x, y: t.y - 1.0, kind: 'circle', size: 0.7 }));
    [2, 3, 4, 5, 6].forEach((m, i) => add({ id: 'x' + m, x: -2.4 + i * 1.2, y: 11.0, kind: 'circle', size: 1.0, label: m + 'x', lsize: 0.36 }));
    add({ id: 'multi', x: 0, y: 14.4, kind: 'circle', size: 1.5, label: 'MULTIBALL', ldy: -1.15, lsize: 0.4 });
    add({ id: 'again', x: 0, y: 2.7, kind: 'circle', size: 1.2, label: 'SHOOT AGAIN', ldy: -1.0, lsize: 0.36 });
    for (const id of ['inL', 'inR', 'outL', 'outR']) add({ id, x: L.sensors[id].x, y: L.sensors[id].y - 1.4, kind: 'circle', size: 0.8 });
    add({ id: 'kick', x: -8.68, y: 7.2, kind: 'arrow', size: 1.3, label: 'KICK', ldy: -1.25, lsize: 0.34 });
    [0, 1, 2].forEach(i => add({ id: 'lv' + i, x: -1.4 + i * 1.4, y: 7.6, kind: 'circle', size: 0.9, label: String(i + 1), lsize: 0.36 }));
  };

  // --- Effects: dot-matrix animations and playfield light shows ---------------------
  // anim: drawn by main.js on the backbox display; show: lamp pattern + neon pulse for a few seconds.
  const SHOW_DUR = { sweep: 1.6, radial: 2.2, spin: 2.6, blink: 1.4 };
  G.dmdAnim = null; G.show = null; G.lampDefs = [];
  function fx(anim, show, data) {
    if (anim) G.dmdAnim = { type: anim, t: 0, data: data || {} };
    if (show) G.show = { type: show, t: 0, dur: SHOW_DUR[show] };
  }
  G.fx = fx;

  // --- Messages for the dot-matrix display ---------------------------------------
  function msg(text, sub, dur, prio) {
    if (prio) G.msgs.length = 0;
    G.msgs.push({ text, sub: sub || '', t: dur || 1.8 });
    if (G.msgs.length > 4) G.msgs.shift();
  }
  G.msg = msg;

  function add(points, x, y, popCls) {
    if (G.mode !== 'play' && G.mode !== 'bonus') return;
    G.score += points;
    if (x !== undefined) V().popup('+' + points.toLocaleString('en-US'), x, y, popCls);
    while (G.level < 2 && G.score >= (G.level + 1) * LEVEL_SCORE) levelUp();
  }

  function levelUp() {
    G.level++;
    G.movers.length = 0;
    // Cinematic transition: the image dissolves into the next world (fire for the volcano, frost for the snow),
    // the world is swapped while the screen is covered, then the camera flies around it.
    G.trans = { t: 0, swapped: false, level: G.level };
    TH.post.transType = G.level === 1 ? 0 : 1;
    G.freeze = 6.2;
    A.levelUp();
    msg('LEVEL ' + (G.level + 1), TH.envs.names[G.level], 4, true);
    fx('level', 'sweep', { level: G.level });
    G.events.push('level');
  }

  // --- Balls ---------------------------------------------------------------------
  function newBall(x, y, vx, vy) {
    const b = { x, y, vx: vx || 0, vy: vy || 0, free: true, sink: 0, inside: {}, timeScale: 1, hot: false, ejectCool: 0, hold: null, still: 0 };
    G.balls.push(b);
    applySpeed(b);
    return b;
  }
  function serveBall(auto) {
    const b = newBall(L.plunger.x, G.plungerTop + 0.55);
    b.fresh = true;
    if (auto) G.autoLaunch.push({ t: 0.6 });
    return b;
  }
  function applySpeed(b) { b.timeScale = G.pen.speed > 0 ? 1.45 : 1; b.hot = G.pen.speed > 0; }
  function activeBalls() { return G.balls.length; }

  G.startGame = function () {
    A.init();
    G.mode = 'play';
    G.score = 0; G.ballNo = 1; G.level = 0; G.extraBalls = 0;
    G.lanes = [false, false, false]; G.laneLevel = 0; G.lockLit = false; G.locks = 0; G.kickLit = true;
    G.balls.length = 0; G.movers.length = 0; G.msgs.length = 0;
    L.targets.forEach(t => { t.down = false; });
    V().setLevel(0);
    V().setCamMode('play');
    A.start();
    A.playMusic(0);
    startBall();
    msg('PLAYER 1', 'SHOOT THE BALL', 2.5, true);
  };

  function startBall() {
    G.bonus = 0; G.bonusX = 1; G.tilted = false; G.tiltMeter = 0; G.multiball = false;
    G.pen.reverse = G.pen.speed = G.pen.rogue = 0; rogue.active = false;
    L.flippers.forEach(f => { f.enabled = true; });
    G.ballSave = 0; G.saveArmed = true;
    G.skillLane = Math.floor(Math.random() * 3); G.skillT = 0;
    serveBall(false);
  }

  function endBall() {
    G.mode = 'bonus';
    G.movers.length = 0;
    const total = G.tilted ? 0 : G.bonus * G.bonusX;
    G.bonusCount = { t: 0, total, shown: 0 };
    if (G.tilted) msg('TILT', 'NO BONUS', 2.2, true);
    else msg('BONUS ' + G.bonus.toLocaleString('en-US'), 'X ' + G.bonusX + ' = ' + total.toLocaleString('en-US'), 2.4, true);
  }

  function nextBall() {
    if (G.extraBalls > 0) { G.extraBalls--; msg('SHOOT AGAIN', 'SAME PLAYER', 2, true); G.mode = 'play'; startBall(); return; }
    if (G.ballNo >= G.maxBalls) { gameOver(); return; }
    G.ballNo++;
    G.mode = 'play';
    msg('BALL ' + G.ballNo, '', 1.8, true);
    startBall();
  }

  function gameOver() {
    G.mode = 'over';
    A.stopMusic();
    if (G.score > G.hi) { G.hi = G.score; localStorage.setItem('tilthappens.hi', String(G.hi)); G.newHi = true; } else G.newHi = false;
    msg('GAME OVER', G.score.toLocaleString('en-US'), 99, true);
    G.events.push('over');
  }

  function drain(b) {
    G.balls.splice(G.balls.indexOf(b), 1);
    if (G.mode !== 'play') return;
    if (G.ballSave > 0 && !G.tilted) {
      A.save(); msg('BALL SAVED', '', 1.6);
      serveBall(true);
      return;
    }
    if (G.multiball && activeBalls() <= 1) { G.multiball = false; msg('MULTIBALL', 'OVER', 1.6); }
    if (activeBalls() === 0 && G.autoLaunch.length === 0) {
      A.drain();
      V().shake(0.6);
      endBall();
    }
  }

  // --- Multiball -------------------------------------------------------------------
  function startMultiball(extra) {
    G.multiball = true;
    G.ballSave = Math.max(G.ballSave, 10);
    A.multiball();
    msg('MULTIBALL', 'JACKPOTS LIT', 3, true);
    fx('multiball', 'spin');
    TH.post.flash = 0.6; TH.post.flashColor.set(0.4, 1, 0.6);
    for (let i = 0; i < extra; i++) setTimeout(() => { if (G.mode === 'play') serveBall(true); }, i * 900);
  }

  // --- Penalties ------------------------------------------------------------------
  const PENALTIES = ['reverse', 'speed', 'rogue'];
  function penalty(kind) {
    kind = kind || PENALTIES[Math.floor(Math.random() * PENALTIES.length)];
    A.penalty();
    TH.post.flash = 0.45; TH.post.flashColor.set(1, 0.1, 0.1);
    V().shake(0.8);
    fx('penalty', 'blink', { text: kind === 'reverse' ? 'REVERSED' : kind === 'speed' ? 'OVERDRIVE' : 'ROGUE' });
    if (kind === 'reverse') { G.pen.reverse = 15; msg('PENALTY!', 'FLIPPERS REVERSED', 2.5, true); }
    if (kind === 'speed') { G.pen.speed = 15; G.balls.forEach(applySpeed); msg('PENALTY!', 'OVERDRIVE BALL', 2.5, true); }
    if (kind === 'rogue') {
      G.pen.rogue = 20; rogue.active = true; rogue.px = 0; rogue.cool = 1.0;
      msg('PENALTY!', 'ROGUE FLIPPER', 2.5, true);
    }
  }
  G.penalty = penalty;

  function mystery(h) {
    const r = Math.random();
    const pPen = 0.28 + G.level * 0.06;
    if (r < pPen) { penalty(); return; }
    const goods = [
      () => { add(15000, h.x, h.y); msg('MYSTERY', '15,000 POINTS', 2); },
      () => { G.ballSave = 15; msg('MYSTERY', 'BALL SAVE 15S', 2); A.save(); },
      () => { G.lanes = [true, true, true]; lanesComplete(); msg('MYSTERY', 'LANES COMPLETE', 2); },
      () => { G.bonusX = Math.min(6, G.bonusX + 1); msg('MYSTERY', 'BONUS ' + G.bonusX + 'X', 2); },
      () => { G.lockLit = true; msg('MYSTERY', 'LOCK IS LIT', 2); },
      () => { add(5000, h.x, h.y); G.bonus += 5000; msg('MYSTERY', 'BIG BONUS', 2); },
    ];
    if (Math.random() < 0.06) { G.extraBalls++; A.extra(); msg('MYSTERY', 'EXTRA BALL!', 2.5, true); return; }
    goods[Math.floor(Math.random() * goods.length)]();
    A.pickup();
  }

  // --- Scoring elements -------------------------------------------------------------
  function lanesComplete() {
    G.laneLevel++;
    add(5000 * G.laneLevel, 0, 37.4);
    G.lanes = [false, false, false];
    G.lockLit = true;
    A.jackpot();
    const relit = !G.kickLit;
    G.kickLit = true;
    msg('LANES COMPLETE', relit ? 'LOCK + KICKBACK LIT' : 'LOCK IS LIT', 2.2);
    fx(null, 'sweep');
    V().burst(0, 37.4, 1, 0xffffff, 40, 14);
  }

  const cool = new Map();
  function cooled(o, t) { const now = performance.now(); if ((cool.get(o) || 0) > now) return false; cool.set(o, now + t * 1000); return true; }

  function onEvent(type, o, b, imp) {
    if (G.mode !== 'play') return;
    if (type === 'bumper') {
      if (!cooled(o, 0.06)) return;
      add(250 * (1 + G.laneLevel), o.x, o.y + 1);
      G.bonus += 100;
      V().bumperFlash(o); V().flashAt(o.x, o.y, V().theme().fillA, 50);
      V().burst(o.x, o.y, 1.2, V().theme().lamp, 14, 10);
      A.bumper();
    } else if (type === 'sling') {
      if (!cooled(o, 0.08)) return;
      add(50);
      o.sling.flash = 1;
      A.sling();
      const s = o.sling.pts;
      V().burst((s[0][0] + s[2][0]) / 2, (s[0][1] + s[2][1]) / 2, 0.8, 0xffffff, 8, 8);
    } else if (type === 'target') {
      if (o.down) return;
      o.down = true;
      add(1000, o.x, o.y);
      G.bonus += 500;
      A.target();
      V().burst(o.x, o.y, 0.6, V().theme().lamp, 12, 8);
      if (L.targets.every(t => t.down)) {
        G.bonusX = Math.min(6, G.bonusX + 1);
        add(15000, 0, 24);
        msg('O P P D', 'BONUS ' + G.bonusX + 'X', 2.2, true);
        fx('oppd', 'blink', { x: G.bonusX });
        A.jackpot();
        if (G.bonusX === 6 && !G.extraGiven) { G.extraGiven = true; G.extraBalls++; msg('EXTRA BALL', 'LIT AT 6X', 2.5); A.extra(); }
        G.targetReset = 2.0;
      }
    } else if (type === 'mover') {
      if (o.dead) return;
      o.dead = true;
      add(7500, o.x, o.y, 'big');
      G.bonus += 2500;
      A.explode();
      V().shake(0.5);
      V().burst(o.x, o.y, 1, V().theme().lamp, 60, 16, 0.5);
      V().burst(o.x, o.y, 1, 0xffffff, 25, 10, 0.3);
      V().flashAt(o.x, o.y, 0xffffff, 80);
      msg('DESTROYED!', '7,500', 1.4);
      fx('explode', null, { text: '+7,500' });
    } else if (type === 'flipper') {
      A.flipperHit(imp);
    } else if (type === 'wall' || type === 'slingBack') {
      if (imp > 15 && cooled(b, 0.05)) A.wall(imp);
    } else if (type === 'ballball') {
      A.wall(imp);
    }
  }

  function onSensor(id, b) {
    const s = L.sensors[id];
    if (id.startsWith('lane')) {
      const i = +id[4];
      if (G.skillT > 0 && i === G.skillLane) { add(10000, s.x, s.y + 1, 'big'); msg('SKILL SHOT', '10,000', 2, true); A.jackpot(); G.skillT = 0; fx('jackpot', 'radial', { title: 'SKILL SHOT', value: '10,000' }); }
      if (!G.lanes[i]) { G.lanes[i] = true; add(1000, s.x, s.y); G.bonus += 1000; A.lane(); } else add(100);
      if (G.lanes.every(v => v)) lanesComplete();
    } else if (id === 'orbitL' || id === 'orbitR') {
      if (b.vy > 0) {
        G.combo = G.comboT > 0 ? G.combo + 1 : 1;
        G.comboT = 4;
        const pts = 3000 * G.combo;
        add(pts, s.x, s.y);
        G.bonus += 1500;
        A.lane();
        if (G.combo > 1) msg('COMBO X' + G.combo, pts.toLocaleString('en-US'), 1.5);
        if (G.multiball) { add(10000, s.x, s.y + 1.5, 'big'); A.jackpot(); msg('SUPER ORBIT', '10,000', 1.5); }
      } else add(100);
    } else if (id === 'inL' || id === 'inR') {
      add(1000, s.x, s.y); G.bonus += 500; G.comboT = Math.max(G.comboT, 3); A.lane();
    } else if (id === 'outL' || id === 'outR') {
      add(2500, s.x, s.y); A.warn();
      if (G.ballSave <= 0 && !G.multiball && !(id === 'outL' && G.kickLit)) msg('OUTLANE', 'TOO BAD', 1.4);
    }
  }

  // --- Saucers ------------------------------------------------------------------
  function capture(b, h) {
    b.free = false;
    b.hold = { h, t: 0, dur: 1.4, lock: false };
    b.x = h.x; b.y = h.y; b.vx = b.vy = 0;
    A.hole();
    V().holeFlash(h);
    V().burst(h.x, h.y, 0.5, V().theme().lamp, 20, 6);
    if (G.multiball) {
      const jp = 25000 + G.level * 10000;
      add(jp, h.x, h.y + 1, 'big');
      msg('JACKPOT!', jp.toLocaleString('en-US'), 2.2, true);
      fx('jackpot', 'radial', { title: 'JACKPOT', value: jp.toLocaleString('en-US') });
      A.jackpot(); V().shake(0.6);
      TH.post.flash = 0.4; TH.post.flashColor.set(1, 0.9, 0.4);
      b.hold.dur = 0.8;
    } else if (h.id === 'H1' && G.lockLit) {
      G.locks++;
      G.lockLit = false;
      add(10000, h.x, h.y + 1);
      if (G.locks >= 2) {
        G.locks = 0;
        b.hold.dur = 2.0;
        startMultiball(2);
      } else {
        msg('BALL LOCKED', 'LOCK 1 OF 2', 2.2, true);
        fx('lock', 'sweep');
        A.jackpot();
        b.hold.lock = true; b.hold.dur = 1.0;
      }
    } else if (h.id === 'H1') {
      add(5000, h.x, h.y + 1);
      msg('LOCK', 'COMPLETE ' + LANE_LETTERS[G.level].join('-') + ' TO LIGHT', 1.8);
    } else {
      add(5000, h.x, h.y + 1);
      b.hold.dur = 1.8;
      b.hold.mystery = true;
    }
  }

  function updateHeld(b, dt) {
    const hd = b.hold;
    hd.t += dt;
    b.sink = Math.min(1, hd.t / 0.25);
    if (hd.mystery && hd.t > 0.7) { hd.mystery = false; mystery(hd.h); }
    if (hd.t >= hd.dur) {
      if (hd.lock) {
        // The ball stays locked inside: a new one is served to the plunger.
        G.balls.splice(G.balls.indexOf(b), 1);
        serveBall(true);
        return;
      }
      const h = hd.h;
      b.hold = null; b.free = true; b.sink = 0;
      b.x = h.x + h.ex * 0.2; b.y = h.y + h.ey * 0.2;
      const j = (Math.random() - 0.5) * 0.15;
      b.vx = (h.ex + j) * h.power; b.vy = (h.ey - j) * h.power;
      b.ejectCool = 0.6;
      A.eject(); V().shake(0.25);
      V().burst(h.x, h.y, 0.5, 0xffffff, 16, 9);
    }
  }

  // --- Movers ---------------------------------------------------------------------
  function spawnMover() {
    const r = Math.random();
    let kind = 'solid';
    if (r < 0.28 + G.level * 0.05) kind = 'hazard';
    else if (r < 0.45 + G.level * 0.05 && !G.multiball) kind = 'multi';
    const fromLeft = Math.random() < 0.5;
    const m = {
      kind, solid: kind === 'solid', r: kind === 'solid' ? 0.95 : 0.8, h: 1.0,
      x: fromLeft ? -8.2 : 8.2, y0: 15 + Math.random() * 17, vx0: (fromLeft ? 1 : -1) * (2.2 + Math.random() * 1.8 + G.level * 0.6),
      seed: Math.random(), t: 0, vx: 0, vy: 0, scale: 0, dead: false,
    };
    m.y = m.y0;
    G.movers.push(m);
  }
  function updateMovers(dt) {
    if (G.mode === 'play' && !G.tilted) {
      G.spawnT -= dt;
      if (G.spawnT <= 0 && G.movers.length < 2) { spawnMover(); G.spawnT = 9 + Math.random() * 9 - G.level * 2; }
    }
    for (let i = G.movers.length - 1; i >= 0; i--) {
      const m = G.movers[i];
      m.t += dt;
      if (m.dead) { G.movers.splice(i, 1); continue; }
      const ox = m.x, oy = m.y;
      m.x += m.vx0 * dt;
      m.y = m.y0 + Math.sin(m.t * 1.4 + m.seed * 6) * 1.6;
      m.h = 1.0 + Math.sin(m.t * 3) * 0.15;
      m.vx = (m.x - ox) / Math.max(dt, 1e-4); m.vy = (m.y - oy) / Math.max(dt, 1e-4);
      const edge = Math.min(Math.abs(m.x - 9), Math.abs(m.x + 9));
      m.scale = Math.min(1, m.t * 2.5, edge * 1.5 + 0.05);
      if (m.x > 9.5 || m.x < -9.5) { G.movers.splice(i, 1); }
    }
  }
  function checkPickups(b) {
    for (const m of G.movers) {
      if (m.solid || m.dead) continue;
      const d = Math.hypot(b.x - m.x, b.y - m.y);
      if (d > m.r + 0.5) continue;
      m.dead = true;
      V().burst(m.x, m.y, 1, m.kind === 'multi' ? 0x40ff90 : 0xff2050, 50, 14, 0.45);
      if (m.kind === 'multi') {
        A.pickup();
        add(5000, m.x, m.y, 'big');
        if (!G.multiball) startMultiball(2); else { serveBall(true); msg('ADD-A-BALL', '', 1.6); }
      } else penalty();
    }
  }

  // --- Rogue flipper AI ----------------------------------------------------------------
  function updateRogue(dt) {
    if (!rogue.active) { rogue.pvx = 0; return; }
    rogue.cool -= dt; rogue.hold -= dt;
    let target = null;
    for (const b of G.balls) if (b.free && b.y > rogue.py - 0.5 && b.y < 26 && (!target || b.y < target.y)) target = b;
    const prevX = rogue.px;
    if (target && !rogue.pressed) {
      const dir = target.x < 0.8 ? -1 : 1;
      if (dir !== rogue.dir && Math.abs(rogue.angle - rogue.rest) < 0.05) {
        rogue.dir = dir;
        rogue.rest = dir < 0 ? 150 * Math.PI / 180 : 30 * Math.PI / 180;
        rogue.up = dir < 0 ? 220 * Math.PI / 180 : -40 * Math.PI / 180;
        rogue.angle = rogue.rest;
      }
      const goal = Math.max(-4.5, Math.min(4.0, target.x - rogue.dir * 1.7));
      const step = 8 * dt;
      rogue.px += Math.max(-step, Math.min(step, goal - rogue.px));
      // Swat when the ball sits over the arm.
      const along = (target.x - rogue.px) * rogue.dir;
      const dy = target.y - rogue.py;
      if (rogue.cool <= 0 && along > 0.4 && along < 2.8 && dy > -0.2 && dy < 2.2) { rogue.pressed = true; rogue.hold = 0.22; rogue.cool = 0.7; A.flipper(true); }
    }
    if (rogue.pressed && rogue.hold <= 0) rogue.pressed = false;
    rogue.pvx = (rogue.px - prevX) / Math.max(dt, 1e-4);
  }

  // --- Input hooks --------------------------------------------------------------------
  // Buttons held by the player (physical sides). The flippers are derived from them every frame.
  G.held = { L: false, R: false };
  G.flip = function (side, down) { G.held[side] = down; applyFlippers(); };
  function applyFlippers() {
    const active = G.mode === 'play' && !G.tilted;
    for (const side of ['L', 'R']) {
      // With the reverse penalty the left button drives the right flippers and vice versa.
      const src = G.pen.reverse > 0 ? (side === 'L' ? 'R' : 'L') : side;
      const want = active && G.held[src];
      let changed = false;
      for (const f of L.flippers) if (f.side === side && f.pressed !== want) { f.pressed = want; changed = true; }
      if (!changed || !active) continue;
      A.flipper(want);
      // Lane change: rotate the lit top lanes.
      if (want) {
        const l = G.lanes;
        G.lanes = side === 'L' ? [l[1], l[2], l[0]] : [l[2], l[0], l[1]];
        if (G.skillT <= 0 && G.balls.some(b => b.fresh)) G.skillLane = (G.skillLane + (side === 'L' ? 2 : 1)) % 3;
      }
    }
  }
  G.plunge = function (down) {
    if (!down && G.mode !== 'play') { G.charging = false; G.plungerPull = 0; return; }
    if (G.mode !== 'play') return;
    if (down) { G.charging = true; return; }
    if (!G.charging) return;
    G.charging = false;
    launch(G.plungerPull);
    G.plungerPull = 0;
  };
  function launch(power) {
    let any = false;
    for (const b of G.balls) {
      if (b.free && b.x > 9.45 && b.y < G.plungerTop + 2.5) {
        b.vy = 28 + power * 92; any = true;
        if (b.fresh) {
          b.fresh = false;
          if (G.saveArmed) { G.saveArmed = false; G.ballSave = 9; }
          G.skillT = 4;
        }
      }
    }
    if (any) A.launch(power);
  }
  G.nudge = function () {
    if (G.mode !== 'play' || G.tilted) return;
    G.tiltMeter += 1.25;
    A.nudge();
    V().shake(0.7);
    for (const b of G.balls) if (b.free) { b.vx += (Math.random() - 0.5) * 8; b.vy += 7; }
    if (G.tiltMeter >= 3.4) {
      G.tilted = true;
      A.tilt();
      msg('T I L T', 'TILT HAPPENS', 3, true);
      fx('tilt', null);
      TH.post.flash = 0.5; TH.post.flashColor.set(1, 0.2, 0.1);
      L.flippers.forEach(f => { f.pressed = false; f.enabled = false; f.angle = f.rest; });
      G.movers.length = 0;
    } else if (G.tiltMeter >= 2.1) { A.warn(); msg('DANGER', 'CAREFUL...', 1.4, true); }
  };

  // --- Lamps ---------------------------------------------------------------------------
  function updateLamps(t) {
    const Lm = G.lamps;
    for (const k in Lm) Lm[k] = 0;
    if (G.mode === 'title' || G.mode === 'over') {
      // Attract mode: chase the lamps.
      let i = 0;
      for (const k of ['lane0', 'lane1', 'lane2', 'h1', 'orbitL', 'orbitR', 'h2', 'multi', 'again', 'x2', 'x3', 'x4', 'x5', 'x6', 't0', 't1', 't2', 't3', 'lv0', 'lv1', 'lv2', 'inL', 'inR', 'outL', 'outR', 'lock0', 'lock1']) {
        Lm[k] = (Math.sin(t * 4 - i * 0.7) > 0.3) ? 1 : 0.05; i++;
      }
      return;
    }
    if (G.tilted) return;
    G.lanes.forEach((v, i) => { Lm['lane' + i] = v ? 1 : (G.skillT > 0 || G.balls.some(b => b.fresh)) && i === G.skillLane ? 2 : 0; });
    Lm.h1 = G.multiball ? 2 : G.lockLit ? 2 : 0;
    Lm.lock0 = G.locks >= 1 ? 1 : G.lockLit ? 3 : 0;
    Lm.lock1 = G.lockLit && G.locks >= 1 ? 3 : 0;
    Lm.h2 = G.multiball ? 2 : 3;
    Lm.orbitL = Lm.orbitR = G.multiball ? 2 : G.comboT > 0 ? 2 : 0.25;
    L.targets.forEach((tg, i) => { Lm['t' + i] = tg.down ? 1 : 0; tg.lit = !tg.down; });
    [2, 3, 4, 5, 6].forEach(m => { Lm['x' + m] = G.bonusX >= m ? 1 : (G.bonusX + 1 === m ? 3 : 0); });
    Lm.multi = G.multiball ? 2 : G.locks > 0 ? 3 : 0;
    Lm.again = G.ballSave > 0 ? 2 : G.extraBalls > 0 ? 1 : 0;
    for (let i = 0; i < 3; i++) Lm['lv' + i] = G.level >= i ? 1 : 0;
    for (const id of ['inL', 'inR']) Lm[id] = G.comboT > 0 ? 1 : 0.2;
    for (const id of ['outL', 'outR']) Lm[id] = G.ballSave > 0 ? 2 : 0.2;
    Lm.kick = G.kickLit ? 1 : 0;
    L.holes[0].lit = G.lockLit || G.multiball;
    L.holes[1].lit = true;
    // Light show: a pattern over all the inserts, by position.
    const sh = G.show;
    if (sh) {
      const st = sh.t;
      for (const d of G.lampDefs) {
        let on;
        if (sh.type === 'sweep') on = Math.sin(d.y * 0.35 - st * 16) > 0.2;
        else if (sh.type === 'radial') on = Math.sin(Math.hypot(d.x, d.y - 20) * 0.6 - st * 14) > 0.2;
        else if (sh.type === 'spin') on = Math.sin(Math.atan2(d.y - 20, d.x) * 3 - st * 10) > 0.3;
        else on = Math.floor(st * 10) % 2 === 0;
        Lm[d.id] = on ? 1 : 0.05;
      }
    }
  }

  // --- Main update ----------------------------------------------------------------------
  let acc = 0, lt = 0;
  G.update = function (dt) {
    lt += dt;
    applyFlippers();
    if (G.show) { G.show.t += dt; if (G.show.t >= G.show.dur) G.show = null; }
    if (G.trans) {
      const tr = G.trans;
      tr.t += dt;
      if (!tr.swapped && tr.t >= 1.1) { tr.swapped = true; V().setLevel(tr.level); V().setCamMode('tour'); A.playMusic(tr.level); }
      if (tr.t < 1.1) { TH.post.transPhase = 0; TH.post.trans = tr.t / 1.1; }
      else { TH.post.transPhase = 1; TH.post.trans = Math.min(1, (tr.t - 1.1) / 1.6); }
      if (tr.t > 2.75) { G.trans = null; TH.post.trans = 0; TH.post.transPhase = 0; }
    }
    // Messages.
    if (G.msgs.length) { G.msgs[0].t -= dt; if (G.msgs[0].t <= 0 && G.msgs.length > 1) G.msgs.shift(); else if (G.msgs[0].t <= -1) G.msgs.shift(); }
    updateLamps(lt);

    if (G.mode === 'bonus') {
      if (G.freeze > 0) G.freeze -= dt;
      const bc = G.bonusCount;
      bc.t += dt;
      if (bc.t > 0.6 && bc.shown < bc.total) {
        const stepPts = Math.max(500, Math.ceil(bc.total / 30 / 500) * 500);
        const k = Math.min(stepPts, bc.total - bc.shown);
        bc.shown += k; G.score += k; A.tick();
        while (G.level < 2 && G.score >= (G.level + 1) * LEVEL_SCORE) levelUp();
      }
      if (bc.t > 3.2 && bc.shown >= bc.total && G.freeze <= 0) nextBall();
      return;
    }
    if (G.mode !== 'play') return;

    if (G.freeze > 0) { G.freeze -= dt; if (G.freeze > 0) return; }

    // Timers.
    for (const k of PENALTIES) if (G.pen[k] > 0) {
      G.pen[k] -= dt;
      if (G.pen[k] <= 0) {
        G.pen[k] = 0;
        if (k === 'speed') G.balls.forEach(applySpeed);
        if (k === 'rogue') rogue.active = false;
        msg('PENALTY OVER', '', 1.2);
      }
    }
    if (G.ballSave > 0 && G.balls.every(b => !b.fresh)) G.ballSave -= dt;
    G.comboT = Math.max(0, G.comboT - dt);
    G.skillT = Math.max(0, G.skillT - dt);
    G.tiltMeter = Math.max(0, G.tiltMeter - dt * 0.55);
    if (G.targetReset > 0) {
      G.targetReset -= dt;
      if (G.targetReset <= 0) {
        const blocked = L.targets.some(t => G.balls.some(b => Math.hypot(b.x - t.x, b.y - t.y) < 1.2));
        if (blocked) G.targetReset = 0.3; else L.targets.forEach(t => { t.down = false; });
      }
    }
    for (let i = G.autoLaunch.length - 1; i >= 0; i--) {
      const a = G.autoLaunch[i];
      a.t -= dt;
      if (a.t <= 0) { G.autoLaunch.splice(i, 1); launch(0.78 + Math.random() * 0.1); }
    }

    // Plunger.
    if (G.charging) { G.plungerPull = Math.min(1, G.plungerPull + dt * 1.1); if (Math.random() < 0.3) A.charge(); }
    G.plungerTop = L.plunger.restY - G.plungerPull * 1.6;
    W.plungerTop = G.plungerTop;

    updateMovers(dt);
    updateRogue(dt);

    // Physics sub-steps.
    acc += Math.min(dt, 0.05) * G.timeScale;
    while (acc >= SUB) {
      acc -= SUB;
      P.step(W, SUB, onEvent);
      for (let i = G.balls.length - 1; i >= 0; i--) {
        const b = G.balls[i];
        if (!b.free) continue;
        if (b.y < L.drainY) { drain(b); continue; }
        b.ejectCool = Math.max(0, b.ejectCool - SUB);
        // Sensors.
        for (const id in L.sensors) {
          const s = L.sensors[id];
          const inside = (b.x - s.x) ** 2 + (b.y - s.y) ** 2 < s.r * s.r;
          if (inside && !b.inside[id]) onSensor(id, b);
          b.inside[id] = inside;
        }
        // Saucers pull the ball in.
        if (b.ejectCool <= 0) for (const h of L.holes) {
          const dx = h.x - b.x, dy = h.y - b.y, d = Math.hypot(dx, dy);
          if (d < 1.0) {
            const sp = Math.hypot(b.vx, b.vy);
            if (d < 0.45 && sp < 55) { capture(b, h); break; }
            b.vx += dx / (d || 1) * 90 * SUB; b.vy += dy / (d || 1) * 90 * SUB;
          }
        }
        if (b.free) checkPickups(b);
        // Kickback: a lit kicker at the bottom of the left outlane fires the ball back up.
        if (G.kickLit && b.free && b.vy < 0 && b.x < -7.95 && b.y < 6.8 && b.y > 1.5 && !G.tilted) {
          G.kickLit = false;
          b.y = Math.max(b.y, 2.2); b.x = -8.68; b.vx = (Math.random() - 0.5) * 2; b.vy = 74 + Math.random() * 6;
          add(2500, -8.68, 5);
          A.kick(); V().kickFire(); V().shake(0.4);
          V().burst(-8.68, 3, 0.6, 0xffffff, 18, 10);
          msg('KICKBACK', 'SAVED!', 1.6, true);
          fx('kick', 'sweep');
        }
      }
    }
    for (const b of G.balls.slice()) if (b.hold) updateHeld(b, dt);

    // Stuck ball search.
    const slow = G.balls.filter(b => b.free && b.x < 9.4 && Math.hypot(b.vx, b.vy) < 0.8);
    if (slow.length && slow.length === G.balls.filter(b => b.free && b.x < 9.4).length) {
      G.stuckT += dt;
      if (G.stuckT > 3.5) { G.stuckT = 0; slow.forEach(b => { b.vx += (Math.random() - 0.5) * 20; b.vy += 12; }); msg('BALL SEARCH', '', 1); }
    } else G.stuckT = 0;
  };

  G.W = W;
  TH.game = G;
})();
