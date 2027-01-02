// T5 / SZOW extra procedural maps: ground normal+ORM derived from the ground texture, and the soft contact-AO blob.
import * as THREE from 'three';

function hash2(ix, iy, seed) {
  let n = Math.imul(ix * 374761393 + iy * 668265263 + seed * 1442695041, 1274126177);
  n = (n ^ (n >>> 15)) >>> 0;
  return n / 4294967296;
}
function vnoise2(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

// ---------------- terrain / ground PBR maps (procedural from the ground colour tile) ----------------
export function makeGroundMaps(groundTex) {
  const N = 512;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  g.drawImage(groundTex.image, 0, 0, N, N);
  const src = g.getImageData(0, 0, N, N).data;
  const H = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    H[i] = (0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2]) / 255;
  }
  const nC = document.createElement('canvas'); nC.width = nC.height = N;
  const ng = nC.getContext('2d'); const nImg = ng.createImageData(N, N);
  const oC = document.createElement('canvas'); oC.width = oC.height = N;
  const og = oC.getContext('2d'); const oImg = og.createImageData(N, N);
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const hL = H[i - 1], hR = H[i + 1], hU = H[i - N], hD = H[i + N];
      const k = 5.0;
      let nx = -(hR - hL) * k, ny = (hD - hU) * k, nz = 1;
      const il = 1 / Math.hypot(nx, ny, nz); nx *= il; ny *= il; nz *= il;
      const q = i * 4;
      nImg.data[q] = (nx * 0.5 + 0.5) * 255; nImg.data[q + 1] = (ny * 0.5 + 0.5) * 255; nImg.data[q + 2] = (nz * 0.5 + 0.5) * 255; nImg.data[q + 3] = 255;
      const lap = (hL + hR + hU + hD) * 0.25 - H[i];
      const fine = vnoise2(x * 0.05, y * 0.05, 31) * 0.6 + vnoise2(x * 0.21, y * 0.21, 47) * 0.4;
      const ao = Math.max(0.55, Math.min(1, 0.94 - Math.max(0, lap) * 2.0 + (fine - 0.5) * 0.1));
      const rough = Math.max(0.55, Math.min(1, 0.86 + (fine - 0.5) * 0.22));
      oImg.data[q] = ao * 255; oImg.data[q + 1] = rough * 255; oImg.data[q + 2] = 0; oImg.data[q + 3] = 255;
    }
  }
  ng.putImageData(nImg, 0, 0); og.putImageData(oImg, 0, 0);
  const normalMap = new THREE.CanvasTexture(nC); normalMap.colorSpace = THREE.NoColorSpace; normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping; normalMap.anisotropy = 4; normalMap.needsUpdate = true;
  const orm = new THREE.CanvasTexture(oC); orm.colorSpace = THREE.NoColorSpace; orm.wrapS = orm.wrapT = THREE.RepeatWrapping; orm.anisotropy = 4; orm.needsUpdate = true;
  return { normalMap, orm };
}

// ---------------- soft contact AO blob (under characters, zombies and parked cars) ----------------
export function makeBlobTexture() {
  const N = 64;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(N / 2, N / 2, 2, N / 2, N / 2, N / 2);
  gr.addColorStop(0, 'rgba(0,0,0,0.85)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, N, N);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
  return tex;
}
