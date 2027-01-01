import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import Terrain from 'three.terrain.js';
import FastNoiseLite from 'fastnoise-lite';
import deps from '../deps.generated.json';
import { WFC2D } from '../vendor/three-wfc/lib/WFC2D.ts';
import { WFCTile2D } from '../vendor/three-wfc/lib/WFCTile2D.ts';

const hud = document.getElementById('hud');
const mapCanvas = document.getElementById('map');
const app = (window.__app = { ready: false, error: null, running: false });

const GRID = 24;
const CELL = 8;
const TYPES = ['grass', 'house', 'park', 'roadS', 'roadC', 'roadT', 'roadE'];
const TYPE_COLOR = {
  grass: 0x3d7a3a,
  house: 0xc9884a,
  park: 0x2f9a5e,
  roadS: 0x3b4048,
  roadC: 0x3b4048,
  roadT: 0x3b4048,
  roadE: 0x3b4048,
};

const S = {
  terrainScene: null,
  terrainMesh: null,
  terrainOpts: null,
  world: null,
  frames: 0,
  wallStart: 0,
  seed: 20270101,
  stats: {},
  lastT: performance.now(),
};

function setHud(t) {
  if (hud) hud.textContent = t;
}

function hudText() {
  const s = S.stats;
  const c = s.counts || {};
  return (
    `three-wfc + THREE.Terrain + FastNoiseLite — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `grid: ${s.grid}×${s.grid} | wfc ok: ${s.wfcOk} | seed: ${s.seed}\n` +
    `WFC: ${s.wfcMs} ms | terrain: ${s.terrainMs} ms | build: ${s.buildMs} ms\n` +
    `houses: ${c.house || 0} · roads: ${c.roads || 0} · parks: ${c.park || 0} · grass: ${c.grass || 0}\n` +
    `fps: ${app.running ? s.fps : 0} | frames: ${S.frames}`
  );
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTiles() {
  const T = (name, weight, t, r, b, l, rotations = []) =>
    new WFCTile2D({
      content: new THREE.Color(TYPE_COLOR[name]),
      name,
      weight,
      top: [t],
      right: [r],
      bottom: [b],
      left: [l],
      rotations,
    });
  return [
    T('grass', 6, 'g', 'g', 'g', 'g'),
    T('house', 4, 'g', 'g', 'g', 'g'),
    T('park', 2, 'g', 'g', 'g', 'g'),
    T('roadS', 3, 'r', 'g', 'r', 'g', [1]),
    T('roadC', 2, 'r', 'r', 'g', 'g', [1, 2, 3]),
    T('roadT', 1, 'r', 'r', 'g', 'r', [1, 2, 3]),
    T('roadE', 1, 'r', 'g', 'g', 'g', [1, 2, 3]),
  ];
}

function solveGrid(size, seed) {
  const cell = 16;
  const canvas = document.createElement('canvas');
  const wfc = new WFC2D({ canvas, width: size * cell, height: size * cell, cellSize: cell, seed, drawGrid: false });
  wfc.addTile(...makeTiles());
  wfc.init();
  const t0 = performance.now();
  wfc.collapseAll();
  const ms = performance.now() - t0;
  const buf = wfc.wfcBuffer;
  const cells = new Array(size * size);
  let ok = true;
  for (let i = 0; i < size * size; i++) {
    const idx = buf.collapsed[i];
    if (idx < 0) {
      ok = false;
      cells[i] = 'grass';
      continue;
    }
    const tile = wfc.tiles[idx];
    const nm = tile && tile.name ? tile.name : 'grass';
    const base = nm.split('-')[0];
    cells[i] = TYPES.includes(base) ? base : 'grass';
  }
  return { ok, ms, cells, cols: buf.cols, rows: buf.rows };
}

function heightFn(zs, options) {
  const noise = new FastNoiseLite(1337);
  noise.SetNoiseType(FastNoiseLite.NoiseType.OpenSimplex2);
  noise.SetFractalType(FastNoiseLite.FractalType.FBm);
  noise.SetFractalOctaves(4);
  noise.SetFrequency(0.0065);
  const xl = options.xSegments + 1;
  const yl = options.ySegments + 1;
  const halfX = options.xSize / 2;
  const halfY = options.ySize / 2;
  for (let j = 0; j < yl; j++) {
    for (let i = 0; i < xl; i++) {
      const wx = -halfX + (i / options.xSegments) * options.xSize;
      const wy = halfY - (j / options.ySegments) * options.ySize;
      const n = noise.GetNoise(wx, wy);
      const d = Math.hypot(wx, wy);
      const flat = Math.max(0, Math.min(1, (d - 88) / 34));
      zs[j * xl + i] = n * 46 * flat;
    }
  }
}

function heightAt(x, z) {
  const mesh = S.terrainMesh;
  const o = S.terrainOpts;
  if (!mesh || !o) return 0;
  const pos = mesh.geometry.attributes.position;
  const cols = o.xSegments + 1;
  const halfX = o.xSize / 2;
  const halfY = o.ySize / 2;
  const lx = Math.max(-halfX, Math.min(halfX, x));
  const ly = Math.max(-halfY, Math.min(halfY, -z));
  const fx = ((lx + halfX) / o.xSize) * o.xSegments;
  const fy = ((halfY - ly) / o.ySize) * o.ySegments;
  const x0 = Math.min(o.xSegments, Math.floor(fx));
  const y0 = Math.min(o.ySegments, Math.floor(fy));
  const x1 = Math.min(o.xSegments, x0 + 1);
  const y1 = Math.min(o.ySegments, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const h = (ix, iy) => pos.getZ(iy * cols + ix);
  const h00 = h(x0, y0);
  const h10 = h(x1, y0);
  const h01 = h(x0, y1);
  const h11 = h(x1, y1);
  return h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty;
}

function makeInstanced(geo, mat, items, setter) {
  const n = Math.max(1, items.length);
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.count = items.length;
  const d = new THREE.Object3D();
  items.forEach((it, i) => {
    d.position.set(0, 0, 0);
    d.rotation.set(0, 0, 0);
    d.scale.set(1, 1, 1);
    setter(d, it, i);
    d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix);
  });
  if (items.length) mesh.instanceMatrix.needsUpdate = true;
  S.world.add(mesh);
  return mesh;
}

function buildVillage(cells, cols, rows, seed) {
  S.world.clear();
  const rnd = mulberry32(seed);
  const road = [];
  const house = [];
  const roof = [];
  const trunk = [];
  const crown = [];
  const counts = { house: 0, park: 0, grass: 0, roads: 0 };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const name = cells[r * cols + c];
      const x = (c - (cols - 1) / 2) * CELL;
      const z = (r - (rows - 1) / 2) * CELL;
      const y = heightAt(x, z);
      if (name.startsWith('road')) {
        counts.roads++;
        road.push({ x, y, z });
      } else if (name === 'house') {
        counts.house++;
        const w = 4.4 + rnd() * 1.6;
        const h = 3.2 + rnd() * 3.4;
        house.push({ x, y, z, w, h, tone: rnd() });
        roof.push({ x, y, z, w, h, tone: rnd() });
      } else if (name === 'park') {
        counts.park++;
        trunk.push({ x, y, z });
        crown.push({ x, y, z, s: 0.8 + rnd() * 0.6 });
      } else {
        counts.grass++;
      }
    }
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  const cone = new THREE.ConeGeometry(1, 1, 4);
  const cyl = new THREE.CylinderGeometry(0.28, 0.38, 1, 6);
  const ico = new THREE.IcosahedronGeometry(1, 0);

  makeInstanced(box, new THREE.MeshStandardMaterial({ color: 0x2f343b, roughness: 0.95 }), road, (d, it) => {
    d.position.set(it.x, it.y + 0.05, it.z);
    d.scale.set(CELL * 0.95, 0.22, CELL * 0.95);
  });
  makeInstanced(box, new THREE.MeshStandardMaterial({ color: 0xbf9566, roughness: 0.9 }), house, (d, it) => {
    d.position.set(it.x, it.y + it.h / 2, it.z);
    d.scale.set(it.w, it.h, it.w);
  });
  makeInstanced(cone, new THREE.MeshStandardMaterial({ color: 0x8a3b2f, roughness: 0.9 }), roof, (d, it) => {
    d.position.set(it.x, it.y + it.h + 1.05, it.z);
    d.rotation.y = Math.PI / 4;
    d.scale.set(it.w * 0.86, 2.1, it.w * 0.86);
  });
  makeInstanced(cyl, new THREE.MeshStandardMaterial({ color: 0x5a4430, roughness: 1 }), trunk, (d, it) => {
    d.position.set(it.x, it.y + 1.2, it.z);
    d.scale.set(1, 2.4, 1);
  });
  makeInstanced(ico, new THREE.MeshStandardMaterial({ color: 0x2e8b52, roughness: 0.9, flatShading: true }), crown, (d, it) => {
    d.position.set(it.x, it.y + 3.5, it.z);
    d.scale.setScalar(1.9 * it.s);
  });

  return counts;
}

function drawMinimap(cells, cols, rows) {
  if (!mapCanvas) return;
  const ctx = mapCanvas.getContext('2d');
  const s = Math.floor(mapCanvas.width / cols);
  ctx.fillStyle = '#0c1218';
  ctx.fillRect(0, 0, mapCanvas.width, mapCanvas.height);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = cells[r * cols + c];
      ctx.fillStyle = '#' + new THREE.Color(TYPE_COLOR[t] || 0x333333).getHexString();
      ctx.fillRect(c * s, r * s, s, s);
    }
  }
}

function regenerate(seed) {
  S.seed = seed;
  const res = solveGrid(GRID, seed);
  const t0 = performance.now();
  const counts = buildVillage(res.cells, GRID, GRID, seed);
  const buildMs = performance.now() - t0;
  drawMinimap(res.cells, GRID, GRID);
  S.stats = {
    ...S.stats,
    grid: GRID,
    seed,
    wfcOk: res.ok,
    wfcMs: +res.ms.toFixed(2),
    buildMs: +buildMs.toFixed(2),
    counts,
  };
  setHud(hudText());
  return S.stats;
}

async function init() {
  if (!deps.wfc.ok) throw new Error('three-wfc: ' + (deps.wfc.reason || 'not built'));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('stage').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f14);
  scene.fog = new THREE.Fog(0x0b0f14, 160, 420);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 900);
  camera.position.set(105, 78, 118);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 2, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.autoRotateSpeed = 0.5;

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1b1f27, 1.3));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
  sun.position.set(90, 140, 60);
  scene.add(sun);

  S.terrainOpts = {
    xSegments: 127,
    ySegments: 127,
    xSize: 300,
    ySize: 300,
    minHeight: -55,
    maxHeight: 55,
    stretch: false,
    heightmap: heightFn,
    material: new THREE.MeshStandardMaterial({ color: 0x3a5537, roughness: 1, metalness: 0 }),
  };
  const t0 = performance.now();
  S.terrainScene = Terrain(S.terrainOpts);
  const terrainMs = performance.now() - t0;
  S.terrainMesh = S.terrainScene.children[0];
  scene.add(S.terrainScene);

  S.world = new THREE.Group();
  scene.add(S.world);
  S.stats.terrainMs = +terrainMs.toFixed(1);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  function loop() {
    requestAnimationFrame(loop);
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0.001, (now - S.lastT) / 1000));
    S.lastT = now;
    if (app.running) {
      S.frames++;
      S.stats.fps = +(S.frames / Math.max(0.001, (now - S.wallStart) / 1000)).toFixed(1);
    }
    controls.autoRotate = app.running;
    controls.update();
    renderer.render(scene, camera);
  }
  S.lastT = performance.now();
  loop();

  app.start = () => {
    S.frames = 0;
    S.wallStart = performance.now();
    app.running = true;
    setHud(hudText());
    return true;
  };
  app.stop = () => {
    app.running = false;
    setHud(hudText());
    return true;
  };
  app.regenerate = (seed) => regenerate(seed ?? (Math.random() * 1e9) | 0);
  app.stats = () => ({ ...S.stats, running: app.running, frames: S.frames, fps: app.running ? S.stats.fps : 0 });

  app.bench = async () => {
    const out = { g24: [], g48: [] };
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const r = solveGrid(24, seed);
      out.g24.push({ seed, ok: r.ok, ms: +r.ms.toFixed(2) });
    }
    for (const seed of [1, 2, 3]) {
      const r = solveGrid(48, seed);
      out.g48.push({ seed, ok: r.ok, ms: +r.ms.toFixed(2) });
    }
    return out;
  };

  regenerate(S.seed);
  app.ready = true;

  document.getElementById('btnStart').onclick = () => app.start();
  document.getElementById('btnStop').onclick = () => app.stop();
  document.getElementById('btnRegen').onclick = () => app.regenerate();
  document.getElementById('btnBench').onclick = async () => {
    setHud('جاري قياس WFC…');
    const b = await app.bench();
    const fmt = (arr) => arr.map((x) => `${x.seed}:${x.ok ? 'ok' : 'FAIL'} ${x.ms}ms`).join(' · ');
    setHud('WFC 24×24:\n' + fmt(b.g24) + '\n\nWFC 48×48:\n' + fmt(b.g48));
  };
}

init().catch((e) => {
  app.error = String((e && e.message) || e);
  app.ready = true;
  setHud('خطأ: ' + app.error);
});
