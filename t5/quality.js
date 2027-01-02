// T5 / SZOW quality layers: shared shader injections (procedural noise, wetness, SSS, fresnel rim,
// variable-density fog), skin material for characters/zombies, and the fountain pool (planar reflection + caustics).
// Every shader chunk is injected with onBeforeCompile so the single shared material stays one draw per chunk.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { T } from './atlas.js';
import { makeCausticTexture } from './pbr.js';

export function makeLightU() {
  return {
    uSunDir: { value: new THREE.Vector3(-0.6, 0.47, 0.65).normalize() },
    uRimColor: { value: new THREE.Color(1.0, 0.78, 0.5) },
    uRimStrength: { value: 0.2 },
    uSSSColor: { value: new THREE.Color(1.0, 0.6, 0.3) },
    uSSS: { value: 0.1 },
    uWetness: { value: 0 },
    uFogLocal: { value: 0.35 },
    uFogNoise: { value: 0.35 },
    uFogBase: { value: 0 },
    uNoiseOct: { value: 2 },
    uNight: { value: 0 },
    uTime: { value: 0 },
  };
}

const NOISE_GLSL = `
float pallyHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float pallyNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = pallyHash(i);
  float b = pallyHash(i + vec3(1.0, 0.0, 0.0));
  float c = pallyHash(i + vec3(0.0, 1.0, 0.0));
  float d = pallyHash(i + vec3(1.0, 1.0, 0.0));
  float e = pallyHash(i + vec3(0.0, 0.0, 1.0));
  float g = pallyHash(i + vec3(1.0, 0.0, 1.0));
  float h = pallyHash(i + vec3(0.0, 1.0, 1.0));
  float k = pallyHash(i + vec3(1.0, 1.0, 1.0));
  return mix( mix( mix(a, b, f.x), mix(c, d, f.x), f.y ), mix( mix(e, g, f.x), mix(h, k, f.x), f.y ), f.z );
}
float pallyFbm(vec3 p) {
  float f = pallyNoise(p) * 0.62 + pallyNoise(p * 2.7 + 11.0) * 0.38;
  if (uNoiseOct > 2.5) f = f * 0.8 + pallyNoise(p * 7.3 + 23.0) * 0.2;
  return f;
}
`;

// variant: 'city' (buildings/roads/props), 'terrain' (ground), 'skin' (characters + zombies)
export function enhanceMaterial(mat, U, opts = {}) {
  const variant = opts.variant || 'city';
  const isSkin = variant === 'skin';
  const isTerrain = variant === 'terrain';
  const rimMul = opts.rimMul != null ? opts.rimMul : isSkin ? 2.4 : 1.0;
  const sssMul = opts.sssMul != null ? opts.sssMul : isSkin ? 2.6 : isTerrain ? 0.6 : 1.0;
  const noiseScale = opts.noiseScale || (isTerrain ? 0.09 : 0.45);
  const doWet = !isSkin;
  const doNoise = !isSkin;
  const key = `t5q-${variant}-${rimMul.toFixed(1)}-${sssMul.toFixed(1)}`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vWPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
          vWNormal = normalize( mat3( modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz ) * mat3( instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz ) * objectNormal );
        #else
          vWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
          vWNormal = normalize( mat3( modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz ) * objectNormal );
        #endif`);

    let fs = shader.fragmentShader;
    fs = fs.replace('#include <common>', `#include <common>
      varying vec3 vWPos;
      varying vec3 vWNormal;
      uniform vec3 uSunDir; uniform vec3 uRimColor; uniform float uRimStrength;
      uniform vec3 uSSSColor; uniform float uSSS; uniform float uWetness;
      uniform float uFogLocal; uniform float uFogNoise; uniform float uFogBase;
      uniform float uNoiseOct; uniform float uNight;
      ${NOISE_GLSL}`);

    // 1. procedural noise (albedo grain / terrain mottling)
    if (doNoise) {
      fs = fs.replace('#include <color_fragment>', `#include <color_fragment>
        float pGrain = pallyFbm(vWPos * ${noiseScale.toFixed(4)});
        diffuseColor.rgb *= 0.84 + 0.26 * pGrain;${isTerrain ? `
        float pPatch = pallyNoise(vWPos * 0.045 + 5.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.84, 0.9, 0.8), smoothstep(0.5, 0.8, pPatch) * 0.55);` : ''}`);
    }
    // 3. roughness mapping + weather wetness
    fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      ${doWet ? `
        float pRoughN = pallyNoise(vWPos * 1.9 + 17.0);
        float pR = roughnessFactor * (0.86 + 0.28 * pRoughN);
        float pWet = clamp(uWetness, 0.0, 1.0) * smoothstep(0.40, 0.86, pR);
        pR = mix(pR, max(0.07, pR * 0.2), pWet);
        roughnessFactor = clamp(pR, 0.04, 1.0);
        diffuseColor.rgb *= 1.0 - 0.34 * pWet;` : ''}`);

    // 6 + 9. SSS wrap + fresnel rim (injected before the opaque output so lighting stays physically lit)
    fs = fs.replace('#include <opaque_fragment>', `
      {
        vec3 pView = normalize(vViewPosition);
        float pFres = pow(1.0 - clamp(dot(pView, normal), 0.0, 1.0), 3.0);
        outgoingLight += uRimColor * pFres * uRimStrength * ${rimMul.toFixed(2)};
        vec3 pWN = normalize(vWNormal);
        float pWrap = pow(clamp(dot(pWN, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 3.0);${isSkin ? `
        float pBack = pow(clamp(dot(-pView, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 2.0) * 0.5;` : `
        float pBack = 0.0;`}
        outgoingLight += uSSSColor * (pWrap + pBack) * uSSS * ${sssMul.toFixed(2)};
      }
      #include <opaque_fragment>`);

    // 10. variable-density fog (height + procedural noise, scaled by weather through fogDensity)
    fs = fs.replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        #ifdef FOG_EXP2
          float pFogLocalF = 1.0 + uFogLocal * (1.0 - smoothstep(-4.0, 18.0, vWPos.y - uFogBase)) + uFogNoise * (pallyNoise(vWPos * 0.011) * 2.0 - 1.0);
          pFogLocalF = max(0.25, pFogLocalF);
          float pFogD = fogDensity * pFogLocalF;
          float pFogFactor = 1.0 - exp( - pFogD * pFogD * vFogDepth * vFogDepth );
          gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, pFogFactor );
        #else
          #include <fog_fragment>
        #endif
      #endif`);

    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}

