// VIEW: three.js scene for the table (playfield art, rails, flippers, bumpers, targets, saucers, lamps, balls, movers),
// lights, particles, score pop-ups and the camera. Table units map to the table group as (x, height, -y).
(function () {
  'use strict';
  const V = { level: 0 };
  const TILT = 6.5 * Math.PI / 180;
  let renderer, scene, camera, table, L;
  let hemi, key, fillA, fillB, flashLights = [], flashIdx = 0, lampLights = [];
  let reflRT = null, reflCam = null, glass = null, aoDecals = [];
  const reflU = { tRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uReflStr: { value: 0 } };
  const glassU = { uTime: null, uMode: { value: 0 }, uAsh: { value: 0 }, uFrost: { value: 0 }, uSize: { value: new THREE.Vector2(24.2, 50.6) } };
  const Q = { pr: 1.5, shadows: 2048, refl: true, ssao: true, lights: true, bloom: true };
  V.quality = Q;
  let levelTime = 0;
  let cubeRT = null, cubeCam = null, ballMat = null, cubeFrame = 0, insertMats = [];
  const insertU = { uTime: null };

  // Fine scratch texture (gray background, lighter scratches): used for roughness maps and wear.
  function scratchCanvas(w, h, n, base, line, seed) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    let s = seed || 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    x.fillStyle = base; x.fillRect(0, 0, w, h);
    x.strokeStyle = line; x.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x0 = r() * w, y0 = r() * h, a = r() * Math.PI, l = 6 + r() * 60;
      x.lineWidth = 0.6 + r() * 1.2; x.globalAlpha = 0.25 + r() * 0.6;
      x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo(x0 + Math.cos(a) * l * 0.5 + (r() - 0.5) * 8, y0 + Math.sin(a) * l * 0.5 + (r() - 0.5) * 8, x0 + Math.cos(a) * l, y0 + Math.sin(a) * l); x.stroke();
    }
    x.globalAlpha = 1;
    return c;
  }
  let playMesh, playMats = [], wallMat, neonMats = [], postMat, rubberMats = [], cabinetMat, plasticMats = [];
  let bumperMeshes = [], slingMeshes = [], flipperMeshes = [], targetMeshes = [], holeMeshes = [], lamps = {}, lampDefs = [];
  let coverMats = [], snowDecor = null, kicker = null, kickAnim = 0;
  let ballMeshes = [], plunger, rogueMesh, gateMesh, sparks, envCur = null, backTex;
  const time = { value: 0 };
  const moverMeshes = new Map();
  let shake = 0, camMode = 'title', camT = 0, tourFrom = null;
  const camTarget = new THREE.Vector3(0.8, 0, -21);
  let fitDist = 70, fitTarget = new THREE.Vector3();
  const popups = [];
  let popLayer = null;

  const tp = (x, y, h) => new THREE.Vector3(x, h || 0, -y);

  // --- Geometry helpers ------------------------------------------------------
  function mergeGeos(list) {
    const pos = [], nor = [], uv = [];
    for (const g0 of list) {
      const g = g0.index ? g0.toNonIndexed() : g0;
      const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv ? g.attributes.uv.array : null;
      for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
      if (u) for (let i = 0; i < u.length; i++) uv.push(u[i]); else for (let i = 0; i < p.length / 3; i++) uv.push(0, 0);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return out;
  }
  function boxBetween(a, b, w, h, y0) {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    const g = new THREE.BoxGeometry(len, h, w);
    g.rotateY(Math.atan2(dy, dx));
    g.translate((a[0] + b[0]) / 2, (y0 || 0) + h / 2, -(a[1] + b[1]) / 2);
    return g;
  }
  function railGeo(pts, w, h, y0) {
    const list = [];
    for (let i = 0; i < pts.length - 1; i++) list.push(boxBetween(pts[i], pts[i + 1], w, h, y0));
    for (const p of pts) { const c = new THREE.CylinderGeometry(w / 2, w / 2, h, 12); c.translate(p[0], (y0 || 0) + h / 2, -p[1]); list.push(c); }
    return mergeGeos(list);
  }
  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  // Flat-top extruded capsule (flipper body), pointing along +x, extruded upward.
  function capsuleGeo(len, r1, r2, h, bevel) {
    const pts = [];
    for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; pts.push([Math.cos(a) * r1, Math.sin(a) * r1]); pts.push([len + Math.cos(a) * r2, Math.sin(a) * r2]); }
    const hp = hull(pts);
    const sh = new THREE.Shape();
    hp.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
    const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: !!bevel, bevelThickness: bevel || 0, bevelSize: bevel || 0, bevelSegments: 2, curveSegments: 4 });
    g.rotateX(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }

  function canvasTex(c) { const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; return t; }
  function glowTexture(kind) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    if (kind === 'arrow') {
      x.translate(64, 64);
      const g = x.createLinearGradient(0, 60, 0, -60);
      g.addColorStop(0, 'rgba(255,255,255,0.15)'); g.addColorStop(1, 'rgba(255,255,255,1)');
      x.fillStyle = g;
      x.beginPath(); x.moveTo(0, -60); x.lineTo(40, -10); x.lineTo(16, -10); x.lineTo(16, 58); x.lineTo(-16, 58); x.lineTo(-16, -10); x.lineTo(-40, -10); x.closePath(); x.fill();
    } else {
      const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,0.85)'); g.addColorStop(0.62, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    }
    return new THREE.CanvasTexture(c);
  }

  // --- Playfield artwork -------------------------------------------------------
  const B = { minX: -9.4, maxX: 11.0, minY: -2, maxY: 43.2 };
  const CW = 1024, CH = Math.round(1024 * (B.maxY - B.minY) / (B.maxX - B.minX));
  const PX = (x) => (x - B.minX) / (B.maxX - B.minX) * CW;
  const PY = (y) => CH - (y - B.minY) / (B.maxY - B.minY) * CH;
  const PS = CW / (B.maxX - B.minX);

  function drawPlayfield(theme) {
    const c = document.createElement('canvas'); c.width = CW; c.height = CH;
    const x = c.getContext('2d');
    const rnd = (() => { let s = 99 + theme.art.length * 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
    const art = theme.art;
    const pal = art === 'city' ? { bg0: '#1b0a3c', bg1: '#070a26', a: '#ff2fa0', b: '#22e6ff', c: '#ffc23a', text: '#ffe9ff' }
      : art === 'volcano' ? { bg0: '#2a0a04', bg1: '#0c0504', a: '#ff5a10', b: '#ffb030', c: '#ff2a10', text: '#ffe8d0' }
        : { bg0: '#1a3a66', bg1: '#0b1a33', a: '#5ae0ff', b: '#c8a0ff', c: '#ffffff', text: '#f2fbff' };
    const g = x.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, pal.bg1); g.addColorStop(0.45, pal.bg0); g.addColorStop(1, pal.bg1);
    x.fillStyle = g; x.fillRect(0, 0, CW, CH);

    const glowLine = (pts, col, w, blur) => {
      x.save(); x.strokeStyle = col; x.lineWidth = w; x.shadowColor = col; x.shadowBlur = blur || 12; x.lineJoin = 'round'; x.lineCap = 'round';
      x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(PX(p[0]), PY(p[1])) : x.moveTo(PX(p[0]), PY(p[1]))); x.stroke(); x.restore();
    };
    const ring = (cx, cy, r, col, w, blur) => { x.save(); x.strokeStyle = col; x.lineWidth = w; x.shadowColor = col; x.shadowBlur = blur || 10; x.beginPath(); x.arc(PX(cx), PY(cy), r * PS, 0, Math.PI * 2); x.stroke(); x.restore(); };
    const text = (s, cx, cy, size, col, rot, glow) => {
      x.save(); x.translate(PX(cx), PY(cy)); if (rot) x.rotate(rot);
      x.font = '900 ' + Math.round(size * PS) + 'px "Segoe UI", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.shadowColor = glow || col; x.shadowBlur = 14; x.fillStyle = col; x.fillText(s, 0, 0); x.restore();
    };

    if (art === 'city') {
      // Neon grid.
      x.globalAlpha = 0.18; x.strokeStyle = pal.a; x.lineWidth = 1;
      for (let i = 0; i < CW; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, CH); x.stroke(); }
      for (let i = 0; i < CH; i += 32) { x.beginPath(); x.moveTo(0, i); x.lineTo(CW, i); x.stroke(); }
      x.globalAlpha = 1;
      // Skyline silhouette with windows in the lower half.
      for (let i = 0; i < 26; i++) {
        const bw = 30 + rnd() * 60, bx = rnd() * CW, bh = 120 + rnd() * 420, by = PY(4);
        x.fillStyle = 'rgba(8,4,24,0.85)'; x.fillRect(bx, by - bh, bw, bh);
        for (let wy = by - bh + 8; wy < by - 6; wy += 12) for (let wx = bx + 5; wx < bx + bw - 6; wx += 10) {
          if (rnd() < 0.35) { x.fillStyle = rnd() < 0.7 ? 'rgba(255,190,80,0.55)' : 'rgba(80,230,255,0.6)'; x.fillRect(wx, wy, 5, 6); }
        }
      }
      // Circuit traces.
      for (let i = 0; i < 70; i++) {
        let px = rnd() * 20 - 9.4, py = rnd() * 44;
        const pts = [[px, py]];
        for (let k = 0; k < 4; k++) { if (rnd() < 0.5) px += (rnd() - 0.5) * 6; else py += (rnd() - 0.5) * 6; pts.push([px, py]); }
        glowLine(pts, rnd() < 0.5 ? 'rgba(34,230,255,0.45)' : 'rgba(255,47,160,0.45)', 2, 8);
        x.fillStyle = pal.b; x.beginPath(); x.arc(PX(px), PY(py), 3, 0, 7); x.fill();
      }
      // The big "roulette" disc around the bumpers (as in the reference art).
      const cx = 0, cy = 29.4;
      for (let k = 0; k < 6; k++) ring(cx, cy, 6.6 - k * 0.55, k % 2 ? pal.c : '#ff7a20', k % 2 ? 6 : 3, 18);
      x.save(); x.translate(PX(cx), PY(cy));
      for (let k = 0; k < 48; k++) {
        x.rotate(Math.PI * 2 / 48);
        x.fillStyle = k % 2 ? 'rgba(255,200,60,0.9)' : 'rgba(255,90,20,0.8)';
        x.fillRect(-6, -6.4 * PS, 12, 0.9 * PS);
      }
      x.restore();
    } else if (art === 'volcano') {
      // Basalt grain.
      for (let i = 0; i < 9000; i++) { x.fillStyle = 'rgba(' + (40 + rnd() * 40 | 0) + ',' + (20 + rnd() * 20 | 0) + ',' + (14 + rnd() * 10 | 0) + ',0.35)'; x.fillRect(rnd() * CW, rnd() * CH, 3 + rnd() * 6, 3 + rnd() * 6); }
      // Lava cracks.
      for (let i = 0; i < 40; i++) {
        let px = rnd() * 20 - 9.4, py = rnd() * 44, a = rnd() * 6.28;
        const pts = [[px, py]];
        for (let k = 0; k < 10; k++) { a += (rnd() - 0.5) * 1.2; px += Math.cos(a) * 1.2; py += Math.sin(a) * 1.2; pts.push([px, py]); }
        glowLine(pts, 'rgba(255,110,20,0.85)', 2 + rnd() * 4, 20);
        glowLine(pts, 'rgba(255,230,120,0.9)', 1, 4);
      }
      // Volcano emblem behind the bumpers.
      x.save();
      x.beginPath(); x.moveTo(PX(-7), PY(24)); x.lineTo(PX(-1.6), PY(34)); x.lineTo(PX(1.6), PY(34)); x.lineTo(PX(7), PY(24)); x.closePath();
      const vg = x.createLinearGradient(0, PY(34), 0, PY(24)); vg.addColorStop(0, '#4a1a0a'); vg.addColorStop(1, '#170806');
      x.fillStyle = vg; x.fill(); x.restore();
      glowLine([[-1.6, 34], [0, 33.2], [1.6, 34]], '#ffb030', 6, 20);
      for (let k = 0; k < 5; k++) glowLine([[(k - 2) * 0.7, 34], [(k - 2) * 1.6 + (rnd() - 0.5), 28 - rnd() * 3]], 'rgba(255,90,20,0.9)', 5, 20);
      for (let k = 0; k < 5; k++) ring(0, 29.4, 6.6 - k * 0.6, k % 2 ? '#ff5a10' : '#ffb030', 2, 14);
      // Flames at the bottom.
      for (let i = 0; i < 40; i++) { const fx = rnd() * CW, fh = 60 + rnd() * 160; const fg = x.createLinearGradient(0, CH, 0, CH - fh); fg.addColorStop(0, 'rgba(255,120,20,0.7)'); fg.addColorStop(1, 'rgba(255,40,0,0)'); x.fillStyle = fg; x.beginPath(); x.moveTo(fx - 20, CH); x.quadraticCurveTo(fx, CH - fh * 1.2, fx + 20, CH); x.fill(); }
    } else {
      // Frost noise and snowflakes.
      for (let i = 0; i < 5000; i++) { x.fillStyle = 'rgba(255,255,255,' + (rnd() * 0.08) + ')'; x.beginPath(); x.arc(rnd() * CW, rnd() * CH, 1 + rnd() * 5, 0, 7); x.fill(); }
      // Mountains silhouette.
      x.beginPath(); x.moveTo(0, PY(6));
      for (let i = 0; i <= 20; i++) x.lineTo(i / 20 * CW, PY(9 + (i % 2 ? 5 + rnd() * 4 : rnd() * 2)));
      x.lineTo(CW, PY(6)); x.closePath();
      const mg = x.createLinearGradient(0, PY(18), 0, PY(6)); mg.addColorStop(0, '#e8f4ff'); mg.addColorStop(0.3, '#5d86b8'); mg.addColorStop(1, '#1a3358');
      x.fillStyle = mg; x.globalAlpha = 0.55; x.fill(); x.globalAlpha = 1;
      const flake = (cx, cy, r, col) => {
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3, ex = cx + Math.cos(a) * r, ey = cy + Math.sin(a) * r;
          glowLine([[cx, cy], [ex, ey]], col, 2, 8);
          const bx = cx + Math.cos(a) * r * 0.6, by = cy + Math.sin(a) * r * 0.6;
          glowLine([[bx + Math.cos(a + 0.7) * r * 0.25, by + Math.sin(a + 0.7) * r * 0.25], [bx, by], [bx + Math.cos(a - 0.7) * r * 0.25, by + Math.sin(a - 0.7) * r * 0.25]], col, 2, 8);
        }
      };
      for (let i = 0; i < 26; i++) flake(rnd() * 19 - 9, rnd() * 42, 0.4 + rnd() * 1.2, 'rgba(200,240,255,0.5)');
      flake(0, 29.4, 6.2, 'rgba(120,220,255,0.75)');
      for (let k = 0; k < 4; k++) ring(0, 29.4, 6.6 - k * 0.7, k % 2 ? '#c8a0ff' : '#5ae0ff', 2, 14);
    }

    // Shared decorations: lane outlines, labels and lamp sockets.
    glowLine([[-7.95, 14.2], [-7.95, 11.6], [-4.95, 5.75]], pal.b, 3, 10);
    glowLine([[7.95, 14.2], [7.95, 11.6], [4.95, 5.75]], pal.b, 3, 10);
    glowLine([[-7.4, 22.6], [-7.4, 31.5]], pal.a, 3, 10);
    glowLine([[7.4, 22.6], [7.4, 31.5]], pal.a, 3, 10);
    // Center lane fan.
    for (let k = -3; k <= 3; k++) glowLine([[0, 3.5], [k * 1.6, 14]], 'rgba(255,255,255,0.08)', 2, 0);
    text('TILT HAPPENS', 0, -0.8, 0.95, pal.text, 0, pal.a);
    text(theme.name, 0, 19.0, 0.62, pal.text, 0, pal.b);
    text('O  P  P  D', 0, 23.6, 0.55, pal.c, 0, pal.a);
    text('LOCK', -5.3, 33.3, 0.5, pal.text, 0, pal.a);
    text('MYSTERY', 5.5, 18.4, 0.45, pal.text, 0, pal.b);
    text('ORBIT', -8.4, 24.2, 0.42, pal.text, -Math.PI / 2, pal.a);
    text('ORBIT', 8.4, 24.2, 0.42, pal.text, Math.PI / 2, pal.a);
    text('SHOOT', 10.2, 14, 0.42, pal.text, -Math.PI / 2, pal.b);
    // Wear: the ball rolls most above the flippers and in the inlanes, fading the art there.
    for (const [wx, wy, wr] of [[-2.6, 6.2, 3.6], [2.6, 6.2, 3.6], [0, 4.2, 2.8], [-6.4, 9.5, 1.8], [6.4, 9.5, 1.8], [0, 27, 5.5]]) {
      const wg = x.createRadialGradient(PX(wx), PY(wy), 0, PX(wx), PY(wy), wr * PS);
      wg.addColorStop(0, 'rgba(200,190,210,0.12)'); wg.addColorStop(1, 'rgba(200,190,210,0)');
      x.fillStyle = wg; x.fillRect(PX(wx - wr), PY(wy + wr), wr * 2 * PS, wr * 2 * PS);
    }
    // Lamp sockets and their labels.
    for (const d of lampDefs) {
      x.save(); x.translate(PX(d.x), PY(d.y)); x.rotate(-(d.rot || 0));
      // Colored plastic insert: tinted even when off, with a bevel highlight like a real lamp insert.
      const s = d.size * PS * 0.5;
      const lc = new THREE.Color(d.color || theme.lamp);
      const css = (k, a) => 'rgba(' + (lc.r * 255 * k | 0) + ',' + (lc.g * 255 * k | 0) + ',' + (lc.b * 255 * k | 0) + ',' + a + ')';
      const ig = x.createRadialGradient(-s * 0.18, -s * 0.22, s * 0.05, 0, 0, s * 0.75);
      ig.addColorStop(0, css(0.95, 1)); ig.addColorStop(0.55, css(0.5, 1)); ig.addColorStop(1, css(0.22, 1));
      x.fillStyle = ig; x.strokeStyle = 'rgba(0,0,0,0.75)'; x.lineWidth = 3;
      if (d.kind === 'arrow') { x.beginPath(); x.moveTo(0, -s); x.lineTo(s * 0.62, -s * 0.15); x.lineTo(s * 0.25, -s * 0.15); x.lineTo(s * 0.25, s * 0.9); x.lineTo(-s * 0.25, s * 0.9); x.lineTo(-s * 0.25, -s * 0.15); x.lineTo(-s * 0.62, -s * 0.15); x.closePath(); }
      else { x.beginPath(); x.arc(0, 0, s * 0.62, 0, 7); }
      x.fill(); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,0.55)'; x.lineWidth = 1.5;
      x.beginPath(); x.arc(0, 0, s * 0.5, Math.PI * 1.05, Math.PI * 1.55); x.stroke();
      x.restore();
      const lab = Array.isArray(d.label) ? d.label[V.level] : d.label;
      if (lab) text(lab, d.x + (d.ldx || 0), d.y + (d.ldy || 0), d.lsize || 0.42, pal.text, d.lrot || 0, pal.a);
    }
    // Saucer rims.
    for (const h of L.holes) { ring(h.x, h.y, h.r + 0.25, pal.c, 5, 16); }
    return c;
  }

  // --- Scene construction -----------------------------------------------------
  V.init = function (canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    THREE.ColorManagement.legacyMode = false;
    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x000000, 0.001);
    camera = new THREE.PerspectiveCamera(42, 1, 0.5, 9000);
    TH.post.init(renderer);

    hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 0.6);
    scene.add(hemi);
    key = new THREE.DirectionalLight(0xffffff, 2);
    key.position.set(14, 80, 22);
    key.target.position.set(0.8, 0, -21);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera; sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 20; sc.far = 200;
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    scene.add(key, key.target);
    fillA = new THREE.PointLight(0xff00ff, 40, 46, 1.6); fillA.position.set(-16, 10, -14);
    fillB = new THREE.PointLight(0x00ffff, 40, 46, 1.6); fillB.position.set(18, 10, -30);
    // Flash lights (bumpers, explosions) and lamp lights (lit inserts near the balls color the chrome ball and the playfield).
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffffff, 0, 30, 2); flashLights.push(l); scene.add(l); }
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffffff, 0, 7, 2); lampLights.push(l); scene.add(l); }
    scene.add(fillA, fillB);
    // Lights also light the reflection pass (layer 1).
    for (const l of [hemi, key, fillA, fillB].concat(flashLights, lampLights)) { l.layers.enable(1); l.layers.enable(3); }
    renderer.shadowMap.autoUpdate = false;
    reflCam = new THREE.PerspectiveCamera();

    table = new THREE.Group();
    table.rotation.x = TILT;
    scene.add(table);

    popLayer = document.getElementById('popups');
  };

  V.addLamp = function (d) { lampDefs.push(d); };

  V.buildTable = function (layout) {
    L = layout;
    // Playfield with real holes for the saucers.
    const outer = L.rails[0].pts;
    const sh = new THREE.Shape();
    outer.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
    sh.closePath();
    for (const h of L.holes) { const hp = new THREE.Path(); hp.absarc(h.x, h.y, h.r, 0, Math.PI * 2, true); sh.holes.push(hp); }
    const pg = new THREE.ShapeGeometry(sh, 24);
    const uv = pg.attributes.uv, pp = pg.attributes.position;
    for (let i = 0; i < pp.count; i++) uv.setXY(i, (pp.getX(i) - B.minX) / (B.maxX - B.minX), (pp.getY(i) - B.minY) / (B.maxY - B.minY));
    pg.rotateX(-Math.PI / 2);
    // Clearcoat with fine scratches and swirl marks (visible only where it catches the light).
    const pfScratch = new THREE.CanvasTexture(scratchCanvas(1024, 2048, 2600, 'rgb(20,20,20)', 'rgb(150,150,150)', 11));
    playMesh = new THREE.Mesh(pg, new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.55, clearcoatRoughnessMap: pfScratch }));
    // Planar reflection: the mirrored render of the table objects is projected onto the playfield.
    reflU.tRefl.value = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); reflU.tRefl.value.needsUpdate = true;
    playMesh.material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, reflU);
      sh.vertexShader = 'uniform mat4 uReflMat;\nvarying vec4 vReflC;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvReflC = uReflMat * vec4(position, 1.0);');
      sh.fragmentShader = 'uniform sampler2D tRefl;\nuniform float uReflStr;\nvarying vec4 vReflC;\n' + sh.fragmentShader.replace('#include <output_fragment>', `
        if (uReflStr > 0.0) {
          vec2 ruv = vReflC.xy / vReflC.w;
          vec2 o = vec2(0.0018, 0.0026);
          vec3 refl = texture2D(tRefl, ruv).rgb * 0.36 + (texture2D(tRefl, ruv + vec2(o.x, 0.0)).rgb + texture2D(tRefl, ruv - vec2(o.x, 0.0)).rgb
            + texture2D(tRefl, ruv + vec2(0.0, o.y)).rgb + texture2D(tRefl, ruv - vec2(0.0, o.y)).rgb) * 0.16;
          outgoingLight += refl * uReflStr;
        }
        #include <output_fragment>`);
    };
    playMesh.receiveShadow = true;
    table.add(playMesh);

    // Cabinet: deck around the arch, body, side rails, lockdown bar, legs and backbox.
    cabinetMat = new THREE.MeshStandardMaterial({ color: 0x1a1430, roughness: 0.45, metalness: 0.6 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe6ff, roughness: 0.12, metalness: 1.0 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(23.4, 0.4, 49.6), cabinetMat);
    deck.position.set(0.8, -0.25, -20.6); deck.receiveShadow = true; deck.castShadow = true; table.add(deck);
    // Rounded rectangle in table coordinates (x, y), counter-clockwise.
    const roundRect = (path, x0, y0, x1, y1, r) => {
      path.moveTo(x0 + r, y0); path.lineTo(x1 - r, y0); path.quadraticCurveTo(x1, y0, x1, y0 + r);
      path.lineTo(x1, y1 - r); path.quadraticCurveTo(x1, y1, x1 - r, y1); path.lineTo(x0 + r, y1);
      path.quadraticCurveTo(x0, y1, x0, y1 - r); path.lineTo(x0, y0 + r); path.quadraticCurveTo(x0, y0, x0 + r, y0);
      return path;
    };
    // Cabinet body with rounded vertical edges.
    const bodyGeo = new THREE.ExtrudeGeometry(roundRect(new THREE.Shape(), -11.3, -4.6, 12.9, 45.8, 1.8), { depth: 6, bevelEnabled: true, bevelThickness: 0.3, bevelSize: 0.3, bevelSegments: 4, curveSegments: 10 });
    bodyGeo.rotateX(-Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, cabinetMat);
    body.position.y = -6.7; body.castShadow = true; table.add(body);
    // Side rails and lockdown bar as one seamless frame with rounded corners and bevelled edges.
    const frameShape = roundRect(new THREE.Shape(), -11.75, -5.3, 13.35, 45.8, 1.8);
    frameShape.holes.push(roundRect(new THREE.Path(), -10.5, -3.5, 12.1, 44.6, 0.7));
    const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 2.0, bevelEnabled: true, bevelThickness: 0.4, bevelSize: 0.4, bevelSegments: 6, curveSegments: 12 });
    frameGeo.rotateX(-Math.PI / 2);
    frameGeo.computeVertexNormals();
    const frame = new THREE.Mesh(frameGeo, chrome);
    frame.position.y = -0.4; frame.castShadow = true; frame.receiveShadow = true;
    table.add(frame);
    // Neon strip running along the top of the frame, around the lockdown bar.
    const P3 = (x, y) => new THREE.Vector3(x, 2.08, -y);
    const stripPath = new THREE.CurvePath();
    stripPath.add(new THREE.LineCurve3(P3(-11.12, 45.2), P3(-11.12, -3.2)));
    stripPath.add(new THREE.QuadraticBezierCurve3(P3(-11.12, -3.2), P3(-11.12, -4.4), P3(-9.9, -4.4)));
    stripPath.add(new THREE.LineCurve3(P3(-9.9, -4.4), P3(11.5, -4.4)));
    stripPath.add(new THREE.QuadraticBezierCurve3(P3(11.5, -4.4), P3(12.72, -4.4), P3(12.72, -3.2)));
    stripPath.add(new THREE.LineCurve3(P3(12.72, -3.2), P3(12.72, 45.2)));
    const strip = new THREE.Mesh(new THREE.TubeGeometry(stripPath, 200, 0.09, 8, false));
    neonMats.push({ mesh: strip, slot: 'neon1' }); table.add(strip);
    // Legs: each one is cut to reach the floor (world y = FLOOR) although the table is tilted.
    const FLOOR = -36.2, LEG_TOP = -6.5, feet = [];
    for (const [lx, lz] of [[-10, 3], [11.6, 3], [-10, -44], [11.6, -44]]) {
      const yBot = (FLOOR + lz * Math.sin(TILT)) / Math.cos(TILT);
      const len = LEG_TOP - yBot;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, len, 12), chrome);
      leg.position.set(lx, (LEG_TOP + yBot) / 2, lz); leg.castShadow = true; table.add(leg);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.6, 16), chrome);
      foot.position.set(lx, yBot + 0.3, lz); foot.castShadow = true; table.add(foot);
      feet.push([lx, yBot, lz]);
    }
    // Snow piled on the cabinet (shown only in the snow world): drifts around the feet, caps on the backbox and the lockdown bar.
    snowDecor = new THREE.Group();
    const snowDecorMat = new THREE.MeshStandardMaterial({ color: 0xc8d4e6, roughness: 0.95 });
    for (const [fx, fy, fz] of feet) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(2.4, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), snowDecorMat);
      m.scale.set(1.1, 0.42, 1.0); m.position.set(fx + 0.3, fy - 0.2, fz); m.receiveShadow = true;
      snowDecor.add(m);
    }
    const cap = (len, r, sz, x, y, z) => {
      const geo = new THREE.CapsuleGeometry(r, len, 6, 14); geo.rotateZ(Math.PI / 2);
      const m = new THREE.Mesh(geo, snowDecorMat); m.scale.set(1, 0.55, sz); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
      snowDecor.add(m);
    };
    cap(22.6, 0.75, 2.6, 0.8, 14.05, -47.5);
    cap(22.0, 0.4, 1.7, 0.8, 2.12, 4.45);
    for (const sx of [-11.12, 12.72]) { const geo = new THREE.CapsuleGeometry(0.32, 44, 4, 10); geo.rotateX(Math.PI / 2); const m = new THREE.Mesh(geo, snowDecorMat); m.scale.set(1.6, 0.5, 1); m.position.set(sx, 2.12, -20.5); snowDecor.add(m); }
    snowDecor.visible = false;
    table.add(snowDecor);
    // Backbox with the dot-matrix display (drawn by main.js into V.dmdCanvas).
    const bb = new THREE.Mesh(new THREE.BoxGeometry(24.2, 15, 4), cabinetMat);
    bb.position.set(0.8, 6.5, -47.5); bb.castShadow = true; table.add(bb);
    // The display sits recessed behind a raised, bevelled frame and a sheet of glass.
    const DW = 22.2, DH = 10.8, DY = 7.6, FACE = -45.5;
    const rrect = (path, w, h, r) => {
      const x0 = -w / 2, y0 = -h / 2, x1 = w / 2, y1 = h / 2;
      path.moveTo(x0 + r, y0); path.lineTo(x1 - r, y0); path.quadraticCurveTo(x1, y0, x1, y0 + r); path.lineTo(x1, y1 - r); path.quadraticCurveTo(x1, y1, x1 - r, y1);
      path.lineTo(x0 + r, y1); path.quadraticCurveTo(x0, y1, x0, y1 - r); path.lineTo(x0, y0 + r); path.quadraticCurveTo(x0, y0, x0 + r, y0);
      return path;
    };
    const dmdShape = rrect(new THREE.Shape(), DW + 1.3, DH + 1.3, 0.6);
    dmdShape.holes.push(rrect(new THREE.Path(), DW, DH, 0.25));
    const dmdFrame = new THREE.Mesh(new THREE.ExtrudeGeometry(dmdShape, { depth: 0.45, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 4, curveSegments: 8 }),
      new THREE.MeshStandardMaterial({ color: 0x17181f, roughness: 0.35, metalness: 0.85 }));
    dmdFrame.position.set(0.8, DY, FACE); dmdFrame.castShadow = true; table.add(dmdFrame);
    V.dmdCanvas = document.createElement('canvas');
    V.dmdCanvas.width = 1024; V.dmdCanvas.height = 512;
    backTex = new THREE.CanvasTexture(V.dmdCanvas);
    backTex.encoding = THREE.sRGBEncoding; backTex.anisotropy = 8;
    const dmdPlane = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshBasicMaterial({ map: backTex, color: new THREE.Color(2.0, 2.0, 2.0) }));
    dmdPlane.position.set(0.8, DY, FACE + 0.03); table.add(dmdPlane);
    // Inner shadow cast by the frame onto the recessed display.
    const shC = document.createElement('canvas'); shC.width = 256; shC.height = 128;
    {
      const x = shC.getContext('2d');
      const edge = (g) => { x.fillStyle = g; x.fillRect(0, 0, 256, 128); };
      let g = x.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(0.16, 'rgba(0,0,0,0)'); g.addColorStop(0.9, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)'); edge(g);
      g = x.createLinearGradient(0, 0, 256, 0); g.addColorStop(0, 'rgba(0,0,0,0.6)'); g.addColorStop(0.06, 'rgba(0,0,0,0)'); g.addColorStop(0.94, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.6)'); edge(g);
    }
    const shTex = new THREE.CanvasTexture(shC);
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false }));
    inner.position.set(0.8, DY, FACE + 0.08); table.add(inner);
    // Glass: faint tint, sharp reflections of the surroundings and a soft diagonal sheen.
    const glassPane = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshStandardMaterial({ color: 0x0a0c12, transparent: true, opacity: 0.22, roughness: 0.08, metalness: 0.2, envMapIntensity: 0.22, depthWrite: false }));
    glassPane.position.set(0.8, DY, FACE + 0.4); glassPane.renderOrder = 4; table.add(glassPane);
    const shine = document.createElement('canvas'); shine.width = 256; shine.height = 128;
    {
      const x = shine.getContext('2d');
      const g = x.createLinearGradient(0, 0, 256, 128);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.3, 'rgba(255,255,255,0.0)'); g.addColorStop(0.36, 'rgba(255,255,255,0.55)'); g.addColorStop(0.44, 'rgba(255,255,255,0.08)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.3)'); g.addColorStop(0.55, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 256, 128);
      const v = x.createLinearGradient(0, 0, 0, 128); v.addColorStop(0, 'rgba(255,255,255,0.18)'); v.addColorStop(0.25, 'rgba(255,255,255,0)'); x.fillStyle = v; x.fillRect(0, 0, 256, 128);
    }
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shine), color: new THREE.Color(0.13, 0.14, 0.17), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    sheen.position.set(0.8, DY, FACE + 0.41); sheen.renderOrder = 5; table.add(sheen);
    const bbStrip = new THREE.Mesh(new THREE.BoxGeometry(24.4, 0.25, 0.25));
    bbStrip.position.set(0.8, 13.9, -45.4); neonMats.push({ mesh: bbStrip, slot: 'neon2' }); table.add(bbStrip);
    const bbStrip2 = bbStrip.clone(); bbStrip2.position.y = 1.4; neonMats.push({ mesh: bbStrip2, slot: 'neon1' }); table.add(bbStrip2);

    // Rails: dark metal walls with a neon edge on top.
    const railScratch = new THREE.CanvasTexture(scratchCanvas(256, 256, 260, 'rgb(60,60,60)', 'rgb(170,170,170)', 23));
    railScratch.wrapS = railScratch.wrapT = THREE.RepeatWrapping;
    wallMat = new THREE.MeshStandardMaterial({ color: 0xb4b8cc, roughness: 0.6, roughnessMap: railScratch, metalness: 0.95 });
    postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2, emissive: 0xffffff, emissiveIntensity: 0.3 });
    for (const r of L.rails) {
      const isPost = r.kind === 'post';
      const m = new THREE.Mesh(railGeo(r.pts, r.w, r.h, 0), isPost ? postMat : wallMat);
      m.castShadow = true; m.receiveShadow = true;
      table.add(m);
      const top = new THREE.Mesh(railGeo(r.pts, r.kind === 'outer' ? 0.14 : 0.1, 0.08, r.h));
      neonMats.push({ mesh: top, slot: r.kind === 'outer' ? 'neon1' : r.kind === 'guide' ? 'neon2' : 'neon3' });
      table.add(top);
    }
    // Plunger lane gate.
    gateMesh = new THREE.Mesh(railGeo([L.gate.a, L.gate.b], 0.08, 0.7, 0.35), chrome);
    table.add(gateMesh);

    // Slingshots: plastic body plus a rubber band on the kicking face.
    for (const s of L.slings) {
      const shp = new THREE.Shape();
      s.pts.forEach((p, i) => i ? shp.lineTo(p[0], p[1]) : shp.moveTo(p[0], p[1]));
      const g = new THREE.ExtrudeGeometry(shp, { depth: 1.0, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.3, emissive: 0xffffff, emissiveIntensity: 0.5, transparent: true, opacity: 0.92 });
      plasticMats.push(mat);
      const body2 = new THREE.Mesh(g, mat); body2.castShadow = true; table.add(body2);
      const band = new THREE.Mesh(railGeo([s.pts[2], s.pts[0]], 0.3, 0.7, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      table.add(band);
      slingMeshes.push({ s, band, body: body2, mat });
    }

    // Pop bumpers.
    for (const b of L.bumpers) {
      const grp = new THREE.Group();
      grp.position.copy(tp(b.x, b.y));
      const base = new THREE.Mesh(new THREE.CylinderGeometry(b.r, b.r + 0.1, 0.5, 32), chrome); base.position.y = 0.25; grp.add(base);
      const bodyMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.2, metalness: 0.4, emissive: 0xffffff, emissiveIntensity: 1 });
      const bod = new THREE.Mesh(new THREE.CylinderGeometry(b.r * 0.82, b.r * 0.82, 1.1, 32), bodyMat); bod.position.y = 0.95; grp.add(bod);
      const capMat = new THREE.MeshPhysicalMaterial({ color: 0x6a7088, roughness: 0.1, metalness: 0, transmission: 0, emissive: 0xffffff, emissiveIntensity: 0.4, clearcoat: 1 });
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(b.r * 1.08, b.r * 1.0, 0.32, 32), capMat); cap.position.y = 1.62; grp.add(cap);
      const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(b.r * 0.95, 0.09, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      ringMesh.rotation.x = Math.PI / 2; ringMesh.position.y = 0.55; grp.add(ringMesh);
      grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
      table.add(grp);
      bumperMeshes.push({ b, grp, bodyMat, capMat, ringMesh, flash: 0 });
    }

    // Flippers.
    for (const f of L.flippers) flipperMeshes.push(makeFlipper(f, chrome));

    // Drop targets with letters.
    for (const t of L.targets) {
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, 128, 128);
      x.fillStyle = '#101018'; x.font = '900 96px "Segoe UI", Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t.ch, 64, 70);
      const tex = canvasTex(c);
      const front = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.4 });
      const side = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 0.3 });
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.15, 0.3), [side, side, side, side, side, front]);
      // BoxGeometry face 4 is +Z (toward the player once rotated), face 5 is -Z: put the letter on +Z.
      m.material = [side, side, side, side, front, side];
      m.rotation.y = t.angle;
      m.position.copy(tp(t.x, t.y, 0.575));
      m.castShadow = true;
      table.add(m);
      targetMeshes.push({ t, m, side, front });
    }

    // Saucers: a cup under the playfield hole and a glowing rim.
    for (const h of L.holes) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(h.r, h.r * 0.8, 1.6, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.6, metalness: 0.8, side: THREE.BackSide }));
      cup.position.copy(tp(h.x, h.y, -0.8)); table.add(cup);
      const bottom = new THREE.Mesh(new THREE.CircleGeometry(h.r, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      bottom.rotation.x = -Math.PI / 2; bottom.position.copy(tp(h.x, h.y, -1.55)); table.add(bottom);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(h.r + 0.05, 0.08, 8, 40), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      rim.rotation.x = Math.PI / 2; rim.position.copy(tp(h.x, h.y, 0.03)); table.add(rim);
      holeMeshes.push({ h, bottom, rim, glow: 0 });
    }

    buildExtras(chrome);

    // Lamps (inserts): additive glows above the art.
    const texC = glowTexture('circle');
    insertU.uTime = time;
    // Inserts: circle (soft bulb), arrow (three chevrons that chase when animated) and fill (the MULTIBALL lamp fills up).
    const insertMat = (type) => new THREE.ShaderMaterial({
      uniforms: { uTime: time, uColor: { value: new THREE.Color() }, uI: { value: 0 }, uType: { value: type }, uAnim: { value: 0 }, uFill: { value: 0 }, uSeed: { value: Math.random() * 10 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime, uI, uType, uAnim, uFill, uSeed; uniform vec3 uColor; varying vec2 vUv;
        void main(){
          vec2 p = vUv - 0.5;
          float r = length(p);
          float halo = smoothstep(0.5, 0.0, r) * 0.35;
          float v;
          if (uType < 0.5) {
            v = smoothstep(0.32, 0.22, r) * (0.75 + 0.25 * smoothstep(0.25, 0.0, r)) + halo;
          } else if (uType < 1.5) {
            v = halo * 0.6;
            for (int i = 0; i < 3; i++) {
              float fi = float(i);
              float cy = -0.22 + fi * 0.2;
              float d = abs(p.y - cy + abs(p.x) * 0.9);
              float ch = smoothstep(0.06, 0.035, d) * smoothstep(0.34, 0.3, abs(p.x));
              float lit = uAnim > 0.5 ? (0.12 + 0.88 * step(fract(uTime * 1.8 - fi / 3.0), 0.4)) : 1.0;
              v += ch * lit;
            }
          } else {
            float disc = smoothstep(0.32, 0.29, r);
            float wave = uAnim > 0.5 ? 0.025 * sin(p.x * 30.0 + uTime * 6.0) : 0.0;
            float level = uAnim > 0.5 ? fract(uTime * 0.6) : uFill;
            float filled = step(vUv.y - 0.18, level * 0.64 + wave);
            v = disc * (0.18 + 0.82 * filled) + halo * (0.4 + 0.6 * level);
            v += smoothstep(0.32, 0.3, r) * smoothstep(0.27, 0.3, r) * 0.6;
          }
          gl_FragColor = vec4(uColor * v * uI, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (const d of lampDefs) {
      const im = insertMat(d.id === 'multi' ? 2 : d.kind === 'arrow' ? 1 : 0);
      insertMats.push(im);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(d.size, d.size), im);
      m.rotation.x = -Math.PI / 2; m.rotation.z = d.rot || 0;
      m.position.copy(tp(d.x, d.y, 0.02));
      m.renderOrder = 2;
      table.add(m);
      lamps[d.id] = { d, m, v: 0, color: new THREE.Color(d.color || 0xffffff), mat: im };
    }

    // Plunger.
    plunger = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 4, 12), chrome); rod.rotation.x = Math.PI / 2; rod.position.z = 2; plunger.add(rod);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.5, 16), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 })); tip.rotation.x = Math.PI / 2; tip.position.z = 0.25; plunger.add(tip);
    const spring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.05, 6, 16), chrome);
    plunger.add(spring);
    plunger.position.y = 0.5;
    table.add(plunger);

    // Kickback kicker at the bottom of the left outlane: a rubber-faced block that pops up.
    kicker = new THREE.Group();
    const kb = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 0.7), chrome); kb.position.y = 0.35; kicker.add(kb);
    const kr = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.5, 0.2), new THREE.MeshStandardMaterial({ color: 0xcc2020, roughness: 0.6, emissive: 0x400000 })); kr.position.set(0, 0.35, -0.42); kicker.add(kr);
    kicker.position.copy(tp(-8.68, 1.6)); kicker.traverse(o => { if (o.isMesh) o.castShadow = true; });
    table.add(kicker);

    // Balls (pool).
    ballMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.95, roughness: 0.07, envMapIntensity: 1.6, emissive: 0x101218 });
    // A small cube camera at the ball renders the table and the world around it into the ball's reflection.
    cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
    cubeCam = new THREE.CubeCamera(0.56, 1500, cubeRT);
    cubeCam.children.forEach(c => c.layers.set(3));
    scene.add(cubeCam);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 20), ballMat);
      m.castShadow = true; m.visible = false;
      const aura = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map: texC, color: new THREE.Color(3, 0.3, 0.1), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      aura.rotation.x = -Math.PI / 2; aura.visible = false;
      table.add(m, aura);
      ballMeshes.push({ m, aura });
    }

    // Rogue flipper (penalty).
    rogueMesh = makeFlipper({ len: 2.6, r1: 0.45, r2: 0.25 }, chrome, true);
    rogueMesh.grp.visible = false;

    // Sparks.
    const NS = 1600;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 3), 3));
    sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(NS * 3), 3));
    sg.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(NS), 1));
    const smat = new THREE.ShaderMaterial({
      vertexShader: `attribute float aSize; attribute vec3 color; varying vec3 vC;
        void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * 300.0 / max(1.0, -mv.z); }`,
      fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vC * a, a); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    sparks = { pts: new THREE.Points(sg, smat), list: [], n: NS, geo: sg };
    for (let i = 0; i < NS; i++) sparks.list.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, r: 0, g: 0, b: 0, s: 0 });
    sparks.pts.frustumCulled = false;
    table.add(sparks.pts);

    // Glass over the playfield, with per-world weather on it (rain drops, ash, frost) and a soft sheen.
    glassU.uTime = time;
    const glassMat = new THREE.ShaderMaterial({
      uniforms: glassU,
      vertexShader: 'varying vec2 vUv; varying vec3 vWP; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: `uniform float uTime, uMode, uAsh, uFrost; uniform vec2 uSize; varying vec2 vUv; varying vec3 vWP;
        float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          vec2 p = vUv * uSize;
          vec3 V = normalize(cameraPosition - vWP);
          float fres = pow(1.0 - clamp(abs(V.y), 0.0, 1.0), 4.0);
          float bandC = (p.x * 0.6 + p.y * 0.3 + cameraPosition.x * 0.2 + cameraPosition.z * 0.1) * 0.07;
          float band = smoothstep(0.1, 0.0, abs(fract(bandC) - 0.5) - 0.36) + 0.5 * smoothstep(0.05, 0.0, abs(fract(bandC + 0.23) - 0.5) - 0.44);
          vec4 c = vec4(vec3(0.85, 0.9, 1.0), 0.018 + 0.035 * band + 0.12 * fres);
          // Dust specks and a few greasy fingerprints near the front edge, visible mostly in the sheen.
          float lit = 0.35 + band + fres * 2.0;
          vec2 dg = floor(p * 14.0);
          c.a += step(0.9965, hs(dg)) * smoothstep(0.35, 0.1, length(fract(p * 14.0) - 0.5)) * 0.22;
          for (int i = 0; i < 4; i++) {
            float fi = float(i);
            vec2 fc = vec2(3.0 + fi * 5.6 + hs(vec2(fi, 2.0)) * 2.0, 2.2 + hs(vec2(fi, 5.0)) * 4.0);
            vec2 q = (p - fc) * mat2(0.9, 0.3, -0.3, 0.9) * vec2(1.0, 0.78);
            float fr = length(q);
            float ridges = 0.5 + 0.5 * sin(fr * 42.0 + sin(atan(q.y, q.x) * 3.0) * 1.5);
            c.a += smoothstep(0.75, 0.3, fr) * ridges * 0.018 * lit;
          }
          if (uMode < 0.5) {
            // Rain drops sliding slowly down the glass.
            vec2 g = p / vec2(1.3, 1.6); vec2 id = floor(g); vec2 f = fract(g);
            float r = hs(id);
            float slide = fract(uTime * (0.02 + 0.05 * hs(id + 9.0)) + r * 7.0);
            vec2 c0 = vec2(0.25 + 0.5 * hs(id + 1.3), 0.95 - slide * 0.9);
            float rad = 0.07 + 0.1 * hs(id + 4.0);
            float d = length((f - c0) * vec2(1.0, 0.85));
            float on = step(0.62, r);
            float drop = smoothstep(rad, rad * 0.55, d) * on;
            float rim = (smoothstep(rad, rad * 0.75, d) - smoothstep(rad * 0.75, rad * 0.45, d)) * on;
            float trail = smoothstep(0.04, 0.0, abs(f.x - c0.x)) * step(c0.y, f.y) * step(f.y, c0.y + 0.5) * on * 0.5;
            c.rgb = mix(c.rgb, vec3(0.75, 0.85, 1.0), drop);
            c.a = max(c.a, drop * 0.08 + rim * 0.18 + trail * 0.04);
          } else if (uMode < 1.5) {
            // Volcanic ash settling on the glass over time.
            vec2 g = floor(p * 3.0); vec2 f = fract(p * 3.0) - 0.5 - (vec2(hs(g + 2.0), hs(g + 5.0)) - 0.5) * 0.5;
            float speck = step(1.0 - uAsh * 0.22, hs(g)) * smoothstep(0.22, 0.08, length(f));
            float dust = smoothstep(0.55, 0.9, vns(p * 0.6)) * uAsh * 0.25;
            c = mix(c, vec4(0.06, 0.05, 0.045, 0.9), speck);
            c = mix(c, vec4(0.2, 0.17, 0.15, 0.25), dust);
          } else {
            // Frost creeping in from the edges of the glass.
            float e = min(min(vUv.x, 1.0 - vUv.x) * uSize.x, min(vUv.y, 1.0 - vUv.y) * uSize.y);
            float n = vns(p * 1.4) * 0.55 + vns(p * 4.5) * 0.3 + vns(p * 15.0) * 0.15;
            float lim = 1.0 + uFrost * 6.0;
            float fr = smoothstep(lim, lim - 1.8, e + (n - 0.5) * 4.0);
            float cryst = smoothstep(0.82, 1.0, vns(p * vec2(12.0, 3.0) + n * 3.0)) * fr;
            c.rgb = mix(c.rgb, vec3(0.88, 0.94, 1.0), fr);
            c.a = max(c.a, fr * 0.5 + cryst * 0.3);
          }
          gl_FragColor = c;
        }`,
      transparent: true, depthWrite: false,
    });
    glass = new THREE.Mesh(new THREE.PlaneGeometry(24.2, 50.6), glassMat);
    glass.rotation.x = -Math.PI / 2; glass.position.set(0.8, 2.25, -20.6); glass.renderOrder = 10;
    table.add(glass);

    // Layers: 1 = objects mirrored on the playfield, 2 = objects in the ambient-occlusion depth pass.
    const notMirrored = new Set([playMesh, glass, sparks.pts].concat(aoDecals));
    table.traverse(o => {
      if (!o.isMesh || notMirrored.has(o) || o.renderOrder === 2) return;
      const wp = new THREE.Vector3(); o.getWorldPosition(wp);
      const lp = table.worldToLocal(wp.clone());
      // Only what stands on the playfield (not the cabinet body, legs or backbox).
      if (lp.z < -45 || lp.z > 3.5) return;
      if (lp.y >= -0.1) o.layers.enable(1);
      if (lp.y >= -0.45) o.layers.enable(2);
    });
    playMesh.layers.enable(2);
    // Layer 3: what the ball reflects (the whole table except balls, sparks and the glass).
    const ballSet = new Set(ballMeshes.flatMap(b => [b.m, b.aura]));
    table.traverse(o => { if (o.isMesh && !ballSet.has(o) && o !== glass) o.layers.enable(3); });
  };

  function makeFlipper(f, chrome, rogue) {
    const grp = new THREE.Group();
    if (!makeFlipper.wear) {
      // Scuffs and grime on the flipper plastic.
      const c = scratchCanvas(256, 256, 160, '#ffffff', '#8a8a90', 31), x = c.getContext('2d');
      for (let i = 0; i < 30; i++) { x.fillStyle = 'rgba(90,80,70,' + (0.05 + Math.random() * 0.1) + ')'; x.beginPath(); x.arc(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 18, 0, 7); x.fill(); }
      makeFlipper.wear = new THREE.CanvasTexture(c); makeFlipper.wear.wrapS = makeFlipper.wear.wrapT = THREE.RepeatWrapping; makeFlipper.wear.repeat.set(0.35, 0.35);
      makeFlipper.wear.encoding = THREE.sRGBEncoding;
    }
    const bodyMat = new THREE.MeshPhysicalMaterial({ color: rogue ? 0x330000 : 0xdcdee6, map: rogue ? null : makeFlipper.wear, roughness: 0.38, metalness: 0.0, clearcoat: 0.7, clearcoatRoughness: 0.2, emissive: rogue ? 0xff1010 : 0x000000, emissiveIntensity: rogue ? 1.2 : 0 });
    const body = new THREE.Mesh(capsuleGeo(f.len, f.r1 - 0.06, f.r2 - 0.06, 0.75, 0.06), bodyMat);
    body.position.y = 0.1; body.castShadow = true;
    const rubberMat = new THREE.MeshBasicMaterial({ color: rogue ? new THREE.Color(5, 0.2, 0.1) : 0xffffff });
    if (!rogue) rubberMats.push(rubberMat);
    const rub = new THREE.Mesh(capsuleGeo(f.len, f.r1, f.r2, 0.35, 0), rubberMat);
    rub.position.y = 0.2;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.25, 16), chrome); cap.position.y = 1.0;
    grp.add(body, rub, cap);
    if (!rogue) grp.position.copy(tp(f.px, f.py));
    table.add(grp);
    return { f, grp };
  }


  // --- Table details: contact shadows (fake ambient occlusion), plastics and wire ramps -------
  function buildExtras(chrome) {
    // Soft dark textures: a round blob and a strip (dark along the middle, fading to the sides).
    const blobC = document.createElement('canvas'); blobC.width = blobC.height = 64;
    { const x = blobC.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, '#bbb'); g.addColorStop(0.5, '#666'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); }
    const stripC = document.createElement('canvas'); stripC.width = 4; stripC.height = 64;
    { const x = stripC.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, '#000'); g.addColorStop(0.5, '#aaa'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, 4, 64); }
    const aoMat = (c) => new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    const strips = [], blobs = [];
    const strip = (a, b, w) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      const g = new THREE.PlaneGeometry(len + w * 0.5, w);
      g.rotateX(-Math.PI / 2); g.rotateY(Math.atan2(dy, dx));
      g.translate((a[0] + b[0]) / 2, 0.012, -(a[1] + b[1]) / 2);
      strips.push(g);
    };
    const blob = (x, y, r) => { const g = new THREE.PlaneGeometry(r * 2, r * 2); g.rotateX(-Math.PI / 2); g.translate(x, 0.011, -y); blobs.push(g); };
    for (const r of L.rails) for (let i = 0; i < r.pts.length - 1; i++) strip(r.pts[i], r.pts[i + 1], r.kind === 'post' ? 1.1 : 1.5);
    for (const s of L.slings) for (let i = 0; i < 3; i++) strip(s.pts[i], s.pts[(i + 1) % 3], 1.6);
    for (const b of L.bumpers) blob(b.x, b.y, b.r * 1.9);
    for (const f of L.flippers) blob(f.px, f.py, f.r1 * 2.6);
    for (const t of L.targets) strip([t.ax, t.ay], [t.bx, t.by], 1.3);
    const aoS = new THREE.Mesh(mergeGeos(strips), aoMat(stripC)); aoS.renderOrder = 1;
    const aoB = new THREE.Mesh(mergeGeos(blobs), aoMat(blobC)); aoB.renderOrder = 1;
    table.add(aoS, aoB);
    aoDecals = [aoS, aoB];

    // Translucent colored plastics over the slingshots and the orbit walls, held by chrome posts.
    const plastic = () => { const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0, clearcoat: 1, transparent: true, opacity: 0.38, emissive: 0x000000, side: THREE.DoubleSide, depthWrite: false }); coverMats.push(m); return m; };
    const plate = (pts, h, mat) => {
      const sh = new THREE.Shape(); pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.06, bevelSegments: 2 });
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.position.y = h; m.renderOrder = 3; m.castShadow = true;
      table.add(m);
    };
    const post = (x, y, h) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, h, 10), chrome); m.position.copy(tp(x, y, h / 2)); table.add(m); const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.16, 6), chrome); cap.position.copy(tp(x, y, h + 0.12)); table.add(cap); };
    for (const s of L.slings) {
      const cx = (s.pts[0][0] + s.pts[1][0] + s.pts[2][0]) / 3, cy = (s.pts[0][1] + s.pts[1][1] + s.pts[2][1]) / 3;
      const big = s.pts.map(p => [cx + (p[0] - cx) * 1.12, cy + (p[1] - cy) * 1.12]);
      plate(big, 1.15, plastic());
      for (const p of s.pts) post(cx + (p[0] - cx) * 0.85, cy + (p[1] - cy) * 0.85, 1.15);
    }
    for (const sx of [-1, 1]) {
      const x = 7.4 * sx;
      const pts = [];
      for (let i = 0; i <= 12; i++) { const a = Math.PI * i / 12; pts.push([x + Math.cos(a) * 0.75, 31.3 + Math.sin(a) * 0.75]); }
      for (let i = 0; i <= 12; i++) { const a = Math.PI + Math.PI * i / 12; pts.push([x + Math.cos(a) * 0.75, 23.0 + Math.sin(a) * 0.75]); }
      plate(pts, 1.45, plastic());
      post(x, 23.0, 1.45); post(x, 31.3, 1.45);
    }

    // Rubber rings around the posts and the slingshot corners; hex nuts on the plastic posts; screws on the rails.
    const rubberRing = new THREE.MeshStandardMaterial({ color: 0xe6e2dc, roughness: 0.75, metalness: 0 });
    const ring = (x, y, r, h) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.11, 8, 24), rubberRing); m.rotation.x = Math.PI / 2; m.position.copy(tp(x, y, h)); m.castShadow = true; table.add(m); };
    for (const r of L.rails) if (r.kind === 'post') { const a = r.pts[0], b = r.pts[1]; ring(a[0], a[1], 0.28, 0.45); ring(b[0], b[1], 0.28, 0.45); }
    for (const sl of L.slings) for (const pt of sl.pts) ring(pt[0], pt[1], 0.3, 0.55);
    for (const g of [[-7.95, 14.2], [7.95, 14.2], [-7.95, 11.6], [7.95, 11.6]]) ring(g[0], g[1], 0.26, 0.5);
    const screwGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.06, 8), slotGeo = new THREE.BoxGeometry(0.17, 0.02, 0.03);
    const screwMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd6, roughness: 0.3, metalness: 1 }), slotMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    const screws = [];
    for (const r of L.rails) {
      if (r.kind === 'post') continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let t = 1.2; t < len - 0.6; t += 3.4) screws.push([a[0] + (b[0] - a[0]) * t / len, a[1] + (b[1] - a[1]) * t / len, r.h + 0.03, Math.random() * 3]);
      }
    }
    const screwIM = new THREE.InstancedMesh(screwGeo, screwMat, screws.length), slotIM = new THREE.InstancedMesh(slotGeo, slotMat, screws.length);
    const SM = new THREE.Matrix4(), SQ = new THREE.Quaternion(), SY = new THREE.Vector3(0, 1, 0), S1 = new THREE.Vector3(1, 1, 1);
    screws.forEach((sc, i) => {
      SQ.setFromAxisAngle(SY, sc[3]);
      SM.compose(tp(sc[0], sc[1], sc[2]), SQ, S1); screwIM.setMatrixAt(i, SM);
      SM.compose(tp(sc[0], sc[1], sc[2] + 0.035), SQ, S1); slotIM.setMatrixAt(i, SM);
    });
    table.add(screwIM, slotIM);

    // Decorative wire ramps (habitrails) along both sides, raised above the rails.
    const wireRamp = (pts) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(p => tp(p[0], p[1], p[2])));
      const N = 120, up = new THREE.Vector3(0, 1, 0);
      const offs = [[-0.55, -0.3], [0.55, -0.3], [-0.68, 0.28], [0.68, 0.28]];
      const lines = offs.map(() => []);
      for (let i = 0; i <= N; i++) {
        const u = i / N, p = curve.getPointAt(u), t = curve.getTangentAt(u);
        const side = new THREE.Vector3().crossVectors(t, up).normalize(), upv = new THREE.Vector3().crossVectors(side, t).normalize();
        offs.forEach((o, k) => lines[k].push(p.clone().addScaledVector(side, o[0]).addScaledVector(upv, o[1])));
        if (i % 15 === 0) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.05, 6, 20, Math.PI * 1.25), chrome);
          ring.position.copy(p); ring.lookAt(p.clone().add(t)); ring.rotateZ(-Math.PI * 0.125 - Math.PI);
          table.add(ring);
          const h = p.y - 0.75;
          if (h > 0.3) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, h, 6), chrome); st.position.set(p.x, h / 2, p.z); table.add(st); }
        }
      }
      for (const l of lines) {
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(l), 160, 0.07, 6, false), chrome);
        tube.castShadow = true; table.add(tube);
      }
    };
    wireRamp([[-5.6, 41.4, 3.6], [-8.6, 37.6, 4.6], [-10.0, 31, 5.0], [-10.1, 21, 4.8], [-10.0, 12, 4.0], [-9.4, 5.5, 3.2], [-8.4, 2.8, 2.8]]);
    wireRamp([[7.2, 41.6, 3.6], [10.4, 37.4, 4.6], [11.9, 30, 5.0], [12.0, 20, 4.8], [12.0, 11, 4.0], [11.7, 5, 3.2], [11.2, 2.5, 2.8]]);
  }

  // --- Level theme ---------------------------------------------------------
  V.setLevel = function (i) {
    V.level = i;
    const T = TH.envs.get(i, renderer, time);
    if (envCur) scene.remove(envCur.group);
    envCur = T;
    scene.add(T.group);
    scene.fog.color.set(T.fog); scene.fog.density = T.fogDensity;
    scene.environment = T.envMap;
    hemi.color.set(T.hemiSky); hemi.groundColor.set(T.hemiGround); hemi.intensity = T.hemi;
    key.color.set(T.key); key.intensity = T.keyInt;
    fillA.color.set(T.fillA); fillB.color.set(T.fillB); fillA.intensity = fillB.intensity = T.fillInt;
    TH.post.exposure = T.exposure; TH.post.bloom = T.bloom;
    glassU.uMode.value = T.art === 'city' ? 0 : T.art === 'volcano' ? 1 : 2;
    // The ball also reflects the opaque parts of the world (sky, buildings, terrain).
    for (const c of T.group.children) if (c.isMesh && !c.material.transparent && !(c.material.alphaTest > 0)) c.layers.enable(3);
    TH.post.heat = T.art === 'volcano' ? 0.0005 : 0;
    levelTime = 0;
    if (!playMats[i]) {
      const tex = canvasTex(drawPlayfield(T));
      playMats[i] = tex;
    }
    const pm = playMesh.material;
    pm.map = playMats[i]; pm.emissiveMap = playMats[i]; pm.emissive.set(0xffffff); pm.emissiveIntensity = 0.12; pm.needsUpdate = true;
    for (const n of neonMats) {
      if (!n.own) { n.mesh.material = new THREE.MeshBasicMaterial(); n.own = true; }
      n.mesh.material.color.copy(T[n.slot]);
    }
    for (const r of rubberMats) r.color.copy(T.rubber);
    if (snowDecor) snowDecor.visible = T.art === 'snow';
    for (const m of coverMats) { const c = T.neon2.clone(); const k = Math.max(c.r, c.g, c.b); m.color.setRGB(c.r / k, c.g / k, c.b / k); m.emissive.copy(m.color).multiplyScalar(0.06); }
    wallMat.color.set(T.wallMetal);
    cabinetMat.color.set(T.cabinet);
    for (const s of slingMeshes) s.mat.emissive.copy(T.neon2).multiplyScalar(0.12);
    for (const b of bumperMeshes) { b.base = T.neon1; b.alt = T.neon3; }
    for (const h of holeMeshes) { h.rim.material.color.copy(T.neon3); h.bottom.material.color.copy(T.neon1).multiplyScalar(0.5); }
    for (const id in lamps) { if (!lamps[id].d.color) lamps[id].color.set(T.lamp); }
    if (T.group.userData.compiled !== true) { renderer.compile(scene, camera); T.group.userData.compiled = true; }
  };
  V.theme = () => envCur;

  // --- Effects ---------------------------------------------------------------
  V.burst = function (x, y, h, color, count, speed, size) {
    const c = new THREE.Color(color);
    for (let k = 0; k < count; k++) {
      let p = null;
      for (let tries = 0; tries < 8; tries++) { const q = sparks.list[(Math.random() * sparks.n) | 0]; if (q.life <= 0) { p = q; break; } p = q; }
      const a = Math.random() * Math.PI * 2, s = (0.3 + Math.random()) * (speed || 12);
      p.x = x; p.y = h; p.z = -y;
      p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = (0.3 + Math.random()) * s * 0.7;
      p.max = p.life = 0.4 + Math.random() * 0.6;
      const k2 = 1.5 + Math.random() * 3; p.r = c.r * k2; p.g = c.g * k2; p.b = c.b * k2; p.s = (size || 0.35) * (0.5 + Math.random());
    }
  };
  V.shake = function (a) { shake = Math.max(shake, a); };
  V.flashAt = function (x, y, color, power) {
    if (!Q.lights) return;
    const fl = flashLights[flashIdx]; flashIdx = (flashIdx + 1) % flashLights.length;
    fl.position.copy(table.localToWorld(tp(x, y, 2.5)));
    fl.color.set(color); fl.intensity = power || 60;
  };
  V.popup = function (text, x, y, cls) {
    if (!popLayer) return;
    const el = document.createElement('div');
    el.className = 'pop ' + (cls || '');
    el.textContent = text;
    popLayer.appendChild(el);
    popups.push({ el, p: tp(x, y, 2), t: 0 });
    if (popups.length > 24) { const o = popups.shift(); o.el.remove(); }
  };

  // --- Movers ------------------------------------------------------------------
  function moverMesh(m) {
    const g = new THREE.Group();
    const lvl = V.level;
    if (m.kind === 'multi') {
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.55, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 4, 1.2) }));
      const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.06, 8, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 4, 2) }));
      const ring2 = ringM.clone(); ring2.rotation.y = Math.PI / 2;
      g.add(core, ringM, ring2);
      g.userData.spin = [ringM, ring2];
    } else if (m.kind === 'hazard') {
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: 0x220000, emissive: new THREE.Color(4, 0.1, 0.4), roughness: 0.3, flatShading: true }));
      g.add(core);
      for (let i = 0; i < 12; i++) {
        const sp = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.6, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.6) }));
        const dir = new THREE.Vector3().randomDirection();
        sp.position.copy(dir.clone().multiplyScalar(0.6)); sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        g.add(sp);
      }
      g.userData.spin = [core];
    } else if (lvl === 0) {
      // Drone.
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.35, 1.0), new THREE.MeshStandardMaterial({ color: 0x15152a, metalness: 0.8, roughness: 0.3, emissive: 0x000000 }));
      g.add(body);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 3, 4) })); eye.position.set(0, -0.05, 0.5); g.add(eye);
      const rot = [];
      for (const [ax, az] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.9), body.material); arm.position.set(ax / 2, 0, az / 2); arm.rotation.y = Math.atan2(ax, az); g.add(arm);
        const rr = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.03, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.3, 1.6), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
        rr.position.set(ax, 0.22, az); g.add(rr); rot.push(rr);
      }
      g.userData.rotors = rot;
    } else if (lvl === 1) {
      // Molten rock.
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), new THREE.MeshStandardMaterial({ color: 0x1a0a05, roughness: 0.9, flatShading: true, emissive: new THREE.Color(2.5, 0.6, 0.05), emissiveIntensity: 0.6 }));
      g.add(rock);
      g.userData.spin = [rock];
      g.userData.ember = true;
    } else {
      // Ice crystal.
      const cr = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), new THREE.MeshPhysicalMaterial({ color: 0xaee8ff, roughness: 0.05, metalness: 0.1, clearcoat: 1, emissive: new THREE.Color(0.2, 0.9, 1.6), emissiveIntensity: 0.6, flatShading: true }));
      cr.scale.set(0.8, 1.3, 0.8);
      g.add(cr);
      g.userData.spin = [cr];
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.layers.enable(1); o.layers.enable(2); } });
    table.add(g);
    return g;
  }
  V.removeMover = function (m) { const g = moverMeshes.get(m); if (g) { table.remove(g); moverMeshes.delete(m); } };

  // --- Camera ----------------------------------------------------------------
  function fitCamera() {
    const asp = camera.aspect;
    camera.fov = asp < 0.8 ? 50 : 40;
    const el = 38 * Math.PI / 180;
    const corners = [];
    for (const [x, y] of [[-11.8, -3.5], [13.4, -3.5], [-11.8, 44.8], [13.4, 44.8]]) for (const h of [0, 2.5]) corners.push(table.localToWorld(tp(x, y, h)));
    // Also frame the top of the backbox.
    for (const x of [-11.3, 12.9]) corners.push(table.localToWorld(tp(x, 47.5, 14)));
    const tgt = table.localToWorld(tp(0.8, 23, 0));
    let lo = 20, hi = 400;
    for (let it = 0; it < 30; it++) {
      const d = (lo + hi) / 2;
      camera.position.set(tgt.x, tgt.y + Math.sin(el) * d, tgt.z + Math.cos(el) * d);
      camera.lookAt(tgt);
      camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      let ok = true;
      for (const c of corners) { const p = c.clone().project(camera); if (Math.abs(p.x) > 0.97 || Math.abs(p.y) > 0.94 || p.z > 1) { ok = false; break; } }
      if (ok) hi = d; else lo = d;
    }
    fitDist = hi; fitTarget.copy(tgt);
  }
  V.resize = function (w, h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const pr = renderer.getPixelRatio();
    TH.post.resize(Math.floor(w * pr), Math.floor(h * pr));
    if (reflRT) reflRT.dispose();
    reflRT = new THREE.WebGLRenderTarget(Math.floor(w * pr / 2), Math.floor(h * pr / 2), { type: THREE.HalfFloatType });
    fitCamera();
  };
  V.setCamMode = function (m) { camMode = m; camT = 0; tourFrom = camera.position.clone(); };
  V.camMode = () => camMode;
  // Screen position of the table point (for the HUD); returns pixels.
  V.project = function (x, y, h) {
    const p = table.localToWorld(tp(x, y, h)).project(camera);
    return { x: (p.x * 0.5 + 0.5) * window.innerWidth, y: (-p.y * 0.5 + 0.5) * window.innerHeight };
  };

  function updateCamera(dt, focusY) {
    camT += dt;
    const el = 38 * Math.PI / 180;
    let pos = new THREE.Vector3(), look = new THREE.Vector3();
    if (camMode === 'title') {
      const a = camT * 0.12 + 0.6;
      look.copy(fitTarget);
      pos.set(fitTarget.x + Math.sin(a) * 95, fitTarget.y + 38 + Math.sin(camT * 0.2) * 10, fitTarget.z + Math.cos(a) * 95);
    } else if (camMode === 'tour') {
      // Fly up and around to show the new world, then come back.
      const k = Math.min(1, camT / 5.0);
      const a = k * Math.PI * 2;
      const lift = Math.sin(k * Math.PI);
      const playPos = new THREE.Vector3(fitTarget.x, fitTarget.y + Math.sin(el) * fitDist, fitTarget.z + Math.cos(el) * fitDist);
      const orbit = new THREE.Vector3(fitTarget.x + Math.sin(a) * (fitDist * 1.6), fitTarget.y + fitDist * 0.35, fitTarget.z + Math.cos(a) * (fitDist * 1.6));
      pos.copy(playPos).lerp(orbit, lift);
      look.copy(fitTarget);
      if (k >= 1) camMode = 'play';
    } else {
      look.copy(fitTarget);
      look.z += -(focusY - 19) * 0.08;
      pos.set(fitTarget.x, fitTarget.y + Math.sin(el) * fitDist, fitTarget.z + Math.cos(el) * fitDist);
      pos.z += -(focusY - 19) * 0.05;
    }
    if (shake > 0) {
      pos.x += (Math.random() - 0.5) * shake; pos.y += (Math.random() - 0.5) * shake; look.x += (Math.random() - 0.5) * shake * 0.5;
      shake = Math.max(0, shake - dt * 4);
    }
    if (camMode === 'play' && V._camPos) { V._camPos.lerp(pos, 1 - Math.exp(-dt * 8)); V._camLook.lerp(look, 1 - Math.exp(-dt * 8)); }
    else { V._camPos = pos.clone(); V._camLook = look.clone(); }
    if (camMode === 'play') { camera.position.copy(V._camPos); camera.lookAt(V._camLook); }
    else { camera.position.copy(pos); camera.lookAt(look); }
  }

  // --- Per-frame sync ------------------------------------------------------------
  const tmpQ = new THREE.Quaternion(), tmpV = new THREE.Vector3();
  V.update = function (dt, G) {
    time.value += dt;
    const t = time.value;
    if (envCur) envCur.update(dt, t);
    const T = envCur;

    // Flippers.
    flipperMeshes.forEach(fm => { fm.grp.rotation.y = fm.f.angle; });
    const rg = G.rogue;
    if (rg && rg.active !== false) {
      rogueMesh.grp.visible = true;
      rogueMesh.grp.position.copy(tp(rg.px, rg.py));
      rogueMesh.grp.rotation.y = rg.angle;
    } else rogueMesh.grp.visible = false;

    // Bumpers.
    for (const bm of bumperMeshes) {
      bm.flash = Math.max(0, bm.flash - dt * 5);
      const f = bm.flash;
      bm.bodyMat.emissive.copy(bm.base || new THREE.Color(1, 0, 1)).multiplyScalar(0.12 + f * 0.6);
      bm.capMat.emissiveIntensity = 0.05 + f * 1.5;
      bm.ringMesh.material.color.copy(bm.alt || new THREE.Color(1, 1, 1)).multiplyScalar(0.6 + f * 1.4);
      bm.grp.scale.y = 1 - f * 0.12;
      bm.ringMesh.position.y = 0.55 - f * 0.3;
    }
    for (const s of slingMeshes) {
      s.s.flash = Math.max(0, s.s.flash - dt * 6);
      s.band.material.color.setRGB(1, 1, 1).multiplyScalar(0.8 + s.s.flash * 4);
    }
    for (const tm of targetMeshes) {
      const goal = tm.t.down ? -1.0 : 0.575;
      tm.m.position.y += (goal - tm.m.position.y) * Math.min(1, dt * 18);
      const k = tm.t.lit ? 1.6 : 0.5;
      tm.front.emissiveIntensity = k; tm.side.emissive.copy(T ? T.neon2 : new THREE.Color(1, 1, 1)).multiplyScalar(0.08 * k);
    }
    for (const hm of holeMeshes) {
      hm.glow = Math.max(0, hm.glow - dt * 2);
      const base = hm.h.lit ? 0.6 + 0.4 * Math.sin(t * 8) : 0.25;
      hm.bottom.material.color.copy(T ? T.neon1 : new THREE.Color(1, 1, 1)).multiplyScalar(base + hm.glow * 2);
    }
    // Lamps.
    for (const id in lamps) {
      const l = lamps[id];
      const v = G.lamps[id] || 0;
      const u = l.mat.uniforms;
      const chase = (v === 2 || v === 3) && u.uType.value > 0.5;
      let k = chase ? 1 : v === 2 ? (Math.sin(t * 12) > 0 ? 1 : 0.15) : v === 3 ? (0.5 + 0.5 * Math.sin(t * 5 + l.d.x)) : v;
      l.v += (k - l.v) * Math.min(1, dt * 20);
      u.uColor.value.copy(l.color); u.uI.value = 0.04 + l.v * 1.8; u.uAnim.value = chase ? 1 : 0;
      if (id === 'multi') { u.uFill.value = Math.min(1, (G.locks || 0) / 2); u.uAnim.value = G.multiball ? 1 : 0; if (G.locks > 0 || G.multiball) u.uI.value = Math.max(u.uI.value, 1.2); }
    }
    // Plunger.
    plunger.position.copy(tp(10.2, G.plungerTop - 0.25, 0.5));
    // Kickback.
    kickAnim = Math.max(0, kickAnim - dt * 4);
    if (kicker) kicker.position.z = -(1.6 + Math.sin(Math.min(1, kickAnim) * Math.PI) * 1.4);
    // Neon pulse during light shows.
    if (T) {
      const pulse = G.show ? 1 + 1.3 * Math.max(0, Math.sin(G.show.t * 18)) : 1;
      for (const n of neonMats) if (n.own) n.mesh.material.color.copy(T[n.slot]).multiplyScalar(pulse);
    }
    // Balls.
    let i = 0;
    for (const b of G.balls) {
      if (i >= ballMeshes.length) break;
      const bm = ballMeshes[i++];
      bm.m.visible = true;
      const h = 0.5 - (b.sink || 0) * 1.3;
      bm.m.position.copy(tp(b.x, b.y, h));
      const sp = Math.hypot(b.vx, b.vy);
      if (b.free && sp > 0.01) {
        tmpV.set(-b.vy, 0, -b.vx).normalize();
        tmpQ.setFromAxisAngle(tmpV, sp * dt / 0.5 * (b.timeScale || 1));
        bm.m.quaternion.premultiply(tmpQ);
      }
      bm.aura.visible = !!b.hot;
      if (b.hot) { bm.aura.position.copy(tp(b.x, b.y, 0.05)); bm.aura.material.opacity = 0.6 + 0.4 * Math.sin(t * 20); }
      if (b.hot && b.free && sp > 20 && Math.random() < 0.6) V.burst(b.x, b.y, 0.5, 0xff4010, 1, 2, 0.5);
    }
    for (; i < ballMeshes.length; i++) { ballMeshes[i].m.visible = false; ballMeshes[i].aura.visible = false; }
    // Movers.
    for (const m of G.movers) {
      let g = moverMeshes.get(m);
      if (!g) { g = moverMesh(m); moverMeshes.set(m, g); }
      g.position.copy(tp(m.x, m.y, m.h || 1.0));
      const s = m.scale === undefined ? 1 : m.scale;
      g.scale.setScalar(s);
      if (g.userData.rotors) g.userData.rotors.forEach((r, k) => { r.rotation.y += dt * 40 * (k % 2 ? 1 : -1); });
      if (g.userData.spin) g.userData.spin.forEach((r, k) => { r.rotation.y += dt * (1.5 + k); r.rotation.x += dt * 0.7; });
      g.rotation.y = Math.sin(t * 2 + m.seed * 10) * 0.3;
      if (g.userData.ember && Math.random() < 0.3) V.burst(m.x, m.y, 1, 0xff6010, 1, 3, 0.4);
    }
    for (const [m] of moverMeshes) if (G.movers.indexOf(m) < 0) V.removeMover(m);

    // Sparks.
    const pa = sparks.geo.attributes.position.array, ca = sparks.geo.attributes.color.array, sa = sparks.geo.attributes.aSize.array;
    for (let k = 0; k < sparks.n; k++) {
      const p = sparks.list[k];
      if (p.life > 0) {
        p.life -= dt; p.vy -= 30 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.4; }
        const f = Math.max(0, p.life / p.max);
        pa[k * 3] = p.x; pa[k * 3 + 1] = p.y; pa[k * 3 + 2] = p.z;
        ca[k * 3] = p.r * f; ca[k * 3 + 1] = p.g * f; ca[k * 3 + 2] = p.b * f; sa[k] = p.s;
      } else sa[k] = 0;
    }
    sparks.geo.attributes.position.needsUpdate = true; sparks.geo.attributes.color.needsUpdate = true; sparks.geo.attributes.aSize.needsUpdate = true;

    for (const fl of flashLights) fl.intensity *= Math.exp(-dt * 10);
    // Weather on the glass builds up over time in each world.
    levelTime += dt;
    glassU.uAsh.value = Math.min(1, levelTime / 150);
    glassU.uFrost.value = Math.min(1, 0.15 + levelTime / 120);
    // Lamp lights: the brightest lit inserts close to a ball light it with their color.
    if (Q.lights) {
      const cands = [];
      for (const b of G.balls) {
        let best = null, bd = 6;
        for (const id in lamps) {
          const l = lamps[id]; if (l.v < 0.45) continue;
          const d = Math.hypot(l.d.x - b.x, l.d.y - b.y);
          if (d < bd && !cands.some(c => c.l === l)) { bd = d; best = l; }
        }
        if (best) cands.push({ l: best, d: bd });
      }
      lampLights.forEach((ll, i) => {
        const c = cands[i];
        if (!c) { ll.intensity *= 0.8; return; }
        ll.position.copy(table.localToWorld(tp(c.l.d.x, c.l.d.y, 0.7)));
        ll.color.copy(c.l.color); ll.intensity = 7 * c.l.v;
      });
    } else lampLights.forEach(ll => { ll.intensity = 0; });
    TH.post.flash *= Math.exp(-dt * 3);

    // Camera follows the lowest active ball a little.
    let focus = 12;
    const fb = G.balls.filter(b => b.free);
    if (fb.length) focus = fb.reduce((m, b) => Math.min(m, b.y), 99);
    updateCamera(dt, focus);

    // Pop-ups.
    for (let k = popups.length - 1; k >= 0; k--) {
      const p = popups[k];
      p.t += dt;
      const wp = table.localToWorld(p.p.clone()); wp.y += p.t * 3;
      const s = wp.project(camera);
      p.el.style.transform = 'translate(-50%,-50%) translate(' + ((s.x * 0.5 + 0.5) * window.innerWidth).toFixed(1) + 'px,' + ((-s.y * 0.5 + 0.5) * window.innerHeight).toFixed(1) + 'px) scale(' + (1 + p.t * 0.4).toFixed(3) + ')';
      p.el.style.opacity = Math.max(0, 1 - p.t / 1.1).toFixed(3);
      if (p.t > 1.1) { p.el.remove(); popups.splice(k, 1); }
    }
  };

  const rN = new THREE.Vector3(), rP = new THREE.Vector3(), rC = new THREE.Vector3(), rV = new THREE.Vector3(), rT = new THREE.Vector3(), rL = new THREE.Vector3(), rM = new THREE.Matrix4();
  function updateReflection() {
    if (!Q.refl || !reflRT) { reflU.uReflStr.value = 0; return; }
    rP.setFromMatrixPosition(playMesh.matrixWorld);
    rM.extractRotation(playMesh.matrixWorld);
    rN.set(0, 1, 0).applyMatrix4(rM);
    rC.setFromMatrixPosition(camera.matrixWorld);
    rV.subVectors(rP, rC);
    if (rV.dot(rN) > 0) return;
    rV.reflect(rN).negate().add(rP);
    rM.extractRotation(camera.matrixWorld);
    rL.set(0, 0, -1).applyMatrix4(rM).add(rC);
    rT.subVectors(rP, rL).reflect(rN).negate().add(rP);
    reflCam.position.copy(rV);
    reflCam.up.set(0, 1, 0).applyMatrix4(rM).reflect(rN);
    reflCam.lookAt(rT);
    reflCam.near = camera.near; reflCam.far = camera.far;
    reflCam.updateMatrixWorld();
    reflCam.projectionMatrix.copy(camera.projectionMatrix);
    reflCam.layers.set(1);
    reflU.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse).multiply(playMesh.matrixWorld);
    // Mirror the lights too, so the reflected objects are lit like the ones seen from above.
    const lights = [key, fillA, fillB].concat(flashLights, lampLights), saved = lights.map(l => l.position.clone());
    const kt = key.target.position.clone();
    const mirror = (v) => v.sub(rT.copy(rN).multiplyScalar(2 * rL.subVectors(v, rP).dot(rN)));
    for (const l of lights) mirror(l.position);
    mirror(key.target.position); key.target.updateMatrixWorld();
    const hc = hemi.color.clone(); hemi.color.copy(hemi.groundColor); hemi.groundColor.copy(hc);
    renderer.setRenderTarget(reflRT); renderer.setClearColor(0x000000, 1); renderer.clear();
    renderer.render(scene, reflCam);
    renderer.setRenderTarget(null);
    lights.forEach((l, i) => l.position.copy(saved[i]));
    key.target.position.copy(kt); key.target.updateMatrixWorld();
    hemi.groundColor.copy(hemi.color); hemi.color.copy(hc);
    reflU.tRefl.value = reflRT.texture;
    reflU.uReflStr.value = 0.5;
  }
  function updateBallReflection() {
    const want = Q.refl ? cubeRT.texture : null;
    if (ballMat.envMap !== want) { ballMat.envMap = want; ballMat.envMapIntensity = want ? 1.6 : 3.5; ballMat.needsUpdate = true; }
    if (!want) return;
    const b = ballMeshes.find(bm => bm.m.visible);
    if (!b || (cubeFrame++ & 1)) return;
    b.m.getWorldPosition(cubeCam.position);
    cubeCam.update(renderer, scene);
    cubeRT.texture.needsPMREMUpdate = true;
  }
  V.render = function () { updateBallReflection(); updateReflection(); TH.post.render(scene, camera, time.value); };

  // Quality: resolution, shadows, reflections, SSAO, dynamic lights, bloom.
  V.setQuality = function (q) {
    const shadowsBefore = renderer.shadowMap.enabled;
    Object.assign(Q, q);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.pr));
    renderer.shadowMap.enabled = Q.shadows > 0;
    key.castShadow = Q.shadows > 0;
    if (Q.shadows > 0 && key.shadow.mapSize.x !== Q.shadows) {
      key.shadow.mapSize.set(Q.shadows, Q.shadows);
      if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }
    }
    if (shadowsBefore !== renderer.shadowMap.enabled) scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
    TH.post.ssao = Q.ssao;
    TH.post.bloomOn = Q.bloom;
    for (const d of aoDecals) d.visible = !Q.ssao;
    if (!Q.lights) for (const l of flashLights.concat(lampLights)) l.intensity = 0;
    V.resize(window.innerWidth, window.innerHeight);
  };
  V.kickFire = function () { kickAnim = 1; };
  V.bumperFlash = function (b) { const bm = bumperMeshes.find(m => m.b === b); if (bm) bm.flash = 1; };
  V.holeFlash = function (h) { const hm = holeMeshes.find(m => m.h === h); if (hm) hm.glow = 1; };
  V.renderer = () => renderer;
  V.dmdUpdated = function () { if (backTex) backTex.needsUpdate = true; };
  TH.view = V;
})();
