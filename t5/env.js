// T5 / SZOW environment: day-night cycle, weather states, sky dome shader and near-player rain.
// All visuals (sun/moon, fog, exposure, wetness, bloom, shadows, rim, SSS) read from here every frame.
import * as THREE from 'three';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// time-of-day palette stops (hour 0..24) — colours are sRGB hex, converted to linear by THREE.Color
const STOPS = [
  { h: 0.0,  top: 0x0a1226, hor: 0x1b2a44, sun: 0x9fb6e8, sunI: 0.50, hs: 0x24365a, hg: 0x12141c, hi: 0.34, fi: 0.10, ex: 1.24, fog: 0x16203a, fd: 0.0019 },
  { h: 4.6,  top: 0x0a1226, hor: 0x1b2a44, sun: 0x9fb6e8, sunI: 0.50, hs: 0x24365a, hg: 0x12141c, hi: 0.34, fi: 0.10, ex: 1.24, fog: 0x16203a, fd: 0.0019 },
  { h: 6.0,  top: 0x1c2c4c, hor: 0x6b4a58, sun: 0xff9a6a, sunI: 0.55, hs: 0x5a6a94, hg: 0x3a3438, hi: 0.42, fi: 0.16, ex: 1.14, fog: 0x5a4a5c, fd: 0.0022 },
  { h: 7.2,  top: 0x3f6aa8, hor: 0xf3b27e, sun: 0xffbe8a, sunI: 2.0,  hs: 0x9ab2d6, hg: 0x6e5c4c, hi: 0.58, fi: 0.35, ex: 1.04, fog: 0xdcb490, fd: 0.0018 },
  { h: 10.0, top: 0x4a78bc, hor: 0xbdd2e8, sun: 0xfff0d8, sunI: 2.7,  hs: 0xa8c0e2, hg: 0x7c6e5c, hi: 0.72, fi: 0.45, ex: 0.98, fog: 0xc8d4e2, fd: 0.0007 },
  { h: 13.0, top: 0x3e74c4, hor: 0xaecbe8, sun: 0xfff8ec, sunI: 3.0,  hs: 0xa8c4e8, hg: 0x80725e, hi: 0.78, fi: 0.48, ex: 0.94, fog: 0xbccfe2, fd: 0.0005 },
  { h: 16.0, top: 0x3d63a6, hor: 0xe8b988, sun: 0xffc27c, sunI: 2.9,  hs: 0x9fb6d8, hg: 0x7a6a56, hi: 0.68, fi: 0.42, ex: 1.04, fog: 0xdcc09a, fd: 0.0010 },
  { h: 17.4, top: 0x2e4782, hor: 0xf59a5c, sun: 0xffa45c, sunI: 2.2,  hs: 0x8fa6cc, hg: 0x6e5e50, hi: 0.56, fi: 0.34, ex: 1.08, fog: 0xd8a67c, fd: 0.0014 },
  { h: 18.4, top: 0x1e2a58, hor: 0xc2643e, sun: 0xff7a3c, sunI: 0.7,  hs: 0x5b6a9c, hg: 0x3e383c, hi: 0.42, fi: 0.20, ex: 1.14, fog: 0x6e4a56, fd: 0.0019 },
  { h: 19.8, top: 0x101a38, hor: 0x2c3050, sun: 0x9fb6e8, sunI: 0.50, hs: 0x2a3c66, hg: 0x161820, hi: 0.36, fi: 0.12, ex: 1.22, fog: 0x1e2540, fd: 0.0019 },
  { h: 24.0, top: 0x0a1226, hor: 0x1b2a44, sun: 0x9fb6e8, sunI: 0.50, hs: 0x24365a, hg: 0x12141c, hi: 0.34, fi: 0.10, ex: 1.24, fog: 0x16203a, fd: 0.0019 },
];
const CK = ['top', 'hor', 'sun', 'hs', 'hg', 'fog'];
for (const s of STOPS) for (const k of CK) s[k] = new THREE.Color(s[k]);

export const HOURS = { dawn: 6.4, day: 12.5, golden: 17.0, sunset: 18.0, night: 22.0 };

