import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const hud = document.getElementById('hud');
const app = (window.__app = { ready: false, error: null, running: false });

const ROAD_W = {
  motorway: 14, trunk: 12, primary: 10, secondary: 8, tertiary: 7, residential: 6,
  unclassified: 5, living_street: 4, pedestrian: 4, service: 3, track: 3,
  path: 2, footway: 2, cycleway: 2, steps: 2,
};
const CHUNK_SIZE = 220;

const S = {
  renderer: null, scene: null, camera: null, controls: null,
  area: 'damascus', data: null, dem: null,
  chunks: [], terrainMesh: null,
  center: { lat: 0, lon: 0 }, meters: { x: 92, z: 110 }, bounds: null,
  loadMs: 0, parseMs: 0, buildMs: 0, terrainBuildMs: 0,
  bytes: 0, frames: 0, wallStart: 0, fps: 0, lastT: 0,
  bench: null,
};

function setHud(t) { if (hud) hud.textContent = t; }
function heapMB() {
  try { return performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null; } catch { return null; }
}

app.stats = () => ({
  area: S.area,
  running: app.running,
  loadMs: +S.loadMs.toFixed(1),
  parseMs: +S.parseMs.toFixed(1),
  buildMs: +S.buildMs.toFixed(1),
  terrainBuildMs: +S.terrainBuildMs.toFixed(1),
  bytes: S.bytes,
  buildings: S.data ? S.data.buildings.length : 0,
  roads: S.data ? S.data.roads.length : 0,
  chunks: S.chunks.length,
  chunkTris: S.chunks.map((c) => c.tris),
  drawCalls: S.renderer ? S.renderer.info.render.calls : 0,
  tris: S.renderer ? S.renderer.info.render.triangles : 0,
  fps: S.fps,
  heapMB: heapMB(),
  bench: S.bench,
  dem: S.dem ? { min: S.dem.min, max: S.dem.max, n: S.dem.n } : null,
});

