// MAIN: boot, main loop, keyboard/touch input, HUD and the dot-matrix display.
(function () {
  'use strict';
  const V = TH.view, G = TH.game, A = TH.audio;
  const $ = (id) => document.getElementById(id);
  const canvas = $('gl');
  let paused = false, last = performance.now();

  V.init(canvas);
  G.registerLamps();
  V.buildTable(TH.layout);
  V.setLevel(0);
  V.setCamMode('title');

  // --- Graphics quality ---------------------------------------------------------------
  const PRESETS = {
    low: { pr: 0.75, shadows: 0, refl: false, ssao: false, lights: false, bloom: false },
    medium: { pr: 1, shadows: 1024, refl: false, ssao: false, lights: true, bloom: true },
    high: { pr: 1.5, shadows: 2048, refl: true, ssao: true, lights: true, bloom: true },
    ultra: { pr: 2, shadows: 4096, refl: true, ssao: true, lights: true, bloom: true },
  };
  let quality;
  try { quality = JSON.parse(localStorage.getItem('tilthappens.quality')); } catch (e) { quality = null; }
  quality = Object.assign({}, PRESETS.high, quality || {});
  V.setQuality(quality);
  function syncSettingsUI() {
    $('qPr').value = String(quality.pr); $('qShadows').value = String(quality.shadows);
    $('qRefl').checked = quality.refl; $('qSsao').checked = quality.ssao; $('qLights').checked = quality.lights; $('qBloom').checked = quality.bloom;
    for (const b of $('presets').children) { const pr = PRESETS[b.dataset.p]; b.classList.toggle('on', Object.keys(pr).every(k => pr[k] === quality[k])); }
  }
  function applyQuality(q) {
    quality = Object.assign({}, quality, q);
    localStorage.setItem('tilthappens.quality', JSON.stringify(quality));
    V.setQuality(quality);
    syncSettingsUI();
  }
  let settingsOpen = false, pausedBySettings = false;
  function openSettings(e) {
    if (e) e.stopPropagation();
    settingsOpen = true; syncSettingsUI();
    $('settings').classList.remove('hidden');
    if ((G.mode === 'play' || G.mode === 'bonus') && !paused) { togglePause(); pausedBySettings = true; }
  }
  function closeSettings() {
    settingsOpen = false; $('settings').classList.add('hidden');
    if (pausedBySettings && paused) togglePause();
    pausedBySettings = false;
  }
  $('openSettings').addEventListener('click', openSettings);
  $('openSettings2').addEventListener('click', openSettings);
  $('setClose').addEventListener('click', closeSettings);
  $('settings').addEventListener('click', (e) => { e.stopPropagation(); if (e.target.id === 'settings') closeSettings(); });
  for (const b of $('presets').children) b.addEventListener('click', () => applyQuality(PRESETS[b.dataset.p]));
  $('qPr').addEventListener('change', (e) => applyQuality({ pr: +e.target.value }));
  $('qShadows').addEventListener('change', (e) => applyQuality({ shadows: +e.target.value }));
  for (const [id, k] of [['qRefl', 'refl'], ['qSsao', 'ssao'], ['qLights', 'lights'], ['qBloom', 'bloom']]) $(id).addEventListener('change', (e) => applyQuality({ [k]: e.target.checked }));

  function resize() { V.resize(window.innerWidth, window.innerHeight); }
  window.addEventListener('resize', resize);
  resize();
  $('loading').classList.add('hidden');
  $('titleHi').textContent = G.hi ? 'HIGH SCORE ' + G.hi.toLocaleString('en-US') : '';

  const params = new URLSearchParams(location.search);
  const touch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

  function start() {
    if (G.mode === 'play' || G.mode === 'bonus') return;
    $('title').classList.add('hidden');
    $('over').classList.add('hidden');
    $('hud').classList.remove('hidden');
    if (touch) $('touch').classList.remove('hidden');
    G.startGame();
    // ?level=N (1-3) starts directly in world N, with the score of that world's threshold.
    const lv = (+params.get('level') || 1) - 1;
    if (lv > 0 && lv < 3) {
      G.level = lv; G.score = lv * G.levelScore;
      V.setLevel(lv);
      A.playMusic(lv);
    }
  }

  // --- Keyboard ----------------------------------------------------------------
  const LEFT = ['KeyZ', 'ShiftLeft', 'ArrowLeft', 'ControlLeft'];
  const RIGHT = ['Slash', 'ShiftRight', 'ArrowRight', 'ControlRight', 'NumpadDivide'];
  const PLUNGE = ['Space', 'ArrowDown', 'Enter', 'NumpadEnter'];
  const NUDGE = ['ArrowUp', 'KeyX'];
  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash'].includes(e.code)) e.preventDefault();
    A.init();
    if (settingsOpen) { if (e.code === 'Escape' || e.code === 'Enter') closeSettings(); return; }
    if (G.mode === 'title' || G.mode === 'over') {
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) start();
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') { togglePause(); return; }
    if (e.code === 'KeyM') { A.toggleMusic(); return; }
    if (e.code === 'KeyN') { A.toggleMute(); return; }
    if (LEFT.includes(e.code) || RIGHT.includes(e.code)) { keysDown.add(e.code); syncFlippers(); return; }
    if (paused || e.repeat) return;
    if (PLUNGE.includes(e.code)) G.plunge(true);
    else if (NUDGE.includes(e.code)) G.nudge();
  });
  // Flipper buttons are tracked as a state (any key or finger held on that side), never as single events,
  // so a release that happens during the bonus count, a pause or a penalty can never leave a flipper up.
  const keysDown = new Set(), touchDown = { L: false, R: false };
  function syncFlippers() {
    G.flip('L', LEFT.some(k => keysDown.has(k)) || touchDown.L);
    G.flip('R', RIGHT.some(k => keysDown.has(k)) || touchDown.R);
  }
  window.addEventListener('keyup', (e) => {
    if (LEFT.includes(e.code) || RIGHT.includes(e.code)) { keysDown.delete(e.code); syncFlippers(); return; }
    if (PLUNGE.includes(e.code)) G.plunge(false);
  });
  window.addEventListener('blur', () => { keysDown.clear(); touchDown.L = touchDown.R = false; syncFlippers(); G.plunge(false); });
  function togglePause() {
    paused = !paused;
    $('pause').classList.toggle('hidden', !paused);
    A.pauseMusic(paused);
  }
  $('title').addEventListener('click', start);
  $('over').addEventListener('click', start);

  // --- Touch ---------------------------------------------------------------------
  function bindTouch(el, down, up) {
    el.addEventListener('touchstart', (e) => { e.preventDefault(); A.init(); down(); }, { passive: false });
    el.addEventListener('touchend', (e) => { e.preventDefault(); up(); }, { passive: false });
    el.addEventListener('touchcancel', (e) => { e.preventDefault(); up(); }, { passive: false });
  }
  bindTouch($('tzL'), () => { touchDown.L = true; syncFlippers(); }, () => { touchDown.L = false; syncFlippers(); });
  bindTouch($('tzR'), () => { touchDown.R = true; syncFlippers(); }, () => { touchDown.R = false; syncFlippers(); });
  bindTouch($('tLaunch'), () => G.plunge(true), () => G.plunge(false));
  bindTouch($('tNudge'), () => G.nudge(), () => { });

  // --- Dot-matrix display (shown on the backbox) --------------------------------------
  // Content is drawn in amber shades on a 128x64 canvas, scaled up without smoothing and cut
  // through a mask of round dots over a grid of dark "off" dots.
  const dmd = V.dmdCanvas, dctx = dmd.getContext('2d');
  const DW = dmd.width, DH = dmd.height, DS = DW / 128;
  const small = document.createElement('canvas'); small.width = 128; small.height = 64;
  const sctx = small.getContext('2d');
  const mkCanvas = () => { const c = document.createElement('canvas'); c.width = DW; c.height = DH; return c; };
  const offC = mkCanvas(), maskC = mkCanvas(), tmpC = mkCanvas();
  {
    const o = offC.getContext('2d'), m = maskC.getContext('2d');
    o.fillStyle = '#0c0300'; o.fillRect(0, 0, DW, DH);
    o.fillStyle = '#2a0d02'; m.fillStyle = '#fff';
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      o.beginPath(); o.arc((x + 0.5) * DS, (y + 0.5) * DS, 0.32 * DS, 0, 6.283); o.fill();
      m.beginPath(); m.arc((x + 0.5) * DS, (y + 0.5) * DS, 0.44 * DS, 0, 6.283); m.fill();
    }
  }
  const tctx = tmpC.getContext('2d');
  const AMBER = '#ffb43a', MID = '#c06a1c', DIM = '#6a3008';
  function fit(txt, size, x, y, weight, color, maxW) {
    let s = size;
    do { sctx.font = (weight || '900') + ' ' + s + 'px "Segoe UI", Arial, sans-serif'; s--; } while (sctx.measureText(txt).width > (maxW || 124) && s > 6);
    sctx.fillStyle = color || AMBER; sctx.textAlign = 'center'; sctx.textBaseline = 'middle';
    sctx.fillText(txt, x, y);
  }
  const ANIM_DUR = { jackpot: 2.4, multiball: 2.8, level: 3.8, explode: 1.5, kick: 1.6, tilt: 2.4, lock: 2.2, penalty: 2.2, oppd: 2.4 };
  // Each animation draws one frame at time a (seconds) on the 128x64 canvas.
  const ANIMS = {
    jackpot(a, d) {
      sctx.save(); sctx.translate(64, 30);
      for (let i = 0; i < 16; i++) {
        const ang = i * Math.PI / 8 + a * 2;
        sctx.strokeStyle = i % 2 ? MID : DIM; sctx.lineWidth = 3;
        sctx.beginPath(); sctx.moveTo(Math.cos(ang) * 18, Math.sin(ang) * 18); sctx.lineTo(Math.cos(ang) * 90, Math.sin(ang) * 90); sctx.stroke();
      }
      for (let k = 0; k < 2; k++) { const r = (a * 70 + k * 35) % 70; sctx.strokeStyle = MID; sctx.lineWidth = 2; sctx.beginPath(); sctx.arc(0, 0, r, 0, 6.283); sctx.stroke(); }
      sctx.restore();
      sctx.fillStyle = '#000'; sctx.fillRect(4, 16, 120, 30);
      const sc = 1 + 0.12 * Math.sin(a * 14);
      sctx.save(); sctx.translate(64, 27); sctx.scale(sc, sc); fit(d.title || 'JACKPOT', 24, 0, 0, '900', AMBER, 116); sctx.restore();
      if (a > 0.5) { sctx.fillStyle = '#000'; sctx.fillRect(20, 47, 88, 14); fit(d.value || '', 13, 64, 54, '800', AMBER, 84); }
    },
    multiball(a) {
      for (let k = 0; k < 3; k++) {
        const x = ((a * 70 + k * 45) % 170) - 20, y = 50 - Math.abs(Math.sin(a * 5 + k * 1.3)) * 30;
        sctx.fillStyle = MID; sctx.beginPath(); sctx.arc(x - 6, y, 4, 0, 6.283); sctx.fill();
        sctx.fillStyle = AMBER; sctx.beginPath(); sctx.arc(x, y, 6, 0, 6.283); sctx.fill();
        sctx.fillStyle = '#000'; sctx.beginPath(); sctx.arc(x + 2, y - 2, 1.6, 0, 6.283); sctx.fill();
      }
      if (Math.floor(a * 6) % 2 === 0 || a > 1.5) fit('MULTIBALL', 20, 64, 11, '900');
    },
    level(a, d) {
      const lv = d.level || 0;
      const slide = Math.max(0, 1 - a / 0.8) * 130;
      sctx.save(); sctx.translate(slide, 0);
      if (lv === 1) {
        // Volcano erupting.
        sctx.fillStyle = MID; sctx.beginPath(); sctx.moveTo(14, 64); sctx.lineTo(50, 26); sctx.lineTo(62, 26); sctx.lineTo(100, 64); sctx.fill();
        sctx.fillStyle = '#000'; sctx.fillRect(50, 26, 12, 3);
        for (let i = 0; i < 14; i++) {
          const ph = (a * 1.4 + i / 14) % 1, ang = -Math.PI / 2 + (i / 13 - 0.5) * 1.6;
          const x = 56 + Math.cos(ang) * ph * 40, y = 26 + Math.sin(ang) * ph * 40 + ph * ph * 30;
          sctx.fillStyle = AMBER; sctx.fillRect(x - 1, y - 1, 3, 3);
        }
      } else if (lv === 2) {
        // Mountains and falling snow.
        sctx.fillStyle = MID; sctx.beginPath(); sctx.moveTo(0, 64); sctx.lineTo(30, 28); sctx.lineTo(50, 46); sctx.lineTo(74, 20); sctx.lineTo(110, 64); sctx.fill();
        sctx.fillStyle = AMBER; sctx.beginPath(); sctx.moveTo(74, 20); sctx.lineTo(66, 30); sctx.lineTo(82, 30); sctx.fill();
        for (let i = 0; i < 24; i++) { const x = (i * 37) % 128, y = ((i * 23) + a * 18) % 64; sctx.fillStyle = AMBER; sctx.fillRect(x, y, 2, 2); }
      } else {
        // City skyline with lit windows.
        for (let i = 0; i < 9; i++) {
          const w = 10 + (i * 7) % 6, h = 18 + (i * 13) % 28, x = i * 14;
          sctx.fillStyle = DIM; sctx.fillRect(x, 64 - h, w, h);
          for (let wy = 64 - h + 3; wy < 62; wy += 4) for (let wx = x + 2; wx < x + w - 2; wx += 3) if (((wx * 7 + wy * 3 + Math.floor(a * 3)) % 5) === 0) { sctx.fillStyle = AMBER; sctx.fillRect(wx, wy, 1, 2); }
        }
      }
      sctx.restore();
      if (a > 0.9) {
        sctx.fillStyle = '#000'; sctx.fillRect(0, 0, 128, 22);
        fit('WORLD ' + (lv + 1), 18, 64, 10, '900');
        const name = TH.envs.names[lv];
        const x = 64 + Math.max(0, 1 - (a - 0.9) / 0.6) * 140;
        sctx.fillStyle = '#000'; sctx.fillRect(0, 40, 128, 24);
        fit(name, 16, x, 52, '900');
      }
    },
    explode(a, d) {
      if (a < 0.15) { sctx.fillStyle = AMBER; sctx.beginPath(); sctx.arc(64, 32, 10 + a * 200, 0, 6.283); sctx.fill(); }
      for (let i = 0; i < 40; i++) {
        const ang = i * 2.4, sp = 30 + (i * 17) % 50, r = a * sp;
        const x = 64 + Math.cos(ang) * r, y = 32 + Math.sin(ang) * r * 0.7 + a * a * 12;
        sctx.fillStyle = a < 0.6 ? AMBER : a < 1.0 ? MID : DIM; sctx.fillRect(x - 1, y - 1, 3, 3);
      }
      if (a > 0.3) { sctx.fillStyle = '#000'; sctx.fillRect(22, 20, 84, 24); fit(d.text || 'BOOM', 20, 64, 32, '900'); }
    },
    kick(a) {
      for (let k = 0; k < 3; k++) {
        const y = 64 - ((a * 90 + k * 25) % 80);
        sctx.fillStyle = k % 2 ? MID : AMBER;
        sctx.beginPath(); sctx.moveTo(18, y); sctx.lineTo(30, y + 12); sctx.lineTo(23, y + 12); sctx.lineTo(23, y + 22); sctx.lineTo(13, y + 22); sctx.lineTo(13, y + 12); sctx.lineTo(6, y + 12); sctx.fill();
      }
      fit('KICKBACK', 20, 76, 24, '900', AMBER, 88);
      fit('SAVED!', 14, 76, 48, '800', MID, 88);
    },
    tilt(a) {
      const dx = (Math.random() - 0.5) * 6 * Math.max(0, 1 - a / 1.6), dy = (Math.random() - 0.5) * 4 * Math.max(0, 1 - a / 1.6);
      if (Math.floor(a * 5) % 2 === 0 || a > 1.2) fit('T I L T', 36, 64 + dx, 30 + dy, '900');
      sctx.strokeStyle = MID; sctx.lineWidth = 2; sctx.strokeRect(3 + dx, 3 + dy, 122, 58);
    },
    lock(a) {
      sctx.fillStyle = DIM; sctx.beginPath(); sctx.ellipse(28, 54, 16, 5, 0, 0, 6.283); sctx.fill();
      const y = Math.min(54, 4 + a * a * 60);
      if (a < 1.1) { sctx.save(); sctx.beginPath(); sctx.rect(0, 0, 128, 54); sctx.clip(); sctx.fillStyle = AMBER; sctx.beginPath(); sctx.arc(28, y - 6, 7, 0, 6.283); sctx.fill(); sctx.restore(); }
      sctx.fillStyle = '#000'; sctx.beginPath(); sctx.ellipse(28, 54, 9, 2.5, 0, 0, 6.283); sctx.fill();
      fit('BALL', 20, 88, 20, '900', AMBER, 74);
      fit('LOCKED', 20, 88, 44, '900', a > 1.1 && Math.floor(a * 6) % 2 ? MID : AMBER, 74);
    },
    penalty(a, d) {
      const on = Math.floor(a * 6) % 2 === 0;
      for (const cx of [18, 110]) {
        sctx.fillStyle = on ? AMBER : MID; sctx.beginPath(); sctx.moveTo(cx, 12); sctx.lineTo(cx + 14, 40); sctx.lineTo(cx - 14, 40); sctx.fill();
        sctx.fillStyle = '#000'; sctx.fillRect(cx - 1.5, 20, 3, 11); sctx.fillRect(cx - 1.5, 34, 3, 3);
      }
      fit('PENALTY', 16, 64, 20, '900', AMBER, 70);
      fit(d.text || '', 12, 64, 54, '800', AMBER, 124);
    },
    oppd(a, d) {
      const letters = 'OPPD';
      for (let i = 0; i < 4; i++) {
        const t0 = i * 0.25;
        if (a < t0) continue;
        const pop = Math.max(0, 1 - (a - t0) / 0.2);
        sctx.save(); sctx.translate(22 + i * 28, 24); sctx.scale(1 + pop, 1 + pop);
        fit(letters[i], 32, 0, 0, '900', pop > 0 ? '#fff0c0' : AMBER, 40);
        sctx.restore();
      }
      if (a > 1.1) fit('BONUS ' + (d.x || 2) + 'X', 15, 64, 54, '800', Math.floor(a * 6) % 2 ? AMBER : MID);
    },
  };

  let dmdKey = '';
  function drawDMD(t, dt) {
    let anim = G.dmdAnim;
    if (anim) { anim.t += dt; if (anim.t > (ANIM_DUR[anim.type] || 2)) { anim = G.dmdAnim = null; dmdKey = ''; } }
    sctx.clearRect(0, 0, 128, 64);
    if (anim && ANIMS[anim.type]) {
      ANIMS[anim.type](anim.t, anim.data);
    } else {
      const m = G.msgs[0];
      let top, sub;
      if (G.mode === 'title') { top = 'TILT HAPPENS'; sub = 'PRESS START'; }
      else if (m) { top = m.text; sub = m.sub; }
      else { top = G.score.toLocaleString('en-US'); sub = 'BALL ' + G.ballNo + '  ' + TH.envs.names[G.level]; }
      const blink = m && (m.text.includes('!') || m.text.includes('JACKPOT')) ? Math.floor(t * 6) % 2 : 0;
      const key = top + '|' + sub + '|' + blink;
      if (key === dmdKey) return;
      dmdKey = key;
      if (!blink) { if (sub) { fit(top, 30, 64, 22, '900'); fit(sub, 17, 64, 51, '800'); } else fit(top, 40, 64, 33, '900'); }
    }
    tctx.globalCompositeOperation = 'source-over';
    tctx.clearRect(0, 0, DW, DH);
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(small, 0, 0, DW, DH);
    tctx.globalCompositeOperation = 'destination-in';
    tctx.drawImage(maskC, 0, 0);
    // Black pixels are "off": lighten keeps the dim off-dot grid underneath them.
    dctx.globalCompositeOperation = 'source-over';
    dctx.drawImage(offC, 0, 0);
    dctx.globalCompositeOperation = 'lighten';
    dctx.drawImage(tmpC, 0, 0);
    dctx.globalCompositeOperation = 'source-over';
    V.dmdUpdated();
  }

  // --- HUD -----------------------------------------------------------------------
  let hudT = 0;
  function updateHUD() {
    $('score').textContent = G.score.toLocaleString('en-US');
    $('ballNo').textContent = G.ballNo + ' / ' + G.maxBalls + (G.extraBalls ? '  +' + G.extraBalls : '');
    $('levelName').textContent = (G.level + 1) + ' · ' + TH.envs.names[G.level];
    const lvStart = G.level * G.levelScore;
    const pct = G.level >= 2 ? 100 : Math.min(100, (G.score - lvStart) / G.levelScore * 100);
    $('levelBar').style.width = pct.toFixed(1) + '%';
    $('nextHint').textContent = G.level >= 2 ? 'FINAL WORLD REACHED' : 'NEXT WORLD AT ' + ((G.level + 1) * G.levelScore).toLocaleString('en-US');
    $('hi').textContent = Math.max(G.hi, G.score).toLocaleString('en-US');
    const chips = [
      ['BONUS ' + G.bonusX + 'X', G.bonusX > 1],
      ['LOCKS ' + G.locks + '/2', G.lockLit],
      [G.multiball ? 'MULTIBALL' : 'LANES ' + G.lanes.filter(v => v).length + '/3', G.multiball],
      ['BALL SAVE', G.ballSave > 0],
      [G.tiltMeter > 2 ? 'DANGER' : 'TILT ' + Math.round(G.tiltMeter / 3.4 * 100) + '%', G.tiltMeter > 2],
    ];
    $('chips').innerHTML = chips.map(c => '<span class="chip' + (c[1] ? ' on' : '') + '">' + c[0] + '</span>').join('');
    const pens = [];
    if (G.pen.reverse > 0) pens.push(['FLIPPERS REVERSED', G.pen.reverse / 15]);
    if (G.pen.speed > 0) pens.push(['OVERDRIVE BALL', G.pen.speed / 15]);
    if (G.pen.rogue > 0) pens.push(['ROGUE FLIPPER', G.pen.rogue / 20]);
    $('penalties').innerHTML = pens.map(p => '<div class="pen">⚠ ' + p[0] + '<i style="width:' + (p[1] * 100).toFixed(0) + '%"></i></div>').join('');
  }

  // --- Main loop -------------------------------------------------------------------
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000; last = now;
    if (dt > 0.1) dt = 0.1;
    if (paused) return;
    G.update(dt);
    // Volcano eruptions shake the table.
    const th = V.theme();
    if (th && !th.onEruption) th.onEruption = () => { if (G.mode === 'play') { V.shake(0.9); G.msg('ERUPTION!', '', 1.2); } };
    while (G.events.length) {
      const ev = G.events.shift();
      if (ev === 'over') {
        setTimeout(() => {
          $('finalScore').textContent = G.score.toLocaleString('en-US');
          $('newHi').textContent = G.newHi ? 'NEW HIGH SCORE!' : 'HIGH SCORE ' + G.hi.toLocaleString('en-US');
          $('over').classList.remove('hidden');
          $('touch').classList.add('hidden');
          V.setCamMode('title');
        }, 1800);
      }
    }
    V.update(dt, G);
    V.render();
    hudT += dt;
    if (hudT > 0.08) { hudT = 0; if (G.mode !== 'title') updateHUD(); }
    drawDMD(now / 1000, dt);
  }
  requestAnimationFrame(frame);
  window.TH_DEBUG = { G, V };
})();
