// Fetches real Syrian geodata for the T5 map test:
//   - buildings + roads from OpenStreetMap (Overpass API, OSM API /map as fallback)
//   - elevation from the free Terrarium DEM tiles (SRTM/Copernicus/…, no key)
// Writes public/t5/<area>.json and shots/geo-report.json with every timing and byte count.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'public', 't5');
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const AREAS = [
  { id: 'damascus', name: 'دمشق — المدينة القديمة (الجامع الأموي)', bbox: [33.5078, 36.3022, 33.5126, 36.3096] },
  { id: 'aleppo', name: 'حلب — المدينة القديمة (الجامع الكبير)', bbox: [36.1968, 37.1525, 36.2016, 37.1599] },
];

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const report = { ranAt: new Date().toISOString(), areas: {}, endpoints: [], errors: [] };

function overpassQuery([s, w, n, e]) {
  return `[out:json][timeout:90];
(
  way["building"](${s},${w},${n},${e});
  relation["building"](${s},${w},${n},${e});
  way["highway"](${s},${w},${n},${e});
);
out geom;`;
}

async function postOverpass(endpoint, q) {
  const body = 'data=' + encodeURIComponent(q);
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 120000);
  try {
    const t0 = Date.now();
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'szow-lab/1.0 (github actions test)' },
      body,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const json = JSON.parse(text);
    return { json, ms: Date.now() - t0, bytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(to);
  }
}