export const WEATHERS = {
  clear: { rain: 0, wetness: 0, fogMul: 1.0, sunMul: 1.0, hemiMul: 1.0, expMul: 1.0, bloomMul: 1.0, shadowMul: 1.0, overcast: 0.0, fogTint: 0x000000, fogTintAmt: 0.0, fogLocal: 0.35 },
  haze:  { rain: 0, wetness: 0, fogMul: 1.9, sunMul: 0.78, hemiMul: 1.06, expMul: 1.02, bloomMul: 0.95, shadowMul: 0.6, overcast: 0.22, fogTint: 0xb3a58c, fogTintAmt: 0.55, fogLocal: 0.55 },
  fog:   { rain: 0, wetness: 0.3, fogMul: 4.8, sunMul: 0.45, hemiMul: 1.15, expMul: 1.06, bloomMul: 1.35, shadowMul: 0.18, overcast: 0.55, fogTint: 0x9ea6ad, fogTintAmt: 0.72, fogLocal: 1.1 },
  rain:  { rain: 1, wetness: 1.0, fogMul: 2.7, sunMul: 0.42, hemiMul: 1.05, expMul: 1.1, bloomMul: 1.25, shadowMul: 0.15, overcast: 0.62, fogTint: 0x6f7a86, fogTintAmt: 0.6, fogLocal: 0.7 },
};
export const WEATHER_NAMES = Object.keys(WEATHERS);

export class WeatherController {
  constructor(name = 'clear') {
    this.target = WEATHERS[name] ? name : 'clear';
    this.name = this.target;
    this.cur = { ...WEATHERS[this.target] };
    this.cur.fogTint = new THREE.Color(WEATHERS[this.target].fogTint);
    this.targetTint = new THREE.Color(WEATHERS[this.target].fogTint);
  }
  set(name) {
    if (!WEATHERS[name]) return false;
    this.target = name;
    this.targetTint.set(WEATHERS[name].fogTint);
    return true;
  }
  update(dt) {
    const w = WEATHERS[this.target];
    const k = 1 - Math.exp(-dt * 1.7);
    for (const key of ['rain', 'wetness', 'fogMul', 'sunMul', 'hemiMul', 'expMul', 'bloomMul', 'shadowMul', 'overcast', 'fogTintAmt', 'fogLocal']) {
      this.cur[key] += (w[key] - this.cur[key]) * k;
    }
    this.cur.fogTint.lerp(this.targetTint, k);
    this.name = this.target;
  }
  get params() { return this.cur; }
}

export function sampleEnv(hour, wx) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < STOPS.length - 2 && h >= STOPS[i + 1].h) i++;
  const a = STOPS[i], b = STOPS[i + 1];
  const t = clamp01((h - a.h) / Math.max(1e-4, b.h - a.h));
  const col = (k) => new THREE.Color().copy(a[k]).lerp(b[k], t);
  const lerp = (x, y) => x + (y - x) * t;

  // sun arc (dayT 0 at 06:00 → 1 at 18:00), negative heights at night
  const dayT = (h - 6) / 12;
  const ang = dayT * Math.PI;
  const elev = Math.sin(ang) * 0.92;
  const sinY = Math.sin(elev);
  const az = ang;
  const sunDir = new THREE.Vector3(
    Math.cos(elev) * Math.cos(az),
    Math.max(0.07, sinY),
    Math.cos(elev) * 0.42 + 0.18,
  ).normalize();
  const moonDir = new THREE.Vector3(0.38, 0.62, 0.5).normalize();
  const nightBlend = smoothstep(0.06, -0.10, sinY);
  const lightDir = sunDir.clone().lerp(moonDir, nightBlend).normalize();
  const night = smoothstep(0.10, -0.16, sinY);
  const day = 1 - night;

  const top = col('top'), hor = col('hor'), sunColor = col('sun');
  const hemiSky = col('hs'), hemiGround = col('hg');
  const fogColor = col('fog');
  let sunI = lerp(a.sunI, b.sunI), hemiI = lerp(a.hi, b.hi), fillI = lerp(a.fi, b.fi);
  let exposure = lerp(a.ex, b.ex), fogD = lerp(a.fd, b.fd);

  if (wx) {
    fogD *= wx.fogMul;
    sunI *= wx.sunMul;
    hemiI *= wx.hemiMul;
    exposure *= wx.expMul;
    fogColor.lerp(wx.fogTint, clamp01(wx.fogTintAmt) * 0.85);
    const oc = wx.overcast;
    top.lerp(new THREE.Color(0x6c7684).multiplyScalar(0.35 + 0.65 * day), oc * 0.75);
    hor.lerp(new THREE.Color(0x8b9199).multiplyScalar(0.3 + 0.7 * day), oc * 0.8);
  }

  const rimColor = new THREE.Color().setRGB(1.0, 0.78, 0.5).lerp(new THREE.Color(0.55, 0.72, 1.0), night);
  const rimStrength = (0.16 + 0.5 * night) * (wx ? 1.0 - 0.25 * wx.overcast : 1);
  const shadowIntensity = clamp01((wx ? wx.shadowMul : 1) * (0.35 + 0.65 * smoothstep(-0.02, 0.14, sinY)));

  return {
    hour: h, top, horizon: hor, sunColor, sunIntensity: sunI, hemiSky, hemiGround, hemiIntensity: hemiI,
    fillColor: new THREE.Color(0x8fb0e0).lerp(new THREE.Color(0x6f86c8), night), fillIntensity: fillI,
    fogColor, fogDensity: fogD, exposure,
    lightDir, sunDir, moonDir, night, day, rimColor, rimStrength,
    wetness: wx ? wx.wetness : 0, rain: wx ? wx.rain : 0,
    bloom: wx ? wx.bloomMul : 1, shadowIntensity, overcast: wx ? wx.overcast : 0,
    fogLocal: wx ? wx.fogLocal : 0.35,
  };
}

