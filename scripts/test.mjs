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

function collect(page, bag) {
  page.on('console', (m) => {
    if (m.type() === 'error') bag.consoleErrors.push(String(m.text()).slice(0, 400));
  });
  page.on('pageerror', (e) => bag.pageErrors.push(String(e && e.message ? e.message : e).slice(0, 400)));
}

async function openApp(context, rel, bag) {
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  collect(page, bag);
  console.log('[open]', rel);
  await page.goto(BASE + rel, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__app && window.__app.ready === true, null, { timeout: 180000 });
  return page;
}

try {
  await waitServer();
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  });
  const context = await browser.newContext({ viewport: { width: 1024, height: 576 }, deviceScaleFactor: 1 });

  // t1
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't1/', bag);
    const error = await page.evaluate(() => window.__app.error || null);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(SHOTS, 't1-idle.png') });
    await page.evaluate(() => window.__app.start());
    await page.waitForTimeout(1500);
    const running = await page.evaluate(() => window.__app.stats());
    await page.screenshot({ path: path.join(SHOTS, 't1-run.png') });
    let bench = null;
    try {
      bench = await page.evaluate(() => window.__app.bench());
    } catch (e) {
      bench = { error: String(e).slice(0, 300) };
    }
    await page.evaluate(() => window.__app.stop());
    await page.waitForTimeout(400);
    const stopped = await page.evaluate(() => window.__app.stats());
    await page.screenshot({ path: path.join(SHOTS, 't1-stop.png') });
    report.apps.t1 = { error, running, stopped, bench, ...bag };
    console.log('[t1 done]', JSON.stringify({ error, running, bench }).slice(0, 900));
    await page.close();
  }

  // t2
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't2/', bag);
    const error = await page.evaluate(() => window.__app.error || null);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, 't2-idle.png') });
    await page.evaluate(() => window.__app.start());
    await page.waitForTimeout(1200);
    const running = await page.evaluate(() => window.__app.stats());
    await page.screenshot({ path: path.join(SHOTS, 't2-run.png') });
    let bench = null;
    try {
      bench = await page.evaluate(() => window.__app.bench());
    } catch (e) {
      bench = { error: String(e).slice(0, 300) };
    }
    await page.evaluate(() => window.__app.stop());
    await page.waitForTimeout(300);
    const stopped = await page.evaluate(() => window.__app.stats());
    report.apps.t2 = { error, running, stopped, bench, ...bag };
    console.log('[t2 done]', JSON.stringify({ error, running, bench }).slice(0, 1400));
    await page.close();
  }

  // t3
  {
    const bag = { consoleErrors: [], pageErrors: [] };
    const page = await openApp(context, 't3/', bag);
    const error = await page.evaluate(() => window.__app.error || null);
    await page.evaluate(() => window.__app.start());
    await page.waitForTimeout(1200);
    const running = await page.evaluate(() => window.__app.stats());
    await page.screenshot({ path: path.join(SHOTS, 't3-run.png') });
    let loadAll = null;
    try {
      loadAll = await page.evaluate(() => window.__app.loadAll());
    } catch (e) {
      loadAll = { error: String(e).slice(0, 300) };
    }
    try {
      await page.evaluate(() => window.__app.next());
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(SHOTS, 't3-next.png') });
    } catch {}
    await page.evaluate(() => window.__app.stop());
    await page.waitForTimeout(300);
    const stopped = await page.evaluate(() => window.__app.stats());
    report.apps.t3 = { error, running, stopped, loadAll, ...bag };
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
    if (browser) await browser.close();
  } catch {}
  try {
    server.kill('SIGTERM');
  } catch {}
}
