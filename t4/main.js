import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import RAPIER from '@dimforge/rapier3d-compat';

const hud = document.getElementById('hud');
const app = (window.__app = { ready: false, error: null, running: false });

const S = {
  renderer: null, scene: null, camera: null, controls: null,
  world: null,
  boxes: [], boxMesh: null, nBoxes: 120,
  charBody: null, charCollider: null, charCtl: null, charMesh: null,
  heightfield: null,
  version: '', initMs: 0,
  frames: 0, wallStart: 0, fps: 0, stepMs: 0, lastT: 0,
  charPos: { x: 0, y: 2, z: 0 }, charT: 0,
  bench: null,
};

function setHud(t) { if (hud) hud.textContent = t; }

function heapMB() {
  try { return performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null; } catch { return null; }
}

app.stats = () => ({
  version: S.version,
  initMs: S.initMs,
  running: app.running,
  boxes: S.boxes.length,
  bodies: S.boxes.length + 1 + (S.charBody ? 1 : 0),
  stepMs: +S.stepMs.toFixed(3),
  fps: S.fps,
  frames: S.frames,
  drawCalls: S.renderer ? S.renderer.info.render.calls : 0,
  tris: S.renderer ? S.renderer.info.render.triangles : 0,
  heapMB: heapMB(),
  bench: S.bench,
});

