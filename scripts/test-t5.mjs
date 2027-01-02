// T5 / SZOW visual-stage headless test: desktop + mobile + quality presets + weather/day-night + perf.
// Writes shots/report-t5.json and screenshots (t5-*.png, t5-mobile-*.png).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const BASE = 'http://127.0.0.1:4175/';

const server = spawn('npx', ['vite', 'preview', '--port', '4175', '--strictPort', '--host', '127.0.0.1'], {
  cwd: ROOT, stdio: 'pipe', shell: false, detached: true,
});

async function waitServer() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(BASE); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('vite preview did not start');
}
function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + label + ' after ' + ms + 'ms')), ms))]);
}
const report = { ranAt: new Date().toISOString(), runs: {} };
function saveReport() { try { fs.writeFileSync(path.join(SHOTS, 'report-t5.json'), JSON.stringify(report, null, 2)); } catch {} }
let browser;
function collect(page, bag) {
  page.on('console', (m) => { if (m.type() === 'error') bag.consoleErrors.push(String(m.text()).slice(0, 400)); });
  page.on('pageerror', (e) => bag.pageErrors.push(String(e && e.message ? e.message : e).slice(0, 400)));
}
async function shot(page, name) {
  await withTimeout(page.screenshot({ path: path.join(SHOTS, name) }), 40000, 'shot ' + name);
  console.log('[shot]', name);
}
async function openT5(context, bag, url) {
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  collect(page, bag);
  console.log('[open]', url);
  await page.goto(BASE + url, { waitUntil: 'load', timeout: 60000 });
  await page.bringToFront();
  await page.waitForFunction(() => window.__app && (window.__app.ready === true || window.__app.error), null, { timeout: 150000 });
  const error = await page.evaluate(() => window.__app.error || null);
  if (error) bag.pageErrors.push('APP: ' + String(error).slice(0, 500));
  await page.waitForTimeout(700);
  const gpu = await page.evaluate(() => {
    try {
      const c = document.querySelector('canvas'); const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } catch (e) { return null; }
  });
  return { page, error, gpu };
}

async function desktopSuite() {
  const bag = { consoleErrors: [], pageErrors: [] };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const out = { perf: {}, shots: [] };
  // adaptive off keeps preset to preset numbers comparable in headless (SwiftShader)
  const { page, error, gpu } = await openT5(ctx, bag, 't5/?area=damascus&adaptive=0');
  out.gpu = gpu; out.error = error;
  await shot(page, 't5-overview.png'); out.shots.push('t5-overview.png');
  out.build = await page.evaluate(() => { const s = window.__app.stats(); return { loadMs: s.loadMs, buildMs: s.buildMs, terrainBuildMs: s.terrainBuildMs, buildings: s.buildings, roads: s.roads, chunks: s.chunks, details: s.details, props: s.props, cast: s.cast, quality: s.quality, env: s.env }; });
  out.presets = await page.evaluate(() => window.__app.qualities);
  out.weathers = await page.evaluate(() => window.__app.weathers);

  // walk mode, first person, golden clear
  await page.evaluate(() => { window.__app.walk(true); });
  await page.waitForTimeout(900);
  await shot(page, 't5-walk.png'); out.shots.push('t5-walk.png');
  const moved = await page.evaluate(async () => {
    const p = window.__app.stats().player;
    window.__app.moveInput(0, 1);
    await new Promise((r) => setTimeout(r, 800));
    window.__app.moveInput(0, 0);
    const q = window.__app.stats().player;
    return { from: p, to: q };
  });
  out.moved = moved;

  // warm-up + quality preset sweep (same camera, golden clear)
  await page.evaluate(async () => { await window.__app.measure(1000); });
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    await page.evaluate((name) => window.__app.setQuality(name), q);
    await page.waitForTimeout(700);
    const perf = await page.evaluate(() => window.__app.measure(2200));
    const stats = await page.evaluate(() => { const s = window.__app.stats(); return { lod: s.lod, preset: s.preset, passes: s.passes, dpr: s.dpr, quality: s.quality.summary, layers: s.quality.layers }; });
    out.perf['q_' + q] = { ...perf, ...stats };
    if (q !== 'medium') { const n = `t5-q-${q}.png`; await shot(page, n); out.shots.push(n); }
  }

  // weather + time sweep at High preset
  await page.evaluate(() => window.__app.setQuality('high'));
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__app.setTime(17.0); window.__app.setWeather('rain'); });
  await page.waitForTimeout(3000);
  out.perf.rain_golden = { ...(await page.evaluate(() => window.__app.measure(2200))), env: await page.evaluate(() => window.__app.stats().env) };
  await shot(page, 't5-rain.png'); out.shots.push('t5-rain.png');

  await page.evaluate(() => window.__app.setWeather('fog'));
  await page.waitForTimeout(3200);
  out.perf.fog_golden = { ...(await page.evaluate(() => window.__app.measure(2200))), env: await page.evaluate(() => window.__app.stats().env) };
  await shot(page, 't5-fog.png'); out.shots.push('t5-fog.png');

  await page.evaluate(() => { window.__app.setWeather('clear'); window.__app.setTime(22.0); });
  await page.waitForTimeout(3000);
  await page.evaluate(() => window.__app.setView('third'));
  await page.waitForTimeout(700);
  out.perf.night_clear = { ...(await page.evaluate(() => window.__app.measure(2200))), env: await page.evaluate(() => window.__app.stats().env) };
  await shot(page, 't5-night-third.png'); out.shots.push('t5-night-third.png');

  // Low at night = bloom/reflection fallback (halo sprites, no post, fallback water)
  await page.evaluate(() => window.__app.setQuality('low'));
  await page.waitForTimeout(700);
  out.perf.night_low = await page.evaluate(() => window.__app.measure(2200));
  await shot(page, 't5-night-low.png'); out.shots.push('t5-night-low.png');
  await page.evaluate(() => window.__app.setView('first'));

  // dawn + noon quick shots (High)
  await page.evaluate(() => { window.__app.setQuality('high'); window.__app.setTime(6.4); });
  await page.waitForTimeout(900);
  await shot(page, 't5-dawn.png'); out.shots.push('t5-dawn.png');
  await page.evaluate(() => window.__app.setTime(12.5));
  await page.waitForTimeout(900);
  await shot(page, 't5-noon.png'); out.shots.push('t5-noon.png');

  // pool: planar reflection at High vs fallback at Low (golden)
  await page.evaluate(() => { window.__app.setTime(17.0); window.__app.setQuality('high'); window.__app.viewPool(); });
  await page.waitForTimeout(1400);
  out.perf.pool_high = await page.evaluate(() => window.__app.measure(2000));
  await shot(page, 't5-pool-high.png'); out.shots.push('t5-pool-high.png');
  await page.evaluate(() => window.__app.setQuality('low'));
  await page.waitForTimeout(900);
  await shot(page, 't5-pool-low.png'); out.shots.push('t5-pool-low.png');
  await page.evaluate(() => window.__app.setQuality('high'));

  // night rain at the pool (caustics + wet + bloom)
  await page.evaluate(() => { window.__app.setTime(21.5); window.__app.setWeather('rain'); });
  await page.waitForTimeout(3000);
  await shot(page, 't5-pool-night-rain.png'); out.shots.push('t5-pool-night-rain.png');
  await page.evaluate(() => window.__app.setWeather('clear'));

  out.bench = await page.evaluate(async () => { try { return await window.__app.bench(); } catch (e) { return { error: String(e) }; } });
  out.final = await page.evaluate(() => window.__app.stats());
  await page.close(); await ctx.close();
  return { ...out, ...bag };
}

