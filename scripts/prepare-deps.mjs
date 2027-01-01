import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const VENDOR = path.join(ROOT, 'vendor');
const PUBLIC = path.join(ROOT, 'public');
fs.mkdirSync(VENDOR, { recursive: true });
fs.mkdirSync(path.join(PUBLIC, 't1'), { recursive: true });
fs.mkdirSync(path.join(PUBLIC, 't3', 'motions'), { recursive: true });

const deps = {
  builtAt: new Date().toISOString(),
  tpl: { ok: false, reason: '', rev: '' },
  wfc: { ok: false, reason: '', rev: '' },
  ajian: { ok: false, reason: '', motions: 0, bvh: 0, bytes: 0, rev: '' },
};

function sh(cmd, cwd) {
  return execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } });
}
function tail(e) {
  const s = [e && e.stderr, e && e.stdout, e && e.message].filter(Boolean).join('\n').toString();
  return s.slice(-700);
}

// 1. three-procedural-locomotion
try {
  const dir = path.join(VENDOR, 'tpl');
  if (!fs.existsSync(path.join(dir, 'package.json'))) {
    sh('git clone --depth 1 https://github.com/PabloMesquida/three-procedural-locomotion.git tpl', VENDOR);
  }
  const rev = sh('git rev-parse --short HEAD', dir).trim();
  if (!fs.existsSync(path.join(dir, 'dist', 'index.js'))) {
    sh('npm ci --no-audit --no-fund', dir);
    sh('npm run build', dir);
  }
  if (!fs.existsSync(path.join(dir, 'dist', 'index.js'))) throw new Error('dist/index.js missing after build');
  const glb = path.join(dir, 'modelos', 'human_mix_propio.glb');
  if (!fs.existsSync(glb)) throw new Error('modelos/human_mix_propio.glb missing');
  fs.copyFileSync(glb, path.join(PUBLIC, 't1', 'human.glb'));
  deps.tpl = { ok: true, reason: '', rev };
  console.log('[ok] tpl', rev);
} catch (e) {
  deps.tpl = { ok: false, reason: tail(e), rev: '' };
  console.log('[fail] tpl', deps.tpl.reason);
}

// 2. three-wfc
try {
  const dir = path.join(VENDOR, 'three-wfc');
  if (!fs.existsSync(path.join(dir, 'package.json'))) {
    sh('git clone --depth 1 https://github.com/Fennec-hub/three-wfc.git three-wfc', VENDOR);
  }
  if (!fs.existsSync(path.join(dir, 'lib', 'WFC2D.ts'))) throw new Error('lib/WFC2D.ts missing');
  const rev = sh('git rev-parse --short HEAD', dir).trim();
  deps.wfc = { ok: true, reason: '', rev };
  console.log('[ok] three-wfc', rev);
} catch (e) {
  deps.wfc = { ok: false, reason: tail(e), rev: '' };
  console.log('[fail] three-wfc', deps.wfc.reason);
}

// 3. Ajian-Motion
try {
  const dir = path.join(VENDOR, 'ajian');
  if (!fs.existsSync(path.join(dir, 'rig.json'))) {
    if (!fs.existsSync(path.join(dir, '.git'))) {
      sh('git clone --depth 1 --filter=blob:none --sparse https://github.com/Ajian-Motion/ajian-motion.git ajian', VENDOR);
      sh('git sparse-checkout set Motions', dir);
    }
  }
  const rev = sh('git rev-parse --short HEAD', dir).trim();
  const mdir = path.join(dir, 'Motions');
  if (!fs.existsSync(mdir)) throw new Error('Motions dir missing');
  const all = [];
  const walk = (d, rel) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) walk(p, r);
      else all.push({ p, r });
    }
  };
  walk(mdir, '');
  const jsons = all.filter((f) => f.r.toLowerCase().endsWith('.json'));
  const bvhs = all.filter((f) => f.r.toLowerCase().endsWith('.bvh'));
  const manifest = [];
  let total = 0;
  for (const f of jsons.sort((a, b) => a.r.localeCompare(b.r))) {
    const buf = fs.readFileSync(f.p);
    const dest = path.join(PUBLIC, 't3', 'motions', f.r);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    total += buf.length;
    let meta = {};
    try {
      meta = JSON.parse(buf.toString('utf8'));
    } catch {
      meta = {};
    }
    const poses = Array.isArray(meta.poses) ? meta.poses : Array.isArray(meta.frames) ? meta.frames : null;
    manifest.push({
      file: f.r.split('/').map(encodeURIComponent).join('/'),
      name: meta.label || meta.name || f.r.replace(/\.json$/i, ''),
      duration: typeof meta.duration === 'number' ? meta.duration : typeof meta.seconds === 'number' ? meta.seconds : null,
      frames: poses ? poses.length : null,
      rowLen: poses && poses[0] ? poses[0].length : null,
      bytes: buf.length,
    });
  }
  fs.copyFileSync(path.join(dir, 'rig.json'), path.join(PUBLIC, 't3', 'rig.json'));
  fs.writeFileSync(
    path.join(PUBLIC, 't3', 'motions', 'manifest.json'),
    JSON.stringify({ count: manifest.length, bvh: bvhs.length, totalBytes: total, items: manifest })
  );
  deps.ajian = { ok: manifest.length > 0, reason: manifest.length ? '' : 'no json motions in Motions/', motions: manifest.length, bvh: bvhs.length, bytes: total, rev };
  console.log('[ok] ajian', rev, 'json:', manifest.length, 'bvh:', bvhs.length, 'MB:', (total / 1048576).toFixed(1));
} catch (e) {
  deps.ajian = { ok: false, reason: tail(e), motions: 0, bvh: 0, bytes: 0, rev: '' };
  console.log('[fail] ajian', deps.ajian.reason);
}

fs.writeFileSync(path.join(ROOT, 'deps.generated.json'), JSON.stringify(deps, null, 2));
console.log('deps.generated.json written');