// ---------------- sky dome (gradient + sun/moon halo + stars) ----------------
export function createSky(scene) {
  const geo = new THREE.SphereGeometry(1700, 24, 14);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x2e4782) }, uHorizon: { value: new THREE.Color(0xf59a5c) },
      uSunColor: { value: new THREE.Color(0xffa45c) }, uSunDir: { value: new THREE.Vector3(0, 0.3, 0.5) },
      uSunI: { value: 2.2 }, uNight: { value: 0 }, uTime: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunColor; uniform vec3 uSunDir;
      uniform float uSunI; uniform float uNight; uniform float uTime;
      varying vec3 vDir;
      float hash3(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      void main(){
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uTop, pow(up, 0.52));
        col = mix(col, uHorizon * 0.5, clamp(-d.y * 5.0, 0.0, 1.0));
        vec3 sd3 = normalize(uSunDir);
        float sd = max(dot(d, sd3), 0.0);
        col += uSunColor * (pow(sd, 120.0) * 1.4 + pow(sd, 8.0) * 0.32) * min(uSunI, 3.0) * 0.5;
        if (uNight > 0.02 && d.y > 0.03) {
          vec3 cell = floor(d * 260.0);
          float n = hash3(cell);
          float star = smoothstep(0.9968, 1.0, n);
          float tw = 0.6 + 0.4 * sin(uTime * 2.2 + n * 60.0);
          col += vec3(0.82, 0.88, 1.0) * star * tw * uNight * smoothstep(0.03, 0.3, d.y) * 1.4;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
  return { mesh: sky, mat };
}

// ---------------- near-player rain (one Points draw, CPU-animated, wraps around the camera) ----------------
export function createRain(scene, maxCount = 1200) {
  const pos = new Float32Array(maxCount * 3);
  const speed = new Float32Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 44;
    pos[i * 3 + 1] = Math.random() * 18;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 44;
    speed[i] = 15 + Math.random() * 9;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);
  // vertical streak sprite drawn in code (no image file)
  const c = document.createElement('canvas'); c.width = 8; c.height = 32;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 32);
  gr.addColorStop(0, 'rgba(190,215,240,0)'); gr.addColorStop(0.45, 'rgba(200,222,245,0.85)'); gr.addColorStop(1, 'rgba(190,215,240,0)');
  g.fillStyle = gr; g.fillRect(2, 0, 4, 32);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.PointsMaterial({
    map: tex, size: 0.85, transparent: true, opacity: 0, depthWrite: false, color: 0xc4d6e8,
    sizeAttenuation: true, fog: true, blending: THREE.NormalBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.visible = false;
  pts.renderOrder = 5;
  scene.add(pts);
  return {
    points: pts, mat, geo, maxCount, speed,
    update(dt, cam, amount, count = maxCount) {
      const on = amount > 0.02;
      pts.visible = on;
      if (!on) return;
      const n = Math.min(maxCount, count | 0);
      geo.setDrawRange(0, n);
      mat.opacity = 0.62 * Math.min(1, amount);
      pts.position.set(cam.x, cam.y - 9, cam.z);
      const a = geo.attributes.position.array;
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        a[j + 1] -= speed[i] * dt;
        a[j] += dt * 2.2;
        if (a[j + 1] < 0) { a[j + 1] += 18; a[j] = (Math.random() - 0.5) * 44; a[j + 2] = (Math.random() - 0.5) * 44; }
        if (a[j] > 22) a[j] -= 44;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}