async function mobileSuite() {
  const bag = { consoleErrors: [], pageErrors: [] };
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Infinix GT 30 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  });
  const out = { perf: {} };
  const { page, error, gpu } = await openT5(ctx, bag, 't5/?area=damascus');
  out.gpu = gpu; out.error = error;
  out.presetOnMobile = await page.evaluate(() => window.__app.stats().preset);
  await shot(page, 't5-mobile-overview.png');
  await page.evaluate(() => window.__app.walk(true));
  await page.waitForTimeout(900);
  await shot(page, 't5-mobile-walk.png');
  out.perf.low = await page.evaluate(async () => { window.__app.setQuality('low'); await new Promise((r) => setTimeout(r, 600)); return window.__app.measure(2200); });
  out.perf.medium = await page.evaluate(async () => { window.__app.setQuality('medium'); await new Promise((r) => setTimeout(r, 600)); return window.__app.measure(2200); });
  out.perf.high = await page.evaluate(async () => { window.__app.setQuality('high'); await new Promise((r) => setTimeout(r, 600)); return window.__app.measure(2200); });
  await page.evaluate(() => { window.__app.setQuality('medium'); window.__app.setTime(21.5); });
  await page.waitForTimeout(900);
  await shot(page, 't5-mobile-night.png');
  out.final = await page.evaluate(() => window.__app.stats());
  await page.close(); await ctx.close();
  return { ...out, ...bag };
}

async function aleppoSuite() {
  const bag = { consoleErrors: [], pageErrors: [] };
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });
  const { page, error } = await openT5(ctx, bag, 't5/?area=aleppo&adaptive=0');
  await page.evaluate(() => window.__app.walk(true));
  await page.waitForTimeout(900);
  await shot(page, 't5-aleppo-walk.png');
  const perf = await page.evaluate(() => window.__app.measure(2000));
  const stats = await page.evaluate(() => { const s = window.__app.stats(); return { buildings: s.buildings, roads: s.roads, chunks: s.chunks, lod: s.lod }; });
  await page.close(); await ctx.close();
  return { error, perf, stats, ...bag };
}

try {
  const wd = setTimeout(() => { report.fatal = 'watchdog: t5 test exceeded 25 minutes'; saveReport(); process.exit(3); }, 25 * 60 * 1000);
  wd.unref?.();
  await waitServer();
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });

  report.runs.damascus = await desktopSuite();
  saveReport();
  console.log('[desktop]', JSON.stringify(report.runs.damascus.perf).slice(0, 1200));

  report.runs.mobile = await mobileSuite();
  saveReport();
  console.log('[mobile]', JSON.stringify(report.runs.mobile.perf).slice(0, 800));

  report.runs.aleppo = await aleppoSuite();
  saveReport();
  console.log('[aleppo]', JSON.stringify(report.runs.aleppo.perf || report.runs.aleppo.error));

  saveReport();
  console.log('T5_REPORT_DONE');
} catch (e) {
  report.fatal = String(e && e.stack ? e.stack : e).slice(0, 1500);
  saveReport();
  console.error('T5 TEST FAILED', report.fatal);
  process.exitCode = 1;
} finally {
  try { if (browser) await withTimeout(browser.close(), 15000, 'browser close'); } catch {}
  try { if (server.pid) process.kill(-server.pid, 'SIGKILL'); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  process.exit(process.exitCode || 0);
}