function hudText() {
  const s = app.stats();
  return (
    `Rapier 3D + three.js — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `rapier ${s.version} | init ${s.initMs} ms\n` +
    `boxes: ${s.boxes} | step: ${s.stepMs} ms/step | fps: ${s.fps}\n` +
    `draw calls: ${s.drawCalls} | tris: ${s.tris}\n` +
    `heap: ${s.heapMB} MB`
  );
}

function spawnBoxes(n) {
  const world = S.world;
  for (const b of S.boxes) world.removeRigidBody(b.body);
  S.boxes = [];
  if (S.boxMesh) {
    S.scene.remove(S.boxMesh);
    S.boxMesh.geometry.dispose();
    S.boxMesh.material.dispose();
    S.boxMesh = null;
  }
  S.nBoxes = n;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xb8643c, roughness: 0.7, metalness: 0.1 });
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  S.scene.add(mesh);
  S.boxMesh = mesh;
  for (let i = 0; i < n; i++) {
    const a = i * 2.399963;
    const r = 3 + (i % 17) * 1.1;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = 3 + ((i * 37) % 90) / 10;
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05)
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setRestitution(0.15).setFriction(0.8),
      body
    );
    S.boxes.push({ body });
  }
}

function syncBoxes() {
  if (!S.boxMesh) return;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < S.boxes.length; i++) {
    const b = S.boxes[i].body;
    const t = b.translation();
    const r = b.rotation();
    p.set(t.x, t.y, t.z);
    q.set(r.x, r.y, r.z, r.w);
    m.compose(p, q, s);
    S.boxMesh.setMatrixAt(i, m);
  }
  S.boxMesh.instanceMatrix.needsUpdate = true;
}

async function init() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('stage').appendChild(renderer.domElement);
  S.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1116);
  scene.fog = new THREE.Fog(0x0e1116, 60, 220);
  S.scene = scene;

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 600);
  camera.position.set(26, 18, 30);
  S.camera = camera;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 4, 0);
  controls.enableDamping = true;
  S.controls = controls;

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1b1f27, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(20, 40, 14);
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshStandardMaterial({ color: 0x2b313c, roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(200, 100, 0x40506a, 0x222a36);
  grid.position.y = 0.02;
  scene.add(sun);
  scene.add(grid);

  const t0 = performance.now();
  await RAPIER.init();
  S.initMs = +(performance.now() - t0).toFixed(1);
  S.version = RAPIER.version();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  S.world = world;

  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(100, 1, 100).setFriction(0.9), groundBody);

  spawnBoxes(120);

  const charBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 2, 0));
  const charCollider = world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3), charBody);
  const ctl = world.createCharacterController(0.05);
  ctl.enableAutostep(0.5, 0.25, true);
  ctl.enableSnapToGround(0.6);
  ctl.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  ctl.setApplyImpulsesToDynamicBodies(true);
  S.charBody = charBody;
  S.charCollider = charCollider;
  S.charCtl = ctl;

  const cm = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.3, 1.1, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x4da3ff, roughness: 0.5 })
  );
  scene.add(cm);
  S.charMesh = cm;

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  document.getElementById('btnStart').addEventListener('click', () => app.start());
  document.getElementById('btnStop').addEventListener('click', () => app.stop());
  document.getElementById('btnBench').addEventListener('click', () => app.bench());
  document.getElementById('selN').addEventListener('change', (e) => {
    spawnBoxes(parseInt(e.target.value, 10) || 120);
    S.bench = null;
  });

  S.lastT = performance.now();
  app.ready = true;
  render();
}

function stepWorld(dt) {
  S.charT += dt;
  const ang = S.charT * 0.7;
  const desired = { x: Math.cos(ang) * 3.2 * dt, y: -0.2, z: Math.sin(ang * 1.3) * 3.2 * dt };
  S.charCtl.computeColliderMovement(S.charCollider, desired);
  const mv = S.charCtl.computedMovement();
  const p = S.charBody.translation();
  S.charPos.x = p.x + mv.x;
  S.charPos.y = p.y + mv.y;
  S.charPos.z = p.z + mv.z;
  S.charBody.setNextKinematicTranslation(S.charPos);
  const t0 = performance.now();
  S.world.step();
  S.stepMs = S.stepMs ? S.stepMs * 0.9 + (performance.now() - t0) * 0.1 : performance.now() - t0;
}

function render() {
  requestAnimationFrame(render);
  const now = performance.now();
  const dt = Math.min((now - S.lastT) / 1000, 0.05);
  S.lastT = now;
  if (app.running) {
    stepWorld(dt);
    syncBoxes();
    S.frames++;
    if (now - S.wallStart > 1000) {
      S.fps = +(S.frames / ((now - S.wallStart) / 1000)).toFixed(1);
      S.frames = 0;
      S.wallStart = now;
    }
    if (S.charMesh) {
      const p = S.charBody.translation();
      S.charMesh.position.set(p.x, p.y, p.z);
    }
  }
  S.controls.update();
  S.renderer.render(S.scene, S.camera);
  setHud(hudText());
}

app.start = () => {
  app.running = true;
  S.frames = 0;
  S.wallStart = performance.now();
  S.lastT = performance.now();
};
app.stop = () => { app.running = false; S.fps = 0; };

function timeSteps(iters) {
  const t = performance.now();
  for (let i = 0; i < iters; i++) S.world.step();
  return +((performance.now() - t) / iters).toFixed(3);
}

app.bench = () => {
  const wasRunning = app.running;
  app.running = false;
  const out = {
    version: S.version,
    initMs: S.initMs,
    stepBench: [],
    heightfield: null,
    charCtl: null,
    heapMB: heapMB(),
  };
  try {
    for (const n of [50, 120, 300]) {
      spawnBoxes(n);
      for (let i = 0; i < 20; i++) S.world.step();
      out.stepBench.push({ boxes: n, msPerStep: timeSteps(120) });
    }
    spawnBoxes(120);
  } catch (e) {
    out.stepError = String(e).slice(0, 300);
  }
  try {
    const N = 32;
    const heights = new Float32Array((N + 1) * (N + 1));
    for (let i = 0; i < heights.length; i++) heights[i] = Math.sin(i * 0.37) * 0.6 + Math.sin(i * 0.11) * 1.4;
    const t0 = performance.now();
    const hfBody = S.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -3, 0));
    S.heightfield = S.world.createCollider(
      RAPIER.ColliderDesc.heightfield(N, N, heights, { x: 160, y: 1, z: 160 }).setFriction(0.9),
      hfBody
    );
    const buildMs = +(performance.now() - t0).toFixed(2);
    const stepOnHf = timeSteps(60);
    out.heightfield = { n: N, heights: heights.length, buildMs, msPerStepWith120Boxes: stepOnHf };
  } catch (e) {
    out.heightfield = { error: String(e).slice(0, 300) };
  }
  try {
    const t0 = performance.now();
    let x = 0, y = 2, z = 0;
    for (let i = 0; i < 600; i++) {
      const ang = i * 0.05;
      S.charCtl.computeColliderMovement(S.charCollider, { x: Math.cos(ang) * 0.05, y: -0.02, z: Math.sin(ang) * 0.05 });
      const mv = S.charCtl.computedMovement();
      x += mv.x; y += mv.y; z += mv.z;
      S.charBody.setNextKinematicTranslation({ x, y, z });
    }
    out.charCtl = { moves: 600, msPerMove: +((performance.now() - t0) / 600).toFixed(4), grounded: S.charCtl.computedGrounded() };
  } catch (e) {
    out.charCtl = { error: String(e).slice(0, 300) };
  }
  out.heapMBEnd = heapMB();
  S.bench = out;
  if (wasRunning) app.start();
  return out;
};

init().catch((e) => {
  app.error = String(e && e.stack ? e.stack : e).slice(0, 800);
  setHud('ERROR: ' + app.error);
  console.error(e);
});