// character / zombie material: skin SSS + strong night rim, vertex colours, no atlas
export function makeCharMaterial(U, tint = 0xffffff) {
  const m = new THREE.MeshStandardMaterial({ color: tint, vertexColors: true, roughness: 0.82, metalness: 0.0 });
  enhanceMaterial(m, U, { variant: 'skin', rimMul: 2.4, sssMul: 2.6 });
  return m;
}

// ---------------- fountain pool: planar reflection (or cheap fallback) + caustics ----------------
export function buildPool(scene, built, deps, opts = {}) {
  const { spawn, collide, hAt, bounds, roadNear } = built;
  const { MB, uvS, mat } = deps;
  const planar = opts.planar !== false;
  const reflRes = opts.reflRes || 256;
  const reflEvery = opts.reflEvery || 3;
  const caustics = opts.caustics !== false;
  let spot = null;
  for (const avoidRoad of [true, false]) {
    for (let r = 7; r <= 30 && !spot; r += 2.5) {
      for (let a = 0; a < 20 && !spot; a++) {
        const ang = (a / 20) * Math.PI * 2 + r * 0.31;
        const x = spawn.x + Math.cos(ang) * r, z = spawn.z + Math.sin(ang) * r;
        if (x < bounds.minX + 10 || x > bounds.maxX - 10 || z < bounds.minZ + 10 || z > bounds.maxZ - 10) continue;
        if (collide(x, z, 3.6)) continue;
        if (avoidRoad && roadNear && roadNear(x, z, 4.2) !== null) continue;
        spot = { x, z };
      }
    }
    if (spot) break;
  }
  if (!spot) return null;
  const y0 = hAt(spot.x, spot.z);
  const R = 3.1, rIn = 2.7, hB = 0.78, seg = 18;
  const mb = new MB();
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const mx = (c0 + c1) / 2, mz = (s0 + s1) / 2, ml = Math.hypot(mx, mz) || 1;
    const nx = mx / ml, nz = mz / ml;
    mb.quad([[c0 * R, -0.6, s0 * R], [c1 * R, -0.6, s1 * R], [c1 * R, hB, s1 * R], [c0 * R, hB, s0 * R]], [nx, 0, nz], uvS(T.STONE), [0.84, 0.8, 0.72]);
    mb.quad([[c0 * rIn, -0.2, s0 * rIn], [c1 * rIn, -0.2, s1 * rIn], [c1 * rIn, hB - 0.12, s1 * rIn], [c0 * rIn, hB - 0.12, s0 * rIn]], [-nx, 0, -nz], uvS(T.STONE), [0.62, 0.6, 0.55]);
    mb.quad([[c0 * rIn, hB, s0 * rIn], [c1 * rIn, hB, s1 * rIn], [c1 * R, hB, s1 * R], [c0 * R, hB, s0 * R]], [0, 1, 0], uvS(T.STONE), [0.92, 0.88, 0.8]);
    mb.tri([[0, -0.15, 0], [c1 * rIn, -0.15, s1 * rIn], [c0 * rIn, -0.15, s0 * rIn]], [0, 1, 0], uvS(T.STONE_PAVE), [0.34, 0.4, 0.42]);
  }
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const nx = Math.cos((a0 + a1) / 2), nz = Math.sin((a0 + a1) / 2);
    mb.quad([[c0 * 0.34, -0.1, s0 * 0.34], [c1 * 0.34, -0.1, s1 * 0.34], [c1 * 0.3, 1.35, s1 * 0.3], [c0 * 0.3, 1.35, s0 * 0.3]], [nx, 0, nz], uvS(T.STONE), [0.86, 0.82, 0.74]);
  }
  mb.box(0, 1.45, 0, [1, 0], [0, 1], 0.62, 0.16, 0.62, T.STONE, [0.9, 0.86, 0.78]);
  const basin = new THREE.Mesh(mb.geo(), mat);
  basin.name = 'pool-basin';
  basin.position.set(spot.x, y0, spot.z);
  basin.castShadow = true; basin.receiveShadow = true;
  scene.add(basin);

  // planar reflection surface (Reflector) — always built, hidden when the preset uses the cheap fallback
  const wGeo = new THREE.CircleGeometry(rIn - 0.06, 36);
  const refl = new Reflector(wGeo, { clipBias: 0.004, textureWidth: Math.max(64, reflRes || 128), textureHeight: Math.max(64, reflRes || 128), color: 0x64798a });
  refl.rotation.x = -Math.PI / 2;
  refl.position.set(spot.x, y0 + hB - 0.16, spot.z);
  refl.name = 'pool-reflector';
  refl.visible = planar;
  const origOBR = refl.onBeforeRender;
  let fcount = 0;
  refl.userData.skipEvery = Math.max(1, reflEvery || 3);
  refl.onBeforeRender = function (r, sc, c) {
    if (!this.visible) return;
    if ((fcount++ % (this.userData.skipEvery || 1)) === 0) origOBR.call(this, r, sc, c);
  };
  scene.add(refl);

  // fallback water (Low / no-planar): dark low-roughness plane, zero extra render passes
  const fbMat = new THREE.MeshStandardMaterial({ color: 0x2c4a5a, roughness: 0.07, metalness: 0.35, transparent: true, opacity: 0.93 });
  const fallback = new THREE.Mesh(new THREE.CircleGeometry(rIn - 0.06, 28), fbMat);
  fallback.rotation.x = -Math.PI / 2;
  fallback.position.set(spot.x, y0 + hB - 0.16, spot.z);
  fallback.name = 'pool-water-fallback';
  fallback.visible = !planar;
  scene.add(fallback);

  let causTex = null, causMat = null, caus = null;
  if (caustics) {
    causTex = makeCausticTexture();
    causTex.repeat.set(1.6, 1.6);
    causMat = new THREE.MeshBasicMaterial({ map: causTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
    caus = new THREE.Mesh(new THREE.CircleGeometry(rIn - 0.1, 28), causMat);
    caus.rotation.x = -Math.PI / 2;
    caus.position.set(spot.x, y0 + hB - 0.145, spot.z);
    caus.name = 'pool-caustics';
    scene.add(caus);
  }

  const lantMat = new THREE.MeshBasicMaterial({ color: 0xffcd85, fog: true });
  const lant = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.36), lantMat);
  lant.position.set(spot.x, y0 + 1.78, spot.z);
  scene.add(lant);
  const pl = new THREE.PointLight(0xffb264, 24, 20, 2);
  pl.position.set(spot.x, y0 + 1.95, spot.z);
  scene.add(pl);

  // a clear viewpoint for the pool screenshot / quick look
  let view = null;
  for (let r = 6.5; r <= 11.5 && !view; r += 1) {
    for (let a = 0; a < 24 && !view; a++) {
      const ang = (a / 24) * Math.PI * 2 + 0.4;
      const vx = spot.x + Math.cos(ang) * r, vz = spot.z + Math.sin(ang) * r;
      if (vx < bounds.minX + 6 || vx > bounds.maxX - 6 || vz < bounds.minZ + 6 || vz > bounds.maxZ - 6) continue;
      if (collide(vx, vz, 2.2)) continue;
      let clear = true;
      for (let t = 0.15; t < 0.95 && clear; t += 0.1) {
        if (collide(vx + (spot.x - vx) * t, vz + (spot.z - vz) * t, 0.45)) clear = false;
      }
      if (!clear) continue;
      const yaw = Math.atan2(-(spot.x - vx), -(spot.z - vz));
      view = { x: +vx.toFixed(2), z: +vz.toFixed(2), yaw: +yaw.toFixed(3) };
    }
  }
  return {
    x: spot.x, z: spot.z, y: y0, causTex, causMat, refl, fallback, view, lanternMat: lantMat, pointLight: pl,
    setPlanar(on) { refl.visible = !!on; fallback.visible = !on; },
    setReflRes(n) { if (n > 0) { const rt = refl.getRenderTarget ? refl.getRenderTarget() : refl.renderTarget; if (rt && rt.width !== n) rt.setSize(n, n); } },
    setReflEvery(n) { refl.userData.skipEvery = Math.max(1, n | 0); },
  };
}
