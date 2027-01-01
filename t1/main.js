import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import deps from '../deps.generated.json';
import { createProceduralHuman, mixamoMapping } from '../vendor/tpl/dist/index.js';

const hud = document.getElementById('hud');
const app = (window.__app = { ready: false, error: null, running: false });

const S = {
  frames: 0,
  elapsed: 0,
  updateMs: 0,
  wallStart: 0,
  humans: [],
  waiters: [],
  lastT: performance.now(),
  proto: null,
  warnings: [],
  simOnly: false,
};

function setHud(t) {
  if (hud) hud.textContent = t;
}

function hudText(extra) {
  const s = app.stats();
  return (
    `three-procedural-locomotion — ${app.running ? 'PLAY' : 'STOP'}\n` +
    `chars: ${s.chars} | fps: ${s.wallFps}\n` +
    `update: ${s.updateMsPerFrame} ms/frame | ${s.msPerCharFrame} ms/char/frame\n` +
    (extra || '')
  );
}

async function init() {
  if (!deps.tpl.ok) throw new Error('three-procedural-locomotion: ' + (deps.tpl.reason || 'not built'));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('stage').appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e1116);
  scene.fog = new THREE.Fog(0x0e1116, 50, 140);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 400);
  camera.position.set(7, 4.5, 11);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1, 0);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.autoRotateSpeed = 0.8;

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1b1f27, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(8, 14, 6);
  scene.add(sun);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160),
    new THREE.MeshStandardMaterial({ color: 0x2b313c, roughness: 0.95 })
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(160, 80, 0x40506a, 0x222a36);
  grid.position.y = 0.02;
  scene.add(grid);

  const gltf = await new GLTFLoader().loadAsync('human.glb');
  S.proto = gltf.scene;

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  function pickTarget() {
    const a = Math.random() * Math.PI * 2;
    const r = 1.5 + Math.random() * 7.5;
    return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
  }

  function setCount(n) {
    for (const h of S.humans) {
      try {
        scene.remove(h.model);
      } catch {}
    }
    S.humans.length = 0;
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    for (let i = 0; i < n; i++) {
      const model = n === 1 ? S.proto : SkeletonUtils.clone(S.proto);
      const cx = (i % cols) - (cols - 1) / 2;
      const cz = Math.floor(i / cols) - (rows - 1) / 2;
      model.position.set(cx * 3.4, 0, cz * 3.4);
      model.rotation.set(0, 0, 0);
      scene.add(model);
      const human = createProceduralHuman({
        model,
        mapping: mixamoMapping,
        ground: [floor],
        preset: 'athletic',
      });
      for (const w of human.warnings || []) if (S.warnings.length < 8) S.warnings.push(String(w));
      human.on('arrive', () => {
        if (app.running) human.moveTo(pickTarget(), { run: Math.random() < 0.5 });
      });
      // settle into a standing pose immediately (so a stopped frame is not a T-pose)
      try {
        human.update(1 / 60);
        human.update(1 / 60);
      } catch {}
      S.humans.push(human);
    }
  }

  function loop() {
    requestAnimationFrame(loop);
    const now = performance.now();
    let dt = (now - S.lastT) / 1000;
    S.lastT = now;
    if (!isFinite(dt) || dt <= 0) dt = 1 / 60;
    dt = Math.min(dt, 0.1);

    if (app.running) {
      const t0 = performance.now();
      for (const h of S.humans) h.update(dt);
      S.updateMs += performance.now() - t0;
      S.frames++;
      S.elapsed += dt;
      const due = S.waiters.filter((w) => S.frames >= w.target);
      if (due.length) {
        S.waiters = S.waiters.filter((w) => S.frames < w.target);
        due.forEach((w) => w.resolve());
      }
      if (S.frames % 20 === 0) setHud(hudText());
    }
    controls.autoRotate = app.running;
    controls.update();
    if (!S.simOnly) renderer.render(scene, camera);
  }
  S.lastT = performance.now();
  loop();

  app.start = () => {
    S.frames = 0;
    S.elapsed = 0;
    S.updateMs = 0;
    S.wallStart = performance.now();
    app.running = true;
    for (const h of S.humans) h.moveTo(pickTarget(), { run: Math.random() < 0.5 });
    setHud(hudText());
    return true;
  };

  app.stop = () => {
    app.running = false;
    setHud(hudText());
    return true;
  };

  app.jump = () => {
    for (const h of S.humans) {
      try {
        h.jump();
      } catch {}
    }
    return true;
  };

  app.setCount = (n) => {
    setCount(Math.max(1, Math.min(30, n | 0)));
    setHud(hudText());
    return S.humans.length;
  };

  app.stats = () => {
    const f = Math.max(1, S.frames);
    const wall = Math.max(0.001, (performance.now() - S.wallStart) / 1000);
    return {
      running: app.running,
      chars: S.humans.length,
      frames: S.frames,
      simSeconds: +S.elapsed.toFixed(2),
      wallFps: +(app.running ? S.frames / wall : 0).toFixed(1),
      updateMsPerFrame: +(S.updateMs / f).toFixed(3),
      msPerCharFrame: +(S.updateMs / f / Math.max(1, S.humans.length)).toFixed(4),
      warnings: S.warnings.slice(0, 5),
    };
  };

  function waitFrames(n) {
    const target = S.frames + n;
    return new Promise((res) => S.waiters.push({ target, resolve: res }));
  }

  app.bench = async () => {
    const out = [];
    S.simOnly = true; // measure CPU update cost only (no software-GL rendering between frames)
    for (const n of [1, 4, 10, 20]) {
      setCount(n);
      await new Promise((r) => setTimeout(r, 60));
      app.start();
      await waitFrames(20);
      const s = app.stats();
      out.push({
        chars: n,
        msPerCharFrame: s.msPerCharFrame,
        updateMsPerFrame: s.updateMsPerFrame,
        wallFps: s.wallFps,
      });
      app.stop();
    }
    S.simOnly = false;
    setCount(1);
    renderer.render(scene, camera);
    setHud(hudText());
    return out;
  };

  setCount(1);
  app.ready = true;
  setHud(hudText());

  document.getElementById('btnStart').onclick = () => app.start();
  document.getElementById('btnStop').onclick = () => app.stop();
  document.getElementById('btnJump').onclick = () => app.jump();
  document.getElementById('selN').onchange = (e) => app.setCount(+e.target.value);
  document.getElementById('btnBench').onclick = async () => {
    setHud('جاري القياس… (1، 4، 10، 20 شخصية)');
    const res = await app.bench();
    setHud('نتيجة القياس:\n' + res.map((r) => `${r.chars} chars → ${r.msPerCharFrame} ms/char · ${r.updateMsPerFrame} ms/frame`).join('\n'));
  };
}

init().catch((e) => {
  app.error = String((e && e.message) || e);
  app.ready = true;
  setHud('خطأ: ' + app.error);
});