function hudText() {
  const s = app.stats();
  return (
    `T5 OSM+DEM → three.js — ${s.area} — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `load ${s.loadMs} ms | parse ${s.parseMs} ms | build ${s.buildMs} ms\n` +
    `buildings: ${s.buildings} | roads: ${s.roads} | chunks: ${s.chunks}\n` +
    `draw calls: ${s.drawCalls} | tris: ${s.tris} | fps: ${s.fps}\n` +
    `json: ${(s.bytes / 1024).toFixed(0)} KB | heap: ${s.heapMB} MB`
  );
}

function project(lat, lon, c) {
  return [(lon - c.lon) * c.mx, -(lat - c.lat) * c.mz];
}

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

function addColor(geo, color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = color.r; arr[i * 3 + 1] = color.g; arr[i * 3 + 2] = color.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function buildingGeo(ring, height, ctx, baseY, color) {
  let pts = ring;
  if (pts.length > 40) {
    const step = Math.ceil(pts.length / 40);
    pts = pts.filter((_, i) => i % step === 0);
  }
  const shape = new THREE.Shape();
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = project(pts[i][1], pts[i][0], ctx);
    if (i === 0) shape.moveTo(x, -z); else shape.lineTo(x, -z);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, baseY, 0);
  addColor(geo, color);
  geo.deleteAttribute('uv');
  return geo;
}

function roadGeo(pts, width, ctx, sampleY, color, yOff) {
  const pos = [];
  const idx = [];
  const col = [];
  let v = 0;
  let prev = null;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = project(pts[i][1], pts[i][0], ctx);
    const cur = [x, z];
    const a = prev || cur;
    const b = i < pts.length - 1 ? project(pts[i + 1][1], pts[i + 1][0], ctx) : cur;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const hw = width / 2;
    const y = sampleY(pts[i][1], pts[i][0]) + yOff;
    pos.push(cur[0] + nx * hw, y, cur[1] + nz * hw, cur[0] - nx * hw, y, cur[1] - nz * hw);
    col.push(color.r, color.g, color.b, color.r, color.g, color.b);
    if (i > 0) {
      idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
    }
    v += 2;
    prev = cur;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildTerrain(data, ctx) {
  const d = data.dem;
  if (!d || !d.heights) return null;
  const N = d.n;
  const [s, w, n, e] = data.bbox;
  const widthX = (e - w) * ctx.mx;
  const widthZ = (n - s) * ctx.mz;
  const geo = new THREE.PlaneGeometry(widthX, widthZ, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const vi = j * N + i;
      const h = d.heights[(N - 1 - j) * N + i] - d.mean;
      pos.setY(vi, h);
    }
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x5a5548, roughness: 1, flatShading: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, 0);
  return mesh;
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

  const byChunk = new Map();
  const get = (k) => {
    if (!byChunk.has(k)) byChunk.set(k, { geoms: [], roadGeoms: [], tris: 0 });
    return byChunk.get(k);
  };

  let bFailed = 0;
  const colorTmp = new THREE.Color();
  for (const b of data.buildings) {
    try {
      let lat = 0, lon = 0;
      for (const p of b.ring) { lon += p[0]; lat += p[1]; }
      lat /= b.ring.length; lon /= b.ring.length;
      const [cx, cz] = project(lat, lon, ctx);
      const base = sampleY(lat, lon) - mean - 0.6;
      const k = Math.max(0, Math.min(1, (b.h - 4) / 22));
      colorTmp.setRGB(0.62 + k * 0.28, 0.52 + k * 0.26, 0.39 + k * 0.3);
      const g = buildingGeo(b.ring, b.h, ctx, base, colorTmp);
      const c = get(chunkKeyFor(cx, cz, bounds));
      c.geoms.push(g);
      c.tris += g.attributes.position.count / 3;
    } catch (err) {
      bFailed++;
    }
  }
  const roadColor = new THREE.Color(0x2c3038);
  for (const r of data.roads) {
    const width = ROAD_W[r.cls] || 4;
    try {
      const g = roadGeo(r.pts, width, ctx, sampleY, roadColor, 0.35 - mean);
      const mid = r.pts[Math.floor(r.pts.length / 2)];
      const [cx, cz] = project(mid[1], mid[0], ctx);
      const c = get(chunkKeyFor(cx, cz, bounds));
      c.roadGeoms.push(g);
      c.tris += g.index.count / 3;
    } catch (err) {}
  }

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const roadMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const chunks = [];
  for (const [key, c] of byChunk) {
    let mesh = null, roadMesh = null;
    try {
      if (c.geoms.length) {
        const merged = mergeGeometries(c.geoms, false);
        mesh = new THREE.Mesh(merged, mat);
        mesh.name = 'b:' + key;
        scene.add(mesh);
        c.geoms.forEach((g) => g.dispose());
      }
    } catch (err) {
      bFailed++;
    }
    try {
      if (c.roadGeoms.length) {
        const mergedR = mergeGeometries(c.roadGeoms, false);
        roadMesh = new THREE.Mesh(mergedR, roadMat);
        roadMesh.name = 'r:' + key;
        scene.add(roadMesh);
        c.roadGeoms.forEach((g) => g.dispose());
      }
    } catch (err) {}
    chunks.push({ key, mesh, roadMesh, tris: Math.round(c.tris), buildings: c.geoms.length, roads: c.roadGeoms.length });
  }
  const buildMs = performance.now() - t0;
  return { ctx, bounds, chunks, buildMs, bFailed, mean };
}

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

async function init() {
  const qs = new URLSearchParams(location.search);
  S.area = qs.get('area') === 'aleppo' ? 'aleppo' : 'damascus';

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('stage').appendChild(renderer.domElement);
  S.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f14);
  scene.fog = new THREE.Fog(0x0b0f14, 500, 1800);
  S.scene = scene;

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 1, 4000);
  S.camera = camera;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  S.controls = controls;

  scene.add(new THREE.HemisphereLight(0xdce8ff, 0x2a2318, 1.5));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
  sun.position.set(-250, 420, 180);
  scene.add(sun);

  const loaded = await loadAreaData(S.area);
  S.data = loaded.data;
  S.loadMs = loaded.loadMs;
  S.parseMs = loaded.parseMs;
  S.bytes = loaded.bytes;
  if (S.data.error) throw new Error('data: ' + S.data.error);

  const tTerr = performance.now();
  const terrain = buildTerrain(S.data, makeCtx(S.data));
  if (terrain) scene.add(terrain);
  S.terrainMesh = terrain;
  S.terrainBuildMs = performance.now() - tTerr;

  const built = buildArea(S.data, scene);
  S.center = built.ctx; S.meters = { x: built.ctx.mx, z: built.ctx.mz };
  S.bounds = built.bounds;
  S.chunks = built.chunks;
  S.buildMs = built.buildMs;
  S.bFailed = built.bFailed;
  S.dem = S.data.dem ? { min: S.data.dem.min, max: S.data.dem.max, n: S.data.dem.n, mean: S.data.dem.mean } : null;

  const w = S.bounds.maxX - S.bounds.minX, d = S.bounds.maxZ - S.bounds.minZ;
  camera.position.set(-w * 0.25, Math.max(w, d) * 0.55, d * 0.55);
  controls.target.set(0, 0, 0);
  controls.update();

  document.getElementById('btnStart').addEventListener('click', () => app.start());
  document.getElementById('btnStop').addEventListener('click', () => app.stop());
  document.getElementById('btnBench').addEventListener('click', () => app.bench());
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  S.lastT = performance.now();
  S.wallStart = S.lastT;
  app.ready = true;
  render();
}

function render() {
  requestAnimationFrame(render);
  const now = performance.now();
  S.lastT = now;
  if (app.running) {
    S.frames++;
    S.controls.autoRotate = true;
    S.controls.autoRotateSpeed = 0.6;
    if (now - S.wallStart > 1000) {
      S.fps = +(S.frames / ((now - S.wallStart) / 1000)).toFixed(1);
      S.frames = 0;
      S.wallStart = now;
    }
  } else {
    S.controls.autoRotate = false;
  }
  S.controls.update();
  S.renderer.render(S.scene, S.camera);
  setHud(hudText());
}

app.start = () => { app.running = true; S.frames = 0; S.wallStart = performance.now(); };
app.stop = () => { app.running = false; S.fps = 0; };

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
        if (Math.hypot(ccx, ccz) <= R) { chunks++; tris += c.tris; }
      }
      rows.push({ radiusM: R, chunks, tris: Math.round(tris), estDrawCalls: chunks * 2 });
    }
    out.streaming = rows;
  } catch (e) {
    out.streaming = { error: String(e).slice(0, 300) };
  }
  try {
    const otherId = S.area === 'damascus' ? 'aleppo' : 'damascus';
    const loaded = await loadAreaData(otherId);
    if (loaded.data.error) throw new Error(loaded.data.error);
    const tmpScene = new THREE.Scene();
    const built = buildArea(loaded.data, tmpScene);
    let tris = 0;
    for (const c of built.chunks) tris += c.tris;
    out.otherArea = {
      area: otherId, loadMs: +loaded.loadMs.toFixed(1), parseMs: +loaded.parseMs.toFixed(1),
      bytes: loaded.bytes, buildMs: +built.buildMs.toFixed(1), buildings: loaded.data.buildings.length,
      roads: loaded.data.roads.length, chunks: built.chunks.length, tris: Math.round(tris),
      failedBuildings: built.bFailed,
    };
    for (const c of built.chunks) {
      if (c.mesh) c.mesh.geometry.dispose();
      if (c.roadMesh) c.roadMesh.geometry.dispose();
    }
  } catch (e) {
    out.otherArea = { error: String(e).slice(0, 300) };
  }
  S.bench = out;
  return out;
};

init().catch((e) => {
  app.error = String(e && e.stack ? e.stack : e).slice(0, 800);
  setHud('ERROR: ' + app.error);
  console.error(e);
});
