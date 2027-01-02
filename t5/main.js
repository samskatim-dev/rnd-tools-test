// T5 / SZOW visual stage — real OSM + DEM (Damascus / Aleppo old city) → three.js chunks.
// OSM/DEM pipeline and the 220 m chunk system are unchanged. On top of them this file wires the
// 12-technique render stack (noise, normal/roughness maps, AO, soft shadows, SSS, planar reflection,
// caustics, fresnel rim, variable fog, emissive bloom, ACES) to a day-night + weather system,
// with Low/Medium/High/Ultra presets, near-player streaming / LOD / frustum culling and adaptive resolution.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { T, tileRect, makeGroundTexture } from './atlas.js';
import { makePBRAtlas, makeHaloTexture } from './pbr.js';
import { makeGroundMaps, makeBlobTexture } from './pbr2.js';
import { makeLightU, enhanceMaterial, makeCharMaterial, buildPool } from './quality.js';
import { createSky, createRain, sampleEnv, WeatherController, HOURS, WEATHER_NAMES } from './env.js';
import { makePlayerGeo, makeZombies, makeCars, makeGroundDressing } from './chars.js';

const hud = document.getElementById('hud');
const app = (window.__app = { ready: false, error: null, running: false });

const PRESETS = {
  low: {
    label: 'Low', dpr: 1.0, shadowMap: 512, shadowExt: 62, shadowsFar: false, normalMap: false, aoMap: false,
    bloom: false, gtao: false, planar: false, reflRes: 0, reflEvery: 0, caustics: true,
    noiseOct: 1, rim: 0.55, sss: 0.55, rain: 350, grass: 0.35, rocks: 0.45, lodDist: 130, streamRadius: 250,
    adaptive: true, halos: 1, samples: 0, maxDpr: 1.25,
  },
  medium: {
    label: 'Medium', dpr: 1.25, shadowMap: 1024, shadowExt: 82, shadowsFar: true, normalMap: true, aoMap: true,
    bloom: false, gtao: false, planar: true, reflRes: 128, reflEvery: 6, caustics: true,
    noiseOct: 2, rim: 0.85, sss: 0.85, rain: 700, grass: 0.65, rocks: 0.7, lodDist: 175, streamRadius: 400,
    adaptive: true, halos: 1, samples: 0, maxDpr: 1.5,
  },
  high: {
    label: 'High', dpr: 1.5, shadowMap: 2048, shadowExt: 110, shadowsFar: true, normalMap: true, aoMap: true,
    bloom: true, bloomRes: 0.5, bloomStrength: 0.5, bloomRadius: 0.45, bloomThreshold: 0.78, gtao: false,
    planar: true, reflRes: 256, reflEvery: 3, caustics: true,
    noiseOct: 2, rim: 1.0, sss: 1.0, rain: 1000, grass: 1.0, rocks: 1.0, lodDist: 210, streamRadius: 560,
    adaptive: true, halos: 0.55, samples: 2, maxDpr: 1.75,
  },
  ultra: {
    label: 'Ultra', dpr: 2.0, shadowMap: 4096, shadowExt: 150, shadowsFar: true, normalMap: true, aoMap: true,
    bloom: true, bloomRes: 0.75, bloomStrength: 0.62, bloomRadius: 0.55, bloomThreshold: 0.72, gtao: true, gtaoRes: 0.5,
    planar: true, reflRes: 512, reflEvery: 2, caustics: true,
    noiseOct: 3, rim: 1.15, sss: 1.1, rain: 1200, grass: 1.0, rocks: 1.0, lodDist: 240, streamRadius: 99999,
    adaptive: false, halos: 0.4, samples: 2, maxDpr: 2.0,
  },
};
const QUALITY_NAMES = ['low', 'medium', 'high', 'ultra'];

const ROAD_W = {
  motorway: 14, trunk: 12, primary: 10, secondary: 8, tertiary: 7, residential: 6,
  unclassified: 5, living_street: 4, pedestrian: 4, service: 3, track: 3,
  path: 2, footway: 2, cycleway: 2, steps: 2,
};
const CHUNK_SIZE = 220;
const LOD_DIST = 210;
const PED = new Set(['pedestrian', 'footway', 'steps', 'path', 'cycleway', 'track']);
const COMM = new Set(['tertiary', 'secondary', 'primary', 'trunk', 'residential', 'unclassified', 'pedestrian', 'service']);


const S = {
  renderer: null, scene: null, camera: null, controls: null,
  area: 'damascus', data: null, dem: null,
  chunks: [], terrainMesh: null, mat: null, terrainMat: null, propMat: null, charMat: null, groundTex: null,
  center: { lat: 0, lon: 0 }, meters: { x: 92, z: 110 }, bounds: null,
  loadMs: 0, parseMs: 0, buildMs: 0, terrainBuildMs: 0,
  bytes: 0, frames: 0, wallStart: 0, fps: 0, frameMs: 16, lastT: 0, time: 0,
  bench: null, stats: null, footprints: null, grid: null, hAt: null, spawn: null,
  propMeshes: [], char: null, lodAt: 0, hudAt: 0, props: null,
  pool: null, poolView: null, causticTex: null, glowMesh: null, haloTex: null, glowMat: null, haloMat: null,
  sun: null, hemi: null, fill: null, quality: null, lightU: null,
  presetName: 'high', preset: null, pbr: null, groundMaps: null, sky: null, rain: null, wx: null, env: null, env0: false,
  composer: null, bloomPass: null, gtaoPass: null, renderPass: null, outputPass: null,
  water: null, zombies: null, cars: null, dressing: null, playerBlob: null, blobTex: null,
  lodStats: null, frustum: new THREE.Frustum(), shadowT: null, shadowDir: null, shadowSize: 0,
  dprScale: 1, emaMs: 16, adaptAt: 0, adaptEnabled: true, initialised: false, pbrMs: 0,
  hour: 17.0, weather: 'clear',
};

const PL = { on: false, view: 'first', x: 0, z: 0, yaw: 0, pitch: 0, keys: Object.create(null), joyX: 0, joyY: 0, forcedX: 0, forcedZ: 0, bob: 0, moving: false };

function setHud(t) { if (hud) hud.textContent = t; }
function heapMB() { try { return performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null; } catch { return null; } }

app.stats = () => ({
  area: S.area, running: app.running, mode: PL.on ? 'walk' : 'orbit', view: PL.view,
  loadMs: +S.loadMs.toFixed(1), parseMs: +S.parseMs.toFixed(1),
  buildMs: +S.buildMs.toFixed(1), terrainBuildMs: +S.terrainBuildMs.toFixed(1),
  bytes: S.bytes,
  buildings: S.data ? S.data.buildings.length : 0,
  roads: S.data ? S.data.roads.length : 0,
  chunks: S.chunks.length,
  chunkTris: S.chunks.map((c) => c.trisNear),
  chunkTrisFar: S.chunks.map((c) => c.trisFar),
  lod: S.lodStats || { near: 0, far: 0 },
  drawCalls: S.renderer ? S.renderer.info.render.calls : 0,
  tris: S.renderer ? S.renderer.info.render.triangles : 0,
  fps: S.fps, frameMs: +S.frameMs.toFixed(2),
  heapMB: heapMB(), bench: S.bench, details: S.stats,
  props: S.props ? Object.fromEntries(Object.entries(S.props).map(([k, v]) => [k, v.length])) : null,
  player: PL.on ? { x: +PL.x.toFixed(1), z: +PL.z.toFixed(1), yaw: +PL.yaw.toFixed(2) } : null,
  dem: S.dem ? { min: S.dem.min, max: S.dem.max, n: S.dem.n } : null,
  quality: S.quality || null,
  pool: S.pool ? { x: +S.pool.x.toFixed(1), z: +S.pool.z.toFixed(1), y: +S.pool.y.toFixed(1), view: S.poolView } : null,
  preset: S.presetName,
  dpr: S.renderer ? +S.renderer.getPixelRatio().toFixed(2) : null,
  env: S.env ? {
    hour: +S.hour.toFixed(2), weather: S.wx ? S.wx.target : null, night: +S.env.night.toFixed(2),
    wetness: +S.env.wetness.toFixed(2), rain: +S.env.rain.toFixed(2),
    fogDensity: +(S.env.fogDensity * 1000).toFixed(3), exposure: +S.env.exposure.toFixed(2),
    sunI: +S.env.sunIntensity.toFixed(2), shadowI: +S.env.shadowIntensity.toFixed(2),
  } : null,
  cast: { zombies: S.zombies ? S.zombies.count : 0, cars: S.cars ? S.cars.list.length : 0, grass: S.dressing ? S.dressing.grassCount : 0, rocks: S.dressing ? S.dressing.rockCount : 0 },
  passes: S.composer ? S.composer.passes.length : 0,
});

