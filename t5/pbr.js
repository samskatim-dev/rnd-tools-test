// Procedural PBR data maps for T5 (no image files): normal map + packed ORM (AO/roughness/metal),
// lit-window/sign glow sheet, water caustic tile and lamp halo. Everything is generated in code at load.
import * as THREE from 'three';
import { ATLAS, GRID, T, makeAtlas } from './atlas.js';

const DATA_ATLAS = 1024;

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

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 128);
  // left half (u 0..0.5): lit window matching the WIN tile layout
  const S = 128;
  g.fillStyle = '#241a10';
  g.fillRect(S * 0.12, S * 0.06, S * 0.76, S * 0.86);
  const gl = g.createLinearGradient(0, S * 0.12, S, S * 0.86);
  gl.addColorStop(0, '#ffe9b0');
  gl.addColorStop(0.5, '#ffc96f');
  gl.addColorStop(1, '#ff9c3f');
  g.fillStyle = gl;
  g.fillRect(S * 0.17, S * 0.12, S * 0.66, S * 0.74);
  g.fillStyle = '#2a1d12';
  g.fillRect(S * 0.487, S * 0.12, S * 0.026, S * 0.74);
  g.fillRect(S * 0.17, S * 0.47, S * 0.66, S * 0.028);
  g.fillStyle = '#3a2a1c';
  g.fillRect(S * 0.08, S * 0.92, S * 0.84, S * 0.05);
  // right half (u 0.5..1): soft white panel for glowing shop signs (tinted by vertex colour)
  const gx = 128;
  const gr = g.createRadialGradient(gx + 64, 64, 8, gx + 64, 64, 78);
  gr.addColorStop(0, '#d6d6d6');
  gr.addColorStop(0.7, '#c6c6c6');
  gr.addColorStop(1, '#7e7e7e');
  g.fillStyle = gr;
  g.fillRect(gx + 8, 10, 112, 108);
  g.strokeStyle = '#cccccc'; g.lineWidth = 5;
  g.strokeRect(gx + 8, 10, 112, 108);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function makePBRAtlas() {
  // colour atlas comes from atlas.js; the data maps are derived from its pixels
  const map = makeAtlas();
  const colorC = map.image;
  map.anisotropy = 8;
  map.needsUpdate = true;

  const N = DATA_ATLAS;
  const dataC = document.createElement('canvas');
  dataC.width = dataC.height = N;
  const dg = dataC.getContext('2d');
  dg.drawImage(colorC, 0, 0, N, N);
  const src = dg.getImageData(0, 0, N, N).data;

  const H = new Float32Array(4096);
  const Hh = new Float32Array(N * N);
  const tileOf = new Uint8Array(N * N);
  const cellN = N / GRID;
  for (let y = 0; y < N; y++) {
    const row = Math.min(GRID - 1, Math.floor(y / cellN));
    for (let x = 0; x < N; x++) {
      const col = Math.min(GRID - 1, Math.floor(x / cellN));
      const i = y * N + x;
      tileOf[i] = row * GRID + col;
      const p = i * 4;
      const a = src[p + 3] / 255;
      const lum = (0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]) / 255;
      Hh[i] = a < 0.5 ? 0.04 : Math.max(0.02, lum);
    }
  }
  const nrmC = document.createElement('canvas');
  nrmC.width = nrmC.height = N;
  const ng = nrmC.getContext('2d');
  const nImg = ng.createImageData(N, N);
  const ormImg = dg.createImageData(N, N);
  const ROUGH = [0.9, 0.93, 0.9, 0.86, 0.08, 0.08, 0.62, 0.5, 0.94, 0.78, 0.74, 0.84, 0.32, 0.76, 0.8, 0.78];
  const METAL = [0, 0, 0, 0, 0.2, 0.2, 0.1, 0.55, 0.02, 0.04, 0, 0, 0.85, 0, 0, 0.04];
  const AOB = [0.94, 0.96, 0.95, 0.93, 1, 1, 0.92, 0.92, 0.92, 0.97, 0.94, 0.94, 0.96, 0.95, 0.95, 0.94];
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const t = tileOf[i];
      const hL = Hh[i - 1], hR = Hh[i + 1], hU = Hh[i - N], hD = Hh[i + N];
      const k = 4.4;
      let nx = -(hR - hL) * k;
      let ny = (hD - hU) * k;
      let nz = 1;
      const il = 1 / Math.hypot(nx, ny, nz);
      nx *= il; ny *= il; nz *= il;
      const q = i * 4;
      nImg.data[q] = (nx * 0.5 + 0.5) * 255;
      nImg.data[q + 1] = (ny * 0.5 + 0.5) * 255;
      nImg.data[q + 2] = (nz * 0.5 + 0.5) * 255;
      nImg.data[q + 3] = 255;

      const lap = (hL + hR + hU + hD) * 0.25 - Hh[i];
      const fine = vnoise2(x * 0.09, y * 0.09, 3) * 0.55 + vnoise2(x * 0.37, y * 0.37, 9) * 0.45;
      let ao = AOB[t] * (1.0 - Math.max(0, lap) * 2.4) * (0.9 + 0.1 * fine);
      let rough = ROUGH[t] + (fine - 0.5) * 0.16;
      if (t === T.ASPHALT) {
        const pud = vnoise2(x * 0.023, y * 0.023, 21);
        const wet = Math.max(0, Math.min(1, (pud - 0.55) * 6));
        rough = rough * (1 - wet) + 0.14 * wet;
        ao *= 1 - wet * 0.16;
      }
      if (t === T.WIN || t === T.WIN_ARCH) {
        const glass = Hh[i] < 0.12;
        rough = glass ? 0.07 : 0.58;
        ao = 1;
      }
      if (t === T.LEAF) { rough = 0.72; ao *= 0.9; }
      ao = Math.max(0.35, Math.min(1, ao));
      rough = Math.max(0.05, Math.min(1, rough));
      const o = i * 4;
      ormImg.data[o] = ao * 255;
      ormImg.data[o + 1] = rough * 255;
      ormImg.data[o + 2] = METAL[t] * 255;
      ormImg.data[o + 3] = 255;
    }
  }
  // copy borders inward so clamp/mips at tile edges stay valid
  const copyPx = (im, x0, y0, x1, y1) => {
    for (let c = 0; c < 4; c++) { im.data[(y0 * N + x0) * 4 + c] = im.data[(y1 * N + x1) * 4 + c]; }
  };
  for (let y = 1; y < N - 1; y++) { copyPx(nImg, 0, y, 1, y); copyPx(nImg, N - 1, y, N - 2, y); copyPx(ormImg, 0, y, 1, y); copyPx(ormImg, N - 1, y, N - 2, y); }
  for (let x = 0; x < N; x++) { copyPx(nImg, x, 0, x, 1); copyPx(nImg, x, N - 1, x, N - 2); copyPx(ormImg, x, 0, x, 1); copyPx(ormImg, x, N - 1, x, N - 2); }
  ng.putImageData(nImg, 0, 0);
  dg.putImageData(ormImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nrmC);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.ClampToEdgeWrapping;
  normalMap.anisotropy = 4;
  normalMap.needsUpdate = true;
  const orm = new THREE.CanvasTexture(dataC);
  orm.colorSpace = THREE.NoColorSpace;
  orm.wrapS = orm.wrapT = THREE.ClampToEdgeWrapping;
  orm.anisotropy = 4;
  orm.needsUpdate = true;
  const glow = makeGlowTexture();
  return { map, normalMap, orm, glow };
}

export function makeCausticTexture() {
  const N = 128;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  const TAU = Math.PI * 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      let f = 0;
      for (let o = 0; o < 2; o++) {
        const k = o + 1;
        const a = Math.sin(TAU * (2 * k * u + 0.35 * Math.sin(TAU * (2 * k * v + o * 0.3))));
        const b = Math.cos(TAU * (2 * k * v + 0.35 * Math.cos(TAU * (2 * k * u + o * 0.2))));
        const s = Math.abs(a * b);
        f += Math.pow(Math.max(0, 1 - s), 6 + o * 3) * (o === 0 ? 1 : 0.55);
      }
      const cval = Math.max(0, Math.min(1, f));
      const i = (y * N + x) * 4;
      img.data[i] = 180 + cval * 75;
      img.data[i + 1] = 225 + cval * 30;
      img.data[i + 2] = 255;
      img.data[i + 3] = cval * 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function makeHaloTexture() {
  const N = 64;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  gr.addColorStop(0, 'rgba(255,236,200,1)');
  gr.addColorStop(0.25, 'rgba(255,205,140,0.55)');
  gr.addColorStop(0.6, 'rgba(255,170,90,0.16)');
  gr.addColorStop(1, 'rgba(255,150,70,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, N, N);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
