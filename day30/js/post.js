// POST: HDR scene target with MSAA, screen-space ambient occlusion (table only), multi-level bloom, ACES tone mapping,
// chromatic aberration, vignette, grain, flashes, heat shimmer and the noise-dissolve transition between worlds.
(function () {
  'use strict';
  const P = {
    exposure: 1.0, bloom: 0.9, bloomOn: true, flash: 0, flashColor: new THREE.Color(1, 1, 1), fade: 0, ca: 0.0004, tint: new THREE.Color(1, 1, 1),
    ssao: true, aoStrength: 0.85, heat: 0,
    // World transition: type 0 = meltdown (city -> volcano), 1 = freeze and shatter (volcano -> snow);
    // phase 0 covers the old world, phase 1 reveals the new one; trans is the progress of the phase (0..1).
    trans: 0, transType: 0, transPhase: 0,
  };
  let renderer, rtScene, rtDepth, rtAO, rtAO2, levels = [], qScene, qCam, quad, mBright, mBlur, mComp, mAO, W = 1, H = 1;
  let black, white;
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
  const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

  function makeRT(w, h, samples, depth) {
    const r = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: !!depth });
    if (samples) r.samples = samples;
    return r;
  }

  P.init = function (r) {
    renderer = r;
    qScene = new THREE.Scene();
    qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    quad.frustumCulled = false;
    qScene.add(quad);
    black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
    white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
    mBright = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: VS,
      fragmentShader: `uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
        void main(){
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0,-1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0,-1.0)).rgb
                 + texture2D(tSrc, vUv + uTexel * vec2(-1.0,1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0,1.0)).rgb;
          c = min(c * 0.25, vec3(40.0));
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          gl_FragColor = vec4(c * smoothstep(1.4, 4.0, l), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    mBlur = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
      vertexShader: VS,
      fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
        void main(){
          vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
          c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
          c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    // SSAO from the depth of the table objects: hemisphere samples around the reconstructed view-space position.
    mAO = new THREE.ShaderMaterial({
      uniforms: { tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() }, uRadius: { value: 1.3 } },
      extensions: { derivatives: true },
      vertexShader: VS,
      fragmentShader: `uniform sampler2D tDepth; uniform mat4 uProj, uInvProj; uniform vec2 uRes; uniform float uRadius; varying vec2 vUv;
        vec3 viewPos(vec2 uv){ float d = texture2D(tDepth, uv).x; vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return v.xyz / v.w; }
        float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main(){
          float d = texture2D(tDepth, vUv).x;
          if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
          vec3 p = viewPos(vUv);
          vec3 n = normalize(cross(dFdx(p), dFdy(p)));
          if (dot(n, p) > 0.0) n = -n;
          vec3 t = normalize(abs(n.y) < 0.99 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
          vec3 b = cross(n, t);
          float a0 = h12(vUv * uRes) * 6.2831;
          float occ = 0.0;
          for (int i = 0; i < 14; i++) {
            float fi = float(i);
            float z = (fi + 0.5) / 14.0, r = sqrt(1.0 - z * z), a = a0 + fi * 2.39996;
            float sc = mix(0.2, 1.0, fract(fi * 0.618 + a0));
            vec3 sp = p + (t * cos(a) * r + b * sin(a) * r + n * z) * uRadius * sc * sc;
            vec4 c = uProj * vec4(sp, 1.0);
            vec2 suv = c.xy / c.w * 0.5 + 0.5;
            float sd = viewPos(suv).z;
            float range = smoothstep(0.0, 1.0, uRadius / max(0.001, abs(p.z - sd)));
            occ += (sd >= sp.z + 0.04 ? 1.0 : 0.0) * range;
          }
          gl_FragColor = vec4(vec3(1.0 - occ / 14.0), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    mComp = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tB0: { value: null }, tB1: { value: null }, tB2: { value: null }, tB3: { value: null }, tB4: { value: null }, tAO: { value: null },
        uExposure: { value: 1 }, uBloom: { value: 1 }, uTime: { value: 0 }, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color() },
        uFade: { value: 0 }, uCA: { value: 0.0015 }, uAspect: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) }, uAO: { value: 0 }, uHeat: { value: 0 },
        uTrans: { value: 0 }, uTType: { value: 0 }, uPhase: { value: 0 },
      },
      vertexShader: VS,
      fragmentShader: `
        uniform sampler2D tScene, tB0, tB1, tB2, tB3, tB4, tAO;
        uniform float uExposure, uBloom, uTime, uFlash, uFade, uCA, uAspect, uAO, uHeat, uTrans, uTType, uPhase;
        uniform vec3 uFlashColor, uTint;
        varying vec2 vUv;
        vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
        vec3 aces(vec3 c){
          const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
          const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
          return clamp(OUT * RRTAndODTFit(IN * c), 0.0, 1.0);
        }
        float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), f.x), f.y); }
        // Voronoi: x = distance to the nearest cell border, y = random value of the cell.
        vec2 voro(vec2 p){
          vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0; vec2 id = vec2(0.0);
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y)); vec2 o = vec2(h12(i + g), h12(i + g + 17.3));
            vec2 r = g + o - f; float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; id = i + g; } else if (d < d2) d2 = d;
          }
          return vec2(sqrt(d2) - sqrt(d1), h12(id + 3.1));
        }
        float dripN(float x){ return vn(vec2(x * 16.0, 0.5)) * 0.6 + vn(vec2(x * 47.0, 3.0)) * 0.4; }
        void main(){
          vec2 uv = vUv;
          // Meltdown: the image slides down in drips (each column at its own speed).
          float meltD = 0.0;
          if (uTrans > 0.001 && uTType < 0.5 && uPhase < 0.5) { meltD = uTrans * uTrans * (1.15 + 0.7 * dripN(vUv.x)); uv.y += meltD; }
          // Heat shimmer (volcano): a small wobble, stronger toward the bottom of the screen.
          if (uHeat > 0.0) uv += vec2(sin(uv.y * 90.0 + uTime * 4.0) + sin(uv.y * 37.0 - uTime * 2.3), cos(uv.x * 70.0 + uTime * 3.0)) * uHeat * (0.4 + 0.6 * (1.0 - uv.y));
          vec2 dc = uv - 0.5;
          float r2 = dot(dc * vec2(uAspect, 1.0), dc * vec2(uAspect, 1.0));
          vec2 off = dc * uCA * (0.4 + r2 * 3.0);
          vec3 col;
          col.r = texture2D(tScene, uv + off).r;
          col.g = texture2D(tScene, uv).g;
          col.b = texture2D(tScene, uv - off).b;
          col *= mix(1.0, texture2D(tAO, uv).r, uAO);
          vec3 bl = texture2D(tB0, uv).rgb * 0.30 + texture2D(tB1, uv).rgb * 0.26 + texture2D(tB2, uv).rgb * 0.2
                  + texture2D(tB3, uv).rgb * 0.14 + texture2D(tB4, uv).rgb * 0.1;
          col += bl * uBloom;
          col *= uExposure * uTint;
          col = aces(col);
          col = pow(col, vec3(1.0 / 2.2));
          col *= mix(1.0, smoothstep(1.15, 0.25, r2 * 1.6), 0.75);
          col += (h12(uv * 913.0 + fract(uTime) * 71.0) - 0.5) * 0.025;
          col = mix(col, uFlashColor, clamp(uFlash, 0.0, 1.0));
          // World transitions.
          if (uTrans > 0.001 || uPhase > 0.5) {
            vec2 q = vUv * vec2(uAspect, 1.0);
            if (uTType < 0.5) {
              // Molten lava: bright flowing veins under a dark cooling crust.
              mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
              vec2 wq = q * 3.0 + vec2(0.0, uTime * 0.35);
              wq += vec2(vn(wq * 1.7 + 4.0), vn(rot * wq * 1.7 + 9.0)) * 1.2;
              float n1 = vn(wq) * 0.5 + vn(rot * wq * 2.1 + 3.0) * 0.3 + vn(rot * rot * wq * 4.3 + 7.0) * 0.2;
              float n2 = vn(rot * wq * 3.1 - uTime * 0.4) * 0.6 + vn(wq * 7.0) * 0.4;
              float crust = smoothstep(0.52, 0.7, n1);
              vec3 lava = mix(vec3(1.0, 0.42, 0.05), vec3(1.0, 0.9, 0.5), smoothstep(0.18, 0.0, abs(n2 - 0.5)));
              lava = mix(lava, vec3(0.16, 0.035, 0.02), crust * 0.85);
              float ragged = (dripN(vUv.x) - 0.5) * 0.12;
              if (uPhase < 0.5) {
                // The melting image glows hotter, lava pours in from the top behind the drips.
                col = mix(col, col * vec3(1.35, 0.75, 0.45) + vec3(0.12, 0.03, 0.0), uTrans);
                float front = 1.0 - meltD + 0.02;
                float m = smoothstep(front - 0.006, front + 0.006, vUv.y);
                float edge = smoothstep(0.035, 0.0, abs(vUv.y - front));
                col = mix(col, lava, m) + vec3(1.0, 0.65, 0.2) * edge * 0.9;
              } else {
                // The lava drains away downward, uncovering the new world (still warm near the edge).
                float level = 1.12 - uTrans * 1.3 + ragged;
                float m = smoothstep(level + 0.006, level - 0.006, vUv.y);
                float edge = smoothstep(0.035, 0.0, abs(vUv.y - level));
                col = mix(col + vec3(0.25, 0.06, 0.0) * smoothstep(0.25, 0.0, vUv.y - level), lava, m) + vec3(1.0, 0.65, 0.2) * edge * 0.9;
              }
            } else {
              // Frost: white-blue ice with crystalline streaks.
              float n = vn(q * 6.0) * 0.6 + vn(q * 19.0) * 0.4;
              vec2 r = mat2(0.8, 0.6, -0.6, 0.8) * q;
              float streak = smoothstep(0.82, 1.0, vn(r * vec2(34.0, 3.0))) + smoothstep(0.85, 1.0, vn(r.yx * vec2(29.0, 2.5)));
              vec3 ice = vec3(0.72, 0.84, 0.95) * (0.8 + 0.25 * n) + vec3(0.25) * streak;
              if (uPhase < 0.5) {
                // Ice grows from the edges of the screen while the image freezes (bluish, desaturated).
                float g = dot(col, vec3(0.299, 0.587, 0.114));
                col = mix(col, vec3(g) * vec3(0.75, 0.88, 1.1), uTrans * 0.8);
                float e = min(min(q.x, uAspect - q.x), min(vUv.y, 1.0 - vUv.y));
                float front = uTrans * uTrans * 0.62 * (0.8 + 0.4 * n);
                float m = smoothstep(front + 0.01, front - 0.01, e);
                float edge = smoothstep(0.02, 0.0, abs(e - front));
                col = mix(col, ice, m) + vec3(0.6, 0.8, 1.0) * edge * 0.6;
              } else {
                // The ice sheet cracks and shatters: shards vanish one after another, cracks glowing.
                vec2 v = voro(q * 6.0);
                float gone = smoothstep(v.y * 0.75, v.y * 0.75 + 0.18, uTrans);
                float crack = smoothstep(0.045, 0.0, v.x) * smoothstep(0.0, 0.15, uTrans);
                float flash = smoothstep(0.0, 0.1, gone) * (1.0 - gone);
                col = mix(col, ice + vec3(0.5, 0.6, 0.7) * flash + vec3(0.9, 0.95, 1.0) * crack, 1.0 - gone);
              }
            }
          }
          col *= 1.0 - uFade;
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
  };

  P.resize = function (w, h) {
    W = w; H = h;
    if (rtScene) rtScene.dispose();
    for (const r of [rtDepth, rtAO, rtAO2]) if (r) r.dispose();
    levels.forEach(l => { l.a.dispose(); l.b.dispose(); });
    const gl2 = renderer.capabilities.isWebGL2;
    rtScene = makeRT(w, h, gl2 ? 4 : 0, true);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    rtDepth = new THREE.WebGLRenderTarget(hw, hh, { depthBuffer: true });
    rtDepth.depthTexture = new THREE.DepthTexture(hw, hh);
    rtDepth.depthTexture.type = THREE.UnsignedIntType;
    rtAO = makeRT(hw, hh); rtAO2 = makeRT(hw, hh);
    levels = [];
    let lw = hw, lh = hh;
    for (let i = 0; i < 5; i++) {
      levels.push({ a: makeRT(lw, lh), b: makeRT(lw, lh), w: lw, h: lh });
      lw = Math.max(1, lw >> 1); lh = Math.max(1, lh >> 1);
    }
  };

  function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(qScene, qCam); }

  P.render = function (scene, camera, time) {
    // Ambient occlusion: depth of the playfield and the table objects only (layer 2), then SSAO and a blur.
    if (P.ssao) {
      const mask = camera.layers.mask;
      camera.layers.set(2);
      scene.overrideMaterial = depthOnly;
      renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(rtDepth); renderer.clear(); renderer.render(scene, camera);
      scene.overrideMaterial = null;
      camera.layers.mask = mask;
      const u = mAO.uniforms;
      u.tDepth.value = rtDepth.depthTexture; u.uProj.value.copy(camera.projectionMatrix); u.uInvProj.value.copy(camera.projectionMatrixInverse);
      u.uRes.value.set(rtAO.width, rtAO.height);
      pass(mAO, rtAO);
      mBlur.uniforms.tSrc.value = rtAO.texture; mBlur.uniforms.uDir.value.set(1 / rtAO.width, 0); pass(mBlur, rtAO2);
      mBlur.uniforms.tSrc.value = rtAO2.texture; mBlur.uniforms.uDir.value.set(0, 1 / rtAO.height); pass(mBlur, rtAO);
    }
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(rtScene);
    renderer.render(scene, camera);
    // Bright pass into the first level, then blur and down-sample through the chain.
    if (P.bloomOn) {
      mBright.uniforms.tSrc.value = rtScene.texture;
      mBright.uniforms.uTexel.value.set(1 / W, 1 / H);
      pass(mBright, levels[0].a);
      for (let i = 0; i < levels.length; i++) {
        const L = levels[i];
        if (i > 0) {
          mBlur.uniforms.tSrc.value = levels[i - 1].a.texture;
          mBlur.uniforms.uDir.value.set(0, 0);
          pass(mBlur, L.a);
        }
        mBlur.uniforms.tSrc.value = L.a.texture; mBlur.uniforms.uDir.value.set(1 / L.w, 0); pass(mBlur, L.b);
        mBlur.uniforms.tSrc.value = L.b.texture; mBlur.uniforms.uDir.value.set(0, 1 / L.h); pass(mBlur, L.a);
      }
    }
    const u = mComp.uniforms;
    u.tScene.value = rtScene.texture;
    const bt = (i) => P.bloomOn ? levels[i].a.texture : black;
    u.tB0.value = bt(0); u.tB1.value = bt(1); u.tB2.value = bt(2); u.tB3.value = bt(3); u.tB4.value = bt(4);
    u.tAO.value = P.ssao ? rtAO.texture : white; u.uAO.value = P.ssao ? P.aoStrength : 0;
    u.uExposure.value = P.exposure; u.uBloom.value = P.bloomOn ? P.bloom : 0; u.uTime.value = time;
    u.uFlash.value = P.flash; u.uFlashColor.value.copy(P.flashColor); u.uFade.value = P.fade;
    u.uCA.value = P.ca; u.uAspect.value = W / H; u.uTint.value.copy(P.tint); u.uHeat.value = P.heat;
    u.uTrans.value = P.trans; u.uTType.value = P.transType; u.uPhase.value = P.transPhase;
    pass(mComp, null);
  };

  TH.post = P;
})();
