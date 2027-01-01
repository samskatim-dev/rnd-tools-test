// Headless Chromium run over the built pages: play/stop, measurements, screenshots, shots/report.json.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const BASE = 'http://127.0.0.1:4173/';

const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort', '--host', '127.0.0.1'], {
  cwd: ROOT,
  stdio: 'pipe',
  shell: false,
  detached: true,
});

async function waitServer() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(BASE);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('vite preview did not start');
}

const report = { ranAt: new Date().toISOString(), apps: {} };
let browser;

function savePartial(tag) {
  try {
    fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2));
    console.log('[saved]', tag);
  } catch {}
}

function withTimeout(p, ms, label) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + label + ' after ' + ms + 'ms')), ms)),
  ]);
}

function collect(page, bag) {
  page.on('console', (m) => {
    if (m.type() === 'error') bag.consoleErrors.push(String(m.text()).slice(0, 400));
  });
  page.on('pageerror', (e) => bag.pageErrors.push(String(e && e.message ? e.message : e).slice(0, 400)));
}

async function openApp(context, rel, bag) {
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  collect(page, bag);
  console.log('[open]', rel);
  await page.goto(BASE + rel, { waitUntil: 'load', timeout: 60000 });
  await page.bringToFront();
  await page.waitForFunction(() => window.__app && window.__app.ready === true, null, { timeout: 90000 });
  console.log('[ready]', rel);
  return page;
}

async function ev(page, fn, ms = 60000) {
  return await withTimeout(page.evaluate(fn), ms, 'evaluate');
}

try {
  const wd = setTimeout(() => {
    report.fatal = 'watchdog: whole test exceeded 9 minutes';
    savePartial('watchdog');
    process.exit(3);
  }, 9 * 60 * 1000);
  wd.unref?.();
  await waitServer();
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });
  const context = await browser.newContext({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });

  // ---------- t1: three-procedural-locomotion ----------
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't1/', bag);
    const error = await ev(page, () => window.__app.error || null, 20000);
    await page.waitForTimeout(600);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't1-idle.png') }), 30000, 'shot t1-idle');
    await ev(page, () => window.__app.start(), 20000);
    await page.waitForTimeout(1500);
    const running = await ev(page, () => window.__app.stats(), 20000);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't1-run.png') }), 30000, 'shot t1-run');
    let bench = null;
    try {
      bench = await ev(page, () => window.__app.bench(), 120000);
    } catch (e) {
      bench = { error: String(e).slice(0, 300) };
    }
    await ev(page, () => window.__app.stop(), 20000);
    await page.waitForTimeout(400);
    const stopped = await ev(page, () => window.__app.stats(), 20000);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't1-stop.png') }), 30000, 'shot t1-stop');
    report.apps.t1 = { error, running, stopped, bench, ...bag };
    savePartial('t1');
    console.log('[t1 done]', JSON.stringify({ error, running, bench }).slice(0, 900));
    await page.close();
  }

  // ---------- t2: three-wfc + THREE.Terrain + FastNoiseLite ----------
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't2/', bag);
    const error = await ev(page, () => window.__app.error || null, 20000);
    await page.waitForTimeout(500);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't2-idle.png') }), 30000, 'shot t2-idle');
    await ev(page, () => window.__app.start(), 20000);
    await page.waitForTimeout(1200);
    const running = await ev(page, () => window.__app.stats(), 20000);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't2-run.png') }), 30000, 'shot t2-run');
    let bench = null;
    try {
      bench = await ev(page, () => window.__app.bench(), 120000);
    } catch (e) {
      bench = { error: String(e).slice(0, 300) };
    }
    await ev(page, () => window.__app.stop(), 20000);
    await page.waitForTimeout(300);
    const stopped = await ev(page, () => window.__app.stats(), 20000);
    report.apps.t2 = { error, running, stopped, bench, ...bag };
    savePartial('t2');
    console.log('[t2 done]', JSON.stringify({ error, running, bench }).slice(0, 1400));
    await page.close();
  }

  // ---------- t3: Ajian-Motion ----------------
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't3/', bag);
    const error = await ev(page, () => window.__app.error || null, 20000);
    await ev(page, () => window.__app.start(), 20000);
    await page.waitForTimeout(1200);
    const running = await ev(page, () => window.__app.stats(), 20000);
    await withTimeout(page.screenshot({ path: path.join(SHOTS, 't3-run.png') }), 30000, 'shot t3-run');
    let loadAll = null;
    try {
      loadAll = await ev(page, () => window.__app.loadAll(), 120000);
    } catch (e) {
      loadAll = { error: String(e).slice(0, 300) };
    }
    try {
      await ev(page, () => window.__app.next(), 30000);
      await page.waitForTimeout(1200);
      await withTimeout(page.screenshot({ path: path.join(SHOTS, 't3-next.png') }), 30000, 'shot t3-next');
    } catch {}
    await ev(page, () => window.__app.stop(), 20000);
    await page.waitForTimeout(300);
    const stopped = await ev(page, () => window.__app.stats(), 20000);
    report.apps.t3 = { error, running, stopped, loadAll, ...bag };
    savePartial('t3');
    console.log('[t3 done]', JSON.stringify({ error, running, loadAll }).slice(0, 900));
    await page.close();
  }

  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2));
  console.log('REPORT ' + JSON.stringify(report).slice(0, 4000));
} catch (e) {
  report.fatal = String(e && e.stack ? e.stack : e).slice(0, 1500);
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2));
  console.error('TEST FAILED', report.fatal);
  process.exitCode = 1;
} finally {
  try {
    if (browser) await withTimeout(browser.close(), 15000, 'browser close');
  } catch {}
  try {
    if (server.pid) process.kill(-server.pid, 'SIGKILL');
  } catch {}
  try {
    server.kill('SIGKILL');
  } catch {}
  // a leaked preview/npx child keeps the event loop alive; leave explicitly
  process.exit(process.exitCode || 0);
}