function hudText() {
  const s = app.stats();
  const d = s.details || {};
  const e = s.env || {};
  return (
    `T5 OSM+DEM — ${s.area} — ${s.mode}${PL.on ? '/' + s.view : ''} — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `load ${s.loadMs} | build ${s.buildMs} ms | buildings ${s.buildings} roads ${s.roads} chunks ${s.chunks}\n` +
    `windows ${d.windows || 0} doors ${d.doors || 0} shops ${d.shops || 0} balconies ${d.balconies || 0} awnings ${d.awnings || 0}\n` +
    `LOD near ${s.lod.near || 0} / far ${s.lod.far || 0} | draws ${s.drawCalls} | tris ${s.tris}\n` +
    `fps ${s.fps} | frame ${s.frameMs} ms | heap ${s.heapMB} MB | dpr ${s.dpr}\n` +
    `time ${e.hour} ${e.weather || ''} | night ${e.night} | wet ${e.wetness} | fog ${e.fogDensity} | sun ${e.sunI}\n` +
    (s.quality ? `Q ${s.quality.summary}` : '')
  );
}

function project(lat, lon, c) { return [(lon - c.lon) * c.mx, -(lat - c.lat) * c.mz]; }
function makeCtx(data) {
  const [s, w, n, e] = data.bbox;
  const c = { lat: (s + n) / 2, lon: (w + e) / 2 };
  c.mx = Math.cos((c.lat * Math.PI) / 180) * 111320;
  c.mz = 110540;
  return c;
}
function demSampler(data) {
  const d = data.dem;
  if (!d || !d.heights || !d.n) return () => 0;
  const [s, w, n, e] = data.bbox;
  const N = d.n;
  return (lat, lon) => {
    const fx = Math.max(0, Math.min(1, (lon - w) / (e - w))) * (N - 1);
    const fy = Math.max(0, Math.min(1, (lat - s) / (n - s))) * (N - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(N - 1, x0 + 1), y1 = Math.min(N - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const h00 = d.heights[y0 * N + x0], h10 = d.heights[y0 * N + x1];
    const h01 = d.heights[y1 * N + x0], h11 = d.heights[y1 * N + x1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
  };
}
function chunkKeyFor(x, z, b) {
  const cx = Math.floor((x - b.minX) / CHUNK_SIZE);
  const cz = Math.floor((z - b.minZ) / CHUNK_SIZE);
  return cx + ',' + cz;
}
function h2(x, z) {
  let h = Math.imul((x * 2654435761) | 0, 2246822519) ^ Math.imul((z * 3266489917) | 0, 668265263);
  h ^= h >>> 13; h = Math.imul(h, 1274126177);
  return (h >>> 0) / 4294967296;
}
function srng(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

const UVS = new Map();
function uvs(tile, fu, fv) {
  const r = tileRect(tile);
  const u0 = fu ? r.u1 : r.u0, u1 = fu ? r.u0 : r.u1;
  const v0 = fv ? r.vTop : r.vBot, v1 = fv ? r.vBot : r.vTop;
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
}
function uvS(tile) {
  const k = tile + '';
  if (!UVS.has(k)) UVS.set(k, uvs(tile));
  return UVS.get(k);
}
function uvSub(tile, a0, b0, a1, b1) {
  const r = tileRect(tile);
  const u0 = r.u0 + (r.u1 - r.u0) * a0, u1 = r.u0 + (r.u1 - r.u0) * a1;
  const vb = r.vBot + (r.vTop - r.vBot) * b0, vt = r.vBot + (r.vTop - r.vBot) * b1;
  return [[u0, vb], [u1, vb], [u1, vt], [u0, vt]];
}
function roofUV() { return uvSub(T.ROOF, 0.34, 0.04, 0.64, 0.4); }

class MB {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  get tris() { return this.i.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, r, g, b) {
    const id = this.p.length / 3;
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(r, g, b);
    return id;
  }
  quad(P, N, UV, col) {
    let Q = P, U = UV;
    const a = P[0], b = P[1], c = P[2];
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const gx = e1y * e2z - e1z * e2y, gy = e1z * e2x - e1x * e2z, gz = e1x * e2y - e1y * e2x;
    if (gx * N[0] + gy * N[1] + gz * N[2] < 0) { Q = [P[0], P[3], P[2], P[1]]; U = [UV[0], UV[3], UV[2], UV[1]]; }
    const r = col[0], g = col[1], bl = col[2];
    const i0 = this.vert(Q[0][0], Q[0][1], Q[0][2], N[0], N[1], N[2], U[0][0], U[0][1], r, g, bl);
    const i1 = this.vert(Q[1][0], Q[1][1], Q[1][2], N[0], N[1], N[2], U[1][0], U[1][1], r, g, bl);
    const i2 = this.vert(Q[2][0], Q[2][1], Q[2][2], N[0], N[1], N[2], U[2][0], U[2][1], r, g, bl);
    const i3 = this.vert(Q[3][0], Q[3][1], Q[3][2], N[0], N[1], N[2], U[3][0], U[3][1], r, g, bl);
    this.i.push(i0, i1, i2, i0, i2, i3);
  }
  tri(P, N, UV, col) {
    let Q = P, U = UV;
    const a = P[0], b = P[1], c = P[2];
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const gx = e1y * e2z - e1z * e2y, gy = e1z * e2x - e1x * e2z, gz = e1x * e2y - e1y * e2x;
    if (gx * N[0] + gy * N[1] + gz * N[2] < 0) { Q = [P[0], P[2], P[1]]; U = [UV[0], UV[2], UV[1]]; }
    const r = col[0], g = col[1], bl = col[2];
    const i0 = this.vert(Q[0][0], Q[0][1], Q[0][2], N[0], N[1], N[2], U[0][0], U[0][1], r, g, bl);
    const i1 = this.vert(Q[1][0], Q[1][1], Q[1][2], N[0], N[1], N[2], U[1][0], U[1][1], r, g, bl);
    const i2 = this.vert(Q[2][0], Q[2][1], Q[2][2], N[0], N[1], N[2], U[2][0], U[2][1], r, g, bl);
    this.i.push(i0, i1, i2);
  }
  box(cx, cy, cz, ax, az, w, h, d, tile, col) {
    const hw = w / 2, hd = d / 2, hh = h / 2;
    const pt = (ux, uz, uy) => [cx + ax[0] * ux + az[0] * uz, cy + uy, cz + ax[1] * ux + az[1] * uz];
    const uv = uvS(tile);
    this.quad([pt(-hw, -hd, hh), pt(hw, -hd, hh), pt(hw, hd, hh), pt(-hw, hd, hh)], [0, 1, 0], uv, col);
    this.quad([pt(-hw, -hd, -hh), pt(hw, -hd, -hh), pt(hw, hd, -hh), pt(-hw, hd, -hh)], [0, -1, 0], uv, col);
    this.quad([pt(-hw, hd, -hh), pt(hw, hd, -hh), pt(hw, hd, hh), pt(-hw, hd, hh)], [az[0], 0, az[1]], uv, col);
    this.quad([pt(-hw, -hd, -hh), pt(hw, -hd, -hh), pt(hw, -hd, hh), pt(-hw, -hd, hh)], [-az[0], 0, -az[1]], uv, col);
    this.quad([pt(hw, -hd, -hh), pt(hw, hd, -hh), pt(hw, hd, hh), pt(hw, -hd, hh)], [ax[0], 0, ax[1]], uv, col);
    this.quad([pt(-hw, -hd, -hh), pt(-hw, hd, -hh), pt(-hw, hd, hh), pt(-hw, -hd, hh)], [-ax[0], 0, -ax[1]], uv, col);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('uv1', new THREE.Float32BufferAttribute(this.u.slice(), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

function ptInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

function addDecal(mb, mx, mz, tx, tz, nx, nz, y, w, h, tile, col) {
  const ox = nx * 0.035, oz = nz * 0.035;
  mb.quad([
    [mx - tx * w / 2 + ox, y, mz - tz * w / 2 + oz],
    [mx + tx * w / 2 + ox, y, mz + tz * w / 2 + oz],
    [mx + tx * w / 2 + ox, y + h, mz + tz * w / 2 + oz],
    [mx - tx * w / 2 + ox, y + h, mz - tz * w / 2 + oz],
  ], [nx, 0, nz], uvS(tile), col);
}

function addGlowQuad(mb, mx, mz, tx, tz, nx, nz, y, w, h, uvRect, col) {
  const ox = nx * 0.055, oz = nz * 0.055;
  const [u0, v0, u1, v1] = uvRect;
  mb.quad([
    [mx - tx * w / 2 + ox, y, mz - tz * w / 2 + oz],
    [mx + tx * w / 2 + ox, y, mz + tz * w / 2 + oz],
    [mx + tx * w / 2 + ox, y + h, mz + tz * w / 2 + oz],
    [mx - tx * w / 2 + ox, y + h, mz - tz * w / 2 + oz],
  ], [nx, 0, nz], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], col);
}

function addBalcony(mb, mx, mz, tx, tz, nx, nz, yBase, bayW) {
  const w = Math.min(bayW * 0.84, 2.4), d = 0.82, th = 0.14, rh = 1.0;
  const cxp = mx + nx * d / 2, czp = mz + nz * d / 2;
  mb.box(cxp, yBase + th / 2, czp, [tx, tz], [nx, nz], w, th, d, T.STONE, [0.88, 0.85, 0.78]);
  const yb = yBase + th;
  const uvR = uvS(T.RAIL), colR = [0.24, 0.26, 0.3];
  const fx = mx + nx * d, fz = mz + nz * d;
  mb.quad([[fx - tx * w / 2, yb, fz - tz * w / 2], [fx + tx * w / 2, yb, fz + tz * w / 2],
    [fx + tx * w / 2, yb + rh, fz + tz * w / 2], [fx - tx * w / 2, yb + rh, fz - tz * w / 2]], [nx, 0, nz], uvR, colR);
  mb.quad([[mx - tx * w / 2 + nx * 0.04, yb, mz - tz * w / 2 + nz * 0.04], [fx - tx * w / 2, yb, fz - tz * w / 2],
    [fx - tx * w / 2, yb + rh, fz - tz * w / 2], [mx - tx * w / 2 + nx * 0.04, yb + rh, mz - tz * w / 2 + nz * 0.04]], [-tx, 0, -tz], uvR, colR);
  mb.quad([[fx + tx * w / 2, yb, fz + tz * w / 2], [mx + tx * w / 2 + nx * 0.04, yb, mz + tz * w / 2 + nz * 0.04],
    [mx + tx * w / 2 + nx * 0.04, yb + rh, mz + tz * w / 2 + nz * 0.04], [fx + tx * w / 2, yb + rh, fz + tz * w / 2]], [tx, 0, tz], uvR, colR);
  addDecal(mb, mx, mz, tx, tz, nx, nz, yBase + 0.02, Math.min(0.95, bayW * 0.4), 2.05, T.DOOR, [1, 1, 1]);
}

function signCol(r) {
  const p = [[0.78, 0.22, 0.2], [0.2, 0.42, 0.68], [0.2, 0.55, 0.34], [0.85, 0.68, 0.22], [0.92, 0.92, 0.9], [0.5, 0.3, 0.62]];
  return p[(r * p.length) | 0];
}
function shopTint(r) {
  const p = [[0.95, 0.95, 0.95], [0.8, 0.86, 0.95], [0.94, 0.84, 0.78], [0.86, 0.9, 0.84]];
  return p[(r * p.length) | 0];
}

function buildArea(data, scene, ctxOverride) {
  const t0 = performance.now();
  const ctx = ctxOverride || makeCtx(data);
  const [s, w, n, e] = data.bbox;
  const [x0, z0] = project(n, w, ctx);
  const [x1, z1] = project(s, e, ctx);
  const bounds = { minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1) };
  const sampleY = demSampler(data);
  const mean = data.dem && data.dem.mean ? data.dem.mean : 0;
  const hAt = (x, z) => sampleY(ctx.lat - z / ctx.mz, ctx.lon + x / ctx.mx) - mean;

  const chunkData = new Map();
  const getC = (key) => { if (!chunkData.has(key)) chunkData.set(key, { near: new MB(), far: new MB(), b: 0, r: 0 }); return chunkData.get(key); };
  const stats = { buildings: 0, windows: 0, doors: 0, shops: 0, balconies: 0, awnings: 0, roofs: 0, hips: 0, stairs: 0, failed: 0, roads: 0, glow: 0 };
  const glowMB = new MB();
  const props = { lamps: [], signs: [], trees: [], tanks: [], dishes: [], antennas: [], stalls: [] };
  const footprints = [];
  const grid = new Map();
  const roadPts = [];
  for (const r of data.roads) for (const p of r.pts) { const q = project(p[1], p[0], ctx); roadPts.push([q[0], q[1], r.cls]); }
  const roadNear = (x, z, rad) => {
    let best = null, bd = rad * rad;
    for (let i = 0; i < roadPts.length; i++) {
      const q = roadPts[i]; if (!COMM.has(q[2])) continue;
      const dx = q[0] - x, dz = q[1] - z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = q[2]; }
    }
    return best;
  };
  const collide = (x, z, r) => {
    const ix = Math.floor(x / 25), iz = Math.floor(z / 25);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const arr = grid.get((ix + dx) + ',' + (iz + dz)); if (!arr) continue;
      for (const fi of arr) {
        const poly = footprints[fi];
        if (ptInPoly(x, z, poly) || ptInPoly(x + r, z, poly) || ptInPoly(x - r, z, poly) || ptInPoly(x, z + r, poly) || ptInPoly(x, z - r, poly)) return true;
      }
    }
    return false;
  };

  // ---------------- buildings ----------------
  for (const b of data.buildings) {
    try {
      let ring = b.ring;
      if (ring.length > 40) { const st = Math.ceil(ring.length / 40); ring = ring.filter((_, i) => i % st === 0); }
      const pts = ring.map((p) => project(p[1], p[0], ctx));
      if (pts.length < 3) continue;
      let sl = 0;
      for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; sl += p[0] * q[1] - q[0] * p[1]; }
      const area = Math.abs(sl) / 2;
      const hData = b.h || 7;
      if (area < 1) continue;
      if (sl < 0) pts.reverse();
      let cx = 0, cz = 0;
      for (const p of pts) { cx += p[0]; cz += p[1]; }
      cx /= pts.length; cz /= pts.length;
      const rnd = srng(Math.floor(h2(cx, cz) * 1e9) + 7);
      const big = area > 1500;
      const old = hData <= 10.5;
      let h, floorsN, hip = false;
      if (!old) h = hData;
      else if (big) h = 10;
      else {
        let fl;
        const r = rnd();
        if (area < 45) fl = 1;
        else if (r < 0.18) fl = 1;
        else if (r < 0.6) fl = 2;
        else if (r < 0.86) fl = 3;
        else fl = 4;
        h = fl * 3.3 + 0.7;
      }
      floorsN = Math.max(1, Math.min(14, Math.round(h / 3.3)));
      const wallTiles = [T.WALL_A, T.WALL_A, T.WALL_B, T.WALL_C, T.WALL_A];
      const wallTile = big ? T.WALL_A : wallTiles[(rnd() * wallTiles.length) | 0];
      const oldStyle = old && h <= 8 && rnd() < 0.65;
      const tint = 0.86 + rnd() * 0.17;
      const wallCol = [tint * (0.97 + rnd() * 0.05), tint, tint * (0.93 + rnd() * 0.07)];
      const plinthCol = [wallCol[0] * 0.78, wallCol[1] * 0.76, wallCol[2] * 0.72];
      const roofCol = [wallCol[0] * 0.97, wallCol[1] * 0.96, wallCol[2] * 0.91];
      const baseY = hAt(cx, cz) - 0.7;
      const tY = baseY + h;
      const commercial = roadNear(cx, cz, 15) !== null && area > 40 && hData <= 30;
      const key = chunkKeyFor(cx, cz, bounds);
      const c = getC(key);
      c.b++;
      const near = c.near, far = c.far;
      const nb = pts.length;
      // footprint + collision grid
      const fi = footprints.length;
      footprints.push(pts);
      let fminX = 1e9, fmaxX = -1e9, fminZ = 1e9, fmaxZ = -1e9;
      for (const p of pts) { if (p[0] < fminX) fminX = p[0]; if (p[0] > fmaxX) fmaxX = p[0]; if (p[1] < fminZ) fminZ = p[1]; if (p[1] > fmaxZ) fmaxZ = p[1]; }
      for (let gx = Math.floor(fminX / 25); gx <= Math.floor(fmaxX / 25); gx++)
        for (let gz = Math.floor(fminZ / 25); gz <= Math.floor(fmaxZ / 25); gz++) {
          const k = gx + ',' + gz;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(fi);
        }
      // optional hip roof for small rectangular houses
      let rect4 = false;
      if (pts.length === 4 && !big && old && hData <= 10.5) {
        let ok = true;
        for (let i = 0; i < 4; i++) {
          const a = pts[i], bq = pts[(i + 1) % 4], cq = pts[(i + 2) % 4];
          const v1x = a[0] - bq[0], v1z = a[1] - bq[1], v2x = cq[0] - bq[0], v2z = cq[1] - bq[1];
          const cs = (v1x * v2x + v1z * v2z) / (Math.hypot(v1x, v1z) * Math.hypot(v2x, v2z) || 1);
          if (Math.abs(cs) > 0.3) ok = false;
        }
        rect4 = ok && rnd() < 0.2;
      }
      if (rect4) hip = true;

      // shared roof triangle list
      let roofTris = null;
      try {
        roofTris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
      } catch (err) { roofTris = null; }
      if (!roofTris || !roofTris.length) {
        roofTris = [];
        for (let i = 1; i < nb - 1; i++) roofTris.push([0, i, i + 1]);
      }

      for (let eI = 0; eI < nb; eI++) {
        const A = pts[eI], B = pts[(eI + 1) % nb];
        let dx = B[0] - A[0], dz = B[1] - A[1];
        const L = Math.hypot(dx, dz);
        if (L < 0.35) continue;
        dx /= L; dz /= L;
        const nx = dz, nz = -dx;
        // far LOD: one wall quad per edge
        const nF = Math.max(1, Math.round(L / 6.5));
        for (let q = 0; q < nF; q++) {
          const fa = (q * L) / nF, fb = ((q + 1) * L) / nF;
          const ax0 = A[0] + dx * fa, az0 = A[1] + dz * fa, bx0 = A[0] + dx * fb, bz0 = A[1] + dz * fb;
          far.quad([[ax0, baseY, az0], [bx0, baseY, bz0], [bx0, tY, bz0], [ax0, tY, az0]], [nx, 0, nz], uvs(wallTile, rnd() < 0.5, rnd() < 0.5), wallCol);
        }
        // plinth
        near.quad([[A[0] + nx * 0.04, baseY, A[1] + nz * 0.04], [B[0] + nx * 0.04, baseY, B[1] + nz * 0.04],
          [B[0] + nx * 0.04, baseY + 0.6, B[1] + nz * 0.04], [A[0] + nx * 0.04, baseY + 0.6, A[1] + nz * 0.04]], [nx, 0, nz], uvs(T.STONE, rnd() < 0.5), plinthCol);
        const nB = Math.max(1, Math.round(L / 3.3));
        const bayW = L / nB;
        const detail = bayW >= 1.5 && area > 12;
        for (let j = 0; j < nB; j++) {
          const t0b = (j * L) / nB, t1b = ((j + 1) * L) / nB;
          const P0x = A[0] + dx * t0b, P0z = A[1] + dz * t0b, P1x = A[0] + dx * t1b, P1z = A[1] + dz * t1b;
          const mx = (P0x + P1x) / 2, mz = (P0z + P1z) / 2;
          for (let k = 0; k < floorsN; k++) {
            const y0 = baseY + (h * k) / floorsN, y1 = baseY + (h * (k + 1)) / floorsN;
            near.quad([[P0x, y0, P0z], [P1x, y0, P1z], [P1x, y1, P1z], [P0x, y1, P0z]], [nx, 0, nz], uvs(wallTile, rnd() < 0.5, rnd() < 0.5), wallCol);
            if (!detail) continue;
            const fh = y1 - y0;
            const r = rnd();
            if (k === 0 && commercial && r < 0.78) {
              const sw = Math.min(bayW * 0.74, 2.9), sh = Math.min(fh - 0.8, 2.5);
              addDecal(near, mx, mz, dx, dz, nx, nz, y0 + 0.05, sw, sh, T.SHUTTER, shopTint(rnd()));
              stats.shops++;
              if (rnd() < 0.6) {
                const sc = signCol(rnd());
                const sw2 = Math.min(bayW * 0.86, 3.0);
                addDecal(near, mx, mz, dx, dz, nx, nz, y1 - 0.66, sw2, 0.5, T.SHUTTER, sc);
                if (h2(mx * 2.3 + 1.1, mz * 0.9 + 4.4) < 0.55) {
                  addGlowQuad(glowMB, mx, mz, dx, dz, nx, nz, y1 - 0.66, sw2, 0.5, [0.5, 0, 1, 1], [sc[0] * 1.45 + 0.18, sc[1] * 1.45 + 0.18, sc[2] * 1.45 + 0.18]);
                  stats.glow++;
                }
              }
              if (rnd() < 0.55 && bayW >= 2.1) {
                const aw = Math.min(bayW * 0.98, 3.2), ad = 1.05, drop = 0.35, yy = y1 - 0.6;
                near.quad([
                  [mx - dx * aw / 2 + nx * 0.06, yy, mz - dz * aw / 2 + nz * 0.06],
                  [mx + dx * aw / 2 + nx * 0.06, yy, mz + dz * aw / 2 + nz * 0.06],
                  [mx + dx * aw / 2 + nx * ad, yy - drop, mz + dz * aw / 2 + nz * ad],
                  [mx - dx * aw / 2 + nx * ad, yy - drop, mz - dz * aw / 2 + nz * ad],
                ], [nx * 0.7, 0.7, nz * 0.7], uvS(T.AWNING), [1, 1, 1]);
                stats.awnings++;
              }
            } else if (k === 0 && r < 0.34) {
              addDecal(near, mx, mz, dx, dz, nx, nz, y0 + 0.03, Math.min(1.05, bayW * 0.5), Math.min(2.15, fh - 0.35), T.DOOR, [1, 1, 1]);
              stats.doors++;
            } else if (k >= 1 && rnd() < 0.15 && bayW > 2.3 && floorsN <= 5) {
              addBalcony(near, mx, mz, dx, dz, nx, nz, y0, bayW);
              stats.balconies++;
            } else if (r < 0.88) {
              const arch = oldStyle && rnd() < 0.55;
              const ww = Math.min(bayW * 0.46, 1.2), wh = arch ? Math.min(1.95, fh - 0.6) : Math.min(1.5, fh - 0.8);
              addDecal(near, mx, mz, dx, dz, nx, nz, y0 + (fh - wh) * 0.55, ww, wh, arch ? T.WIN_ARCH : T.WIN, [1, 1, 1]);
              stats.windows++;
              if (!arch && h2(mx * 1.7 + 3.1, mz * 1.3 + 7.9) < 0.26) {
                const warm = 0.82 + 0.4 * h2(mz * 2.1, mx * 1.9);
                addGlowQuad(glowMB, mx, mz, dx, dz, nx, nz, y0 + (fh - wh) * 0.55, ww, wh, [0, 0, 0.5, 1], [1.55 * warm, 1.06 * warm, 0.5 * warm]);
                stats.glow++;
              }
            }
          }
        }
        if (!hip) {
          near.quad([[A[0], tY, A[1]], [B[0], tY, B[1]], [B[0], tY + 0.55, B[1]], [A[0], tY + 0.55, A[1]]], [nx, 0, nz], uvS(wallTile), wallCol);
          far.quad([[A[0], tY, A[1]], [B[0], tY, B[1]], [B[0], tY + 0.55, B[1]], [A[0], tY + 0.55, A[1]]], [nx, 0, nz], uvS(wallTile), wallCol);
          near.quad([[A[0], tY + 0.55, A[1]], [B[0], tY + 0.55, B[1]], [B[0] - nx * 0.3, tY + 0.55, B[1] - nz * 0.3], [A[0] - nx * 0.3, tY + 0.55, A[1] - nz * 0.3]], [0, 1, 0], uvS(T.ROOF), roofCol);
        }
      }
      if (hip) {
        const apy = tY + 1.5;
        for (let i = 0; i < nb; i++) {
          const A = pts[i], B = pts[(i + 1) % nb];
          near.tri([[A[0], tY, A[1]], [B[0], tY, B[1]], [cx, apy, cz]], [0, 1, 0], uvS(T.TILE), [0.95, 0.9, 0.86]);
          far.tri([[A[0], tY, A[1]], [B[0], tY, B[1]], [cx, apy, cz]], [0, 1, 0], uvS(T.TILE), [0.95, 0.9, 0.86]);
        }
        stats.hips++;
      } else {
        for (const tr of roofTris) {
          const P = tr.map((i) => [pts[i][0], tY, pts[i][1]]);
          near.tri(P, [0, 1, 0], roofUV(), roofCol);
          far.tri(P, [0, 1, 0], roofUV(), roofCol);
        }
        stats.roofs++;
      }
      // roof props
      const inner = () => {
        for (let t = 0; t < 6; t++) {
          const px = cx + (rnd() - 0.5) * 5, pz = cz + (rnd() - 0.5) * 5;
          if (ptInPoly(px, pz, pts)) return [px, pz];
        }
        return [cx, cz];
      };
      if (area > 35 && !hip) {
        if (rnd() < 0.5) { const q = inner(); props.tanks.push({ x: q[0], z: q[1], y: tY, rot: rnd() * 6.28, s: 0.85 + rnd() * 0.35, c: rnd() }); }
        if (rnd() < 0.32) { const q = inner(); props.dishes.push({ x: q[0], z: q[1], y: tY, rot: rnd() * 6.28 }); }
        if (rnd() < 0.26) { const q = inner(); props.antennas.push({ x: q[0], z: q[1], y: tY, rot: rnd() * 6.28 }); }
        if (rnd() < 0.14 && floorsN <= 3 && area > 70) {
          const q = inner();
          near.box(q[0], tY + 1.15, q[1], [1, 0], [0, 1], 2.2, 2.3, 2.2, wallTile, wallCol);
          stats.stairs++;
        }
      }
      stats.buildings++;
    } catch (err) { stats.failed++; }
  }

  // ---------------- roads, sidewalks, street furniture ----------------
  for (const r of data.roads) {
    try {
      const cl = r.cls;
      const wRoad = ROAD_W[cl] || 4;
      const raw = r.pts.map((p) => project(p[1], p[0], ctx));
      if (raw.length < 2) continue;
      const midP = raw[Math.floor(raw.length / 2)];
      const c = getC(chunkKeyFor(midP[0], midP[1], bounds));
      c.r++; stats.roads++;
      const ped = PED.has(cl);
      const half = wRoad / 2;
      const sw = Math.max(1.2, Math.min(2.2, wRoad * 0.24));
      const step = ped ? 4.5 : 7;
      const surfTile = cl === 'footway' ? T.PAVING : ped ? T.STONE_PAVE : T.ASPHALT;
      let totalL = 0;
      for (let i = 0; i < raw.length - 1; i++) {
        const a = raw[i], bq = raw[i + 1];
        const L = Math.hypot(bq[0] - a[0], bq[1] - a[1]);
        totalL += L;
        if (L < 0.2) continue;
        const dx = (bq[0] - a[0]) / L, dz = (bq[1] - a[1]) / L, nx = dz, nz = -dx;
        const nSeg = Math.max(1, Math.round(L / step));
        for (let sI = 0; sI < nSeg; sI++) {
          const f0 = sI / nSeg, f1 = (sI + 1) / nSeg;
          const ax = a[0] + dx * L * f0, az = a[1] + dz * L * f0;
          const bx = a[0] + dx * L * f1, bz = a[1] + dz * L * f1;
          const ya = hAt(ax, az) + 0.07, yb = hAt(bx, bz) + 0.07;
          const uvS_ = uvs(surfTile);
          c.near.quad([[ax + nx * half, ya, az + nz * half], [bx + nx * half, yb, bz + nz * half], [bx - nx * half, yb, bz - nz * half], [ax - nx * half, ya, az - nz * half]], [0, 1, 0], uvS_, [1, 1, 1]);
          c.far.quad([[ax + nx * half, ya, az + nz * half], [bx + nx * half, yb, bz + nz * half], [bx - nx * half, yb, bz - nz * half], [ax - nx * half, ya, az - nz * half]], [0, 1, 0], uvS_, [1, 1, 1]);
          if (!ped) {
            for (const sg of [1, -1]) {
              const axI = ax + nx * half * sg, azI = az + nz * half * sg;
              const bxI = bx + nx * half * sg, bzI = bz + nz * half * sg;
              const axO = ax + nx * (half + sw) * sg, azO = az + nz * (half + sw) * sg;
              const bxO = bx + nx * (half + sw) * sg, bzO = bz + nz * (half + sw) * sg;
              const yI = ya + 0.13, ybI = yb + 0.13;
              const uvP = uvs(T.PAVING), uvC = uvs(T.STONE);
              c.near.quad([[axI, yI, azI], [bxI, ybI, bzI], [bxO, ybI, bzO], [axO, yI, azO]], [0, 1, 0], uvP, [0.96, 0.94, 0.9]);
              c.near.quad([[axI, ya, azI], [bxI, yb, bzI], [bxI, ybI, bzI], [axI, yI, azI]], [-nx * sg, 0, -nz * sg], uvC, [1, 0.98, 0.92]);
            }
          }
        }
        // lamps / trees / stalls placement along segment
        if (L > 6) {
          const stepL = ped ? 42 : 30;
          const nL = Math.max(1, Math.floor(L / stepL));
          for (let li = 0; li < nL; li++) {
            const tt = (li + 0.5) / nL;
            const px = a[0] + dx * L * tt, pz = a[1] + dz * L * tt;
            const side = ped ? (li % 2 ? 1 : -1) : 1;
            const off = ped ? 1.5 : half + 1.25;
            // lamp on side
            const lx = px + nx * off * side, lz = pz + nz * off * side;
            const dirx = -nx * side, dirz = -nz * side;
            props.lamps.push({ x: lx, z: lz, y: hAt(lx, lz) + 0.12, rot: Math.atan2(-dirz, dirx) });
            if (!ped) {
              const lx2 = px - nx * off, lz2 = pz - nz * off;
              props.lamps.push({ x: lx2, z: lz2, y: hAt(lx2, lz2) + 0.12, rot: Math.atan2(nz, -nx) });
            }
            if (h2(px, pz) < 0.3) props.signs.push({ x: lx, z: lz, y: hAt(lx, lz) + 0.12, rot: Math.atan2(-dirz, dirx), c: h2(pz, px) });
            // trees
            if (!ped && h2(px + 7, pz) < 0.55) {
              const tx = px + nx * (half + 2.4), tz = pz + nz * (half + 2.4);
              if (!collide(tx, tz, 1.2)) props.trees.push({ x: tx, z: tz, y: hAt(tx, tz), rot: h2(tx, tz) * 6.28, s: 0.85 + h2(tz, tx) * 0.4 });
            }
            // stalls on pedestrian lanes
            if (ped && h2(px + 3, pz) < 0.4) {
              const sx = px + nx * (1.6 * side), sz = pz + nz * (1.6 * side);
              if (!collide(sx, sz, 1.0)) props.stalls.push({ x: sx, z: sz, y: hAt(sx, sz) + 0.07, rot: Math.atan2(-dz, dx) + (side < 0 ? Math.PI : 0), c: h2(sx, sz) });
            }
          }
        }
      }
      // speed bumps (مطبات) + manhole covers (عيون) on asphalt roads
      if (!ped && totalL > 26) {
        const bumpAt = [0.38, 0.72];
        for (const bt of bumpAt) {
          let acc = 0, placed = false;
          for (let i = 0; i < raw.length - 1 && !placed; i++) {
            const a = raw[i], bq = raw[i + 1];
            const L = Math.hypot(bq[0] - a[0], bq[1] - a[1]);
            if (acc + L >= totalL * bt) {
              const f = (totalL * bt - acc) / L;
              const px = a[0] + (bq[0] - a[0]) * f, pz = a[1] + (bq[1] - a[1]) * f;
              const dx = (bq[0] - a[0]) / L, dz = (bq[1] - a[1]) / L, nx = dz, nz = -dx;
              c.near.box(px, hAt(px, pz) + 0.11, pz, [nx, nz], [dx, dz], wRoad - 0.5, 0.1, 0.55, T.STONE, [0.98, 0.82, 0.32]);
              placed = true;
            }
            acc += L;
          }
        }
        let acc = 0, placed = false;
        for (let i = 0; i < raw.length - 1 && !placed; i++) {
          const a = raw[i], bq = raw[i + 1];
          const L = Math.hypot(bq[0] - a[0], bq[1] - a[1]);
          if (acc + L >= totalL * 0.55) {
            const f = (totalL * 0.55 - acc) / L;
            const px = a[0] + (bq[0] - a[0]) * f, pz = a[1] + (bq[1] - a[1]) * f;
            const dx = (bq[0] - a[0]) / L, dz = (bq[1] - a[1]) / L, nx = dz, nz = -dx;
            const lat = (h2(px, pz) - 0.5) * (wRoad - 2.2);
            const mx = px + nx * lat, mz = pz + nz * lat;
            const y = hAt(mx, mz) + 0.085;
            c.near.quad([[mx - dx * 0.38 - nx * 0.38, y, mz - dz * 0.38 - nz * 0.38], [mx + dx * 0.38 - nx * 0.38, y, mz + dz * 0.38 - nz * 0.38],
              [mx + dx * 0.38 + nx * 0.38, y, mz + dz * 0.38 + nz * 0.38], [mx - dx * 0.38 + nx * 0.38, y, mz - dz * 0.38 + nz * 0.38]], [0, 1, 0], uvS(T.ASPHALT), [0.5, 0.5, 0.54]);
            placed = true;
          }
          acc += L;
        }
      }
    } catch (err) {}
  }

  // scattered trees in open ground
  for (let i = 0; i < 140 && props.trees.length < 260; i++) {
    const x = bounds.minX + 10 + h2(i * 3.1, 11.7) * (bounds.maxX - bounds.minX - 20);
    const z = bounds.minZ + 10 + h2(7.3, i * 2.9) * (bounds.maxZ - bounds.minZ - 20);
    if (collide(x, z, 1.6)) continue;
    if (h2(x, z) > 0.55) continue;
    props.trees.push({ x, z, y: hAt(x, z), rot: h2(x + 1, z) * 6.28, s: 0.8 + h2(z + 2, x) * 0.5 });
  }

  // ---------------- chunk meshes (same chunk keys as before) ----------------
  const chunks = [];
  for (const [key, c] of chunkData) {
    const [cxI, czI] = key.split(',').map(Number);
    const ccx = bounds.minX + (cxI + 0.5) * CHUNK_SIZE, ccz = bounds.minZ + (czI + 0.5) * CHUNK_SIZE;
    let nearMesh = null, farMesh = null;
    try {
      if (c.near.tris > 0) {
        nearMesh = new THREE.Mesh(c.near.geo(), S.mat);
        nearMesh.name = 'n:' + key; nearMesh.matrixAutoUpdate = false; nearMesh.visible = false;
        nearMesh.castShadow = true; nearMesh.receiveShadow = true;
        scene.add(nearMesh);
      }
    } catch (err) { stats.failed++; }
    try {
      if (c.far.tris > 0) {
        farMesh = new THREE.Mesh(c.far.geo(), S.mat);
        farMesh.name = 'f:' + key; farMesh.matrixAutoUpdate = false;
        farMesh.castShadow = true; farMesh.receiveShadow = true;
        scene.add(farMesh);
      }
    } catch (err) {}
    chunks.push({ key, centerX: ccx, centerZ: ccz, nearMesh, farMesh, trisNear: Math.round(c.near.tris), trisFar: Math.round(c.far.tris), buildings: c.b, roads: c.r, sphere: (nearMesh && nearMesh.geometry.boundingSphere) || (farMesh && farMesh.geometry.boundingSphere) || null });
  }

  // spawn point on a pedestrian/main road near the centre
  let spawn = null;
  for (const pass of [['tertiary', 'residential'], ['secondary', 'unclassified', 'service'], ['pedestrian'], null]) {
    let best = null, bd = Infinity;
    for (const r of data.roads) {
      if (pass && !pass.includes(r.cls)) continue;
      if (r.pts.length < 2) continue;
      const mid = r.pts[Math.floor(r.pts.length / 2)];
      const [mx, mz] = project(mid[1], mid[0], ctx);
      const d = mx * mx + mz * mz;
      if (d < bd) {
        const q = r.pts[Math.max(0, r.pts.length - 2)];
        const [qx, qz] = project(q[1], q[0], ctx);
        bd = d;
        best = { x: mx, z: mz, yaw: Math.atan2(-(qx - mx), -(qz - mz)) };
      }
    }
    if (best) { spawn = best; break; }
  }
  if (!spawn) spawn = { x: 0, z: 0, yaw: 0 };
  for (let k = 0; k < 12 && collide(spawn.x, spawn.z, 0.5); k++) spawn.x += 2.5;
  {
    let bestYaw = spawn.yaw, bestClear = -1;
    for (let a = 0; a < 8; a++) {
      const yy = spawn.yaw + (a * Math.PI) / 4;
      const fx = -Math.sin(yy), fz = -Math.cos(yy);
      let clear = 0;
      for (let dd = 1; dd <= 16; dd += 1) { if (collide(spawn.x + fx * dd, spawn.z + fz * dd, 0.4)) break; clear = dd; }
      if (clear > bestClear) { bestClear = clear; bestYaw = yy; }
    }
    spawn.yaw = bestYaw;
  }

  // detail counts
  const buildMs = performance.now() - t0;
  const glowGeo = glowMB.tris ? glowMB.geo() : null;
  return {
    ctx, bounds, chunks, buildMs, stats, props, footprints, grid, collide, hAt, spawn, mean, roadNear,
    glowGeo, glowTris: Math.round(glowMB.tris),
    totalTrisNear: chunks.reduce((a, c) => a + c.trisNear, 0),
    totalTrisFar: chunks.reduce((a, c) => a + c.trisFar, 0),
  };
}

// ---------------- instanced street props ----------------
function makeInstanced(scene, geo, list, opts = {}) {
  if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(geo, opts.mat || S.mat, list.length);
  mesh.frustumCulled = false;
  const sh = opts.shadow !== false;
  mesh.castShadow = sh; mesh.receiveShadow = sh;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    p.set(it.x, it.y, it.z);
    e.set(opts.tilt ? opts.tilt : 0, it.rot || 0, 0, 'YXZ');
    q.setFromEuler(e);
    const s = it.s || 1;
    sc.set(s, s, s);
    m.compose(p, q, sc);
    mesh.setMatrixAt(i, m);
    if (opts.color) { col.setRGB(...opts.color(it)); mesh.setColorAt(i, col); }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}

function buildPropMeshes(scene, props) {
  const out = [];
  // street lamp: pole + base + arm + head
  {
    const mb = new MB();
    const dc = [0.3, 0.32, 0.35];
    mb.box(0, 0.25, 0, [1, 0], [0, 1], 0.32, 0.5, 0.32, T.STONE, dc);
    mb.box(0, 3.3, 0, [1, 0], [0, 1], 0.13, 6.2, 0.13, T.STONE, dc);
    mb.box(0.55, 6.3, 0, [1, 0], [0, 1], 1.1, 0.1, 0.11, T.STONE, dc);
    mb.box(1.08, 6.2, 0, [1, 0], [0, 1], 0.5, 0.16, 0.28, T.STONE, [1.3, 1.25, 1.0]);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.lamps); if (mesh) out.push(mesh);
  }
  // glowing lamp heads (emissive look) + additive halo billboards
  {
    const mb = new MB();
    mb.box(1.08, 6.2, 0, [1, 0], [0, 1], 0.48, 0.34, 0.38, T.STONE, [1, 1, 1]);
    const gm = new THREE.MeshBasicMaterial({ color: 0xffd79c, fog: true });
    const mesh = makeInstanced(scene, mb.geo(), props.lamps, { mat: gm, shadow: false });
    if (mesh) out.push(mesh);
  }
  if (S.haloTex) {
    const mb = new MB();
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let k = 0; k < 2; k++) {
      const a = k * Math.PI / 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      const hw = 1.35, hh = 1.35, cx = 1.08, cy = 6.2;
      mb.quad([[cx - dx * hw, cy - hh, -dz * hw], [cx + dx * hw, cy - hh, dz * hw], [cx + dx * hw, cy + hh, dz * hw], [cx - dx * hw, cy + hh, -dz * hw]], [dz, 0, -dx], uv, [1, 1, 1]);
    }
    const hm = (S.haloMat = new THREE.MeshBasicMaterial({ map: S.haloTex, color: 0xffc27a, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true }));
    const mesh = makeInstanced(scene, mb.geo(), props.lamps, { mat: hm, shadow: false });
    if (mesh) { mesh.renderOrder = 3; out.push(mesh); }
  }
  // sign plates on some lamps
  {
    const mb = new MB();
    mb.box(0, 2.6, 0, [1, 0], [0, 1], 0.95, 0.6, 0.06, T.SHUTTER, [1, 1, 1]);
    const g = mb.geo();
    const list = props.signs.map((s) => ({ ...s, y: s.y + 0.0 }));
    const mesh = makeInstanced(scene, g, list, { color: (it) => [0.2 + it.c * 0.5, 0.42 + it.c * 0.2, 0.3 + (1 - it.c) * 0.3] });
    if (mesh) out.push(mesh);
  }
  // tree trunks
  {
    const mb = new MB();
    mb.box(0, 1.3, 0, [1, 0], [0, 1], 0.3, 2.6, 0.3, T.STONE, [0.46, 0.33, 0.22]);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.trees); if (mesh) out.push(mesh);
  }
  // tree crowns: 2 crossed quads
  {
    const mb = new MB();
    const uv = uvS(T.LEAF);
    for (let k = 0; k < 2; k++) {
      const a = k * Math.PI / 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      mb.quad([[-dx * 2.2, 1.9, -dz * 2.2], [dx * 2.2, 1.9, dz * 2.2], [dx * 2.2, 6.3, dz * 2.2], [-dx * 2.2, 6.3, -dz * 2.2]], [-dz, 0, dx], uv, [1, 1, 1]);
      mb.quad([[-dx * 2.2, 1.9, -dz * 2.2], [dx * 2.2, 1.9, dz * 2.2], [dx * 2.2, 6.3, dz * 2.2], [-dx * 2.2, 6.3, -dz * 2.2]], [dz, 0, -dx], uv, [1, 1, 1]);
    }
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.trees, {
      color: (it) => { const t = 0.82 + (it.s - 0.85) * 0.5; return [t, t * 1.04, t * 0.9]; },
    });
    if (mesh) out.push(mesh);
  }
  // rooftop water tanks (octagonal prism + stand)
  {
    const mb = new MB();
    mb.box(0, 0.2, 0, [1, 0], [0, 1], 1.0, 0.4, 1.0, T.STONE, [0.35, 0.35, 0.37]);
    const uv = uvS(T.WALL_B);
    const r = 0.55, hgt = 1.2, y0 = 0.4, n = 8;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r, x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
      const nx = Math.cos((a0 + a1) / 2), nz = Math.sin((a0 + a1) / 2);
      mb.quad([[x0, y0, z0], [x1, y0, z1], [x1, y0 + hgt, z1], [x0, y0 + hgt, z0]], [nx, 0, nz], uv, [1, 1, 1]);
    }
    mb.quad([[-r, y0 + hgt, 0], [r, y0 + hgt, 0], [r * 0.7, y0 + hgt + 0.25, r * 0.5], [-r * 0.7, y0 + hgt + 0.25, r * 0.5]], [1, 0, 1], uvS(T.ROOF), [0.9, 0.9, 0.9]);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.tanks, {
      color: (it) => { const c = it.c; return c < 0.4 ? [1.15, 1.15, 1.18] : c < 0.75 ? [0.55, 0.68, 0.82] : [0.72, 0.72, 0.7]; },
    });
    if (mesh) out.push(mesh);
  }
  // satellite dishes
  {
    const mb = new MB();
    mb.box(0, 0.35, 0, [1, 0], [0, 1], 0.08, 0.7, 0.08, T.STONE, [0.4, 0.4, 0.42]);
    mb.box(0, 0.95, 0, [1, 0], [0, 1], 0.75, 0.05, 0.75, T.STONE, [0.85, 0.85, 0.87]);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.dishes, { tilt: 0 });
    if (mesh) out.push(mesh);
  }
  // rooftop antennas
  {
    const mb = new MB();
    const dc = [0.26, 0.27, 0.3];
    mb.box(0, 1.2, 0, [1, 0], [0, 1], 0.06, 2.4, 0.06, T.STONE, dc);
    for (const yy of [1.55, 1.85, 2.15]) mb.box(0, yy, 0, [1, 0], [0, 1], 1.05, 0.045, 0.045, T.STONE, dc);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.antennas); if (mesh) out.push(mesh);
  }
  // market stalls (بسطات): table + canopy + crates
  {
    const mb = new MB();
    const wood = [0.52, 0.37, 0.24];
    mb.box(0, 0.4, 0, [1, 0], [0, 1], 1.9, 0.8, 0.85, T.STONE, wood);
    mb.box(-0.9, 1.15, -0.4, [1, 0], [0, 1], 0.07, 2.3, 0.07, T.STONE, wood);
    mb.box(0.9, 1.15, -0.4, [1, 0], [0, 1], 0.07, 2.3, 0.07, T.STONE, wood);
    mb.box(-0.9, 1.15, 0.4, [1, 0], [0, 1], 0.07, 2.3, 0.07, T.STONE, wood);
    mb.box(0.9, 1.15, 0.4, [1, 0], [0, 1], 0.07, 2.3, 0.07, T.STONE, wood);
    mb.box(0, 2.3, 0, [1, 0], [0, 1], 2.25, 0.07, 1.35, T.AWNING, [1, 1, 1]);
    mb.box(-0.55, 0.98, 0, [1, 0], [0, 1], 0.42, 0.36, 0.42, T.PAVING, [1.0, 0.55, 0.2]);
    mb.box(0.0, 0.98, 0.05, [1, 0], [0, 1], 0.42, 0.36, 0.42, T.PAVING, [0.45, 0.7, 0.3]);
    mb.box(0.55, 0.98, -0.05, [1, 0], [0, 1], 0.42, 0.36, 0.42, T.PAVING, [0.8, 0.25, 0.2]);
    const g = mb.geo();
    const mesh = makeInstanced(scene, g, props.stalls, {
      color: (it) => it.c < 0.5 ? [1, 1, 1] : [0.85, 0.92, 1.05],
    });
    if (mesh) out.push(mesh);
  }
  return out;
}

function disposeScene(scene) {
  scene.traverse((o) => {
    if (o.isMesh && o.geometry) o.geometry.dispose();
  });
}

// ---------------- terrain + player + streaming + shadows ----------------
const _m4 = new THREE.Matrix4();

function buildTerrain(data, ctx, hAt, mat) {
  const d = data.dem;
  if (!d || !d.heights) return null;
  const N = d.n;
  const [s, w, n, e] = data.bbox;
  const widthX = (e - w) * ctx.mx, widthZ = (n - s) * ctx.mz;
  const geo = new THREE.PlaneGeometry(widthX, widthZ, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const vi = j * N + i;
    pos.setY(vi, d.heights[(N - 1 - j) * N + i] - d.mean);
  }
  const uv1 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / 14, v = pos.getZ(i) / 14;
    uv.setXY(i, u, v); uv1[i * 2] = u; uv1[i * 2 + 1] = v;
  }
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}

function updatePlayer(dt) {
  const cam = S.camera;
  if (!PL.on) {
    if (S.char) S.char.visible = false;
    if (S.playerBlob) S.playerBlob.visible = false;
    return;
  }
  let ix = PL.forcedX + PL.joyX, iz = PL.forcedZ + PL.joyY;
  const k = PL.keys;
  if (k['w'] || k['arrowup']) iz -= 1;
  if (k['s'] || k['arrowdown']) iz += 1;
  if (k['a'] || k['arrowleft']) ix -= 1;
  if (k['d'] || k['arrowright']) ix += 1;
  const mag0 = Math.hypot(ix, iz);
  const mag = Math.min(1, mag0);
  const run = !!k['shift'] || mag > 0.93;
  PL.moving = mag > 0.02;
  if (PL.moving) {
    const fx = -Math.sin(PL.yaw), fz = -Math.cos(PL.yaw);
    const rx = Math.cos(PL.yaw), rz = -Math.sin(PL.yaw);
    let wx = ix * rx + (-iz) * fx, wz = ix * rz + (-iz) * fz;
    const l = Math.hypot(wx, wz) || 1;
    wx /= l; wz /= l;
    const sp = (run ? 6.0 : 2.9) * mag;
    const nx = PL.x + wx * sp * dt, nz = PL.z + wz * sp * dt;
    if (!S.collide(nx, PL.z, 0.4)) PL.x = nx;
    if (!S.collide(PL.x, nz, 0.4)) PL.z = nz;
    const b = S.bounds;
    PL.x = Math.max(b.minX + 4, Math.min(b.maxX - 4, PL.x));
    PL.z = Math.max(b.minZ + 4, Math.min(b.maxZ - 4, PL.z));
    PL.bob += dt * (run ? 12 : 8);
  }
  const gy = S.hAt(PL.x, PL.z) + 0.07;
  if (PL.view === 'first' || !S.char) {
    const bob = PL.moving ? Math.sin(PL.bob) * 0.045 : 0;
    cam.position.set(PL.x, gy + 1.68 + bob, PL.z);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(PL.pitch, PL.yaw, 0);
    if (S.char) S.char.visible = false;
    if (S.playerBlob) S.playerBlob.visible = false;
  } else {
    const dist = 3.9;
    const cp = Math.cos(PL.pitch), sp = Math.sin(PL.pitch);
    const fx = -Math.sin(PL.yaw), fz = -Math.cos(PL.yaw);
    const ty = gy + 1.55;
    cam.position.set(PL.x - fx * cp * dist, ty - sp * dist + 0.9, PL.z - fz * cp * dist);
    cam.lookAt(PL.x, ty, PL.z);
    S.char.visible = true;
    S.char.position.set(PL.x, gy - 0.07, PL.z);
    S.char.rotation.y = PL.yaw;
    if (S.playerBlob) {
      S.playerBlob.visible = true;
      S.playerBlob.position.set(PL.x, gy + 0.02, PL.z);
    }
  }
}

function updateLod(now, force) {
  if (!force && now - S.lodAt < 200) return;
  S.lodAt = now;
  const cam = S.camera;
  if (!cam || !S.chunks.length) return;
  cam.updateMatrixWorld();
  S.frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const cx = cam.position.x, cz = cam.position.z;
  const p = S.preset || PRESETS.high;
  const lodD = p.lodDist, sr = p.streamRadius;
  const stats = { near: 0, far: 0, streamedOut: 0, frustumCulled: 0 };
  for (const c of S.chunks) {
    const dx = c.centerX - cx, dz = c.centerZ - cz, d2 = dx * dx + dz * dz;
    let showNear = false, showFar = false;
    if (d2 <= sr * sr) {
      if (c.sphere && !S.frustum.intersectsSphere(c.sphere)) stats.frustumCulled++;
      else if (d2 < lodD * lodD) showNear = true;
      else showFar = true;
    } else stats.streamedOut++;
    if (c.nearMesh) c.nearMesh.visible = showNear && !!c.nearMesh.geometry.attributes.position.count;
    if (c.farMesh) c.farMesh.visible = showFar;
    if (showNear) stats.near++; else if (showFar) stats.far++;
  }
  S.lodStats = stats;
}

// soft directional shadows: sun/moon frustum follows the camera target, re-rendered only when the sun or target moves
function updateShadow(force) {
  if (!S.sun || !S.env || !S.renderer) return;
  const p = S.preset;
  const tx = PL.on ? PL.x : (S.controls ? S.controls.target.x : 0);
  const tz = PL.on ? PL.z : (S.controls ? S.controls.target.z : 0);
  const ext = p.shadowExt;
  const dirChanged = !S.shadowDir || S.shadowDir.dot(S.env.lightDir) < 0.99985;
  const moved = !S.shadowT || Math.hypot(tx - S.shadowT.x, tz - S.shadowT.z) > ext * 0.3;
  const sizeChanged = !S.shadowSize || S.shadowSize !== p.shadowMap;
  if (!force && !dirChanged && !moved && !sizeChanged) return;
  if (!S.shadowT) S.shadowT = new THREE.Vector3();
  if (!S.shadowDir) S.shadowDir = new THREE.Vector3();
  S.shadowT.set(tx, 0, tz);
  S.shadowDir.copy(S.env.lightDir);
  S.shadowSize = p.shadowMap;
  const dist = Math.max(140, ext * 2.0);
  S.sun.target.position.set(tx, 0, tz);
  S.sun.position.copy(S.env.lightDir).multiplyScalar(dist).add(S.sun.target.position);
  S.sun.target.updateMatrixWorld();
  const sc = S.sun.shadow.camera;
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
  sc.near = Math.max(5, dist - ext * 1.7);
  sc.far = dist + ext * 2.0;
  sc.updateProjectionMatrix();
  S.renderer.shadowMap.needsUpdate = true;
}

// ---------------- init helpers ----------------
async function loadAreaData(id) {
  const t0 = performance.now();
  const res = await fetch(`./${id}.json`);
  const text = await res.text();
  const loadMs = performance.now() - t0;
  const t1 = performance.now();
  const data = JSON.parse(text);
  const parseMs = performance.now() - t1;
  return { data, loadMs, parseMs, bytes: new Blob([text]).size };
}

function setupInput(renderer) {
  const dom = renderer.domElement;
  let lookId = null, lx = 0, ly = 0;
  dom.addEventListener('pointerdown', (e) => {
    if (!PL.on) return;
    if (e.target.closest && e.target.closest('#joy')) return;
    lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
    try { dom.setPointerCapture(e.pointerId); } catch (err) {}
  });
  dom.addEventListener('pointermove', (e) => {
    if (lookId !== e.pointerId || !PL.on) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    PL.yaw -= dx * 0.0034;
    PL.pitch = Math.max(-1.1, Math.min(1.0, PL.pitch - dy * 0.003));
  });
  const endLook = (e) => { if (lookId === e.pointerId) lookId = null; };
  dom.addEventListener('pointerup', endLook);
  dom.addEventListener('pointercancel', endLook);
  window.addEventListener('keydown', (e) => { PL.keys[e.key.toLowerCase()] = true; });
  window.addEventListener('keyup', (e) => { PL.keys[e.key.toLowerCase()] = false; });
  const joy = document.getElementById('joy'), knob = document.getElementById('joyKnob');
  if (joy && knob) {
    let jid = null, jx = 0, jy = 0;
    const R = 46;
    const setKnob = (x, y) => { knob.style.transform = `translate(${x}px,${y}px)`; };
    joy.addEventListener('pointerdown', (e) => {
      jid = e.pointerId; joy.setPointerCapture(e.pointerId);
      const r = joy.getBoundingClientRect(); jx = r.left + r.width / 2; jy = r.top + r.height / 2;
      e.stopPropagation(); e.preventDefault();
    });
    joy.addEventListener('pointermove', (e) => {
      if (jid !== e.pointerId) return;
      let dx = e.clientX - jx, dy = e.clientY - jy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      PL.joyX = dx / R; PL.joyY = dy / R;
      setKnob(dx, dy);
      e.stopPropagation(); e.preventDefault();
    });
    const jEnd = (e) => { if (jid !== e.pointerId) return; jid = null; PL.joyX = 0; PL.joyY = 0; setKnob(0, 0); };
    joy.addEventListener('pointerup', jEnd);
    joy.addEventListener('pointercancel', jEnd);
  }
}

const WEATHER_AR = { clear: 'صافي', haze: 'غبار', fog: 'ضباب', rain: 'مطر' };
function updateButtons() {
  const bw = document.getElementById('btnWalk');
  const bv = document.getElementById('btnView');
  const bq = document.getElementById('btnQuality');
  const bwx = document.getElementById('btnWeather');
  const bt = document.getElementById('btnTime');
  if (bw) { bw.textContent = PL.on ? 'وقف المشي' : 'مشي'; bw.classList.toggle('on', PL.on); }
  if (bv) bv.textContent = PL.view === 'first' ? 'منظور: أول' : 'منظور: ثالث';
  if (bq && S.preset) bq.textContent = 'جودة: ' + S.preset.label;
  if (bwx && S.wx) bwx.textContent = 'طقس: ' + (WEATHER_AR[S.wx.target] || S.wx.target);
  if (bt) bt.textContent = 'وقت: ' + Math.floor(S.hour) + ':' + String(Math.floor((S.hour % 1) * 60)).padStart(2, '0');
  document.body.classList.toggle('walk', PL.on);
}

function disposeComposer() {
  if (!S.composer) return;
  try {
    for (const pass of S.composer.passes) { if (pass.dispose) pass.dispose(); }
    S.composer.dispose();
  } catch (err) {}
  S.composer = null; S.bloomPass = null; S.gtaoPass = null; S.renderPass = null; S.outputPass = null;
}

function rebuildComposer() {
  disposeComposer();
  const p = S.preset, r = S.renderer;
  if (!p || (!p.bloom && !p.gtao)) return;
  const W = window.innerWidth, H = window.innerHeight;
  const dpr = r.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(Math.round(W * dpr), Math.round(H * dpr), { type: THREE.HalfFloatType, samples: p.samples || 0 });
  const composer = new EffectComposer(r, rt);
  composer.setPixelRatio(dpr);
  composer.setSize(W, H);
  S.renderPass = new RenderPass(S.scene, S.camera);
  composer.addPass(S.renderPass);
  if (p.gtao) {
    const gw = Math.max(200, Math.round(W * dpr * (p.gtaoRes || 0.5)));
    const gh = Math.max(120, Math.round(H * dpr * (p.gtaoRes || 0.5)));
    const gtao = new GTAOPass(S.scene, S.camera, gw, gh);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = 0.85;
    gtao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.4, thickness: 2.0, scale: 1.0, samples: 8, distanceFallOff: 1.0, screenSpaceRadius: false });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 8 });
    const origSetSize = gtao.setSize.bind(gtao);
    gtao.setSize = (w, h) => origSetSize(Math.max(200, Math.round(w * (p.gtaoRes || 0.5))), Math.max(120, Math.round(h * (p.gtaoRes || 0.5))));
    S.gtaoPass = gtao;
    composer.addPass(gtao);
  }
  if (p.bloom) {
    const bloom = new UnrealBloomPass(new THREE.Vector2(Math.round(W * (p.bloomRes || 0.5)), Math.round(H * (p.bloomRes || 0.5))), p.bloomStrength, p.bloomRadius, p.bloomThreshold);
    S.bloomPass = bloom;
    composer.addPass(bloom);
  }
  S.outputPass = new OutputPass();
  composer.addPass(S.outputPass);
  S.composer = composer;
}

function applyDpr() {
  if (!S.renderer || !S.preset) return;
  const p = S.preset;
  const cap = Math.min(window.devicePixelRatio || 1, p.dpr);
  const d = Math.max(0.5, cap * S.dprScale);
  S.renderer.setPixelRatio(d);
  if (S.composer) {
    S.composer.setPixelRatio(d);
    S.composer.setSize(window.innerWidth, window.innerHeight);
  }
  if (S.camera) { S.camera.aspect = window.innerWidth / window.innerHeight; S.camera.updateProjectionMatrix(); }
  if (S.rain && S.rain.geo && S.rain.geo.boundingSphere) S.rain.geo.boundingSphere.radius = 60;
  if (S.renderer.shadowMap) S.renderer.shadowMap.needsUpdate = true;
}

function applyPreset(name) {
  if (!PRESETS[name]) return false;
  S.presetName = name;
  const p = PRESETS[name];
  S.preset = p;
  S.dprScale = 1;
  applyDpr();
  // maps: normal + AO toggled per preset (avoids sampling what the tier does not use)
  for (const m of [S.mat, S.terrainMat]) {
    if (!m) continue;
    const nm = m === S.mat ? S.pbr.normalMap : S.groundMaps.normalMap;
    const orm = m === S.mat ? S.pbr.orm : S.groundMaps.orm;
    const wantN = p.normalMap ? nm : null;
    if (m.normalMap !== wantN) { m.normalMap = wantN; m.needsUpdate = true; }
    if (p.aoMap) { if (m.aoMap !== orm) { m.aoMap = orm; m.needsUpdate = true; } m.aoMapIntensity = 0.9; }
    else m.aoMapIntensity = 0;
  }
  S.lightU.uNoiseOct.value = p.noiseOct;
  if (S.sun) {
    const sm = p.shadowMap;
    if (S.sun.shadow.mapSize.x !== sm) {
      S.sun.shadow.mapSize.set(sm, sm);
      if (S.sun.shadow.map) { S.sun.shadow.map.dispose(); S.sun.shadow.map = null; }
    }
    for (const c of S.chunks) { if (c.farMesh) c.farMesh.castShadow = p.shadowsFar; }
  }
  if (S.dressing) {
    if (S.dressing.grass) S.dressing.grass.count = Math.max(1, Math.floor(S.dressing.grassCount * p.grass));
    if (S.dressing.rocks) S.dressing.rocks.count = Math.max(1, Math.floor(S.dressing.rockCount * p.rocks));
  }
  if (S.water) {
    S.water.setPlanar(p.planar);
    S.water.setReflRes(p.reflRes || 128);
    S.water.setReflEvery(p.reflEvery || 4);
  }
  rebuildComposer();
  S.quality = {
    preset: name, label: p.label,
    layers: {
      noise: 'procedural fbm ' + p.noiseOct + ' oct', normalMap: p.normalMap, roughnessMap: true, aoMap: p.aoMap,
      shadows: 'PCFSoft ' + p.shadowMap + 'px, ' + p.shadowExt + 'm near frustum',
      sss: p.sss > 0, fresnelRim: true, planarReflection: p.planar ? 'Reflector ' + p.reflRes + 'px /' + p.reflEvery + 'f' : 'fallback water (no reflector)',
      caustics: true, fog: 'FogExp2 + height/noise local density', emissive: p.bloom ? 'UnrealBloom ' + p.bloomRes + ' + halos' : 'halo sprites (no post bloom)',
      tonemapping: 'ACESFilmic', gtao: p.gtao ? 'GTAO ' + p.gtaoRes : false,
    },
    summary: `${p.label} · ${p.bloom ? 'bloom' : 'halos'}${p.gtao ? '+GTAO' : ''} · shadow ${p.shadowMap} · refl ${p.planar ? p.reflRes : 'off'} · noise ${p.noiseOct}oct`,
  };
  updateLod(performance.now(), true);
  if (S.env) { updateShadow(true); }
  updateButtons();
  return true;
}

function setQuality(name) {
  const ok = applyPreset(name);
  if (ok) { S.adaptAt = S.time; S.emaMs = 16; }
  return ok;
}

function adaptiveTick(dt) {
  const ms = Math.min(200, dt * 1000);
  S.emaMs = S.emaMs * 0.94 + ms * 0.06;
  if (!S.initialised || !S.adaptEnabled) return;
  if (S.time - S.adaptAt < 1.5) return;
  S.adaptAt = S.time;
  const p = S.preset;
  if (!p.adaptive) { if (S.dprScale !== 1) { S.dprScale = 1; applyDpr(); } return; }
  if (S.emaMs > 34 && S.dprScale > 0.62) {
    S.dprScale = Math.max(0.62, S.dprScale * 0.85);
    applyDpr();
  } else if (S.emaMs < 20 && S.dprScale < 1) {
    S.dprScale = Math.min(1, S.dprScale * 1.07);
    applyDpr();
  }
}

const _cSSS = new THREE.Color(1.0, 0.72, 0.5);
function applyEnv(dt) {
  if (!S.wx || !S.env0) return null;
  S.wx.update(dt);
  const e = sampleEnv(S.hour, S.wx.params);
  S.env = e;
  const p = S.preset;
  S.sun.color.copy(e.sunColor); S.sun.intensity = e.sunIntensity;
  S.hemi.color.copy(e.hemiSky); S.hemi.groundColor.copy(e.hemiGround); S.hemi.intensity = e.hemiIntensity;
  S.fill.color.copy(e.fillColor); S.fill.intensity = e.fillIntensity;
  S.scene.fog.color.copy(e.fogColor); S.scene.fog.density = e.fogDensity;
  if (S.scene.background && S.scene.background.isColor) S.scene.background.copy(e.fogColor); else S.scene.background = e.fogColor.clone();
  S.renderer.toneMappingExposure = e.exposure;
  const su = S.sky.mat.uniforms;
  su.uTop.value.copy(e.top); su.uHorizon.value.copy(e.fogColor).lerp(e.horizon, 0.75);
  su.uSunColor.value.copy(e.sunColor); su.uSunDir.value.copy(e.lightDir);
  su.uSunI.value = e.sunIntensity; su.uNight.value = e.night; su.uTime.value = S.time;
  const U = S.lightU;
  U.uSunDir.value.copy(e.lightDir);
  U.uRimColor.value.copy(e.rimColor);
  U.uRimStrength.value = e.rimStrength * p.rim;
  U.uSSSColor.value.copy(e.sunColor).lerp(_cSSS, 0.5);
  U.uSSS.value = (0.08 + 0.09 * e.day) * p.sss;
  U.uWetness.value = e.wetness;
  U.uFogLocal.value = e.fogLocal;
  U.uFogNoise.value = 0.32;
  U.uNight.value = e.night;
  U.uTime.value = S.time;
  S.glowMat.color.setScalar(0.8 + 0.9 * e.night);
  if (S.haloMat) S.haloMat.opacity = Math.min(1, (0.18 + 0.72 * e.night) * (p.halos != null ? p.halos : 1));
  if (S.water) {
    if (S.water.causMat) S.water.causMat.opacity = (0.25 + 0.3 * e.day) * (1 - 0.35 * e.overcast);
    if (S.water.pointLight) S.water.pointLight.intensity = 8 + 30 * e.night;
    if (S.water.lanternMat) S.water.lanternMat.color.setRGB(1, 0.8, 0.52).multiplyScalar(0.75 + 1.0 * e.night);
  }
  if (S.bloomPass) S.bloomPass.strength = p.bloomStrength * e.bloom * (0.35 + 0.9 * e.night);
  if (S.sun.shadow) S.sun.shadow.intensity = e.shadowIntensity;
  S.rain.update(dt, S.camera.position, e.rain, p.rain);
  if (S.pool) { S.pool.y = S.pool.y; }
  return e;
}

async function init() {
  const qs = new URLSearchParams(location.search);
  S.area = qs.get('area') === 'aleppo' ? 'aleppo' : 'damascus';
  const qName = qs.get('q');
  const mobile = window.innerWidth < 760;
  S.presetName = QUALITY_NAMES.includes(qName) ? qName : (mobile ? 'medium' : 'high');
  S.preset = PRESETS[S.presetName];
  S.weather = 'clear';
  const qw = qs.get('weather');
  if (qw && WEATHER_NAMES.includes(qw)) S.weather = qw;
  const qt = parseFloat(qs.get('t'));
  S.hour = isFinite(qt) ? ((qt % 24) + 24) % 24 : HOURS.golden;
  S.adaptEnabled = qs.get('adaptive') !== '0';

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, S.preset.dpr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = false;
  document.getElementById('stage').appendChild(renderer.domElement);
  S.renderer = renderer;

  // procedural PBR atlases + ground maps (no image files)
  const pbrT0 = performance.now();
  S.pbr = makePBRAtlas();
  S.groundTex = makeGroundTexture();
  S.groundMaps = makeGroundMaps(S.groundTex);
  S.haloTex = makeHaloTexture();
  S.blobTex = makeBlobTexture();
  S.pbrMs = +(performance.now() - pbrT0).toFixed(1);
  S.lightU = makeLightU();

  S.mat = new THREE.MeshStandardMaterial({
    map: S.pbr.map, normalMap: S.pbr.normalMap, normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: S.pbr.orm, metalnessMap: S.pbr.orm, aoMap: S.pbr.orm, aoMapIntensity: 0.9,
    roughness: 1, metalness: 1, vertexColors: true, alphaTest: 0.5, side: THREE.FrontSide,
  });
  enhanceMaterial(S.mat, S.lightU, { variant: 'city' });
  S.terrainMat = new THREE.MeshStandardMaterial({
    map: S.groundTex, normalMap: S.groundMaps.normalMap, normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: S.groundMaps.orm, metalnessMap: S.groundMaps.orm, aoMap: S.groundMaps.orm, aoMapIntensity: 0.85,
    roughness: 1, metalness: 1,
  });
  enhanceMaterial(S.terrainMat, S.lightU, { variant: 'terrain', noiseScale: 0.09 });
  S.propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
  enhanceMaterial(S.propMat, S.lightU, { variant: 'city', noiseScale: 0.8, rimMul: 1.3 });
  S.charMat = makeCharMaterial(S.lightU);
  S.glowMat = new THREE.MeshBasicMaterial({ map: S.pbr.glow, vertexColors: true, fog: true });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdcc4a4);
  scene.fog = new THREE.FogExp2(0xdcc4a4, 0.00115);
  S.scene = scene;
  S.sky = createSky(scene);
  S.rain = createRain(scene, 1200);

  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.15, 4000);
  S.camera = camera;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  S.controls = controls;

  S.hemi = new THREE.HemisphereLight(0x9fb8dc, 0x7a6a54, 0.7);
  scene.add(S.hemi);
  const sun = new THREE.DirectionalLight(0xffb570, 2.9);
  sun.position.set(-0.6, 0.47, 0.65).multiplyScalar(260);
  sun.castShadow = true;
  sun.shadow.mapSize.set(S.preset.shadowMap, S.preset.shadowMap);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.9;
  scene.add(sun);
  scene.add(sun.target);
  S.sun = sun;
  S.fill = new THREE.DirectionalLight(0x8fb0e0, 0.5);
  S.fill.position.set(280, 150, -240);
  scene.add(S.fill);

  const loaded = await loadAreaData(S.area);
  S.data = loaded.data; S.loadMs = loaded.loadMs; S.parseMs = loaded.parseMs; S.bytes = loaded.bytes;
  if (S.data.error) throw new Error('data: ' + S.data.error);
  S.dem = S.data.dem ? { min: S.data.dem.min, max: S.data.dem.max, n: S.data.dem.n, mean: S.data.dem.mean } : null;

  const tTerr = performance.now();
  const ctx0 = makeCtx(S.data);
  const sampleY0 = demSampler(S.data);
  const mean0 = S.data.dem && S.data.dem.mean ? S.data.dem.mean : 0;
  const hAt0 = (x, z) => sampleY0(ctx0.lat - z / ctx0.mz, ctx0.lon + x / ctx0.mx) - mean0;
  const terrain = buildTerrain(S.data, ctx0, hAt0, S.terrainMat);
  if (terrain) scene.add(terrain);
  S.terrainMesh = terrain;
  S.terrainBuildMs = performance.now() - tTerr;

  const built = buildArea(S.data, scene);
  S.center = built.ctx; S.bounds = built.bounds; S.chunks = built.chunks;
  S.buildMs = built.buildMs; S.stats = built.stats; S.props = built.props;
  S.footprints = built.footprints; S.grid = built.grid; S.collide = built.collide; S.hAt = built.hAt;
  S.spawn = built.spawn;
  S.propMeshes = buildPropMeshes(scene, built.props);
  S.char = new THREE.Mesh(makePlayerGeo(), S.charMat);
  S.char.name = 'player';
  S.char.castShadow = true; S.char.receiveShadow = false; S.char.visible = false;
  scene.add(S.char);
  {
    const g = new THREE.PlaneGeometry(1.7, 1.7); g.rotateX(-Math.PI / 2);
    const bm = new THREE.MeshBasicMaterial({ map: S.blobTex, color: 0x000000, transparent: true, opacity: 0.6, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    S.playerBlob = new THREE.Mesh(g, bm); S.playerBlob.visible = false; S.playerBlob.renderOrder = 1; scene.add(S.playerBlob);
  }

  if (built.glowGeo) {
    const gm = new THREE.Mesh(built.glowGeo, S.glowMat);
    gm.name = 'glow'; gm.matrixAutoUpdate = false; gm.castShadow = false; gm.receiveShadow = false; gm.frustumCulled = false;
    scene.add(gm);
    S.glowMesh = gm;
  }

  // fountain pool near spawn: planar reflection + caustics (both always built; preset toggles the reflector)
  const pool = buildPool(scene, built, { MB, uvS, mat: S.mat }, { planar: S.preset.planar, reflRes: S.preset.reflRes || 128, reflEvery: S.preset.reflEvery || 4, caustics: true });
  if (pool) {
    S.water = pool;
    S.pool = { x: pool.x, z: pool.z, y: pool.y };
    S.poolView = pool.view;
    S.poolRefl = pool.refl;
    S.causticTex = pool.causTex;
    S.poolY = pool.y;
  }

  // near-player cast: zombies, parked cars (+ contact AO), grass/rocks from procedural noise
  S.zombies = makeZombies(scene, built, { count: 24, material: S.charMat, blobTex: S.blobTex });
  S.cars = makeCars(scene, built, { data: S.data, project, ctx: built.ctx, ROAD_W, PED, material: S.propMat, blobTex: S.blobTex, max: 6 });
  if (S.cars) {
    // parked cars become collision obstacles (4-point polygon in the 25 m grid)
    for (const c of S.cars.list) {
      const r = 1.25, l = 2.35, cs = Math.cos(c.rot), sn = Math.sin(c.rot);
      const corners = [[-r, -l], [r, -l], [r, l], [-r, l]].map(([x, z]) => [c.x + x * cs + z * sn, c.z - x * sn + z * cs]);
      const fi = built.footprints.length;
      built.footprints.push(corners);
      let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
      for (const p of corners) { mnx = Math.min(mnx, p[0]); mxx = Math.max(mxx, p[0]); mnz = Math.min(mnz, p[1]); mxz = Math.max(mxz, p[1]); }
      for (let gx = Math.floor(mnx / 25); gx <= Math.floor(mxx / 25); gx++)
        for (let gz = Math.floor(mnz / 25); gz <= Math.floor(mxz / 25); gz++) {
          const k = gx + ',' + gz; if (!built.grid.has(k)) built.grid.set(k, []); built.grid.get(k).push(fi);
        }
    }
  }
  S.dressing = makeGroundDressing(scene, built, { tileUV: uvS, makeMat: () => S.mat });

  const w = S.bounds.maxX - S.bounds.minX, d = S.bounds.maxZ - S.bounds.minZ;
  camera.position.set(-w * 0.3, Math.max(w, d) * 0.52, d * 0.6);
  controls.target.set(0, 0, 0);
  controls.update();

  S.wx = new WeatherController(S.weather);
  S.env0 = true;
  applyEnv(0);
  applyPreset(S.presetName);

  setupInput(renderer);
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('btnStart', () => app.start());
  on('btnStop', () => app.stop());
  on('btnBench', () => app.bench());
  on('btnWalk', () => app.walk(!PL.on));
  on('btnView', () => app.setView(PL.view === 'first' ? 'third' : 'first'));
  on('btnQuality', () => { const i = QUALITY_NAMES.indexOf(S.presetName); setQuality(QUALITY_NAMES[(i + 1) % QUALITY_NAMES.length]); });
  on('btnWeather', () => {
    const i = WEATHER_NAMES.indexOf(S.wx.target);
    app.setWeather(WEATHER_NAMES[(i + 1) % WEATHER_NAMES.length]);
  });
  on('btnTime', () => {
    const seq = [HOURS.golden, HOURS.sunset, HOURS.night, HOURS.dawn, HOURS.day];
    let best = 0, bd = 99;
    seq.forEach((h, i) => { const dd = Math.abs(h - S.hour); if (dd < bd) { bd = dd; best = i; } });
    app.setTime(seq[(best + 1) % seq.length]);
  });
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    applyDpr();
    rebuildComposer();
  });

  S.lastT = performance.now();
  S.wallStart = S.lastT;
  S.adaptAt = 0;
  updateButtons();
  S.initialised = true;
  app.ready = true;
  requestAnimationFrame(render);
}

function render(now) {
  requestAnimationFrame(render);
  const t = typeof now === 'number' ? now : performance.now();
  const dt = Math.min(0.1, Math.max(0.001, (t - S.lastT) / 1000));
  S.time += dt;
  S.frameMs = S.frameMs * 0.9 + dt * 1000 * 0.1;
  S.lastT = t;
  if (app.running && !PL.on) {
    S.controls.autoRotate = true;
    S.controls.autoRotateSpeed = 0.6;
  } else S.controls.autoRotate = false;
  if (!PL.on && S.controls) S.controls.update();
  updatePlayer(dt);
  applyEnv(dt);
  if (S.sky) S.sky.mesh.position.copy(S.camera.position);
  updateLod(t);
  updateShadow();
  if (S.zombies) {
    const px = PL.on ? PL.x : S.camera.position.x;
    const pz = PL.on ? PL.z : S.camera.position.z;
    S.zombies.update(dt, px, pz);
  }
  if (S.water && S.water.causTex) {
    const k = 1 + 2.2 * (S.env ? S.env.rain : 0);
    S.water.causTex.offset.x = (t * 0.00006 * k) % 1;
    S.water.causTex.offset.y = (t * 0.000045 * k) % 1;
    S.water.causTex.repeat.set(1.6, 1.6);
  }
  adaptiveTick(dt);
  S.renderer.info.reset();
  if (S.composer) S.composer.render(dt);
  else S.renderer.render(S.scene, S.camera);
  S.frames++;
  if (t - S.wallStart > 500) {
    S.fps = +(S.frames / ((t - S.wallStart) / 1000)).toFixed(1);
    if (!app.running) S.runningFps = S.fps;
    S.frames = 0; S.wallStart = t;
  }
  if (t - S.hudAt > 120) { S.hudAt = t; setHud(hudText()); }
}

app.start = () => { app.running = true; S.frames = 0; S.wallStart = performance.now(); };
app.stop = () => { app.running = false; };
app.walk = (on) => {
  PL.on = !!on;
  if (PL.on) {
    if (S.controls) S.controls.enabled = false;
    if (S.spawn) { PL.x = S.spawn.x; PL.z = S.spawn.z; PL.yaw = S.spawn.yaw; }
    PL.pitch = -0.03;
    updateLod(performance.now(), true);
    updateShadow(true);
  } else if (S.controls) {
    S.controls.enabled = true;
    if (S.char) S.char.visible = false;
    if (S.playerBlob) S.playerBlob.visible = false;
  }
  updateButtons();
  return PL.on;
};
app.setView = (v) => { PL.view = v === 'third' ? 'third' : 'first'; updateButtons(); return PL.view; };
app.teleport = (x, z, yaw) => { PL.x = x; PL.z = z; if (typeof yaw === 'number') PL.yaw = yaw; };
app.viewPool = () => {
  if (!S.poolView) return false;
  app.walk(true);
  PL.x = S.poolView.x; PL.z = S.poolView.z; PL.yaw = S.poolView.yaw; PL.pitch = -0.16;
  updateLod(performance.now(), true);
  updateShadow(true);
  return true;
};
app.moveInput = (x, y) => { PL.forcedX = x || 0; PL.forcedZ = y || 0; };
app.setQuality = (name) => setQuality(name);
app.setWeather = (name) => { if (!S.wx || !S.wx.set(name)) return false; S.weather = name; updateButtons(); return true; };
app.setTime = (h) => { if (!isFinite(h)) return false; S.hour = ((h % 24) + 24) % 24; updateShadow(true); updateButtons(); return true; };
app.setAdaptive = (on) => { S.adaptEnabled = !!on; if (!on) { S.dprScale = 1; applyDpr(); } return S.adaptEnabled; };
app.hours = HOURS;
app.qualities = QUALITY_NAMES;
app.weathers = WEATHER_NAMES;
app.measure = (durationMs = 2000) => new Promise((resolve) => {
  const deltas = []; let last = performance.now(); const t0 = last;
  const tick = () => {
    const now2 = performance.now();
    deltas.push(now2 - last); last = now2;
    if (now2 - t0 < durationMs) requestAnimationFrame(tick);
    else {
      const sorted = deltas.slice().sort((a, b) => a - b);
      const sum = deltas.reduce((a, b) => a + b, 0);
      const avg = sum / Math.max(1, deltas.length);
      const pct = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
      resolve({
        frames: deltas.length,
        avgFrameMs: +avg.toFixed(2),
        p50Ms: +pct(0.5).toFixed(2),
        p95Ms: +pct(0.95).toFixed(2),
        p99Ms: +pct(0.99).toFixed(2),
        fps: +(1000 / avg).toFixed(1),
        drawCalls: S.renderer.info.render.calls,
        tris: S.renderer.info.render.triangles,
        heapMB: heapMB(),
        dpr: +S.renderer.getPixelRatio().toFixed(2),
        programs: S.renderer.info.programs ? S.renderer.info.programs.length : null,
        geometries: S.renderer.info.memory.geometries,
        textures: S.renderer.info.memory.textures,
        mode: PL.on ? 'walk' : 'orbit', view: PL.view,
        preset: S.presetName,
        weather: S.wx ? S.wx.target : null,
        hour: +S.hour.toFixed(2),
      });
    }
  };
  requestAnimationFrame(tick);
});

app.bench = async () => {
  const out = { streaming: null, otherArea: null };
  try {
    const radii = [160, 320, 640, 99999];
    const rows = [];
    for (const R of radii) {
      let chunks = 0, tris = 0;
      for (const c of S.chunks) {
        const [cx, cz] = c.key.split(',').map(Number);
        const ccx = S.bounds.minX + (cx + 0.5) * CHUNK_SIZE;
        const ccz = S.bounds.minZ + (cz + 0.5) * CHUNK_SIZE;
        if (Math.hypot(ccx, ccz) <= R) { chunks++; tris += c.trisNear; }
      }
      rows.push({ radiusM: R, chunks, tris: Math.round(tris), estDrawCalls: chunks });
    }
    out.streaming = rows;
    out.lod = S.lodStats;
    out.totals = {
      chunks: S.chunks.length,
      trisNear: S.chunks.reduce((a, c) => a + c.trisNear, 0),
      trisFar: S.chunks.reduce((a, c) => a + c.trisFar, 0),
      details: S.stats,
      props: Object.fromEntries(Object.entries(S.props || {}).map(([k, v]) => [k, v.length])),
    };
  } catch (e) { out.streaming = { error: String(e).slice(0, 300) }; }
  try {
    const otherId = S.area === 'damascus' ? 'aleppo' : 'damascus';
    const loaded = await loadAreaData(otherId);
    if (loaded.data.error) throw new Error(loaded.data.error);
    const tmpScene = new THREE.Scene();
    const built = buildArea(loaded.data, tmpScene);
    out.otherArea = {
      area: otherId, loadMs: +loaded.loadMs.toFixed(1), parseMs: +loaded.parseMs.toFixed(1),
      bytes: loaded.bytes, buildMs: +built.buildMs.toFixed(1), buildings: loaded.data.buildings.length,
      roads: loaded.data.roads.length, chunks: built.chunks.length,
      trisNear: built.totalTrisNear, trisFar: built.totalTrisFar,
      failedBuildings: built.stats.failed, details: built.stats,
    };
    disposeScene(tmpScene);
  } catch (e) { out.otherArea = { error: String(e).slice(0, 300) }; }
  S.bench = out;
  return out;
};

init().catch((e) => {
  app.error = String(e && e.stack ? e.stack : e).slice(0, 800);
  setHud('ERROR: ' + app.error);
  console.error(e);
});
