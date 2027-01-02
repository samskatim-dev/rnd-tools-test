// Quality shader layers (procedural noise, fresnel rim, SSS wrap) + fountain pool (planar reflection, caustics).
// Shader chunks are injected with onBeforeCompile so the single shared material stays one draw per chunk.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { T } from './atlas.js';
import { makeCausticTexture } from './pbr.js';

export function makeLightU() {
  return {
    uSunDir: { value: new THREE.Vector3(-0.6, 0.47, 0.65).normalize() },
    uRimColor: { value: new THREE.Color(1.0, 0.78, 0.5) },
    uRimStrength: { value: 0.28 },
    uSSSColor: { value: new THREE.Color(1.0, 0.6, 0.3) },
    uSSS: { value: 0.1 },
  };
}

export function enhanceMaterial(mat, Q) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, Q);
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
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;
        uniform vec3 uSunDir;
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform vec3 uSSSColor;
        uniform float uSSS;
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
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float pallyN1 = pallyNoise(vWPos * 0.45);
        float pallyN2 = pallyNoise(vWPos * 1.9 + 17.0);
        float pallyGrain = pallyN1 * 0.62 + pallyN2 * 0.38;
        diffuseColor.rgb *= 0.84 + 0.22 * pallyGrain;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (0.86 + 0.28 * pallyN2), 0.04, 1.0);`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 pallyV = normalize( vViewPosition );
          float pallyRim = pow( 1.0 - clamp( dot( pallyV, normal ), 0.0, 1.0 ), 3.2 );
          outgoingLight += uRimColor * pallyRim * uRimStrength;
          float pallyWrap = pow( clamp( dot( normalize( vWNormal ), uSunDir ) * 0.5 + 0.5, 0.0, 1.0 ), 4.0 );
          outgoingLight += uSSSColor * pallyWrap * uSSS;
        }
        #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 't5-quality';
  mat.needsUpdate = true;
}

// ---------------- fountain pool: planar reflection + caustics ----------------
export function buildPool(scene, built, deps) {
  const { spawn, collide, hAt, bounds, roadNear } = built;
  const { MB, uvS, mat } = deps;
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

  // water surface: planar reflection via Reflector (256 px, refreshed every 3rd frame)
  const wGeo = new THREE.CircleGeometry(rIn - 0.06, 36);
  const refl = new Reflector(wGeo, { clipBias: 0.004, textureWidth: 256, textureHeight: 256, color: 0x64798a });
  refl.rotation.x = -Math.PI / 2;
  refl.position.set(spot.x, y0 + hB - 0.16, spot.z);
  refl.name = 'pool-reflector';
  const origOBR = refl.onBeforeRender;
  let fcount = 0;
  refl.onBeforeRender = function (r, sc, c) { if ((fcount++ % 3) === 0) origOBR.call(this, r, sc, c); };
  scene.add(refl);

  // animated caustic sheen on the water
  const causTex = makeCausticTexture();
  causTex.repeat.set(1.6, 1.6);
  const causMat = new THREE.MeshBasicMaterial({ map: causTex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
  const caus = new THREE.Mesh(new THREE.CircleGeometry(rIn - 0.1, 36), causMat);
  caus.rotation.x = -Math.PI / 2;
  caus.position.set(spot.x, y0 + hB - 0.145, spot.z);
  caus.name = 'pool-caustics';
  scene.add(caus);

  // warm lantern on the pillar
  const lantMat = new THREE.MeshBasicMaterial({ color: 0xffcd85, fog: true });
  const lant = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.36), lantMat);
  lant.position.set(spot.x, y0 + 1.78, spot.z);
  scene.add(lant);
  const pl = new THREE.PointLight(0xffb264, 24, 20, 2);
  pl.position.set(spot.x, y0 + 1.95, spot.z);
  scene.add(pl);

  // a clear viewpoint for the pool screenshot / quick look: open ground and a clear line of sight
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
  return { x: spot.x, z: spot.z, y: y0, causTex, refl, view };
}
