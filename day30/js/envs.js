// ENVS: the three worlds around the table (Neon City, Volcano, Snow) plus their lighting themes.
// World units: table units (the playfield is about 20 x 45). The table sits at the origin, cabinet legs reach y = -30.
(function () {
  'use strict';
  const E = {};

  // --- Small helpers -------------------------------------------------------
  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function fbm(x, y, o) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < (o || 5); i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; }
  E.fbm = fbm;
  const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
  const GLSL_NOISE = `
    float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
      return mix(mix(hh(i), hh(i+vec2(1,0)), u.x), mix(hh(i+vec2(0,1)), hh(i+vec2(1,1)), u.x), u.y); }
    float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= 0.5; } return s; }`;

  function fogUniforms(extra) { return THREE.UniformsUtils.merge([THREE.UniformsLib.fog, extra]); }

  // A displaced grid with vertex colors and an optional per-vertex glow, centered at (cx, cz).
  function terrain(size, seg, cx, cz, heightFn, colorFn, glowFn) {
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position, n = pos.count;
    const col = new Float32Array(n * 3), glow = new Float32Array(n);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i) + cx, z = pos.getZ(i) + cz;
      const y = heightFn(x, z);
      pos.setXYZ(i, x, y, z);
      colorFn(x, y, z, c);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      glow[i] = glowFn ? glowFn(x, y, z) : 0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
    g.computeVertexNormals();
    return g;
  }
  // Standard material with an extra emissive term driven by the aGlow attribute.
  function glowMaterial(params, glowColor, timeRef) {
    const m = new THREE.MeshStandardMaterial(Object.assign({ vertexColors: true }, params));
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGlow = { value: glowColor };
      sh.uniforms.uTime = timeRef;
      sh.vertexShader = 'attribute float aGlow;\nvarying float vGlow;\nvarying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow; vWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = 'uniform vec3 uGlow;\nuniform float uTime;\nvarying float vGlow;\nvarying vec3 vWPos;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance += uGlow * vGlow * (0.75 + 0.25 * sin(uTime * 1.7 + vWPos.x * 0.05 + vWPos.z * 0.03));');
    };
    return m;
  }

  // Points that loop inside a box around the table (snow, embers, rain sparks): motion is done on the GPU.
  function particleField(count, box, opts) {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3), s = new Float32Array(count);
    const r = rng(opts.seed || 7);
    for (let i = 0; i < count; i++) {
      p[i * 3] = r(); p[i * 3 + 1] = r(); p[i * 3 + 2] = r(); s[i] = r();
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: opts.time, uMin: { value: new THREE.Vector3(box[0], box[1], box[2]) }, uSize: { value: new THREE.Vector3(box[3], box[4], box[5]) },
        uVel: { value: new THREE.Vector3(opts.vel[0], opts.vel[1], opts.vel[2]) }, uColor: { value: opts.color }, uPx: { value: opts.px || 3 }, uWobble: { value: opts.wobble || 0 } },
      vertexShader: `uniform float uTime, uPx, uWobble; uniform vec3 uMin, uSize, uVel; attribute float aSeed; varying float vA;
        void main(){
          vec3 p = position * uSize + uVel * uTime * (0.6 + aSeed * 0.8);
          p.x += sin(uTime * 1.3 + aSeed * 40.0) * uWobble; p.z += cos(uTime * 1.1 + aSeed * 30.0) * uWobble;
          p = uMin + mod(p, uSize);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(uPx * (0.5 + aSeed) * 300.0 / max(1.0, -mv.z), 7.0);
          vA = 0.5 + 0.5 * sin(uTime * 3.0 + aSeed * 50.0);
        }`,
      fragmentShader: `uniform vec3 uColor; varying float vA;
        void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)); gl_FragColor = vec4(uColor * a * (0.5 + 0.5 * vA), a); }`,
      transparent: true, depthWrite: false, blending: opts.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    return pts;
  }

  function textTexture(text, color, w, h, font) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0)'; x.fillRect(0, 0, w, h);
    x.strokeStyle = color; x.lineWidth = h * 0.06; x.strokeRect(h * 0.08, h * 0.08, w - h * 0.16, h - h * 0.16);
    x.font = font || ('900 ' + Math.floor(h * 0.56) + 'px "Segoe UI", Arial, sans-serif');
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.shadowColor = color; x.shadowBlur = h * 0.1;
    x.fillStyle = color; x.fillText(text, w / 2, h / 2 + h * 0.03);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    return t;
  }

  // Sky dome used both as the visible sky and as the source of the reflection map.
  function skyDome(top, mid, bottom, radius) {
    const m = new THREE.ShaderMaterial({
      uniforms: { uTop: { value: top }, uMid: { value: mid }, uBot: { value: bottom } },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 uTop, uMid, uBot; varying vec3 vD;
        void main(){ float y = vD.y; vec3 c = y > 0.0 ? mix(uMid, uTop, pow(y, 0.6)) : mix(uMid, uBot, pow(-y, 0.5)); gl_FragColor = vec4(c, 1.0); }`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    const s = new THREE.Mesh(new THREE.SphereGeometry(radius || 4000, 32, 16), m);
    s.renderOrder = -10;
    return s;
  }
  // Builds a reflection environment from a sky gradient plus some bright panels.
  function envMapFrom(renderer, top, mid, bottom, panels) {
    const sc = new THREE.Scene();
    sc.add(skyDome(top, mid, bottom, 50));
    for (const p of panels) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ color: p.c, side: THREE.DoubleSide }));
      m.position.set(p.x, p.y, p.z); m.lookAt(0, 0, 0);
      sc.add(m);
    }
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromScene(sc, 0.02);
    pm.dispose();
    return rt.texture;
  }

  // ===================================================================== CITY
  // ===================================================================== CITY
  // Height fog for the city shaders: denser and warmer near the streets, thinner up high.
  const HFOG = `
    uniform vec3 fogColor; uniform float fogDensity;
    vec3 heightFog(vec3 col, vec3 wp){
      float dist = length(wp - cameraPosition);
      float f = 1.0 - exp(-fogDensity * fogDensity * dist * dist);
      float low = exp(-max(wp.y + 420.0, 0.0) / 130.0);
      float lowAmt = low * (1.0 - exp(-dist / 300.0));
      vec3 fc = mix(fogColor, vec3(0.62, 0.2, 0.1), clamp(low * 1.3, 0.0, 1.0) * exp(-dist / 650.0));
      return mix(col, fc, clamp(f + lowAmt * 0.6, 0.0, 1.0));
    }`;

  // Concrete rooftop textures: color map with tiles and stains, roughness map with puddles.
  function rooftopTextures() {
    const N = 1024, r = rng(55);
    const c = document.createElement('canvas'); c.width = c.height = N;
    const x = c.getContext('2d');
    x.fillStyle = '#2a2830'; x.fillRect(0, 0, N, N);
    for (let i = 0; i < 9000; i++) { const v = 30 + r() * 30 | 0; x.fillStyle = 'rgba(' + v + ',' + v + ',' + (v + 6) + ',0.35)'; x.fillRect(r() * N, r() * N, 2 + r() * 5, 2 + r() * 5); }
    for (let i = 0; i < 40; i++) { const g = x.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(10,8,14,0.45)'); g.addColorStop(1, 'rgba(10,8,14,0)'); x.save(); x.translate(r() * N, r() * N); x.scale(30 + r() * 90, 30 + r() * 90); x.fillStyle = g; x.beginPath(); x.arc(0, 0, 1, 0, 7); x.fill(); x.restore(); }
    x.strokeStyle = 'rgba(8,6,12,0.8)'; x.lineWidth = 3;
    for (let i = 0; i <= N; i += 64) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, N); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(N, i); x.stroke(); }
    const rc = document.createElement('canvas'); rc.width = rc.height = 512;
    const y = rc.getContext('2d');
    y.fillStyle = '#b0b0b0'; y.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 14; i++) {
      const g = y.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(25,25,25,1)'); g.addColorStop(0.75, 'rgba(40,40,40,0.9)'); g.addColorStop(1, 'rgba(40,40,40,0)');
      y.save(); y.translate(r() * 512, r() * 512); y.rotate(r() * 3); y.scale(30 + r() * 60, 12 + r() * 22); y.fillStyle = g; y.beginPath(); y.arc(0, 0, 1, 0, 7); y.fill(); y.restore();
    }
    const map = new THREE.CanvasTexture(c); map.encoding = THREE.sRGBEncoding; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
    const rough = new THREE.CanvasTexture(rc); rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
    return { map, rough };
  }

  function verticalSign(word, color) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 512;
    const x = c.getContext('2d');
    x.strokeStyle = color; x.lineWidth = 6; x.shadowColor = color; x.shadowBlur = 10;
    x.strokeRect(10, 10, 108, 492);
    x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
    const n = word.length, step = 470 / n;
    x.font = '900 ' + Math.min(90, step * 0.9 | 0) + 'px "Segoe UI", Arial, sans-serif';
    for (let i = 0; i < n; i++) x.fillText(word[i], 64, 26 + step * (i + 0.5));
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding;
    return t;
  }
  function haloTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.4, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  function buildCity(renderer, time) {
    const T = {
      name: 'NEON CITY', fog: 0x1c0b30, fogDensity: 0.0009, exposure: 1.0, bloom: 0.75,
      hemiSky: 0x7a5cff, hemiGround: 0x2a0830, hemi: 0.6, key: 0xffd8f0, keyInt: 1.5,
      fillA: 0xff2a9d, fillB: 0x18e0ff, fillInt: 30,
      neon1: hdr(0xff2fa0, 3.2), neon2: hdr(0x22e6ff, 3.0), neon3: hdr(0xffc23a, 3.0),
      rubber: hdr(0xff3a6a, 2.2), lamp: 0xffd23a, wallMetal: 0xb4b8cc, art: 'city', cabinet: 0x14102a,
    };
    const g = new THREE.Group();
    g.add(skyDome(new THREE.Color(0x05020e), new THREE.Color(0x2a0c46), new THREE.Color(0x12051e)));
    T.envMap = envMapFrom(renderer, new THREE.Color(0x3a1a66), new THREE.Color(0x6a2290), new THREE.Color(0x3a1020), [
      { x: 0, y: 30, z: 0, w: 30, h: 30, c: new THREE.Color(1.4, 1.2, 1.6) },
      { x: 40, y: 8, z: 0, w: 14, h: 50, c: new THREE.Color(0.2, 3.0, 3.6) },
      { x: -40, y: 8, z: 10, w: 14, h: 50, c: new THREE.Color(3.6, 0.3, 2.0) },
      { x: 0, y: 6, z: -40, w: 50, h: 8, c: new THREE.Color(3.6, 1.8, 0.3) },
      { x: 20, y: 4, z: 35, w: 30, h: 6, c: new THREE.Color(2.0, 0.6, 3.0) },
    ]);
    const GROUND = -420, ROOF = -36, CX = 0.8, CZ = -21;
    const r = rng(1234);

    // --- Streets far below ---------------------------------------------------------
    const groundMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms({ uTime: time }),
      vertexShader: `varying vec3 vWP;
        void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform float uTime; varying vec3 vWP;
        ${HFOG}
        ${GLSL_NOISE}
        void main(){
          vec2 p = vWP.xz / 60.0;
          vec2 d = abs(fract(p) - 0.5);
          float sx = smoothstep(0.08, 0.0, d.x), sz = smoothstep(0.08, 0.0, d.y);
          vec3 col = vec3(0.012, 0.008, 0.025) + max(sx, sz) * vec3(1.0, 0.42, 0.08) * 1.6;
          float carsX = step(0.9, fract(vWP.x / 7.0 + uTime * (0.6 + hh(vec2(floor(p.y), 3.0))))) * sz;
          float carsZ = step(0.9, fract(vWP.z / 7.0 - uTime * (0.6 + hh(vec2(floor(p.x), 7.0))))) * sx;
          col += carsX * vec3(4.0, 0.6, 0.3) + carsZ * vec3(3.0, 3.0, 4.0);
          gl_FragColor = vec4(heightFog(col, vWP), 1.0);
        }`,
      fog: true,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), groundMat);
    ground.rotation.x = -Math.PI / 2; ground.position.y = GROUND;
    g.add(ground);

    // --- Buildings: tiered towers with three facade styles --------------------------------
    // type 0: small grid windows, 1: horizontal window bands, 2: glass curtain wall.
    const parts = [];
    parts.push({ x: CX, z: CZ, w: 118, d: 150, bot: GROUND, top: ROOF - 0.4, seed: 0.5, trim: 0, type: 1 });
    const towers = [];
    for (let i = -19; i <= 19; i++) for (let j = -19; j <= 17; j++) {
      const x = CX + i * 58 + (r() - 0.5) * 8, z = CZ + j * 58 + (r() - 0.5) * 8;
      if (Math.abs(x - CX) < 92 && Math.abs(z - CZ) < 108) continue;
      if (r() < 0.1) continue;
      const dist = Math.hypot(x - CX, z - CZ);
      const w = 22 + r() * 26, d = 22 + r() * 26;
      let top = GROUND + 60 + Math.pow(r(), 1.5) * 300;
      if (dist < 260) top = Math.min(top, ROOF - 30 - r() * 110);
      else if (dist > 330 && r() < 0.4) top += r() * 230;
      const type = r() < 0.45 ? 0 : r() < 0.55 ? 1 : 2, seed = r(), trim = Math.floor(r() * 3);
      const h = top - GROUND;
      const n = h > 220 ? (r() < 0.6 ? 3 : 2) : (r() < 0.35 ? 2 : 1);
      let bot = GROUND;
      for (let k = 0; k < n; k++) {
        const s = 1 - k * 0.24;
        const tk = k === n - 1 ? top : GROUND + h * (k + 1) / n * (0.85 + r() * 0.2);
        parts.push({ x, z, w: w * s, d: d * s, bot, top: tk, seed: seed + k * 0.13, trim, type });
        bot = tk;
      }
      const ts = 1 - (n - 1) * 0.24;
      if (h > 300 && r() < 0.5) parts.push({ x, z, w: 1.6, d: 1.6, bot: top, top: top + 25 + r() * 30, seed: seed + 0.7, trim, type: 0 });
      towers.push({ x, z, w, d, tw: w * ts, td: d * ts, top, dist });
    }
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), PV = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
    const bGeo = new THREE.BoxGeometry(1, 1, 1);
    bGeo.translate(0, 0.5, 0);
    const info = new Float32Array(parts.length * 4);
    parts.forEach((b, i) => { info[i * 4] = b.seed; info[i * 4 + 1] = b.top; info[i * 4 + 2] = b.trim; info[i * 4 + 3] = b.type; });
    bGeo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4));
    const bMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms({ uTime: time }),
      extensions: { derivatives: true },
      vertexShader: `attribute vec4 aInfo; varying vec3 vWP; varying vec3 vN; varying vec4 vInfo; varying vec3 vLocal; varying vec3 vScale;
        void main(){ vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vWP = wp.xyz; vN = normal; vInfo = aInfo; vLocal = position;
          vScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform float uTime; varying vec3 vWP; varying vec3 vN; varying vec4 vInfo; varying vec3 vLocal; varying vec3 vScale;
        ${HFOG}
        float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          float seed = vInfo.x, top = vInfo.y, type = vInfo.w;
          vec3 trimC = vInfo.z < 0.5 ? vec3(3.2, 0.25, 1.4) : (vInfo.z < 1.5 ? vec3(0.15, 2.2, 3.2) : vec3(1.8, 0.5, 3.2));
          float h01 = clamp((vWP.y + 420.0) / 480.0, 0.0, 1.0);
          vec3 base = type > 1.5 ? mix(vec3(0.008, 0.012, 0.026), vec3(0.026, 0.038, 0.075), h01) : mix(vec3(0.007, 0.006, 0.012), vec3(0.03, 0.026, 0.05), h01);
          // Each facade orientation gets its own light level, so the towers read as volumes.
          float face = vN.y > 0.5 ? 0.9 : (vN.z > 0.5 ? 1.0 : (vN.x < -0.5 ? 0.75 : (vN.x > 0.5 ? 0.5 : 0.38)));
          vec3 col;
          if (vN.y > 0.5) {
            col = base * 1.2;
          } else {
            float u = abs(vN.x) > 0.5 ? vWP.z : vWP.x;
            float sideSeed = seed * 91.7 + vN.x * 3.1 + vN.z * 7.3;
            vec2 cs = type < 0.5 ? vec2(1.25, 1.7) : (type < 1.5 ? vec2(4.0, 1.9) : vec2(2.4, 2.2));
            vec2 cell = vec2(u / cs.x, vWP.y / cs.y);
            vec2 id = floor(cell), f = fract(cell);
            vec2 fw = fwidth(cell);
            float lod = smoothstep(0.3, 0.9, max(fw.x, fw.y));
            vec2 lo = type < 0.5 ? vec2(0.2, 0.25) : (type < 1.5 ? vec2(0.02, 0.3) : vec2(0.05, 0.06));
            vec2 hi = type < 1.5 ? vec2(1.0 - lo.x, 0.76) : vec2(0.95, 0.94);
            vec2 aa = fw * 0.8 + 0.002;
            vec2 m = smoothstep(lo - aa, lo + aa, f) * (1.0 - smoothstep(hi - aa, hi + aa, f));
            float win = m.x * m.y;
            // Offices: whole floors lit in cool white. Homes: scattered warm windows.
            float office = (type > 1.5 || hh(vec2(id.y * 0.13, sideSeed + 5.0)) > 0.8) ? 1.0 : 0.0;
            float floorOn = step(0.42, hh(vec2(id.y, sideSeed)));
            float blockOn = step(0.3, hh(vec2(floor(id.x / 5.0), id.y * 0.37 + sideSeed)));
            float winOn = step(0.4, hh(id + sideSeed));
            float lit = mix(floorOn * blockOn * winOn, floorOn * step(0.12, hh(id + sideSeed)), office);
            float k = hh(id * 1.7 + 3.0 + seed);
            vec3 warm = mix(vec3(1.9, 1.02, 0.4), vec3(1.8, 1.42, 0.92), hh(id + 9.0));
            vec3 wc = mix(warm, vec3(1.2, 1.36, 1.6), office);
            if (k > 0.988) wc = vec3(0.35, 1.3, 2.0); else if (k > 0.978) wc = vec3(2.0, 0.45, 1.4);
            // Curtains and interiors: some windows half covered, all with their own brightness.
            float curtain = step(0.7, hh(id * 3.1 + seed)) * step(f.y, 0.5 * (hi.y + lo.y));
            wc *= (0.35 + 0.65 * hh(id * 2.3 + seed)) * (1.0 - curtain * 0.7) * mix(1.0, 0.8, office);
            vec3 unlit = type > 1.5 ? vec3(0.022, 0.04, 0.075) + vec3(0.05, 0.02, 0.07) * h01 : vec3(0.008, 0.01, 0.018);
            vec3 detailed = base * face + win * mix(unlit * face, wc, lit);
            float area = (hi.x - lo.x) * (hi.y - lo.y);
            vec3 avg = base * face + area * (unlit * face + (type > 1.5 ? vec3(1.1, 1.2, 1.4) * 0.12 : vec3(1.5, 1.05, 0.6) * 0.15));
            col = mix(detailed, avg, lod);
            // Corner rim light: warm city glow down low, cool sky up high.
            float edgeD = abs(vN.x) > 0.5 ? (0.5 - abs(vLocal.z)) * vScale.z : (0.5 - abs(vLocal.x)) * vScale.x;
            col += mix(vec3(0.45, 0.2, 0.07), vec3(0.08, 0.08, 0.18), h01) * smoothstep(1.0, 0.0, edgeD) * 0.6;
            // Lit ledge on each tier, sometimes a neon band below it.
            float dt = top - vWP.y;
            col += (fract(seed * 3.7) < 0.5 ? vec3(1.4, 1.15, 0.8) : trimC) * smoothstep(0.9, 0.0, dt) * 0.8;
            col += trimC * 0.5 * smoothstep(0.7, 0.0, abs(dt - 5.0)) * step(0.75, fract(seed * 5.3));
            col += vec3(0.9, 0.35, 0.1) * exp(-(vWP.y + 420.0) / 45.0) * 0.7 * face;
          }
          gl_FragColor = vec4(heightFog(col, vWP), 1.0);
        }`,
      fog: true,
    });
    const inst = new THREE.InstancedMesh(bGeo, bMat, parts.length);
    parts.forEach((b, i) => { M.makeScale(b.w, b.top - b.bot, b.d); M.setPosition(b.x, b.bot, b.z); inst.setMatrixAt(i, M); });
    inst.frustumCulled = false;
    g.add(inst);

    // Rooftop clutter on the other towers: machine rooms, water tanks, antennas and red aircraft lights.
    const boxes = [], tanks = [], masts = [], redA = [], redB = [];
    for (const t of towers) {
      const nb = 1 + Math.floor(r() * 3);
      for (let k = 0; k < nb; k++) {
        const bw = t.tw * (0.15 + r() * 0.25), bd = t.td * (0.15 + r() * 0.25), bh = 1.5 + r() * 4;
        boxes.push([t.x + (r() - 0.5) * (t.tw - bw) * 0.8, t.top, t.z + (r() - 0.5) * (t.td - bd) * 0.8, bw, bh, bd]);
      }
      if (r() < 0.25) tanks.push([t.x + (r() - 0.5) * t.tw * 0.5, t.top, t.z + (r() - 0.5) * t.td * 0.5]);
      if (t.top > -230) {
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) (r() < 0.5 ? redA : redB).push([t.x + sx * t.tw * 0.47, t.top + 0.6, t.z + sz * t.td * 0.47]);
        if (r() < 0.45) { const mh = 12 + r() * 26, mx = t.x + (r() - 0.5) * t.tw * 0.4, mz = t.z + (r() - 0.5) * t.td * 0.4; masts.push([mx, t.top, mz, mh]); (r() < 0.5 ? redA : redB).push([mx, t.top + mh, mz]); }
      }
    }
    const fill = (geo, mat, list, setter) => { const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)); list.forEach((v, i) => { setter(v); im.setMatrixAt(i, M); }); im.count = list.length; im.frustumCulled = false; g.add(im); return im; };
    const cube = new THREE.BoxGeometry(1, 1, 1); cube.translate(0, 0.5, 0);
    fill(cube, new THREE.MeshStandardMaterial({ color: 0x1e1e28, roughness: 0.8, metalness: 0.3 }), boxes, v => { M.makeScale(v[3], v[4], v[5]); M.setPosition(v[0], v[1], v[2]); });
    const tankGeo = new THREE.CylinderGeometry(3, 3, 6, 12); tankGeo.translate(0, 5, 0);
    fill(tankGeo, new THREE.MeshStandardMaterial({ color: 0x2c2224, roughness: 0.9 }), tanks, v => { M.makeTranslation(v[0], v[1], v[2]); });
    const mastGeo = new THREE.CylinderGeometry(0.25, 0.5, 1, 6); mastGeo.translate(0, 0.5, 0);
    fill(mastGeo, new THREE.MeshStandardMaterial({ color: 0x40424c, roughness: 0.5, metalness: 0.8 }), masts, v => { M.makeScale(1, v[3], 1); M.setPosition(v[0], v[1], v[2]); });
    const redGeo = new THREE.SphereGeometry(0.7, 8, 6);
    const redMeshA = fill(redGeo, new THREE.MeshBasicMaterial({ color: hdr(0xff1a10, 7) }), redA, v => { M.makeTranslation(v[0], v[1], v[2]); });
    const redMeshB = fill(redGeo, new THREE.MeshBasicMaterial({ color: hdr(0xff1a10, 7) }), redB, v => { M.makeTranslation(v[0], v[1], v[2]); });

    // --- Rooftop under the table -----------------------------------------------------------
    const rt = rooftopTextures();
    rt.map.repeat.set(4, 5); rt.rough.repeat.set(3, 4);
    const roofMat = new THREE.MeshStandardMaterial({ map: rt.map, roughness: 0.42, metalness: 0.25, envMapIntensity: 1.3 });
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(118, 150), roofMat);
    roof.rotation.x = -Math.PI / 2; roof.position.set(CX, ROOF, CZ); roof.receiveShadow = true;
    g.add(roof);
    const concrete = new THREE.MeshStandardMaterial({ color: 0x3a3844, roughness: 0.85, metalness: 0.1 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x6a6e7c, roughness: 0.45, metalness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 0.6, metalness: 0.5 });
    const add = (geo, mat, x, y, z, ry) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); if (ry) m.rotation.y = ry; m.castShadow = m.receiveShadow = true; g.add(m); return m; };
    // Parapet with a neon edge.
    const pink = new THREE.MeshBasicMaterial({ color: hdr(0xff2fa0, 3) }), cyan = new THREE.MeshBasicMaterial({ color: hdr(0x22e6ff, 3) });
    for (const [px, pz, pw, pd] of [[CX, CZ - 75, 120, 1.4], [CX, CZ + 75, 120, 1.4], [CX - 59, CZ, 1.4, 150], [CX + 59, CZ, 1.4, 150]]) {
      add(new THREE.BoxGeometry(pw, 3.2, pd), concrete, px, ROOF + 1.6, pz);
      add(new THREE.BoxGeometry(pw + 0.1, 0.25, pd + 0.1), pz < CZ ? cyan : pink, px, ROOF + 3.3, pz);
    }
    // Air conditioning units with fans.
    const fans = [];
    for (const [ax, az] of [[-36, -62], [-36, -44], [-40, -14], [40, -58], [42, -34], [40, -4], [-32, 22], [36, 26], [-44, 40]]) {
      add(new THREE.BoxGeometry(9, 4, 6.5), metal, ax, ROOF + 2, az);
      add(new THREE.BoxGeometry(9.4, 0.4, 6.9), dark, ax, ROOF + 0.2, az);
      for (const off of [-2.2, 2.2]) {
        add(new THREE.CylinderGeometry(1.9, 1.9, 0.3, 20), dark, ax + off, ROOF + 4.1, az);
        const fan = add(new THREE.BoxGeometry(3.4, 0.12, 0.5), metal, ax + off, ROOF + 4.3, az);
        fans.push(fan);
      }
    }
    // Water tank on legs.
    add(new THREE.CylinderGeometry(7, 7, 11, 28), new THREE.MeshStandardMaterial({ color: 0x4a3a34, roughness: 0.9 }), -38, ROOF + 11.5, -86);
    add(new THREE.ConeGeometry(7.4, 3, 28), dark, -38, ROOF + 18.5, -86);
    for (const [lx, lz] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) add(new THREE.CylinderGeometry(0.4, 0.4, 6, 8), metal, -38 + lx, ROOF + 3, -86 + lz);
    // Antenna mast with a blinking light.
    add(new THREE.CylinderGeometry(0.35, 0.7, 46, 8), metal, 44, ROOF + 23, -84);
    for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(7 - k, 0.3, 0.3), metal, 44, ROOF + 12 + k * 9, -84);
    const beacon = add(new THREE.SphereGeometry(0.9, 12, 8), new THREE.MeshBasicMaterial({ color: hdr(0xff2020, 6) }), 44, ROOF + 46.5, -84);
    // Pipes and vents.
    for (let k = 0; k < 3; k++) { const p = add(new THREE.CylinderGeometry(0.7, 0.7, 34, 12), metal, -36, ROOF + 0.9 + k * 1.6, 48); p.rotation.z = Math.PI / 2; }
    for (const [vx, vz] of [[20, 50], [26, 46], [-50, -30], [50, 10]]) add(new THREE.CylinderGeometry(1.1, 1.1, 5, 12), metal, vx, ROOF + 2.5, vz);
    // Stair house with a lit door.
    add(new THREE.BoxGeometry(14, 9, 12), concrete, 40, ROOF + 4.5, 44);
    add(new THREE.PlaneGeometry(3, 5.5), new THREE.MeshBasicMaterial({ color: hdr(0xffb060, 2.5) }), 36, ROOF + 2.8, 50.05);
    const haloTex = haloTexture();

    // Wet-roof reflections: soft smears of the neon sources on the floor.
    const smear = (x, z, w, d, col, ry) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: haloTex, color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.rotation.z = ry || 0; m.position.set(x, ROOF + 0.06, z); m.renderOrder = 1; g.add(m);
    };
    for (const k of [-45, -15, 15, 45]) { smear(CX + k, CZ - 71, 34, 8, new THREE.Color(0.04, 0.35, 0.45)); smear(CX + k, CZ + 71, 34, 8, new THREE.Color(0.45, 0.03, 0.25)); }
    for (const k of [-55, -20, 15, 50]) { smear(CX - 55.5, CZ + k, 8, 40, new THREE.Color(0.45, 0.03, 0.25)); smear(CX + 55.5, CZ + k, 8, 40, new THREE.Color(0.45, 0.03, 0.25)); }
    smear(36, 54, 6, 14, new THREE.Color(0.5, 0.3, 0.12));
    smear(44, -80, 10, 10, new THREE.Color(0.5, 0.03, 0.03));

    // --- Vertical neon signs on the facades (with a soft light spill on the wall) --------------
    const words = ['HOTEL', 'RAMEN', 'NEON', 'ARCADE', 'BAR', 'CLUB', '2099', 'OPEN', 'SYNTH', 'TILT', 'LUCKY'];
    const colors = ['#ff2fa0', '#22e6ff', '#ffc23a', '#b060ff', '#3aff8a'];
    const texCache = {};
    const signs = [];
    const cands = towers.filter(t => t.dist > 110 && t.dist < 650 && t.top > -330);
    for (let i = 0; i < 70 && cands.length; i++) {
      const t = cands[Math.floor(r() * cands.length)];
      const word = words[Math.floor(r() * words.length)], col = colors[Math.floor(r() * colors.length)];
      const key = word + col;
      const tex = texCache[key] || (texCache[key] = verticalSign(word, col));
      const tint = new THREE.Color(col);
      // Face the table: pick the facade that looks toward it.
      const dx = CX - t.x, dz = CZ - t.z;
      let px, pz, ry;
      if (Math.abs(dx) > Math.abs(dz)) { ry = dx > 0 ? Math.PI / 2 : -Math.PI / 2; px = t.x + Math.sign(dx) * (t.w / 2 + 0.4); pz = t.z + (r() - 0.5) * t.d * 0.6; }
      else { ry = dz > 0 ? 0 : Math.PI; pz = t.z + Math.sign(dz) * (t.d / 2 + 0.4); px = t.x + (r() - 0.5) * t.w * 0.6; }
      const hgt = 14 + r() * 10;
      const py = Math.max(GROUND + 40, t.top - hgt / 2 - 4 - r() * 40);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(hgt / 4, hgt), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(3.2, 3.2, 3.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.set(px, py, pz); m.rotation.y = ry; g.add(m);
      const h2 = new THREE.Mesh(new THREE.PlaneGeometry(hgt * 0.9, hgt * 1.5), new THREE.MeshBasicMaterial({ map: haloTex, color: tint.clone().multiplyScalar(0.35), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      h2.position.set(px - Math.sin(ry) * 0.2, py, pz - Math.cos(ry) * 0.2); h2.rotation.y = ry; g.add(h2);
      signs.push({ m, h2, ph: r() * 10, flicker: r() < 0.25 });
    }

    // --- Holographic rings spinning around the table ---------------------------------------
    const holo = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(42 + i * 7, 0.12, 6, 160, Math.PI * (1.1 + i * 0.3)),
        new THREE.MeshBasicMaterial({ color: i === 1 ? hdr(0xff2fa0, 2.4) : hdr(0x22e6ff, 2.4), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
      t.rotation.x = Math.PI / 2; t.position.y = -8 - i * 6;
      holo.add(t);
    }
    holo.position.set(CX, 0, CZ);
    g.add(holo);

    // --- Flying traffic: two-way sky lanes marked by beacons; cars travel in small platoons ----------
    // Each car: dark body, white headlights in front, red tail lights and a short red trail behind.
    const lanes = [], laneCands = [];
    for (let j = -10; j <= 9; j++) { const c = CZ + j * 58 + 29; if (Math.abs(c - CZ) > 85) laneCands.push({ alongX: true, c, d: Math.abs(c - CZ) }); }
    for (let i = -10; i <= 9; i++) { const c = CX + i * 58 + 29; if (Math.abs(c - CX) > 68) laneCands.push({ alongX: false, c, d: Math.abs(c - CX) }); }
    laneCands.sort((p, q) => p.d - q.d);
    const nearL = laneCands.slice(0, 12), farL = laneCands.slice(12);
    for (let i = 0; i < 9; i++) lanes.push(Object.assign({ y: -55 - r() * 90 }, nearL.splice(Math.floor(r() * nearL.length), 1)[0]));
    for (let i = 0; i < 9; i++) lanes.push(Object.assign({ y: -130 - r() * 190 }, farL.splice(Math.floor(r() * farL.length), 1)[0]));
    const cars = [], marks = [];
    for (const ln of lanes) {
      for (const dir of [1, -1]) {
        const v = (55 + r() * 60) * dir, off = 2.4 * dir;
        const np = 3 + Math.floor(r() * 2);
        for (let k = 0; k < np; k++) {
          const p0 = -1200 + r() * 2400, nc = 2 + Math.floor(r() * 4);
          for (let q = 0; q < nc; q++) cars.push({ alongX: ln.alongX, c: ln.c + off, y: ln.y + (r() - 0.5) * 0.6, p: p0 - q * (8 + r() * 4) * dir, v });
        }
      }
      for (let p = -1200; p <= 1200; p += 34) marks.push(ln.alongX ? [p, ln.y - 1.5, ln.c] : [ln.c, ln.y - 1.5, p]);
    }
    const NC = cars.length;
    const carBody = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x24262f, roughness: 0.35, metalness: 0.7 }), NC);
    const carHead = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: hdr(0xfff2dc, 7) }), NC);
    const carTail = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: hdr(0xff2010, 6) }), NC);
    const trailGeo = new THREE.BoxGeometry(1, 1, 1);
    { const p = trailGeo.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = p.getX(i) > 0 ? 1 : 0; c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k; } trailGeo.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    const carTrail = new THREE.InstancedMesh(trailGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.06, 0.04), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), NC);
    for (const im of [carBody, carHead, carTail, carTrail]) { im.frustumCulled = false; g.add(im); }
    const Lb = new THREE.Matrix4().makeScale(5, 1.3, 2.3);
    const Lh = new THREE.Matrix4().makeTranslation(2.6, 0.1, 0).multiply(new THREE.Matrix4().makeScale(0.3, 0.35, 1.9));
    const Lt = new THREE.Matrix4().makeTranslation(-2.6, 0.1, 0).multiply(new THREE.Matrix4().makeScale(0.3, 0.3, 2.0));
    const Lr = new THREE.Matrix4().makeTranslation(-7.2, 0.1, 0).multiply(new THREE.Matrix4().makeScale(9, 0.25, 1.4));
    const CM = new THREE.Matrix4(), PM = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1);
    const markMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.3, 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 1.4) }), marks.length);
    marks.forEach((m, i) => { M.makeTranslation(m[0], m[1], m[2]); markMesh.setMatrixAt(i, M); });
    markMesh.frustumCulled = false; g.add(markMesh);

    // --- Searchlight beams ---------------------------------------------------------------
    const beams = [];
    // Narrow at the lamp, widening upward. The shader fakes a volume of hazy air: brighter toward the
    // beam axis (soft edges), fading with distance from the lamp, with slowly drifting dust.
    const beamGeo = new THREE.CylinderGeometry(26, 1.6, 640, 24, 16, true);
    beamGeo.translate(0, 320, 0);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      vertexShader: `varying vec3 vWP; varying vec3 vN; varying float vH;
        void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vH = position.y / 640.0;
          gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `uniform float uTime; varying vec3 vWP; varying vec3 vN; varying float vH;
        ${GLSL_NOISE}
        void main(){
          vec3 V = normalize(cameraPosition - vWP);
          float core = pow(abs(dot(normalize(vN), V)), 2.2);
          float along = pow(1.0 - vH, 1.8) * smoothstep(0.0, 0.02, vH);
          float dust = 0.7 + 0.3 * fbm(vec2(vWP.y * 0.015 - uTime * 0.12, (vWP.x + vWP.z) * 0.02));
          gl_FragColor = vec4(vec3(0.78, 0.82, 0.9) * 0.34 * core * along * dust, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const lampMat = new THREE.MeshBasicMaterial({ map: haloTexture(), color: new THREE.Color(2.2, 2.3, 2.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(beamGeo, beamMat);
      const a = i / 5 * Math.PI * 2;
      b.position.set(CX + Math.cos(a) * 380, -250, CZ + Math.sin(a) * 380);
      g.add(b);
      const lamp = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampMat.map, color: lampMat.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      lamp.scale.set(14, 14, 1); lamp.position.copy(b.position);
      g.add(lamp);
      beams.push({ b, ph: r() * 6 });
    }

    // --- Elevated monorail: two lines on tall pillars, trains with lit windows gliding through -----
    const railMat = new THREE.MeshStandardMaterial({ color: 0x24242e, roughness: 0.5, metalness: 0.7 });
    const trains = [];
    const monorail = (alongX, c, y, len, speed, nCars, seedC) => {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 3.2, 1.6, alongX ? 3.2 : len), railMat);
      beam.position.set(alongX ? CX : c, y, alongX ? c : CZ); g.add(beam);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.25, 0.2, alongX ? 0.25 : len), new THREE.MeshBasicMaterial({ color: hdr(0x22e6ff, 2.5) }));
      strip.position.set(alongX ? CX : c + 1.7, y - 0.4, alongX ? c + 1.7 : CZ); g.add(strip);
      const pil = new THREE.CylinderGeometry(1.3, 1.8, y - GROUND, 8); pil.translate(0, (y - GROUND) / 2, 0);
      for (let k = -len / 2; k <= len / 2; k += 90) { const m = new THREE.Mesh(pil, railMat); m.position.set(alongX ? CX + k : c, GROUND, alongX ? c : CZ + k); g.add(m); }
      // Train: cars with a window band and head/tail lights.
      const train = new THREE.Group();
      const carGeo = new THREE.BoxGeometry(13, 3.6, 3.4), winGeo = new THREE.BoxGeometry(12, 1.0, 3.5);
      const carMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd8, roughness: 0.35, metalness: 0.6 });
      const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.9, 1.3) });
      for (let k = 0; k < nCars; k++) {
        const car = new THREE.Mesh(carGeo, carMat); car.position.set(-k * 13.8, 2.8, 0); train.add(car);
        const win = new THREE.Mesh(winGeo, winMat); win.position.set(-k * 13.8, 3.2, 0); train.add(win);
      }
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.7, 2.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6, 5) })); head.position.set(6.6, 2.6, 0); train.add(head);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 2.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.2) })); tail.position.set(-(nCars - 1) * 13.8 - 6.6, 2.6, 0); train.add(tail);
      if (!alongX) train.rotation.y = speed > 0 ? -Math.PI / 2 : Math.PI / 2; else if (speed < 0) train.rotation.y = Math.PI;
      g.add(train);
      trains.push({ train, alongX, c, y, len, speed, p: (seedC - 0.5) * len });
    };
    monorail(true, CZ - 215, -42, 2600, 62, 6, 0.2);
    monorail(false, CX + 165, -70, 2600, -48, 5, 0.7);

    // --- Haze layers between the streets and the rooftops ----------------------------------
    const hazeMat = (col, a, y) => new THREE.ShaderMaterial({
      uniforms: { uTime: time, uCol: { value: col }, uA: { value: a } },
      vertexShader: 'varying vec3 vWP; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: `uniform float uTime, uA; uniform vec3 uCol; varying vec3 vWP;
        ${GLSL_NOISE}
        void main(){
          vec2 p = vWP.xz / 260.0 + vec2(uTime * 0.008, uTime * 0.005);
          float n = fbm(p + fbm(p * 1.7 + ${y.toFixed(1)}) * 0.8);
          float fade = smoothstep(1300.0, 350.0, length(vWP.xz - cameraPosition.xz));
          gl_FragColor = vec4(uCol * smoothstep(0.3, 0.8, n) * uA * fade, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    for (const [y, col, a] of [[-390, new THREE.Color(1.0, 0.35, 0.12), 0.35], [-300, new THREE.Color(0.7, 0.2, 0.4), 0.22], [-190, new THREE.Color(0.35, 0.15, 0.55), 0.14]]) {
      const hz = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), hazeMat(col, a, y));
      hz.rotation.x = -Math.PI / 2; hz.position.y = y; hz.renderOrder = 1;
      g.add(hz);
    }

    // --- Rain streaks and splashes on the rooftop --------------------------------------------
    const NR = 3200;
    const rg = new THREE.BufferGeometry();
    const rp = new Float32Array(NR * 6), re = new Float32Array(NR * 2);
    for (let i = 0; i < NR; i++) {
      const x = r(), y = r(), z = r();
      rp.set([x, y, z, x, y, z], i * 6); re[i * 2] = 0; re[i * 2 + 1] = 1;
    }
    rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    rg.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));
    const rainMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      vertexShader: `uniform float uTime; attribute float aEnd; varying float vA;
        void main(){
          vec3 size = vec3(200.0, 120.0, 220.0), mn = vec3(-99.0, -36.0, -150.0);
          vec3 vel = vec3(-6.0, -95.0, 4.0);
          vec3 p = mn + mod(position * size + vel * uTime * (0.8 + position.x * 0.4), size);
          p -= normalize(vel) * aEnd * 2.4;
          vA = 1.0 - aEnd * 0.8;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(vec3(0.22, 0.25, 0.4) * vA, 1.0); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const rain = new THREE.LineSegments(rg, rainMat);
    rain.frustumCulled = false;
    g.add(rain);
    const NSP = 700;
    const sg = new THREE.BufferGeometry();
    const sp = new Float32Array(NSP * 3);
    for (let i = 0; i < NSP; i++) sp.set([r(), r(), r()], i * 3);
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const splashMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      vertexShader: `uniform float uTime; varying float vA;
        float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          float ph = uTime * (1.5 + position.z) + position.x * 13.0;
          float cyc = floor(ph), f = fract(ph);
          vec3 p = vec3(${(CX - 57).toFixed(1)} + hh(vec2(cyc, position.y)) * 114.0, ${(ROOF + 0.15).toFixed(2)}, ${(CZ - 73).toFixed(1)} + hh(vec2(position.y, cyc + 7.0)) * 146.0);
          vA = (1.0 - f) * step(f, 0.35);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(f * 60.0 * 30.0 / max(1.0, -mv.z), 8.0);
        }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float ring = smoothstep(0.5, 0.35, d) * smoothstep(0.2, 0.4, d); gl_FragColor = vec4(vec3(0.5, 0.55, 0.8) * ring * vA, 1.0); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const splashes = new THREE.Points(sg, splashMat);
    splashes.frustumCulled = false;
    g.add(splashes);

    T.update = function (dt, t) {
      holo.rotation.y = t * 0.12;
      holo.children.forEach((c, i) => { c.rotation.z = t * (0.2 + i * 0.13) * (i % 2 ? -1 : 1); });
      for (const f of fans) f.rotation.y += dt * 1.2;
      beacon.visible = Math.sin(t * 3.2) > 0.3;
      for (const s of signs) {
        const on = s.flicker ? (Math.sin(t * 13 + s.ph) > -0.6 || Math.sin(t * 2.1 + s.ph) > 0.2 ? 1 : 0.08) : 1;
        s.m.material.opacity = on; s.h2.material.opacity = on;
      }
      for (let i = 0; i < NC; i++) {
        const c = cars[i];
        c.p += c.v * dt;
        if (c.p > 1200) c.p -= 2400; if (c.p < -1200) c.p += 2400;
        const dir = Math.sign(c.v);
        Q.setFromAxisAngle(UP, c.alongX ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2));
        if (c.alongX) PV.set(c.p, c.y, c.c); else PV.set(c.c, c.y, c.p);
        CM.compose(PV, Q, ONE);
        carBody.setMatrixAt(i, PM.multiplyMatrices(CM, Lb));
        carHead.setMatrixAt(i, PM.multiplyMatrices(CM, Lh));
        carTail.setMatrixAt(i, PM.multiplyMatrices(CM, Lt));
        carTrail.setMatrixAt(i, PM.multiplyMatrices(CM, Lr));
      }
      for (const im of [carBody, carHead, carTail, carTrail]) im.instanceMatrix.needsUpdate = true;
      redMeshA.visible = Math.sin(t * 2.4) > 0.55;
      redMeshB.visible = Math.sin(t * 2.4 + 2.6) > 0.55;
      for (const tr of trains) {
        tr.p += tr.speed * dt;
        const half = tr.len / 2 + 120;
        if (tr.p > half) tr.p -= half * 2; if (tr.p < -half) tr.p += half * 2;
        if (tr.alongX) tr.train.position.set(CX + tr.p, tr.y, tr.c); else tr.train.position.set(tr.c, tr.y, CZ + tr.p);
      }
      for (const b of beams) { b.b.rotation.z = Math.sin(t * 0.3 + b.ph) * 0.5; b.b.rotation.x = Math.cos(t * 0.23 + b.ph) * 0.4; }
    };
    T.group = g;
    return T;
  }

  // ================================================================== VOLCANO
  function buildVolcano(renderer, time) {
    const T = {
      name: 'VOLCANO', fog: 0x2a0d06, fogDensity: 0.0014, exposure: 1.0, bloom: 1.0,
      hemiSky: 0xff8a50, hemiGround: 0x400a00, hemi: 0.4, key: 0xffc890, keyInt: 1.5,
      fillA: 0xff5a10, fillB: 0xffb030, fillInt: 35,
      neon1: hdr(0xff5a10, 3.4), neon2: hdr(0xffc030, 3.0), neon3: hdr(0xff2a10, 3.2),
      rubber: hdr(0xff6a10, 2.4), lamp: 0xff8a20, wallMetal: 0xa89890, art: 'volcano', cabinet: 0x1a0d08,
    };
    const g = new THREE.Group();
    g.add(skyDome(new THREE.Color(0.03, 0.005, 0.0), new THREE.Color(0.35, 0.08, 0.02), new THREE.Color(0.25, 0.05, 0.0)));
    T.envMap = envMapFrom(renderer, new THREE.Color(0.08, 0.02, 0.01), new THREE.Color(0.6, 0.15, 0.04), new THREE.Color(1.2, 0.3, 0.05), [
      { x: 0, y: 30, z: 0, w: 30, h: 30, c: new THREE.Color(1.6, 1.2, 0.9) },
      { x: 0, y: -30, z: 0, w: 80, h: 80, c: new THREE.Color(3.0, 0.8, 0.1) },
      { x: 40, y: 0, z: 10, w: 20, h: 40, c: new THREE.Color(2.5, 0.6, 0.1) },
    ]);
    const LAVA = -70;
    // Lava lake.
    const lavaMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms({ uTime: time }),
      vertexShader: `varying vec3 vWP;
        #include <fog_pars_vertex>
        void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz; vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
        }`,
      fragmentShader: `uniform float uTime; varying vec3 vWP;
        #include <fog_pars_fragment>
        ${GLSL_NOISE}
        void main(){
          vec2 p = vWP.xz / 60.0;
          float n = fbm(p + vec2(uTime * 0.05, uTime * 0.03) + fbm(p * 1.5 - uTime * 0.04) * 1.5);
          float crust = smoothstep(0.38, 0.55, n);
          vec3 hot = mix(vec3(2.2, 0.55, 0.06), vec3(3.2, 1.5, 0.3), smoothstep(0.2, 0.0, abs(n - 0.4)));
          vec3 col = mix(hot, vec3(0.05, 0.015, 0.01), crust);
          col += vec3(1.5, 0.3, 0.04) * smoothstep(0.02, 0.0, abs(n - 0.5));
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }`,
      fog: true,
    });
    const lava = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), lavaMat);
    lava.rotation.x = -Math.PI / 2; lava.position.y = LAVA;
    g.add(lava);

    // The table stands on a rock pillar inside the crater of the volcano: a lava lake all around,
    // steep crater walls with lava streams close to the table, and the outer slopes beyond the rim.
    const timeRef = time;
    const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
    const CX = 0.8, CZ = -21;
    const hFn = (x, z) => {
      const d = Math.hypot(x - CX, z - CZ);
      const dj = d + (fbm(x / 45, z / 45) - 0.5) * 70;
      let h = LAVA - 30 + fbm(x / 60, z / 60) * 45;
      const rim = LAVA + 150 + fbm(x / 90 + 7, z / 90) * 110;
      const up = smooth(105, 250, dj);
      h = h * (1 - up) + rim * up;
      h -= Math.max(0, dj - 290) * 0.55;
      h = Math.max(h, LAVA - 40);
      // Rock pillar holding the table.
      const plateau = d < 46 ? -36.2 + fbm(x / 6, z / 6) * 0.5 : -36.2 - (d - 46) * 1.4 + fbm(x / 9, z / 9) * 4 * Math.min(1, (d - 46) / 10);
      return Math.max(h, plateau);
    };
    const rockC = (x, y, z, c) => { const k = fbm(x / 30, z / 30); c.setRGB(0.06 + k * 0.05, 0.04 + k * 0.03, 0.035 + k * 0.025); };
    const glowFn = (x, y, z) => {
      const d = Math.hypot(x - CX, z - CZ);
      let gl = Math.max(0, 1 - (y - LAVA) / 4) * 0.8;
      // Lava streams running down the inner crater walls.
      if (d > 95 && d < 320 && y > LAVA) {
        const a = Math.atan2(z - CZ, x - CX);
        const s = Math.abs(((a * 7 / Math.PI + fbm(d / 50, a * 3) * 1.4) % 1 + 1) % 1 - 0.5);
        gl += Math.max(0, 1 - s * 9) * 1.2 * smooth(330, 200, d);
      }
      const cr = Math.abs(fbm(x / 22 + 3, z / 22) - 0.5);
      gl += Math.max(0, 1 - cr * 60) * 0.3;
      return Math.min(1.5, gl);
    };
    // Fine mesh for the crater, coarse mesh for the outer slopes (sunk below the lava where the fine one is).
    const craterGeo = terrain(720, 170, CX, CZ, hFn, rockC, glowFn);
    const outerGeo = terrain(4200, 160, 0, -700, (x, z) => Math.hypot(x - CX, z - CZ) < 330 ? LAVA - 60 : hFn(x, z), rockC, glowFn);
    const rockMat = glowMaterial({ roughness: 0.95, metalness: 0.05, flatShading: true, envMapIntensity: 0.35 }, new THREE.Color(1.6, 0.35, 0.03), timeRef);
    const craterMesh = new THREE.Mesh(craterGeo, rockMat); craterMesh.receiveShadow = true;
    g.add(craterMesh, new THREE.Mesh(outerGeo, rockMat));

    // Crater glow and eruption particles.
    const crater = new THREE.PointLight(0xff5010, 0, 3000, 1.2);
    crater.position.set(0.8, 160, -250);
    g.add(crater);
    // Lava bombs: glowing molten drops that cool down in flight (white-yellow -> orange -> dark red),
    // leave a trail of sparks and splash when they land.
    const NB = 260, NS = 1600, NE = NB + NS;
    const eg = new THREE.BufferGeometry();
    const ep = new Float32Array(NE * 3), eh = new Float32Array(NE), es = new Float32Array(NE), ev = [];
    for (let i = 0; i < NE; i++) { ep[i * 3 + 1] = -9999; ev.push({ x: 0, y: -9999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, heat: 0, size: 0, bomb: i < NB }); }
    eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
    eg.setAttribute('aHeat', new THREE.BufferAttribute(eh, 1));
    eg.setAttribute('aSize', new THREE.BufferAttribute(es, 1));
    const emat = new THREE.ShaderMaterial({
      vertexShader: `attribute float aHeat; attribute float aSize; varying float vHeat; varying float vSeed;
        void main(){ vHeat = aHeat; vSeed = fract(position.x * 0.137 + position.z * 0.071);
          vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * 700.0 / max(1.0, -mv.z), 0.0, 72.0); }`,
      fragmentShader: `varying float vHeat; varying float vSeed;
        void main(){
          vec2 p = gl_PointCoord - 0.5;
          float ang = atan(p.y, p.x);
          float r = length(p) * 2.0 * (1.0 + 0.05 * sin(ang * 3.0 + vSeed * 20.0) + 0.035 * sin(ang * 7.0 + vSeed * 41.0));
          float body = smoothstep(1.0, 0.55, r);
          float core = smoothstep(0.75, 0.0, r);
          float glow = smoothstep(1.0, 0.0, r) * 0.35;
          vec3 cool = vec3(0.5, 0.04, 0.0), mid = vec3(3.2, 0.75, 0.06), hot = vec3(5.0, 3.0, 1.0);
          vec3 c = mix(cool, mid, smoothstep(0.0, 0.55, vHeat));
          c = mix(c, hot, smoothstep(0.65, 1.0, vHeat) * core);
          gl_FragColor = vec4(c * (body * (0.45 + 0.55 * core) + glow), 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const erupt = new THREE.Points(eg, emat);
    erupt.frustumCulled = false;
    g.add(erupt);
    let eruptTimer = 6, burst = 0, nextSpark = NB;
    const spark = (x, y, z, vx, vy, vz, heat, size, life) => {
      const e = ev[nextSpark]; nextSpark = nextSpark + 1 >= NE ? NB : nextSpark + 1;
      e.x = x; e.y = y; e.z = z; e.vx = vx; e.vy = vy; e.vz = vz; e.heat = heat; e.size = size; e.life = life;
    };

    // Lava flows creeping down the crater walls behind the table (a scrolling molten surface with a cooling crust).
    const flowMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime; varying vec2 vUv;
        ${GLSL_NOISE}
        void main(){
          vec2 q = vec2(vUv.x * 2.5, vUv.y - uTime * 0.09);
          float n = fbm(q * vec2(1.0, 3.0) + fbm(q * 2.0) * 0.8);
          float across = abs(vUv.x - 0.5) * 2.0;
          float edge = smoothstep(1.0, 0.55 + 0.35 * n, across);
          float crust = smoothstep(0.5, 0.72, n) * (0.4 + 0.6 * across);
          vec3 hot = mix(vec3(3.2, 0.8, 0.08), vec3(4.5, 2.4, 0.6), smoothstep(0.35, 0.0, across) * (1.0 - crust));
          vec3 col = mix(hot, vec3(0.06, 0.02, 0.01), crust);
          float tip = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
          gl_FragColor = vec4(col, edge * tip);
        }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    });
    const flowRng = rng(91);
    for (let f = 0; f < 7; f++) {
      const a0 = -Math.PI / 2 + (f - 3) * 0.34 + (flowRng() - 0.5) * 0.15;
      const N = 60, pos = [], uvs = [], idx = [];
      const d0 = 300 - flowRng() * 30, d1 = 108;
      for (let k = 0; k <= N; k++) {
        const t = k / N, d = d0 + (d1 - d0) * t;
        const a = a0 + Math.sin(t * 5 + f) * 0.05;
        const cx = CX + Math.cos(a) * d, cz = CZ + Math.sin(a) * d;
        const w = (6 + t * 10) * (0.8 + 0.4 * flowRng());
        const px = -Math.sin(a) * w / 2, pz = Math.cos(a) * w / 2;
        for (const sgn of [-1, 1]) {
          const x = cx + px * sgn, z = cz + pz * sgn;
          pos.push(x, hFn(x, z) + 0.8, z); uvs.push(sgn < 0 ? 0 : 1, t * (d0 - d1) / 40);
        }
        if (k < N) { const b = k * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      fg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      fg.setIndex(idx);
      const fm = new THREE.Mesh(fg, flowMat); fm.renderOrder = 1;
      g.add(fm);
    }

    // Embers rising around the table.
    g.add(particleField(2200, [-160, -70, -200, 320, 140, 320], { time, vel: [4, 22, -3], color: new THREE.Color(4, 1.2, 0.2), px: 1.6, seed: 9, wobble: 3 }));
    // Ash falling slowly.
    g.add(particleField(900, [-160, -60, -200, 320, 140, 320], { time, vel: [6, -6, 2], color: new THREE.Color(0.12, 0.1, 0.1), px: 2.2, seed: 21, wobble: 6, additive: false }));
    // Glow under the table from the lava.
    const under = new THREE.PointLight(0xff4a10, 2.5, 160, 1.5);
    under.position.set(0.8, -60, 40);
    g.add(under);

    T.onEruption = null;
    T.update = function (dt, t) {
      eruptTimer -= dt;
      if (eruptTimer < 0) { eruptTimer = 10 + Math.random() * 12; burst = 1.6; if (T.onEruption) T.onEruption(); }
      if (burst > 0) {
        burst -= dt;
        for (let k = 0; k < 5; k++) {
          const e = ev[Math.floor(Math.random() * NB)];
          if (e.life > 0) continue;
          e.x = 0.8 + (Math.random() - 0.5) * 50; e.y = 120; e.z = -250 + (Math.random() - 0.5) * 25;
          const a = Math.random() * Math.PI * 2, s = 8 + Math.random() * 38;
          e.vx = Math.cos(a) * s; e.vz = Math.sin(a) * s + 55; e.vy = 70 + Math.random() * 110;
          e.life = 8; e.heat = 1; e.size = 1.6 + Math.random() * 2.8;
        }
      }
      crater.intensity = 1 + Math.max(0, burst) * 4 + Math.sin(t * 3) * 0.5;
      for (let i = 0; i < NE; i++) {
        const e = ev[i];
        if (e.life > 0) {
          e.life -= dt;
          e.vy -= (e.bomb ? 60 : 40) * dt;
          e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
          e.heat = Math.max(0, e.heat - dt * (e.bomb ? 0.1 : 1.2));
          if (e.bomb) {
            // Trail of sparks.
            if (Math.random() < 0.7) spark(e.x, e.y, e.z, e.vx * 0.15 + (Math.random() - 0.5) * 6, e.vy * 0.15 + (Math.random() - 0.5) * 6, e.vz * 0.15 + (Math.random() - 0.5) * 6, e.heat * 0.9, e.size * (0.18 + Math.random() * 0.2), 0.5 + Math.random() * 0.5);
            // Landing: a splash of droplets.
            if (e.vy < 0 && e.y < hFn(e.x, e.z) + e.size * 0.3) {
              const inLava = e.y < LAVA + 3;
              for (let k = 0; k < (inLava ? 14 : 9); k++) {
                const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 14;
                spark(e.x, e.y + 0.5, e.z, Math.cos(a) * s, 8 + Math.random() * 22, Math.sin(a) * s, Math.min(1, e.heat + 0.25), e.size * (0.2 + Math.random() * 0.25), 0.8 + Math.random() * 0.8);
              }
              e.life = 0;
            }
          }
          if (e.life <= 0) e.y = -9999;
        }
        ep[i * 3] = e.x; ep[i * 3 + 1] = e.y; ep[i * 3 + 2] = e.z;
        eh[i] = e.heat; es[i] = e.life > 0 ? e.size * (e.bomb ? 1 : Math.min(1, e.life * 2)) : 0;
      }
      eg.attributes.position.needsUpdate = true; eg.attributes.aHeat.needsUpdate = true; eg.attributes.aSize.needsUpdate = true;
      under.intensity = 1.6 + Math.sin(t * 2.3) * 0.4 + Math.sin(t * 5.1) * 0.2;
    };
    T.group = g;
    return T;
  }

  // ===================================================================== SNOW
  function buildSnow(renderer, time) {
    const T = {
      name: 'FROST PEAK', fog: 0x4a6288, fogDensity: 0.0012, exposure: 0.8, bloom: 0.7,
      hemiSky: 0xa8c8ff, hemiGround: 0x3a4a68, hemi: 0.55, key: 0xeaf4ff, keyInt: 1.6,
      fillA: 0x6ad8ff, fillB: 0xb08aff, fillInt: 25,
      neon1: hdr(0x5ae0ff, 3.0), neon2: hdr(0xc8a0ff, 2.8), neon3: hdr(0xffffff, 2.6),
      rubber: hdr(0x40c8ff, 2.2), lamp: 0x9ae8ff, wallMetal: 0xc4d0e4, art: 'snow', cabinet: 0x2a3550,
    };
    const g = new THREE.Group();
    g.add(skyDome(new THREE.Color(0.02, 0.04, 0.12), new THREE.Color(0.35, 0.45, 0.65), new THREE.Color(0.5, 0.58, 0.72)));
    T.envMap = envMapFrom(renderer, new THREE.Color(0.2, 0.3, 0.6), new THREE.Color(0.8, 0.9, 1.1), new THREE.Color(1.1, 1.15, 1.25), [
      { x: 0, y: 30, z: 0, w: 30, h: 30, c: new THREE.Color(2.0, 2.2, 2.6) },
      { x: -40, y: 10, z: -20, w: 30, h: 50, c: new THREE.Color(0.4, 2.0, 1.2) },
    ]);
    const hFn = (x, z) => {
      const dx = x - 0.8, dz = z + 21, d = Math.hypot(dx, dz);
      let h = -75 + fbm(x / 160, z / 160) * 60;
      h += Math.max(0, d - 300) * 0.6 * (0.5 + fbm(x / 250 + 3, z / 250 + 1));
      const ridge = 1 - Math.abs(fbm(x / 400, z / 400, 4) - 0.5) * 2;
      h += Math.max(0, d - 600) * ridge * 0.9;
      // Snowy ledge carrying the table.
      const ledge = d < 50 ? -36.2 + fbm(x / 6, z / 6) * 0.4 : -36.2 - (d - 50) * 0.8 + fbm(x / 12, z / 12) * 3 * Math.min(1, (d - 50) / 10);
      return Math.max(h, ledge);
    };
    // Snow: white with cold shadows, wind ripples on the ledge and tiny glints that twinkle.
    const snowC = (x, y, z, c) => {
      const k = fbm(x / 40, z / 40), rockK = y > 250 ? Math.max(0, fbm(x / 30, z / 30) - 0.55) * 3 : 0;
      c.setRGB(0.6 + k * 0.08 - rockK * 0.45, 0.66 + k * 0.07 - rockK * 0.45, 0.78 + k * 0.05 - rockK * 0.45);
    };
    const snowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.6 });
    snowMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time;
      sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = 'uniform float uTime;\nvarying vec3 vWPos;\nfloat hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec2 gc = floor(vWPos.xz * 5.0);
        float gl = step(0.996, hs(gc)) * pow(max(0.0, sin(uTime * (1.0 + hs(gc + 3.0) * 3.0) + hs(gc + 7.0) * 30.0)), 8.0);
        totalEmissiveRadiance += vec3(3.0, 3.2, 3.6) * gl * smoothstep(400.0, 60.0, length(vWPos - cameraPosition));`);
    };
    const hSnow = (x, z) => {
      const d = Math.hypot(x - 0.8, z + 21);
      if (d >= 50) return hFn(x, z);
      // Wind ripples and soft drifts on the ledge (small enough to keep the cabinet feet in the snow).
      return -36.1 + (fbm(x / 7, z / 7) - 0.5) * 0.9 + Math.sin(x * 0.55 + z * 0.25 + fbm(x / 9, z / 9) * 4) * 0.12;
    };
    // Fine mesh around the table, coarse mesh for the rest (sunk where the fine one is).
    const nearGeo = terrain(300, 150, 0.8, -21, hSnow, snowC, null);
    const geo = terrain(4400, 200, 0, -800, (x, z) => Math.max(Math.abs(x - 0.8), Math.abs(z + 21)) < 130 ? -90 : hFn(x, z), snowC, null);
    const nearMesh = new THREE.Mesh(nearGeo, snowMat); nearMesh.receiveShadow = true;
    g.add(nearMesh, new THREE.Mesh(geo, snowMat));

    // Rocks poking out of the snow along the ledge edge, with snow settled on their tops.
    const snowyMat = (color) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true });
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = 'varying vec3 vWN;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
        sh.fragmentShader = 'varying vec3 vWN;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.8), smoothstep(0.45, 0.75, vWN.y));');
      };
      return m;
    };
    const rr = rng(31);
    const rockMat = snowyMat(0x2a2a30);
    for (let i = 0; i < 26; i++) {
      const a = rr() * Math.PI * 2, d = 47 + rr() * 16;
      const x = 0.8 + Math.cos(a) * d, z = -21 + Math.sin(a) * d;
      if (z > 10 && Math.abs(x - 0.8) < 30) continue;
      const s = 1.5 + rr() * 4;
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockMat);
      rock.scale.set(1 + rr() * 0.6, 0.55 + rr() * 0.4, 1 + rr() * 0.5);
      rock.rotation.set(rr() * 3, rr() * 3, rr() * 3);
      rock.position.set(x, hSnow(x, z) - s * 0.25, z);
      g.add(rock);
    }

    // Frozen lake.
    const ice = new THREE.Mesh(new THREE.CircleGeometry(380, 64), new THREE.MeshPhysicalMaterial({ color: 0x1c3450, roughness: 0.18, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.45 }));
    ice.rotation.x = -Math.PI / 2; ice.position.set(0.8, -62, -21);
    g.add(ice);

    // --- Spruce trees -------------------------------------------------------------------
    // Built from drooping branch cards with a needle texture; snow settles on the upper side of
    // each branch (front faces point up) and on the top edge of the vertical cards.
    function needleTexture() {
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      const x = c.getContext('2d'), rn = rng(5);
      x.clearRect(0, 0, 512, 256);
      const twig = (x0, y0, ang, len, w) => {
        const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
        x.strokeStyle = '#3a2c1c'; x.lineWidth = w; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
        const n = Math.floor(len / 2.2);
        for (let i = 0; i < n; i++) {
          const t = i / n, px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
          const nl = (12 + rn() * 8) * (1 - t * 0.5);
          for (const sgn of [-1, 1]) {
            const na = ang + sgn * (0.75 + rn() * 0.5);
            const g2 = 30 + rn() * 45 | 0;
            x.strokeStyle = 'rgb(' + (12 + rn() * 18 | 0) + ',' + g2 + ',' + (20 + rn() * 18 | 0) + ')';
            x.lineWidth = 2.6 + rn() * 1.4;
            x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl); x.stroke();
          }
        }
      };
      // Main twig from the base (left) to the tip (right), with side twigs shrinking toward the tip.
      for (let k = 0; k < 9; k++) {
        const t = 0.08 + k * 0.1, bx = 10 + t * 470, by = 128;
        const sl = (1 - t) * 105 + 18;
        twig(bx, by, -0.55 - rn() * 0.25, sl, 2);
        twig(bx + 12, by, 0.55 + rn() * 0.25, sl * 0.95, 2);
      }
      twig(4, 128, 0, 500, 4);
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
      return t;
    }
    const needleTex = needleTexture();
    const treeGeo = (() => {
      const pos = [], nor = [], uv = [], snow = [], kind = [];
      const rn = rng(9);
      const H = 30, whorls = 15;
      const quad = (A, B, C, D, ua, ub, n, sA, sB, k) => {
        // Order the two triangles so that the front face points along n (upward for branch cards).
        const e1 = new THREE.Vector3().subVectors(B, A), e2 = new THREE.Vector3().subVectors(C, A);
        const fn = new THREE.Vector3().crossVectors(e1, e2);
        const tris = fn.dot(n) >= 0 ? [[A, B, C, ua[0], ua[1], ua[2]], [A, C, D, ua[0], ua[2], ua[3]]] : [[A, C, B, ua[0], ua[2], ua[1]], [A, D, C, ua[0], ua[3], ua[2]]];
        for (const t of tris) for (let i = 0; i < 3; i++) {
          const p = t[i], u = t[3 + i];
          pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); uv.push(u[0], u[1]);
          snow.push(u[0] < 0.5 ? sA : sB); kind.push(k);
        }
      };
      for (let k = 0; k < whorls; k++) {
        const t = k / (whorls - 1);
        const y = 2.5 + t * (H - 4);
        const L = Math.pow(1 - t, 0.85) * 10.5 + 1.0;
        const nb = 7;
        for (let b = 0; b < nb; b++) {
          const a = b / nb * Math.PI * 2 + k * 2.4 + rn() * 0.4;
          const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
          const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
          const droop1 = 0.25 + rn() * 0.15, droop2 = droop1 + 0.35 + rn() * 0.2;
          const W = L * 0.62;
          const P0 = new THREE.Vector3(0, y, 0).addScaledVector(out, 0.3);
          const P1 = P0.clone().addScaledVector(out, L * 0.5 * Math.cos(droop1)).add(new THREE.Vector3(0, -L * 0.5 * Math.sin(droop1), 0));
          const P2 = P1.clone().addScaledVector(out, L * 0.5 * Math.cos(droop2)).add(new THREE.Vector3(0, -L * 0.5 * Math.sin(droop2), 0));
          const up = new THREE.Vector3(0, 1, 0);
          const n = up.clone().multiplyScalar(0.75).addScaledVector(out, 0.45).normalize();
          const sn = 0.35 + rn() * 0.45;
          const w0 = side.clone().multiplyScalar(W * 0.25), w1 = side.clone().multiplyScalar(W * 0.5), w2 = side.clone().multiplyScalar(W * 0.3);
          // Horizontal (drooping) card in two segments.
          quad(P0.clone().sub(w0), P1.clone().sub(w1), P1.clone().add(w1), P0.clone().add(w0), [[0, 0], [0.5, 0], [0.5, 1], [0, 1]], 0, n, sn * 0.8, sn, 0);
          quad(P1.clone().sub(w1), P2.clone().sub(w2), P2.clone().add(w2), P1.clone().add(w1), [[0.5, 0], [1, 0], [1, 1], [0.5, 1]], 0, n, sn, sn, 0);
          // Vertical card along the branch for volume.
          const v0 = new THREE.Vector3(0, W * 0.22, 0), v1 = new THREE.Vector3(0, W * 0.32, 0);
          const nv = side.clone();
          quad(P0.clone().sub(v0), P2.clone().sub(v1), P2.clone().add(v1), P0.clone().add(v0), [[0, 0], [1, 0], [1, 1], [0, 1]], 0, nv, sn, sn, 1);
        }
      }
      // Leader at the top.
      for (const a of [0, Math.PI / 2]) {
        const s = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(1.2);
        const base = new THREE.Vector3(0, H - 3, 0), tip = new THREE.Vector3(0, H + 1.5, 0);
        const n = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
        quad(base.clone().sub(s), tip.clone().sub(s.clone().multiplyScalar(0.2)), tip.clone().add(s.clone().multiplyScalar(0.2)), base.clone().add(s), [[0, 0], [1, 0], [1, 1], [0, 1]], 0, n, 0.5, 0.5, 1);
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      gg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      gg.setAttribute('aSnow', new THREE.Float32BufferAttribute(snow, 1));
      gg.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
      return gg;
    })();
    const treeMat = new THREE.MeshStandardMaterial({ map: needleTex, alphaTest: 0.3, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.85 });
    treeMat.onBeforeCompile = (sh) => {
      sh.vertexShader = 'attribute float aSnow;\nattribute float aKind;\nvarying float vSnow;\nvarying float vKind;\nvarying vec2 vTUv;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSnow = aSnow; vKind = aKind; vTUv = uv;');
      sh.fragmentShader = 'varying float vSnow;\nvarying float vKind;\nvarying vec2 vTUv;\nfloat hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hs(i), hs(i + vec2(1, 0)), f.x), mix(hs(i + vec2(0, 1)), hs(i + vec2(1, 1)), f.x), f.y); }\n' +
        sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          float clump = vns(vTUv * vec2(14.0, 6.0)) * 0.6 + vns(vTUv * vec2(40.0, 18.0)) * 0.4;
          float sn = 0.0;
          if (vKind < 0.5) {
            // Upper side of the branch: a blanket of snow tapering toward the tip.
            float shape = smoothstep(0.0, 0.12, (0.5 - abs(vTUv.y - 0.5)) - 0.28 * vTUv.x);
            sn = gl_FrontFacing ? vSnow * smoothstep(0.42, 0.7, clump) : 0.0;
            if (gl_FrontFacing) diffuseColor.a = max(diffuseColor.a, shape * smoothstep(0.5, 0.7, clump) * vSnow);
          } else {
            sn = vSnow * smoothstep(0.62, 0.85, vTUv.y + clump * 0.15);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.84, 0.95), clamp(sn, 0.0, 1.0));`);
    };
    // Trunk plus a dark inner cone that makes the crown look dense from every angle.
    const trunkGeo = (() => {
      const tr = new THREE.CylinderGeometry(0.25, 0.9, 30, 8).toNonIndexed(); tr.translate(0, 14, 0);
      const core = new THREE.ConeGeometry(6.2, 25, 10, 1, true).toNonIndexed(); core.translate(0, 16, 0);
      const out = new THREE.BufferGeometry(), pos = [], nor = [], col = [];
      for (const [gq, c] of [[tr, [0.09, 0.06, 0.04]], [core, [0.02, 0.05, 0.03]]]) {
        const p = gq.attributes.position.array, n = gq.attributes.normal.array;
        for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
        for (let i = 0; i < p.length / 3; i++) col.push(c[0], c[1], c[2]);
      }
      out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      return out;
    })();
    const trunkMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    const r = rng(77);
    const NT = 700;
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, NT), trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, NT);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Pv = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    const tint = new THREE.Color();
    let placed = 0;
    for (let i = 0; i < NT * 5 && placed < NT; i++) {
      const a = r() * Math.PI * 2, d = 75 + Math.pow(r(), 0.75) * 1300;
      const x = 0.8 + Math.cos(a) * d, z = -21 + Math.sin(a) * d;
      const y = hFn(x, z);
      if (y < -58 || y > 420) continue; // not on the lake, not on the bare peaks
      // Trees come in clumps: skip most candidates outside of noisy "forest" patches.
      if (fbm(x / 120, z / 120) < 0.45 && r() < 0.7) continue;
      const s = 0.6 + r() * 0.9;
      Q.setFromAxisAngle(Y, r() * 6.28); S.set(s * (0.85 + r() * 0.3), s * (0.85 + r() * 0.35), s * (0.85 + r() * 0.3)); Pv.set(x, y - 0.8, z);
      M.compose(Pv, Q, S);
      trees.setMatrixAt(placed, M); trunks.setMatrixAt(placed, M);
      tint.setRGB(0.75 + r() * 0.35, 0.8 + r() * 0.35, 0.75 + r() * 0.3);
      trees.setColorAt(placed, tint);
      placed++;
    }
    trees.count = trunks.count = placed;
    g.add(trunks, trees);

    // Aurora curtains high in the sky.
    const auroraMat = new THREE.ShaderMaterial({
      uniforms: { uTime: time },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime; varying vec2 vUv;
        ${GLSL_NOISE}
        void main(){
          float x = vUv.x * 6.0;
          float wave = fbm(vec2(x + uTime * 0.05, uTime * 0.07));
          float band = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.3, vUv.y);
          float rays = 0.5 + 0.5 * sin(x * 40.0 + wave * 20.0 + uTime * 0.6);
          vec3 c = mix(vec3(0.1, 1.6, 0.7), vec3(1.2, 0.3, 1.6), smoothstep(0.35, 1.0, vUv.y + wave * 0.3));
          gl_FragColor = vec4(c * band * (0.4 + 0.6 * rays) * wave * 1.6, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const aur = new THREE.Mesh(new THREE.CylinderGeometry(1800, 1800, 600, 96, 1, true, Math.PI * 0.6, Math.PI * 0.9), auroraMat);
    aur.position.set(0, 700, -400);
    g.add(aur);

    // Snowfall around the table and a sparkle of ice crystals.
    g.add(particleField(4000, [-160, -60, -200, 320, 160, 320], { time, vel: [5, -14, 3], color: new THREE.Color(0.9, 0.95, 1.05), px: 1.6, seed: 5, wobble: 4, additive: false }));
    g.add(particleField(500, [-100, -30, -120, 200, 80, 200], { time, vel: [1, -2, 0], color: new THREE.Color(2.5, 3.0, 4.0), px: 1.0, seed: 15, wobble: 2 }));

    const CXS = 0.8, CZS = -21;
    // A flock of birds circling over the valley.
    const NB = 16;
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.5, 0, 0, 0.6, 2.4, 0, -0.2], 3));
    wingGeo.computeVertexNormals();
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x1a1d24, side: THREE.DoubleSide });
    const wingL = new THREE.InstancedMesh(wingGeo, birdMat, NB), wingR = new THREE.InstancedMesh(wingGeo, birdMat, NB);
    wingL.frustumCulled = wingR.frustumCulled = false;
    g.add(wingL, wingR);
    const birds = [];
    for (let i = 0; i < NB; i++) birds.push({ r: 120 + Math.random() * 40, h: 4 + Math.random() * 12, ph: i * 0.09 + Math.random() * 0.05, off: [(Math.random() - 0.5) * 14, (Math.random() - 0.5) * 6], fl: Math.random() * 6 });
    const BQ = new THREE.Quaternion(), BQ2 = new THREE.Quaternion(), BE = new THREE.Euler(), BP = new THREE.Vector3(), BS = new THREE.Vector3(3, 3, 3), BM = new THREE.Matrix4();
    // A snowcat grooming the slope behind the table, with headlights and an amber beacon.
    const cat = new THREE.Group();
    const catBody = new THREE.Mesh(new THREE.BoxGeometry(7, 2.4, 4), new THREE.MeshStandardMaterial({ color: 0xc8341c, roughness: 0.5 })); catBody.position.y = 2.4; cat.add(catBody);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 3.6), new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.2, metalness: 0.5 })); cab.position.set(0.6, 4.6, 0); cat.add(cab);
    for (const sz of [-1.9, 1.9]) { const tr = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.6, 1.3), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 })); tr.position.set(0, 0.8, sz); cat.add(tr); }
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.6, 5.4), new THREE.MeshStandardMaterial({ color: 0x8a8e96, metalness: 0.7, roughness: 0.4 })); blade.position.set(4.3, 1.1, 0); cat.add(blade);
    const lightTex = haloTexture();
    for (const sz of [-1.3, 1.3]) {
      const hl = new THREE.Sprite(new THREE.SpriteMaterial({ map: lightTex, color: new THREE.Color(3.2, 3.0, 2.6), blending: THREE.AdditiveBlending, depthWrite: false }));
      hl.scale.set(4, 4, 1); hl.position.set(3.6, 2.8, sz); cat.add(hl);
    }
    const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: lightTex, color: new THREE.Color(4, 1.6, 0.1), blending: THREE.AdditiveBlending, depthWrite: false }));
    beacon.scale.set(3, 3, 1); beacon.position.set(0.6, 6.2, 0); cat.add(beacon);
    const catLight = new THREE.SpotLight(0xfff0dd, 30, 70, 0.5, 0.6, 1.2); catLight.position.set(3.6, 3, 0); catLight.target.position.set(30, -2, 0); cat.add(catLight, catLight.target);
    cat.scale.setScalar(1.5);
    g.add(cat);
    let catA = -2.3, catDir = 1;

    // Wind gusts lifting powder snow off the ground around the table.
    const NG = 900;
    const gGeo = new THREE.BufferGeometry();
    const gPos = new Float32Array(NG * 3), gA = new Float32Array(NG), gp = [];
    for (let i = 0; i < NG; i++) { gPos[i * 3 + 1] = -9999; gp.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1 }); }
    gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
    gGeo.setAttribute('aA', new THREE.BufferAttribute(gA, 1));
    const gMat = new THREE.ShaderMaterial({
      vertexShader: 'attribute float aA; varying float vA; void main(){ vA = aA; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = min(2.6 * 300.0 / max(1.0, -mv.z), 9.0); }',
      fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.92, 0.95, 1.0), smoothstep(0.5, 0.1, d) * vA); }',
      transparent: true, depthWrite: false,
    });
    const gusts = new THREE.Points(gGeo, gMat); gusts.frustumCulled = false; g.add(gusts);
    let gustT = 4, gustLeft = 0, gustDir = 1, gi = 0;
    T.update = function (dt, t) {
      // Birds: circle in a loose flock, flapping (gliding now and then).
      for (let i = 0; i < NB; i++) {
        const b = birds[i];
        const a = t * 0.08 + b.ph;
        BP.set(CXS + Math.cos(a) * b.r + b.off[0], b.h + Math.sin(t * 0.5 + i) * 2, CZS + Math.sin(a) * b.r + b.off[1]);
        const head = -a - Math.PI;
        const flap = Math.sin(t * 9 + b.fl) * 0.6 * (Math.sin(t * 0.7 + b.fl) > -0.3 ? 1 : 0.1);
        BE.set(0, head, 0); BQ.setFromEuler(BE);
        BQ2.setFromEuler(BE.set(flap, 0, 0)); BM.compose(BP, BQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)).multiply(BQ2), BS); wingR.setMatrixAt(i, BM);
        BQ2.setFromEuler(BE.set(-flap, 0, 0)); BM.compose(BP, BQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)).multiply(BQ2), BS); wingL.setMatrixAt(i, BM);
      }
      wingL.instanceMatrix.needsUpdate = true; wingR.instanceMatrix.needsUpdate = true;
      // Snowcat: back and forth along an arc behind the table.
      catA += catDir * dt * 0.022;
      if (catA > -0.8) catDir = -1; if (catA < -2.3) catDir = 1;
      const cr = 118, cx = CXS + Math.cos(catA) * cr, cz = CZS + Math.sin(catA) * cr;
      cat.position.set(cx, hSnow(cx, cz) - 0.2, cz);
      cat.rotation.y = -(catA + catDir * Math.PI / 2);
      beacon.material.opacity = Math.sin(t * 7) > 0 ? 1 : 0.15;
      gustT -= dt;
      if (gustT <= 0) { gustT = 7 + Math.random() * 7; gustLeft = 1.6; gustDir = Math.random() < 0.5 ? -1 : 1; }
      if (gustLeft > 0) {
        gustLeft -= dt;
        for (let k = 0; k < 22; k++) {
          const p = gp[gi]; gi = (gi + 1) % NG;
          p.x = 0.8 - gustDir * (50 + Math.random() * 20) + (Math.random() - 0.5) * 30; p.z = -21 + (Math.random() - 0.5) * 110; p.y = hSnow(p.x, p.z) + 0.3;
          p.vx = gustDir * (22 + Math.random() * 18); p.vy = 1.5 + Math.random() * 5; p.vz = (Math.random() - 0.5) * 6;
          p.max = p.life = 2 + Math.random() * 2;
        }
      }
      for (let i = 0; i < NG; i++) {
        const p = gp[i];
        if (p.life > 0) {
          p.life -= dt; p.vy -= 2.2 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          p.y += Math.sin(p.x * 0.3 + i) * 0.02;
          gPos[i * 3] = p.x; gPos[i * 3 + 1] = p.y; gPos[i * 3 + 2] = p.z;
          const f = p.life / p.max; gA[i] = Math.min(1, (1 - f) * 4) * f * 0.8;
        } else { gA[i] = 0; gPos[i * 3 + 1] = -9999; }
      }
      gGeo.attributes.position.needsUpdate = true; gGeo.attributes.aA.needsUpdate = true;
    };

    T.group = g;
    return T;
  }

  const builders = [buildCity, buildVolcano, buildSnow];
  E.names = ['NEON CITY', 'VOLCANO', 'FROST PEAK'];
  E.cache = [];
  E.get = function (i, renderer, time) {
    if (!E.cache[i]) E.cache[i] = builders[i](renderer, time);
    return E.cache[i];
  };
  E.textTexture = textTexture;
  TH.envs = E;
})();