function parseOsmApiXml(xml) {
  const nodes = new Map();
  const reNode = /<node\b[^>]*\bid="(\d+)"[^>]*\blat="([-\d.]+)"[^>]*\blon="([-\d.]+)"/g;
  let m;
  while ((m = reNode.exec(xml))) nodes.set(m[1], [+m[3], +m[2]]);
  const elements = [];
  const reWay = /<way\b[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/way>/g;
  while ((m = reWay.exec(xml))) {
    const inner = m[2];
    const pts = [];
    const reNd = /<nd\b[^>]*\bref="(\d+)"/g;
    let k;
    while ((k = reNd.exec(inner))) {
      const p = nodes.get(k[1]);
      if (p) pts.push(p);
    }
    const tags = {};
    const reTag = /<tag\b[^>]*\bk="([^"]+)"[^>]*\bv="([^"]*)"[^>]*\/?>/g;
    while ((k = reTag.exec(inner))) tags[k[1]] = k[2];
    if (pts.length >= 2) elements.push({ type: 'way', geometry: pts.map((p) => ({ lon: p[0], lat: p[1] })), tags });
  }
  return { elements };
}

async function fetchOsm([s, w, n, e]) {
  const q = overpassQuery([s, w, n, e]);
  const tried = [];
  for (const ep of ENDPOINTS) {
    try {
      const r = await postOverpass(ep, q);
      const cnt = r.json && r.json.elements ? r.json.elements.length : 0;
      if (!cnt) throw new Error('empty response');
      tried.push({ endpoint: ep, ok: true, ms: r.ms, bytes: r.bytes, elements: cnt });
      report.endpoints.push(...tried);
      return { source: 'overpass: ' + ep, json: r.json, ms: r.ms, bytes: r.bytes, tried };
    } catch (err) {
      tried.push({ endpoint: ep, ok: false, error: String(err).slice(0, 200) });
    }
  }
  try {
    const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${w},${s},${e},${n}`;
    const t0 = Date.now();
    const res = await fetch(url, { headers: { 'User-Agent': 'szow-lab/1.0 (github actions test)' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const xml = await res.text();
    const json = parseOsmApiXml(xml);
    const ms = Date.now() - t0;
    tried.push({ endpoint: 'osm-api /map', ok: true, ms, bytes: Buffer.byteLength(xml), elements: json.elements.length });
    report.endpoints.push(...tried);
    return { source: 'osm-api /map', json, ms, bytes: Buffer.byteLength(xml), tried };
  } catch (err) {
    tried.push({ endpoint: 'osm-api /map', ok: false, error: String(err).slice(0, 200) });
    report.endpoints.push(...tried);
    throw new Error('all OSM sources failed: ' + JSON.stringify(tried).slice(0, 400));
  }
}

function round(v, d = 6) { return +Number(v).toFixed(d); }

function buildingHeight(t) {
  let h = 0;
  if (t.height) {
    const m = String(t.height).match(/([-\d.]+)/);
    if (m) h = parseFloat(m[1]);
  }
  if (!h && t['building:levels']) {
    const lv = parseFloat(String(t['building:levels']).replace(',', '.'));
    if (Number.isFinite(lv)) h = lv * 3.2 + 1;
  }
  if (!h && t['roof:levels']) {
    const lv = parseFloat(String(t['roof:levels']));
    if (Number.isFinite(lv)) h = (lv + 1) * 3.2 + 1;
  }
  if (!Number.isFinite(h) || h <= 0) h = 7;
  return round(Math.max(3, Math.min(70, h)), 1);
}

function cleanRing(pts) {
  const out = [];
  for (const p of pts) {
    const q = [round(p[0]), round(p[1])];
    if (!out.length || out[out.length - 1][0] !== q[0] || out[out.length - 1][1] !== q[1]) out.push(q);
  }
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
}

function normalizeOsm(json) {
  const buildings = [];
  const roads = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (el.type === 'way' && Array.isArray(el.geometry)) {
      const pts = el.geometry.map((g) => [g.lon, g.lat]);
      if (t.building && pts.length >= 4) {
        const ring = cleanRing(pts);
        if (ring.length >= 3) buildings.push({ h: buildingHeight(t), ring });
      } else if (t.highway && pts.length >= 2) {
        roads.push({ cls: t.highway, pts: pts.map((p) => [round(p[0]), round(p[1])]) });
      }
    } else if (el.type === 'relation' && t.building && Array.isArray(el.members)) {
      for (const m of el.members) {
        if (m.geometry && (m.role === 'outer' || !m.role) && m.geometry.length >= 4) {
          const ring = cleanRing(m.geometry.map((g) => [g.lon, g.lat]));
          if (ring.length >= 3) buildings.push({ h: buildingHeight(t), ring });
        }
      }
    }
  }
  return { buildings, roads };
}

function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const lr = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n);
  return [x, y];
}
function worldPx(lat, lon, z) {
  const n = 256 * 2 ** z;
  const px = ((lon + 180) / 360) * n;
  const s = Math.sin((lat * Math.PI) / 180);
  const py = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [px, py];
}

async function fetchDem(bbox) {
  const [s, w, n, e] = bbox;
  let z = 13;
  let tx, ty;
  for (; z >= 9; z--) {
    [tx, ty] = tileXY((s + n) / 2, (w + e) / 2, z);
    const [px0, py0] = worldPx(n, w, z);
    const [px1, py1] = worldPx(s, e, z);
    if (px0 >= tx * 256 + 1 && px1 <= (tx + 1) * 256 - 1 && py0 >= ty * 256 + 1 && py1 <= (ty + 1) * 256 - 1) break;
  }
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`;
  const t0 = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': 'szow-lab/1.0' } });
  if (!res.ok) throw new Error('DEM HTTP ' + res.status + ' ' + url);
  const buf = Buffer.from(await res.arrayBuffer());
  const png = PNG.sync.read(buf);
  const G = 65;
  const heights = new Array(G * G);
  let min = Infinity, max = -Infinity, sum = 0;
  for (let j = 0; j < G; j++) {
    const lat = s + ((n - s) * j) / (G - 1);
    for (let i = 0; i < G; i++) {
      const lon = w + ((e - w) * i) / (G - 1);
      const [px, py] = worldPx(lat, lon, z);
      const ix = Math.max(0, Math.min(png.width - 1, Math.round(px - tx * 256)));
      const iy = Math.max(0, Math.min(png.height - 1, Math.round(py - ty * 256)));
      const idx = (png.width * iy + ix) << 2;
      const h = png.data[idx] * 256 + png.data[idx + 1] + png.data[idx + 2] / 256 - 32768;
      const hv = round(h, 1);
      heights[j * G + i] = hv;
      if (hv < min) min = hv;
      if (hv > max) max = hv;
      sum += hv;
    }
  }
  return {
    url, z, tile: [tx, ty], ms: Date.now() - t0, bytes: buf.length, png: [png.width, png.height],
    n: G, min: round(min, 1), max: round(max, 1), mean: round(sum / (G * G), 1), heights,
  };
}

async function main() {
  for (const area of AREAS) {
    const ar = { id: area.id, name: area.name, bbox: area.bbox };
    try {
      const osm = await fetchOsm(area.bbox);
      const tNorm = Date.now();
      const { buildings, roads } = normalizeOsm(osm.json);
      ar.normalizeMs = Date.now() - tNorm;
      ar.source = osm.source;
      ar.osmMs = osm.ms;
      ar.osmBytes = osm.bytes;
      ar.osmElements = (osm.json.elements || []).length;
      ar.buildings = buildings.length;
      ar.roads = roads.length;
      const byCls = {};
      for (const r of roads) byCls[r.cls] = (byCls[r.cls] || 0) + 1;
      ar.roadsByClass = byCls;
      const hs = buildings.map((b) => b.h).sort((a, b) => a - b);
      ar.buildingHeight = hs.length ? { min: hs[0], median: hs[Math.floor(hs.length / 2)], max: hs[hs.length - 1] } : null;

      let dem = null;
      try {
        dem = await fetchDem(area.bbox);
        ar.dem = { url: dem.url, z: dem.z, tile: dem.tile, ms: dem.ms, bytes: dem.bytes, png: dem.png, n: dem.n, min: dem.min, max: dem.max, mean: dem.mean };
      } catch (err) {
        ar.dem = { error: String(err).slice(0, 300) };
      }

      const out = {
        id: area.id, name: area.name, bbox: area.bbox,
        fetchedAt: new Date().toISOString(),
        source: osm.source,
        buildings,
        roads,
        dem: dem ? { n: dem.n, min: dem.min, max: dem.max, mean: dem.mean, heights: dem.heights } : null,
      };
      const json = JSON.stringify(out);
      fs.writeFileSync(path.join(OUT, area.id + '.json'), json);
      ar.outBytes = Buffer.byteLength(json);
      ar.ok = true;
    } catch (err) {
      ar.ok = false;
      ar.error = String(err && err.stack ? err.stack : err).slice(0, 800);
      report.errors.push(area.id + ': ' + ar.error);
      fs.writeFileSync(path.join(OUT, area.id + '.json'), JSON.stringify({ id: area.id, name: area.name, bbox: area.bbox, error: ar.error, buildings: [], roads: [], dem: null }));
    }
    report.areas[area.id] = ar;
    console.log('[area]', area.id, JSON.stringify(ar).slice(0, 700));
  }
  fs.writeFileSync(path.join(SHOTS, 'geo-report.json'), JSON.stringify(report, null, 2));
  console.log('geo-report written');
}

main().then(() => process.exit(0)).catch((e) => {
  report.errors.push('fatal: ' + String(e && e.stack ? e.stack : e).slice(0, 800));
  fs.writeFileSync(path.join(SHOTS, 'geo-report.json'), JSON.stringify(report, null, 2));
  console.error('FETCH FAILED', e);
  process.exit(0);
});
