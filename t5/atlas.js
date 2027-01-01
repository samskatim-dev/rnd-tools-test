// Procedural texture atlas for the T5 Damascus street scene (no external image files).
import * as THREE from 'three';

export const ATLAS = 2048, CELL = 512, GRID = 4, PAD = 4;

export const T = {
  WALL_A: 0, WALL_B: 1, WALL_C: 2, STONE: 3,
  WIN: 4, WIN_ARCH: 5, DOOR: 6, SHUTTER: 7,
  ROOF: 8, ASPHALT: 9, PAVING: 10, STONE_PAVE: 11,
  RAIL: 12, LEAF: 13, AWNING: 14, TILE: 15,
};

const RECTS = [];
export function tileRect(i) {
  if (RECTS[i]) return RECTS[i];
  const col = i % GRID, row = (i / GRID) | 0;
  const s = CELL / ATLAS, p = PAD / ATLAS;
  const r = {
    u0: col * s + p, u1: (col + 1) * s - p,
    vTop: 1 - (row * s + p), vBot: 1 - ((row + 1) * s - p),
  };
  RECTS[i] = r;
  return r;
}

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function clip(g, X, Y, S) { g.save(); g.beginPath(); g.rect(X, Y, S, S); g.clip(); }
function speck(g, X, Y, S, R, n, a) {
  for (let i = 0; i < n; i++) {
    const c = R() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${c},${c},${c},${(a * R()).toFixed(3)})`;
    const s = 1 + R() * 3.5;
    g.fillRect(X + R() * S, Y + R() * S, s, s);
  }
}
function blobs(g, X, Y, S, R, n, dark, light) {
  for (let i = 0; i < n; i++) {
    const r = (0.06 + R() * 0.22) * S;
    const cx = X + R() * S, cy = Y + R() * S;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    const c = R() < 0.5 ? '60,48,32' : '255,250,235';
    const a = R() < 0.5 ? dark : light;
    gr.addColorStop(0, `rgba(${c},${a.toFixed(3)})`);
    gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr;
    g.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
}
function bottomStain(g, X, Y, S, a) {
  const gr = g.createLinearGradient(0, Y + S * 0.7, 0, Y + S);
  gr.addColorStop(0, 'rgba(55,42,26,0)');
  gr.addColorStop(1, `rgba(55,42,26,${a})`);
  g.fillStyle = gr;
  g.fillRect(X, Y + S * 0.7, S, S * 0.3);
}

function drawTile(g, tile, X, Y, S) {
  const R = rng(7919 + tile * 104729);
  clip(g, X, Y, S);
  const base = ['#cfc0a1', '#c6bba5', '#d3b17d', '#a99b82', null, null, null, '#8c949b', '#9c9486', '#3b3e44', '#b3ada1', '#a49c8e', null, null, '#e6dfcf', '#b2623e'][tile];
  if (base) { g.fillStyle = base; g.fillRect(X, Y, S, S); }

  if (tile === T.WALL_A) {
    const rows = 6, rh = S / rows, bw = S / 3;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw * 0.5;
      for (let c = -1; c < 4; c++) {
        const bx = X + c * bw + off, t = (R() - 0.5) * 0.16;
        g.fillStyle = t > 0 ? `rgba(255,248,230,${t.toFixed(3)})` : `rgba(60,46,30,${(-t).toFixed(3)})`;
        g.fillRect(bx, Y + r * rh, bw, rh);
      }
      g.fillStyle = 'rgba(86,70,50,0.38)';
      g.fillRect(X, Y + r * rh - 1, S, 2.5);
      for (let c = -1; c < 4; c++) g.fillRect(X + c * bw + off - 1.2, Y + r * rh, 2.4, rh);
    }
    speck(g, X, Y, S, R, 260, 0.06);
  } else if (tile === T.WALL_B) {
    blobs(g, X, Y, S, R, 26, 0.085, 0.07);
    g.fillStyle = 'rgba(80,68,52,0.12)';
    g.fillRect(X, Y + S * 0.34, S, 3); g.fillRect(X, Y + S * 0.67, S, 3);
    for (let i = 0; i < 5; i++) {
      g.strokeStyle = `rgba(70,58,44,${(0.12 + R() * 0.16).toFixed(2)})`;
      g.lineWidth = 1.2; g.beginPath();
      let cx = X + R() * S, cy = Y + R() * S * 0.7;
      g.moveTo(cx, cy);
      for (let k = 0; k < 5; k++) { cx += (R() - 0.5) * S * 0.12; cy += R() * S * 0.09; g.lineTo(cx, cy); }
      g.stroke();
    }
    speck(g, X, Y, S, R, 300, 0.05);
  } else if (tile === T.WALL_C) {
    blobs(g, X, Y, S, R, 20, 0.075, 0.085);
    g.fillStyle = 'rgba(96,70,40,0.13)';
    for (let r = 1; r < 4; r++) g.fillRect(X, Y + r * S / 4 - 1.5, S, 3);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(200,180,140,${(0.08 + R() * 0.1).toFixed(2)})`;
      g.fillRect(X + R() * S, Y + R() * S, 20 + R() * 50, 14 + R() * 34);
    }
    speck(g, X, Y, S, R, 260, 0.05);
  } else if (tile === T.STONE) {
    const rows = 5, rh = S / rows, bw = S / 2;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw * 0.5;
      for (let c = -1; c < 3; c++) {
        const t = (R() - 0.5) * 0.18;
        g.fillStyle = t > 0 ? `rgba(240,232,214,${t.toFixed(3)})` : `rgba(44,36,24,${(-t).toFixed(3)})`;
        g.fillRect(X + c * bw + off, Y + r * rh, bw, rh);
      }
      g.fillStyle = 'rgba(58,48,34,0.5)';
      g.fillRect(X, Y + r * rh - 1.5, S, 3.5);
      for (let c = -1; c < 3; c++) g.fillRect(X + c * bw + off - 1.5, Y + r * rh, 3, rh);
    }
    speck(g, X, Y, S, R, 320, 0.07);
  } else if (tile === T.WIN) {
    g.clearRect(X, Y, S, S);
    g.fillStyle = 'rgba(30,24,16,0.35)'; g.fillRect(X + S * 0.14, Y + S * 0.08, S * 0.76, S * 0.86);
    g.fillStyle = '#e9e2d1'; g.fillRect(X + S * 0.12, Y + S * 0.06, S * 0.76, S * 0.86);
    const gl = g.createLinearGradient(X, Y + S * 0.12, X + S, Y + S * 0.86);
    gl.addColorStop(0, '#1d3142'); gl.addColorStop(0.55, '#2f5064'); gl.addColorStop(1, '#3d6276');
    g.fillStyle = gl; g.fillRect(X + S * 0.18, Y + S * 0.12, S * 0.64, S * 0.74);
    g.fillStyle = 'rgba(210,232,246,0.20)';
    g.beginPath(); g.moveTo(X + S * 0.18, Y + S * 0.5); g.lineTo(X + S * 0.5, Y + S * 0.12); g.lineTo(X + S * 0.66, Y + S * 0.12); g.lineTo(X + S * 0.18, Y + S * 0.74); g.closePath(); g.fill();
    g.fillStyle = '#6b4a30';
    g.fillRect(X + S * 0.485, Y + S * 0.12, S * 0.03, S * 0.74);
    g.fillRect(X + S * 0.18, Y + S * 0.47, S * 0.64, S * 0.03);
    g.fillStyle = '#b8aa8f'; g.fillRect(X + S * 0.08, Y + S * 0.92, S * 0.84, S * 0.05);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(X + S * 0.18, Y + S * 0.12, S * 0.64, S * 0.05);
  } else if (tile === T.WIN_ARCH) {
    g.clearRect(X, Y, S, S);
    const l = X + S * 0.12, r = X + S * 0.88, b = Y + S * 0.96, sy = Y + S * 0.44, ax = X + S * 0.5, ay = Y + S * 0.06;
    g.fillStyle = '#ded3b9';
    g.beginPath(); g.moveTo(l, b); g.lineTo(l, sy); g.quadraticCurveTo(l, Y + S * 0.12, ax, ay); g.quadraticCurveTo(r, Y + S * 0.12, r, sy); g.lineTo(r, b); g.closePath(); g.fill();
    const l2 = X + S * 0.19, r2 = X + S * 0.81, b2 = Y + S * 0.9, sy2 = Y + S * 0.46, ay2 = Y + S * 0.15;
    const gl = g.createLinearGradient(X, Y + S * 0.15, X + S, Y + S * 0.9);
    gl.addColorStop(0, '#1b2c3b'); gl.addColorStop(1, '#34566a');
    g.fillStyle = gl;
    g.beginPath(); g.moveTo(l2, b2); g.lineTo(l2, sy2); g.quadraticCurveTo(l2, Y + S * 0.2, ax, ay2); g.quadraticCurveTo(r2, Y + S * 0.2, r2, sy2); g.lineTo(r2, b2); g.closePath(); g.fill();
    g.strokeStyle = '#6b4a30'; g.lineWidth = S * 0.022;
    g.beginPath(); g.moveTo(ax, ay2); g.lineTo(ax, b2); g.moveTo(l2, Y + S * 0.62); g.lineTo(r2, Y + S * 0.62); g.moveTo(l2, Y + S * 0.78); g.lineTo(r2, Y + S * 0.78); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(l2, Y + S * 0.42, r2 - l2, S * 0.04);
  } else if (tile === T.DOOR) {
    g.clearRect(X, Y, S, S);
    g.fillStyle = '#d6cab0'; g.fillRect(X + S * 0.07, Y + S * 0.02, S * 0.86, S * 0.98);
    g.fillStyle = '#5c3a22'; g.fillRect(X + S * 0.15, Y + S * 0.07, S * 0.7, S * 0.93);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) g.fillRect(X + S * (0.19 + i * 0.33), Y + S * (0.12 + k * 0.42), S * 0.28, S * 0.36);
    g.fillStyle = '#3a2515'; g.fillRect(X + S * 0.487, Y + S * 0.07, S * 0.026, S * 0.93);
    g.fillStyle = '#c9a227';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(X + S * 0.44, Y + S * (0.2 + i * 0.17), S * 0.014, 0, 7); g.fill(); g.beginPath(); g.arc(X + S * 0.56, Y + S * (0.2 + i * 0.17), S * 0.014, 0, 7); g.fill(); }
    g.beginPath(); g.arc(X + S * 0.62, Y + S * 0.55, S * 0.024, 0, 7); g.fill();
  } else if (tile === T.SHUTTER) {
    for (let y = 0; y < S; y += 20) {
      g.fillStyle = y % 40 === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.11)';
      g.fillRect(X, Y + y, S, 10);
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(X, Y + y + 10, S, 2);
    }
    blobs(g, X, Y, S, R, 8, 0.1, 0.05);
    g.fillStyle = 'rgba(120,70,40,0.12)';
    for (let i = 0; i < 6; i++) g.fillRect(X + R() * S, Y + R() * S, 16 + R() * 40, 10 + R() * 30);
  } else if (tile === T.ROOF) {
    blobs(g, X, Y, S, R, 20, 0.1, 0.09);
    g.fillStyle = 'rgba(50,46,40,0.2)';
    for (let i = 0; i < 5; i++) g.fillRect(X + R() * S, Y + R() * S, 60 + R() * 140, 26 + R() * 60);
    speck(g, X, Y, S, R, 500, 0.1);
  } else if (tile === T.ASPHALT) {
    speck(g, X, Y, S, R, 900, 0.12);
    g.fillStyle = 'rgba(255,255,255,0.035)';
    g.fillRect(X, Y + S * 0.22, S, S * 0.16); g.fillRect(X, Y + S * 0.62, S, S * 0.16);
    g.strokeStyle = 'rgba(20,20,22,0.35)'; g.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      let cx = X + R() * S, cy = Y + R() * S; g.beginPath(); g.moveTo(cx, cy);
      for (let k = 0; k < 4; k++) { cx += (R() - 0.5) * S * 0.2; cy += (R() - 0.5) * S * 0.2; g.lineTo(cx, cy); }
      g.stroke();
    }
  } else if (tile === T.PAVING) {
    const n = 4, cs = S / n;
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
      const t = (R() - 0.5) * 0.14;
      g.fillStyle = t > 0 ? `rgba(250,246,236,${t.toFixed(3)})` : `rgba(40,36,30,${(-t).toFixed(3)})`;
      g.fillRect(X + i * cs, Y + k * cs, cs, cs);
    }
    g.fillStyle = 'rgba(96,90,80,0.55)';
    for (let i = 0; i <= n; i++) { g.fillRect(X + i * cs - 2, Y, 4, S); g.fillRect(X, Y + i * cs - 2, S, 4); }
    speck(g, X, Y, S, R, 380, 0.07);
  } else if (tile === T.STONE_PAVE) {
    const rows = 6, rh = S / rows;
    const pal = ['#b0a696', '#9a9284', '#a89e8c', '#b8ad9a', '#958d80'];
    for (let r = 0; r < rows; r++) {
      let x = X - R() * 40;
      while (x < X + S) {
        const w = S * (0.16 + R() * 0.16);
        g.fillStyle = pal[(R() * pal.length) | 0];
        g.fillRect(x, Y + r * rh, w, rh);
        g.fillStyle = 'rgba(66,60,48,0.55)'; g.fillRect(x, Y + r * rh, 3, rh);
        x += w;
      }
      g.fillStyle = 'rgba(66,60,48,0.55)'; g.fillRect(X, Y + r * rh, S, 3);
    }
    speck(g, X, Y, S, R, 320, 0.07);
  } else if (tile === T.RAIL) {
    g.clearRect(X, Y, S, S);
    g.fillStyle = '#d4d4d4';
    g.fillRect(X + S * 0.02, Y + S * 0.05, S * 0.96, S * 0.075);
    g.fillRect(X + S * 0.04, Y + S * 0.86, S * 0.92, S * 0.05);
    for (let i = 0; i < 10; i++) {
      const bx = X + S * (0.06 + i * 0.094);
      g.fillRect(bx, Y + S * 0.05, S * 0.034, S * 0.88);
    }
  } else if (tile === T.LEAF) {
    g.clearRect(X, Y, S, S);
    const pal = ['#3d6430', '#4b7638', '#577f3e', '#34582a', '#63904a'];
    const cx = X + S * 0.5, cy = Y + S * 0.5;
    for (let i = 0; i < 70; i++) {
      const a = R() * Math.PI * 2, d = Math.pow(R(), 0.6) * S * 0.4;
      const rx = S * (0.055 + R() * 0.07), ry = rx * (0.6 + R() * 0.5);
      g.fillStyle = pal[(R() * pal.length) | 0];
      g.beginPath(); g.ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.95, rx, ry, R() * 3, 0, 7); g.fill();
    }
  } else if (tile === T.AWNING) {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? '#b23f33' : '#e9e2d2';
      g.fillRect(X + i * S / 8, Y, S / 8 + 1, S);
    }
    const gr = g.createLinearGradient(0, Y, 0, Y + S);
    gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(1, 'rgba(0,0,0,0.16)');
    g.fillStyle = gr; g.fillRect(X, Y, S, S);
  } else if (tile === T.TILE) {
    const rows = 6, rh = S / rows, tw = S / 5;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * tw * 0.5;
      for (let c = -1; c < 6; c++) {
        const t = (R() - 0.5) * 0.2;
        g.fillStyle = t > 0 ? `rgba(255,220,190,${t.toFixed(3)})` : `rgba(70,30,16,${(-t).toFixed(3)})`;
        g.fillRect(X + c * tw + off, Y + r * rh, tw, rh);
        g.fillStyle = 'rgba(70,32,18,0.55)';
        g.beginPath(); g.ellipse(X + c * tw + off + tw / 2, Y + r * rh + rh, tw / 2, rh * 0.35, 0, Math.PI, 0); g.fill();
      }
      g.fillStyle = 'rgba(255,205,170,0.18)';
      g.fillRect(X, Y + r * rh, S, 3);
    }
  }

  if (tile <= 3 || tile === T.ROOF) {
    bottomStain(g, X, Y, S, tile === T.ROOF ? 0.12 : 0.3);
    const gr = g.createLinearGradient(0, Y, 0, Y + S * 0.14);
    gr.addColorStop(0, 'rgba(255,250,236,0.12)'); gr.addColorStop(1, 'rgba(255,250,236,0)');
    g.fillStyle = gr; g.fillRect(X, Y, S, S * 0.14);
  }
  g.restore();
}

export function makeAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) drawTile(g, i, (i % GRID) * CELL, ((i / GRID) | 0) * CELL, CELL);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function makeGroundTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const R = rng(4242);
  g.fillStyle = '#b5a685'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 40; i++) {
    const r = 20 + R() * 90, cx = R() * 512, cy = R() * 512;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    const c2 = R() < 0.5 ? '90,78,56' : '225,214,186';
    gr.addColorStop(0, `rgba(${c2},${(0.05 + R() * 0.1).toFixed(3)})`);
    gr.addColorStop(1, `rgba(${c2},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
  }
  speck(g, 0, 0, 512, R, 2500, 0.1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
