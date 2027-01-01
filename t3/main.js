import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import deps from '../deps.generated.json';

const hud = document.getElementById('hud');
const sel = document.getElementById('selMotion');
const app = (window.__app = { ready: false, error: null, running: false });

const S = {
  rig: null,
  manifest: null,
  index: 0,
  motion: null,
  time: 0,
  frames: 0,
  updateMs: 0,
  wallStart: 0,
  lastT: performance.now(),
  worldPos: [],
  worldQuat: [],
  row: new Float32Array(207),
  boneMesh: null,
  jointMesh: null,
  bonePairs: [],
  loaded: false,
};

function setHud(t) {
  if (hud) hud.textContent = t;
}

function hudText(extra) {
  const m = S.motion;
  const f = Math.max(1, S.frames);
  const fps = app.running ? S.frames / Math.max(0.001, (performance.now() - S.wallStart) / 1000) : 0;
  return (
    `Ajian-Motion — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `motion ${S.index + 1}/${S.manifest ? S.manifest.items.length : 0}: ${m ? m.label : '-'}\n` +
    `duration: ${m ? m.duration.toFixed(2) + 's' : '-'} | frames: ${m ? m.rows.length : '-'} | load: ${m ? m.loadMs.toFixed(0) + ' ms' : '-'}\n` +
    `fps: ${fps.toFixed(1)} | pose+FKn: ${(S.updateMs / f).toFixed(3)} ms/frame\n` +
    (extra || '')
  );
}

// ---------- rig ----------
function buildRig(rig) {
  const ids = rig.ids;
  const names = rig.names;
  const n = ids.length;
  const idToIndex = new Map(ids.map((id, i) => [id, i]));
  const parents = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const pid = rig.parent ? rig.parent[id] : undefined;
    if (typeof pid === 'number' && idToIndex.has(pid)) parents[i] = idToIndex.get(pid);
  }
  const byName = new Map(names.map((nm, i) => [nm, i]));
  const fallbackParent = (nm) => {
    if (nm === 'hips') return -1;
    const rules = [
      ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
    ];
    for (const [c, p] of rules) if (nm === c) return byName.has(p) ? byName.get(p) : -1;
    let m = nm.match(/^(left|right)Shoulder$/);
    if (m) return byName.get('chest') ?? -1;
    m = nm.match(/^(left|right)UpperArm$/);
    if (m) return byName.get(m[1] + 'Shoulder') ?? -1;
    m = nm.match(/^(left|right)LowerArm$/);
    if (m) return byName.get(m[1] + 'UpperArm') ?? -1;
    m = nm.match(/^(left|right)Hand$/);
    if (m) return byName.get(m[1] + 'LowerArm') ?? -1;
    m = nm.match(/^(left|right)(Index|Middle|Ring|Little|Thumb)Distal$/);
    if (m) return byName.get(m[1] + m[2] + 'Intermediate') ?? byName.get(m[1] + 'Hand') ?? -1;
    m = nm.match(/^(left|right)(Index|Middle|Ring|Little)Intermediate$/);
    if (m) return byName.get(m[1] + m[2] + 'Proximal') ?? byName.get(m[1] + 'Hand') ?? -1;
    m = nm.match(/^(left|right)(Index|Middle|Ring|Little|Thumb)Proximal$/);
    if (m) return byName.get(m[1] + 'Hand') ?? -1;
    m = nm.match(/^(left|right)UpperLeg$/);
    if (m) return byName.get('hips') ?? -1;
    m = nm.match(/^(left|right)LowerLeg$/);
    if (m) return byName.get(m[1] + 'UpperLeg') ?? -1;
    m = nm.match(/^(left|right)Foot$/);
    if (m) return byName.get(m[1] + 'LowerLeg') ?? -1;
    m = nm.match(/^(left|right)Toes$/);
    if (m) return byName.get(m[1] + 'Foot') ?? -1;
    return -1;
  };
  for (let i = 0; i < n; i++) if (parents[i] < 0 && names[i] !== 'hips') parents[i] = fallbackParent(names[i]);

  const rest = [];
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const rp = rig.rest && rig.rest[id];
    if (Array.isArray(rp) && (rp[0] || rp[1] || rp[2])) rest.push(new THREE.Vector3(rp[0], rp[1], rp[2]));
    else rest.push(new THREE.Vector3(0, 1, 0));
  }
  const offsets = rest.map((p, i) => (parents[i] >= 0 ? p.clone().sub(rest[parents[i]]) : new THREE.Vector3()));
  return { ids, names, n, parents, rest, offsets };
}

function boneThickness(name) {
  if (/hips|spine|chest/.test(name)) return 0.085;
  if (/Shoulder|UpperArm|LowerArm|UpperLeg|LowerLeg/.test(name)) return 0.05;
  if (/Head|neck/.test(name)) return 0.055;
  if (/Hand|Foot|Toes/.test(name)) return 0.04;
  return 0.016;
}

let renderSkeleton = null;

// ---------- motion data ----------
function extractRows(json) {
  const cand = json.poses || json.frames || (json.motion && json.motion.poses) || null;
  if (!Array.isArray(cand) || !cand.length) return null;
  const first = cand[0];
  if (!Array.isArray(first) || first.length < 3 + 51 * 4) return null;
  return cand.map((r) => Float32Array.from(r.slice(0, 207)));
}

async function loadMotion(item) {
  const t0 = performance.now();
  const res = await fetch('motions/' + item.file);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  const rows = extractRows(json);
  if (!rows) throw new Error('no 207-wide pose rows');
  const duration =
    typeof json.duration === 'number' ? json.duration : typeof json.seconds === 'number' ? json.seconds : Math.max(0.1, (rows.length - 1) / 10);
  return { label: item.name, rows, duration, loadMs: performance.now() - t0, bytes: item.bytes };
}

function samplePose(motion, t, out) {
  const rows = motion.rows;
  const n = rows.length;
  const ft = Math.min(1, Math.max(0, t / Math.max(0.001, motion.duration))) * (n - 1);
  const i0 = Math.floor(ft);
  const i1 = Math.min(n - 1, i0 + 1);
  const f = ft - i0;
  const a = rows[i0];
  const b = rows[i1];
  out[0] = a[0] + (b[0] - a[0]) * f;
  out[1] = a[1] + (b[1] - a[1]) * f;
  out[2] = a[2] + (b[2] - a[2]) * f;
  for (let k = 3; k < 207; k += 4) {
    const dot = a[k] * b[k] + a[k + 1] * b[k + 1] + a[k + 2] * b[k + 2] + a[k + 3] * b[k + 3];
    const s = dot < 0 ? -1 : 1;
    let x = a[k] + (b[k] * s - a[k]) * f;
    let y = a[k + 1] + (b[k + 1] * s - a[k + 1]) * f;
    let z = a[k + 2] + (b[k + 2] * s - a[k + 2]) * f;
    let w = a[k + 3] + (b[k + 3] * s - a[k + 3]) * f;
    const len = Math.hypot(x, y, z, w) || 1;
    out[k] = x / len;
    out[k + 1] = y / len;
    out[k + 2] = z / len;
    out[k + 3] = w / len;
  }
}

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
function computeFK(row) {
  const R = S.rig;
  for (let i = 0; i < R.n; i++) {
    const o = 3 + i * 4;
    _q.set(row[o], row[o + 1], row[o + 2], row[o + 3]);
    if (_q.lengthSq() < 1e-8) _q.set(0, 0, 0, 1);
    else _q.normalize();
    const p = R.parents[i];
    if (p < 0) {
      S.worldQuat[i].copy(_q);
      S.worldPos[i].set(row[0], row[1], row[2]);
    } else {
      S.worldQuat[i].copy(S.worldQuat[p]).multiply(_q);
      _v.copy(R.offsets[i]).applyQuaternion(S.worldQuat[p]);
      S.worldPos[i].copy(S.worldPos[p]).add(_v);
    }
  }
}

const _d = new THREE.Object3D();
const _up = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();

async function init() {
  if (!deps.ajian.ok) throw new Error('Ajian-Motion: ' + (deps.ajian.reason || 'no motions'));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('stage').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f14);

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 200);
  camera.position.set(1.9, 1.35, 3.1);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.92, 0);
  controls.enableDamping = true;
  controls.autoRotateSpeed = 0.7;

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1b1f27, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(4, 8, 5);
  scene.add(sun);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x222a33, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(40, 40, 0x3a4a5e, 0x1d2530);
  grid.position.y = 0.005;
  scene.add(grid);

  const [rigJson, manifest] = await Promise.all([
    fetch('rig.json').then((r) => r.json()),
    fetch('motions/manifest.json').then((r) => r.json()),
  ]);
  S.rig = buildRig(rigJson);
  S.manifest = manifest;
  S.worldPos = Array.from({ length: S.rig.n }, () => new THREE.Vector3());
  S.worldQuat = Array.from({ length: S.rig.n }, () => new THREE.Quaternion());

  const boneMat = new THREE.MeshStandardMaterial({ color: 0x53c7c1, roughness: 0.5, metalness: 0.1, emissive: 0x0d3b3a });
  S.boneMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6), boneMat, Math.max(1, S.rig.n));
  S.boneMesh.frustumCulled = false;
  scene.add(S.boneMesh);
  const jointMat = new THREE.MeshStandardMaterial({ color: 0xf3f6fa, roughness: 0.4, emissive: 0x222a33 });
  S.jointMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), jointMat, Math.max(1, S.rig.n));
  S.jointMesh.frustumCulled = false;
  scene.add(S.jointMesh);
  S.bonePairs = [];
  for (let i = 0; i < S.rig.n; i++) if (S.rig.parents[i] >= 0) S.bonePairs.push(i);
  S.boneMesh.count = S.bonePairs.length;

  renderSkeleton = function () {
    const R = S.rig;
    let bi = 0;
    for (let i = 0; i < R.n; i++) {
      const p = R.parents[i];
      if (p < 0) continue;
      _a.copy(S.worldPos[p]);
      _b.copy(S.worldPos[i]);
      _mid.copy(_a).add(_b).multiplyScalar(0.5);
      _dir.copy(_b).sub(_a);
      const len = Math.max(0.001, _dir.length());
      _dir.multiplyScalar(1 / len);
      const th = boneThickness(R.names[i]);
      _d.position.copy(_mid);
      _d.quaternion.setFromUnitVectors(_up, _dir);
      _d.scale.set(th, len, th);
      _d.updateMatrix();
      S.boneMesh.setMatrixAt(bi, _d.matrix);
      bi++;
    }
    S.boneMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < R.n; i++) {
      _d.position.copy(S.worldPos[i]);
      _d.quaternion.identity();
      _d.scale.setScalar(boneThickness(R.names[i]) * 0.8);
      _d.updateMatrix();
      S.jointMesh.setMatrixAt(i, _d.matrix);
    }
    S.jointMesh.instanceMatrix.needsUpdate = true;
  };

  sel.innerHTML = '';
  manifest.items.forEach((it, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `${i + 1}. ${it.name}${it.duration ? ' (' + it.duration.toFixed(1) + 's)' : ''}`;
    sel.appendChild(o);
  });
  sel.onchange = () => app.setMotion(+sel.value);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  function applyAndDraw() {
    if (!S.motion) return;
    samplePose(S.motion, S.time, S.row);
    computeFK(S.row);
    renderSkeleton();
  }

  function loop() {
    requestAnimationFrame(loop);
    const now = performance.now();
    let dt = (now - S.lastT) / 1000;
    S.lastT = now;
    if (!isFinite(dt) || dt <= 0) dt = 1 / 60;
    dt = Math.min(dt, 0.1);
    if (app.running && S.motion) {
      const t0 = performance.now();
      S.time += dt;
      if (S.time > S.motion.duration) S.time = 0;
      applyAndDraw();
      S.updateMs += performance.now() - t0;
      S.frames++;
      if (S.frames % 20 === 0) setHud(hudText());
    }
    controls.autoRotate = app.running;
    controls.update();
    renderer.render(scene, camera);
  }
  S.lastT = performance.now();
  loop();

  const pick = Math.min(manifest.items.length - 1, 7);
  const first = await loadMotion(manifest.items[pick]);
  S.motion = first;
  S.index = pick;
  S.time = 0;
  sel.value = String(pick);
  applyAndDraw();
  S.loaded = true;

  app.start = () => {
    S.frames = 0;
    S.updateMs = 0;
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
  app.setMotion = async (i) => {
    const n = S.manifest.items.length;
    S.index = ((i % n) + n) % n;
    try {
      S.motion = await loadMotion(S.manifest.items[S.index]);
      S.time = 0;
      sel.value = String(S.index);
      applyAndDraw();
      setHud(hudText());
      return true;
    } catch (e) {
      setHud('خطأ بالحركة: ' + e.message);
      return false;
    }
  };
  app.next = () => app.setMotion(S.index + 1);
  app.prev = () => app.setMotion(S.index - 1);
  app.stats = () => ({
    running: app.running,
    index: S.index,
    total: S.manifest.items.length,
    label: S.motion ? S.motion.label : null,
    duration: S.motion ? +S.motion.duration.toFixed(2) : null,
    rows: S.motion ? S.motion.rows.length : 0,
    frames: S.frames,
    updateMsPerFrame: +(S.updateMs / Math.max(1, S.frames)).toFixed(3),
    fps: app.running ? +(S.frames / Math.max(0.001, (performance.now() - S.wallStart) / 1000)).toFixed(1) : 0,
    joints: S.rig ? S.rig.n : 0,
  });

  app.loadAll = async () => {
    const items = S.manifest.items;
    let ok = 0;
    let bad = 0;
    let rows = 0;
    let dur = 0;
    let idx = 0;
    const errors = [];
    const t0 = performance.now();
    const worker = async () => {
      for (;;) {
        const i = idx++;
        if (i >= items.length) return;
        try {
          const m = await loadMotion(items[i]);
          ok++;
          rows += m.rows.length;
          dur += m.duration;
        } catch (e) {
          bad++;
          if (errors.length < 5) errors.push(items[i].name + ': ' + e.message);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    const ms = performance.now() - t0;
    return {
      total: items.length,
      ok,
      bad,
      avgFrames: +(rows / Math.max(1, ok)).toFixed(1),
      avgDuration: +(dur / Math.max(1, ok)).toFixed(2),
      totalMs: +ms.toFixed(0),
      totalMB: +(S.manifest.totalBytes / 1048576).toFixed(1),
      bvhFiles: S.manifest.bvh,
      errors,
    };
  };

  app.ready = true;
  setHud(hudText());

  document.getElementById('btnStart').onclick = () => app.start();
  document.getElementById('btnStop').onclick = () => app.stop();
  document.getElementById('btnPrev').onclick = () => app.prev();
  document.getElementById('btnNext').onclick = () => app.next();
  document.getElementById('btnAll').onclick = async () => {
    setHud('عم حمّل الـ' + S.manifest.items.length + ' حركة…');
    const r = await app.loadAll();
    setHud(
      `تحميل الكل: ${r.ok}/${r.total} ناجحة · ${r.bad} فشل\n` +
        `الحجم: ${r.totalMB} MB · الزمن: ${r.totalMs} ms\n` +
        `متوسط الإطارات: ${r.avgFrames} · المدة: ${r.avgDuration}s\n` +
        `ملفات BVH: ${r.bvhFiles}` +
        (r.errors.length ? '\n' + r.errors.join('\n') : '')
    );
  };
}

init().catch((e) => {
  app.error = String((e && e.message) || e);
  app.ready = true;
  setHud('خطأ: ' + app.error);
});
