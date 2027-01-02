// T5 / SZOW near-player cast: player body, wandering zombies (1 instanced draw), parked cars,
// contact-AO blobs, and noise-scattered grass + rocks on open ground. All cheap, all far from GPU-heavy.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color();

// tiny axis-aligned box builder with vertex colours (no atlas needed)
class GB {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
  box(cx, cy, cz, sx, sy, sz, col) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const faces = [
      [[1, 0, 0], [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]]],
      [[-1, 0, 0], [[-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], [-hx, -hy, -hz]]],
      [[0, 1, 0], [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz]]],
      [[0, -1, 0], [[-hx, -hy, hz], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz]]],
      [[0, 0, 1], [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]],
      [[0, 0, -1], [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]]],
    ];
    for (const [n, v] of faces) {
      const b = this.p.length / 3;
      for (const q of v) {
        this.p.push(cx + q[0], cy + q[1], cz + q[2]);
        this.n.push(n[0], n[1], n[2]);
        this.c.push(col[0], col[1], col[2]);
      }
      this.i.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

export function makePlayerGeo() {
  const b = new GB();
  const skin = [0.82, 0.63, 0.48], shirt = [0.25, 0.43, 0.61], dark = [0.17, 0.19, 0.24], hair = [0.14, 0.12, 0.1];
  b.box(-0.12, 0.39, 0, 0.17, 0.78, 0.2, dark); b.box(0.12, 0.39, 0, 0.17, 0.78, 0.2, dark);
  b.box(0, 1.1, 0, 0.46, 0.64, 0.26, shirt);
  b.box(-0.31, 1.08, 0, 0.13, 0.6, 0.15, shirt); b.box(0.31, 1.08, 0, 0.13, 0.6, 0.15, shirt);
  b.box(-0.31, 0.74, 0, 0.11, 0.14, 0.13, skin); b.box(0.31, 0.74, 0, 0.11, 0.14, 0.13, skin);
  b.box(0, 1.58, 0, 0.28, 0.3, 0.28, skin);
  b.box(0, 1.72, 0.02, 0.3, 0.1, 0.3, hair);
  return b.geo();
}

export function makeZombieGeo() {
  const b = new GB();
  const skin = [0.44, 0.53, 0.4], shirt = [0.28, 0.26, 0.25], pants = [0.17, 0.18, 0.22], blood = [0.3, 0.1, 0.09];
  b.box(-0.13, 0.37, 0, 0.16, 0.74, 0.18, pants); b.box(0.13, 0.37, 0.04, 0.16, 0.74, 0.18, pants);
  b.box(0, 1.05, 0, 0.44, 0.62, 0.25, shirt);
  b.box(0.12, 1.12, -0.06, 0.2, 0.24, 0.05, blood);
  // arms reaching forward (-z)
  b.box(-0.3, 1.27, -0.34, 0.13, 0.13, 0.66, shirt); b.box(0.3, 1.24, -0.34, 0.13, 0.13, 0.66, shirt);
  b.box(-0.3, 1.27, -0.7, 0.12, 0.12, 0.13, skin); b.box(0.3, 1.24, -0.7, 0.12, 0.12, 0.13, skin);
  b.box(0, 1.54, 0, 0.27, 0.3, 0.27, skin);
  b.box(0.06, 1.47, -0.13, 0.16, 0.08, 0.05, blood);
  return b.geo();
}

export function makeCarGeo() {
  const b = new GB();
  const paint = [1, 1, 1], glass = [0.12, 0.17, 0.22], tyre = [0.06, 0.06, 0.07], metal = [0.55, 0.56, 0.58];
  b.box(0, 0.72, 0, 1.86, 0.6, 4.3, paint);
  b.box(0, 1.22, 0.15, 1.68, 0.46, 2.1, paint);
  b.box(0, 1.24, 0.15, 1.7, 0.3, 2.14, glass);
  for (const sx of [-0.94, 0.94]) for (const sz of [-1.35, 1.35]) b.box(sx, 0.32, sz, 0.24, 0.52, 0.72, tyre);
  b.box(0, 0.66, -2.16, 1.7, 0.18, 0.08, metal); b.box(0, 0.66, 2.16, 1.7, 0.18, 0.08, metal);
  return b.geo();
}

export function makeGeoFromQuads(quads, uvs, color, uv1copy = true) {
  const p = [], n = [], u = [], c = [], idx = [];
  for (const q of quads) {
    const a = q[0], b = q[1], cc = q[2];
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const base = p.length / 3;
    for (let k = 0; k < 4; k++) {
      p.push(q[k][0], q[k][1], q[k][2]);
      n.push(nx, ny, nz);
      u.push(uvs[k][0], uvs[k][1]);
      c.push(color[0], color[1], color[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
  if (uv1copy) g.setAttribute('uv1', new THREE.Float32BufferAttribute(u.slice(), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function blobUnder(scene, blobTex, count, name) {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = name; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false; mesh.renderOrder = 1;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  return mesh;
}

// ---------------- zombies: one instanced mesh + blob AO, wander around the player ----------------
export function makeZombies(scene, built, opts = {}) {
  const count = opts.count || 24;
  const mat = opts.material;
  const R = 95; // active ring around the player
  const geo = makeZombieGeo();
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'zombies'; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const blobs = blobUnder(scene, opts.blobTex, count, 'zombie-ao');
  const list = [];
  const { hAt, collide, spawn, bounds } = built;
  const rnd = (() => { let s = 1337; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  function place(z, cx, cz, minR, maxR) {
    for (let k = 0; k < 30; k++) {
      const a = rnd() * Math.PI * 2, r = minR + rnd() * (maxR - minR);
      const x = cx + Math.cos(a) * r, zz = cz + Math.sin(a) * r;
      if (x < bounds.minX + 5 || x > bounds.maxX - 5 || zz < bounds.minZ + 5 || zz > bounds.maxZ - 5) continue;
      if (collide(x, zz, 0.6)) continue;
      z.x = x; z.z = zz; return true;
    }
    z.x = cx; z.z = cz; return false;
  }
  for (let i = 0; i < count; i++) {
    const z = { x: 0, z: 0, yaw: rnd() * 6.28, speed: 0.45 + rnd() * 0.65, phase: rnd() * 6.28, turn: rnd() * 4, tint: 0.82 + rnd() * 0.3 };
    place(z, spawn.x, spawn.z, 9, 70);
    list.push(z);
    _c.setRGB(z.tint, z.tint, z.tint * 0.96); mesh.setColorAt(i, _c);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  let active = count;
  function update(dt, px, pz) {
    active = 0;
    for (let i = 0; i < count; i++) {
      const z = list[i];
      const dx = px - z.x, dz = pz - z.z, d2 = dx * dx + dz * dz;
      if (d2 > R * R) {
        place(z, px, pz, 34, 78);
        z.yaw = Math.atan2(-(px - z.x), -(pz - z.z));
      }
      z.turn -= dt;
      if (z.turn <= 0) { z.yaw += (rnd() - 0.5) * 1.6; z.turn = 1.5 + rnd() * 3.5; }
      const fx = -Math.sin(z.yaw), fz = -Math.cos(z.yaw);
      const nx = z.x + fx * z.speed * dt, nz = z.z + fz * z.speed * dt;
      if (!collide(nx, nz, 0.45)) { z.x = nx; z.z = nz; } else z.yaw += 2.2;
      const gy = hAt(z.x, z.z) + 0.05;
      z.phase += dt * (2.2 + z.speed * 1.6);
      const bob = Math.abs(Math.sin(z.phase)) * 0.05;
      _e.set(0.08, z.yaw, Math.sin(z.phase * 2.4) * 0.05, 'YXZ');
      _q.setFromEuler(_e);
      _p.set(z.x, gy + bob, z.z); _s.set(1, 1, 1);
      _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m);
      _m.compose(_p.set(z.x, gy + 0.04, z.z), _q.identity(), _s.set(1.5, 1, 1.5));
      blobs.setMatrixAt(i, _m);
      active++;
    }
    mesh.instanceMatrix.needsUpdate = true;
    blobs.instanceMatrix.needsUpdate = true;
  }
  return { mesh, blobs, list, count, update, get active() { return active; } };
}

// ---------------- parked cars along the roads near spawn (1 instanced draw + AO) ----------------
export function makeCars(scene, built, opts = {}) {
  const { hAt, collide, spawn, bounds } = built;
  const data = opts.data, project = opts.project, ctx = opts.ctx, ROAD_W = opts.ROAD_W || {}, PED = opts.PED || new Set();
  const material = opts.material;
  const max = opts.max || 6;
  const spots = [];
  if (data && data.roads) {
    for (const r of data.roads) {
      if (PED.has(r.cls) || r.pts.length < 2) continue;
      const w = ROAD_W[r.cls] || 5;
      for (let i = 0; i < r.pts.length - 1 && spots.length < max * 4; i++) {
        const a = project(r.pts[i][1], r.pts[i][0], ctx);
        const b = project(r.pts[i + 1][1], r.pts[i + 1][0], ctx);
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 8) continue;
        const midx = (a[0] + b[0]) / 2, midz = (a[1] + b[1]) / 2;
        const d0 = Math.hypot(midx - spawn.x, midz - spawn.z);
        if (d0 > 130 || d0 < 8) continue;
        const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, nx = dz, nz = -dx;
        const side = spots.length % 2 ? 1 : -1;
        const off = Math.max(0, w / 2 - 0.85);
        const x = midx + nx * off * side, z = midz + nz * off * side;
        if (collide(x, z, 1.4)) continue;
        if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 14)) continue;
        spots.push({ x, z, y: hAt(x, z) + 0.06, rot: Math.atan2(-dx, -dz), c: 0.5 });
        if (spots.length >= max * 2) break;
      }
    }
  }
  const list = spots.slice(0, max);
  if (!list.length) return null;
  const paint = [[0.62, 0.16, 0.14], [0.2, 0.3, 0.45], [0.78, 0.78, 0.76], [0.22, 0.24, 0.26], [0.55, 0.45, 0.24]];
  const mesh = new THREE.InstancedMesh(makeCarGeo(), material, list.length);
  mesh.name = 'cars'; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
  const blobs = blobUnder(scene, opts.blobTex, list.length, 'car-ao');
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    _e.set(0, it.rot, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(it.x, it.y, it.z); _s.set(1, 1, 1);
    _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m);
    const col = paint[i % paint.length];
    _c.setRGB(col[0], col[1], col[2]); mesh.setColorAt(i, _c);
    _m.compose(_p.set(it.x, it.y + 0.05, it.z), _q.setFromEuler(_e.set(0, it.rot, 0, 'YXZ')), _s.set(2.9, 1, 5.2));
    blobs.setMatrixAt(i, _m);
  }
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  blobs.instanceMatrix.needsUpdate = true;
  return { mesh, blobs, list };
}

// ---------------- noise-scattered grass + rocks on open ground (2 instanced draws) ----------------
export function makeGroundDressing(scene, built, opts = {}) {
  const { hAt, collide, bounds, roadNear } = built;
  const { tileUV, makeMat } = opts;
  const rnd = (() => { let s = 90210; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const w = bounds.maxX - bounds.minX, d = bounds.maxZ - bounds.minZ;
  const grass = [];
  for (let i = 0; i < 3200 && grass.length < 1500; i++) {
    const x = bounds.minX + 4 + rnd() * (w - 8), z = bounds.minZ + 4 + rnd() * (d - 8);
    // procedural noise mask: tufts cluster in patches instead of an even sprinkle
    const n = Math.sin(x * 0.045 + Math.sin(z * 0.031) * 1.7) * 0.5 + 0.5;
    if (n < 0.42 || rnd() > n) continue;
    if (collide(x, z, 0.8)) continue;
    if (roadNear && roadNear(x, z, 2.4) !== null) continue;
    grass.push({ x, z, y: hAt(x, z), rot: rnd() * 6.28, s: 0.65 + rnd() * 0.75 });
  }
  const uv4 = tileUV(13); // T.LEAF -> [bl, br, tr, tl]
  const gQuads = [];
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3;
    const cx = Math.cos(a) * 0.32, cz = Math.sin(a) * 0.32;
    gQuads.push([[-cx, 0, -cz], [cx, 0, cz], [cx, 0.62, cz], [-cx, 0.62, -cz]]);
  }
  const gGeo = makeGeoFromQuads(gQuads, uv4, [1, 1, 1]);
  // grass needs double faces: duplicate with flipped winding
  const uvFlip = [uv4[1], uv4[0], uv4[3], uv4[2]];
  const gGeo2 = makeGeoFromQuads(gQuads.map((q) => [q[1], q[0], q[3], q[2]]), uvFlip, [1, 1, 1]);
  const merged = mergeTwo(gGeo, gGeo2);
  const grassMesh = new THREE.InstancedMesh(merged, makeMat(), Math.max(1, grass.length));
  grassMesh.name = 'grass'; grassMesh.frustumCulled = false; grassMesh.castShadow = false; grassMesh.receiveShadow = true;
  for (let i = 0; i < grass.length; i++) {
    const g = grass[i];
    _e.set(0, g.rot, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(g.x, g.y + 0.02, g.z); _s.set(g.s, g.s * (0.8 + (i % 5) * 0.08), g.s);
    _m.compose(_p, _q, _s); grassMesh.setMatrixAt(i, _m);
    const t = 0.72 + (i % 7) * 0.055;
    _c.setRGB(0.78 * t, 0.92 * t, 0.62 * t); grassMesh.setColorAt(i, _c);
  }
  grassMesh.instanceMatrix.needsUpdate = true; if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  scene.add(grassMesh);

  // rocks: icosahedra with the atlas stone tile
  const rockList = [];
  for (let i = 0; i < 700 && rockList.length < 160; i++) {
    const x = bounds.minX + 4 + rnd() * (w - 8), z = bounds.minZ + 4 + rnd() * (d - 8);
    if (collide(x, z, 1.0)) continue;
    if (roadNear && roadNear(x, z, 3.0) !== null) continue;
    if (rnd() < 0.55) continue;
    rockList.push({ x, z, y: hAt(x, z), rot: rnd() * 6.28, s: 0.35 + rnd() * 0.85 });
  }
  let rockMesh = null;
  if (rockList.length) {
    const rg = new THREE.IcosahedronGeometry(0.55, 0);
    const uva = rg.attributes.uv;
    rg.setAttribute('uv1', new THREE.Float32BufferAttribute(Array.from(uva.array), 2));
    const cols = new Float32Array(rg.attributes.position.count * 3).fill(0.9);
    rg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    rg.computeVertexNormals();
    rockMesh = new THREE.InstancedMesh(rg, makeMat(), rockList.length);
    rockMesh.name = 'rocks'; rockMesh.frustumCulled = false; rockMesh.castShadow = true; rockMesh.receiveShadow = true;
    for (let i = 0; i < rockList.length; i++) {
      const r = rockList[i];
      _e.set(0, r.rot, r.rot * 0.3, 'YXZ'); _q.setFromEuler(_e); _p.set(r.x, r.y + r.s * 0.22, r.z); _s.set(r.s, r.s * 0.7, r.s * 0.9);
      _m.compose(_p, _q, _s); rockMesh.setMatrixAt(i, _m);
    }
    rockMesh.instanceMatrix.needsUpdate = true;
    scene.add(rockMesh);
  }
  return { grass: grassMesh, grassCount: grass.length, rocks: rockMesh, rockCount: rockList.length };
}

function mergeTwo(a, b) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'uv1', 'color']) {
    const A = a.attributes[name].array, B = b.attributes[name].array;
    const arr = new Float32Array(A.length + B.length); arr.set(A, 0); arr.set(B, A.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.attributes[name].itemSize));
  }
  const ia = a.index.array, ib = b.index.array, off = a.attributes.position.count;
  const idx = new Uint32Array(ia.length + ib.length);
  idx.set(ia, 0); for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + off;
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
