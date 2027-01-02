// Focused headless run for T5 (Damascus visual stage): desktop + mobile, orbit + walk + third person + perf.
// Writes shots/report-t5.json and screenshots t5-<area>-{overview,run,walk,third,pool}.png and t5-mobile-*.png.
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
  page.on('pageerror', (e) => { bag.pageErrors.push(String(e && e.message ? e.message : e).slice(0, 400)); });
}
async function shot(page, name) {
  await withTimeout(page.screenshot({ path: path.join(SHOTS, name) }), 40000, 'shot ' + name);
  console.log('[shot]', name);
}
async function runT5(context, tag, area, opts = {}) {
  const bag = { consoleErrors: [], pageErrors: [] };
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  collect(page, bag);
  console.log('[open]', tag, area);
  await page.goto(BASE + 't5/?area=' + area, { waitUntil: 'load', timeout: 60000 });
  await page.bringToFront();
  await page.waitForFunction(() => window.__app && (window.__app.ready === true || window.__app.error), null, { timeout: 120000 });
  const error = await page.evaluate(() => window.__app.error || null);
  await page.waitForTimeout(900);
  await shot(page, tag + '-overview.png');
  const overview = await page.evaluate(() => window.__app.stats());
  await page.evaluate(() => window.__app.start());
  await page.waitForTimeout(1700);
  const running = await page.evaluate(() => window.__app.stats());
  await shot(page, tag + '-run.png');
  await page.evaluate(() => window.__app.stop());
  // walk mode, first person
  await page.evaluate(() => window.__app.walk(true));
  await page.waitForTimeout(900);
  await shot(page, tag + '-walk.png');
  const walkPerf = await page.evaluate(() => window.__app.measure(2200));
  const moved = await page.evaluate(async () => {
    const p = window.__app.stats().player;
    window.__app.moveInput(0, 1);
    await new Promise((r) => setTimeout(r, 800));
    window.__app.moveInput(0, 0);
    const q = window.__app.stats().player;
    return { from: p, to: q };
  });
  await page.evaluate(() => window.__app.setView('third'));
  await page.waitForTimeout(900);
  await shot(page, tag + '-third.png');
  const third = await page.evaluate(() => window.__app.stats());
  let pool = null;
  const hasPool = await page.evaluate(() => !!(window.__app.stats().pool && window.__app.viewPool && window.__app.viewPool()));
  if (hasPool) {
    await page.waitForTimeout(1200);
    await shot(page, tag + '-pool.png');
    const poolPerf = await page.evaluate(() => window.__app.measure(2000));
    pool = { info: await page.evaluate(() => window.__app.stats().pool), poolPerf };
  }
  if (!opts.skipBench) {
    await page.evaluate(() => window.__app.walk(false));
    try { await page.evaluate(() => window.__app.bench()); } catch (e) {}
  }
  const full = await page.evaluate(() => ({ stats: window.__app.stats(), bench: window.__app.bench ? (window.__app.stats().bench || null) : null }));
  await page.close();
  return { error, overview, running, walkPerf, moved, third, pool, final: full.stats, ...bag };
}

try {
  const wd = setTimeout(() => { report.fatal = 'watchdog: t5 test exceeded 15 minutes'; saveReport(); process.exit(3); }, 15 * 60 * 1000);
  wd.unref?.();
  await waitServer();
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });

  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    report.runs.damascus = await runT5(ctx, 't5-damascus', 'damascus');
    saveReport();
    console.log('[damascus]', JSON.stringify(report.runs.damascus.walkPerf), JSON.stringify(report.runs.damascus.moved));
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Infinix GT 30 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
    });
    report.runs.mobile = await runT5(ctx, 't5-mobile', 'damascus', { skipBench: true });
    saveReport();
    console.log('[mobile]', JSON.stringify(report.runs.mobile.walkPerf));
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });
    report.runs.aleppo = await runT5(ctx, 't5-aleppo2', 'aleppo', { skipBench: true });
    saveReport();
    console.log('[aleppo]', JSON.stringify(report.runs.aleppo.walkPerf));
    await ctx.close();
  }
  saveReport();
  console.log('T5_REPORT ' + JSON.stringify(report).slice(0, 3000));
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
