// AUDIO: synthesized sound effects and the background music of each level (muzik/levelN.mp3).
(function () {
  'use strict';
  const A = { muted: false, musicOn: true };
  let ctx = null, master, sfxBus, noiseBuf, comp;

  A.init = function () {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = 0.8;
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9;
    sfxBus.connect(comp); comp.connect(master); master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  };
  A.setMuted = function (m) {
    A.muted = m;
    if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
    if (A.pauseMusic) A.pauseMusic(A.musicPaused);
  };
  A.toggleMute = function () { A.setMuted(!A.muted); return A.muted; };

  function t0() { return ctx.currentTime + 0.005; }
  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function tone(type, f0, f1, dur, vol, bus, when) {
    if (!ctx) return;
    const t = when || t0();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, 0.004, vol, dur);
    o.connect(g); g.connect(bus || sfxBus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol, ftype, freq, q, bus, when, f1) {
    if (!ctx) return;
    const t = when || t0();
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    s.playbackRate.value = 0.5 + Math.random();
    const f = ctx.createBiquadFilter(); f.type = ftype; f.frequency.setValueAtTime(freq, t); f.Q.value = q || 1;
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain(); env(g, t, 0.003, vol, dur);
    s.connect(f); f.connect(g); g.connect(bus || sfxBus);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }

  // --- Sound effects -------------------------------------------------------
  A.flipper = (up) => { if (!ctx) return; noise(up ? 0.06 : 0.04, up ? 0.5 : 0.18, 'bandpass', up ? 900 : 600, 1.2); tone('square', up ? 110 : 80, 50, 0.05, up ? 0.12 : 0.05); };
  A.flipperHit = (v) => { if (!ctx) return; noise(0.05, Math.min(0.5, v / 120), 'lowpass', 2500, 0.7); };
  A.wall = (v) => { if (!ctx || v < 6) return; noise(0.04, Math.min(0.35, v / 160), 'bandpass', 1800 + v * 10, 2); };
  A.bumper = () => { if (!ctx) return; tone('square', 520, 180, 0.12, 0.2); noise(0.08, 0.35, 'bandpass', 1400, 3); tone('sine', 90, 50, 0.15, 0.4); };
  A.sling = () => { if (!ctx) return; noise(0.07, 0.4, 'highpass', 2000, 1); tone('triangle', 300, 120, 0.08, 0.2); };
  A.target = () => { if (!ctx) return; noise(0.05, 0.4, 'bandpass', 700, 4); tone('square', 660, 660, 0.06, 0.08); tone('square', 990, 990, 0.08, 0.06, null, t0() + 0.05); };
  A.lane = () => { if (!ctx) return; tone('sine', 1320, 1320, 0.08, 0.15); tone('sine', 1760, 1760, 0.1, 0.12, null, t0() + 0.06); };
  A.hole = () => { if (!ctx) return; tone('sawtooth', 400, 60, 0.4, 0.2); noise(0.3, 0.25, 'lowpass', 1200, 1, null, null, 200); };
  A.eject = () => { if (!ctx) return; noise(0.08, 0.6, 'lowpass', 900, 1); tone('sine', 70, 40, 0.15, 0.5); };
  A.launch = (p) => { if (!ctx) return; noise(0.25, 0.3 + p * 0.3, 'bandpass', 500, 1, null, null, 3000); tone('sine', 60, 40, 0.2, 0.4); };
  A.charge = () => { if (!ctx) return; noise(0.05, 0.06, 'highpass', 3000, 1); };
  A.drain = () => { if (!ctx) return; tone('sawtooth', 300, 40, 0.9, 0.18); tone('square', 150, 30, 0.9, 0.08); };
  A.explode = () => { if (!ctx) return; noise(0.6, 0.7, 'lowpass', 3000, 0.7, null, null, 80); tone('sine', 120, 30, 0.5, 0.5); };
  A.pickup = () => { if (!ctx) return; [660, 880, 1100, 1320, 1760].forEach((f, i) => tone('triangle', f, f, 0.12, 0.15, null, t0() + i * 0.05)); };
  A.penalty = () => { if (!ctx) return; [440, 330, 220, 110].forEach((f, i) => tone('sawtooth', f, f * 0.9, 0.16, 0.14, null, t0() + i * 0.1)); };
  A.jackpot = () => { if (!ctx) return; [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => { tone('square', f, f, 0.14, 0.1, null, t0() + i * 0.08); tone('sawtooth', f / 2, f / 2, 0.14, 0.06, null, t0() + i * 0.08); }); };
  A.multiball = () => { if (!ctx) return; for (let i = 0; i < 12; i++) tone('square', 300 + i * 80, 300 + i * 80, 0.09, 0.1, null, t0() + i * 0.06); noise(0.8, 0.3, 'bandpass', 400, 1, null, t0() + 0.7, 4000); };
  A.levelUp = () => { if (!ctx) return; [392, 523, 659, 784, 1046].forEach((f, i) => { tone('sawtooth', f, f, 0.35, 0.1, null, t0() + i * 0.12); tone('sine', f * 2, f * 2, 0.4, 0.06, null, t0() + i * 0.12); }); noise(1.5, 0.3, 'bandpass', 200, 1, null, t0() + 0.5, 6000); };
  A.tilt = () => { if (!ctx) return; tone('sawtooth', 80, 60, 1.2, 0.3); tone('square', 83, 60, 1.2, 0.2); };
  A.warn = () => { if (!ctx) return; tone('square', 880, 880, 0.1, 0.12); tone('square', 880, 880, 0.1, 0.12, null, t0() + 0.18); };
  A.kick = () => { if (!ctx) return; noise(0.12, 0.8, 'lowpass', 1400, 1); tone('sine', 90, 35, 0.25, 0.7); tone('square', 220, 880, 0.18, 0.12); };
  A.nudge = () => { if (!ctx) return; noise(0.12, 0.5, 'lowpass', 300, 1); tone('sine', 55, 40, 0.15, 0.5); };
  A.save = () => { if (!ctx) return; [784, 988, 1175].forEach((f, i) => tone('triangle', f, f, 0.15, 0.14, null, t0() + i * 0.09)); };
  A.tick = () => { if (!ctx) return; tone('square', 1200, 1200, 0.03, 0.05); };
  A.start = () => { if (!ctx) return; [262, 330, 392, 523].forEach((f, i) => tone('square', f, f, 0.12, 0.1, null, t0() + i * 0.07)); };
  A.extra = () => { if (!ctx) return; for (let i = 0; i < 3; i++)[784, 1046].forEach((f, k) => tone('square', f, f, 0.1, 0.12, null, t0() + i * 0.25 + k * 0.1)); };

  // --- Music: one looping track per level, cross-faded on level change ---------------------
  const MUSIC_VOL = 0.45;
  const tracks = [];
  let curTrack = null, fadeId = null;
  function track(i) {
    if (!tracks[i]) { const a = new Audio('muzik/level' + (i + 1) + '.mp3'); a.loop = true; a.preload = 'auto'; a.volume = 0; tracks[i] = a; }
    return tracks[i];
  }
  function fadeTo() {
    if (fadeId) clearInterval(fadeId);
    fadeId = setInterval(() => {
      let busy = false;
      for (const a of tracks) {
        if (!a) continue;
        const goal = (a === curTrack && A.musicOn && !A.muted && !A.musicPaused) ? MUSIC_VOL : 0;
        const v = a.volume + Math.sign(goal - a.volume) * 0.03;
        a.volume = Math.abs(goal - a.volume) <= 0.03 ? goal : Math.min(1, Math.max(0, v));
        if (a.volume === 0 && goal === 0 && !a.paused) a.pause();
        if (a.volume !== goal) busy = true;
      }
      if (!busy) { clearInterval(fadeId); fadeId = null; }
    }, 40);
  }
  A.playMusic = function (level) {
    const t = track(Math.min(2, level));
    if (curTrack !== t) { curTrack = t; t.currentTime = 0; }
    A.musicPaused = false;
    if (A.musicOn && !A.muted) { const p = t.play(); if (p && p.catch) p.catch(() => { }); }
    fadeTo();
  };
  A.stopMusic = function () { curTrack = null; fadeTo(); };
  A.pauseMusic = function (paused) {
    A.musicPaused = paused;
    if (!paused && curTrack && A.musicOn && !A.muted) { const p = curTrack.play(); if (p && p.catch) p.catch(() => { }); }
    fadeTo();
  };
  A.toggleMusic = function () {
    A.musicOn = !A.musicOn;
    if (A.musicOn && curTrack && !A.muted) { const p = curTrack.play(); if (p && p.catch) p.catch(() => { }); }
    fadeTo();
    return A.musicOn;
  };

  TH.audio = A;
})();
