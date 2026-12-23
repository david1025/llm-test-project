// Real-browser verification of aureum.html (playwright-core + system Chrome).
// usage: node scripts/browser_test.mjs [--smoke | --full]
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'test-output');
await mkdir(outDir, { recursive: true });
const mode = process.argv.includes('--full') ? 'full' : 'smoke';
const url = 'file://' + path.join(root, 'aureum.html');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));

const t0 = Date.now();
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__DOMINO__ && window.__DOMINO__.ready === true, null, { timeout: 60000 });
const bootMs = Date.now() - t0;
console.log('boot ms:', bootMs);

const glInfo = await page.evaluate(() => {
  const c = document.querySelector('#stage canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
  return { renderer: gl && dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : 'none'), canvas: [c.width, c.height] };
});
console.log('GL:', JSON.stringify(glInfo));

const shot = async (name) => { await page.screenshot({ path: path.join(outDir, name) }); console.log('shot', name, (Date.now() - t0) + 'ms'); };
const stats = () => page.evaluate(() => window.__DOMINO__.stats());
const sleep = (ms) => page.waitForTimeout(ms);

await sleep(1200);
await shot('01-idle.png');
console.log('idle stats', JSON.stringify(await stats()));

if (mode === 'smoke') {
  // start via real click on domino #0
  const p0 = await page.evaluate(() => window.__DOMINO__.worldToScreen(0));
  console.log('domino0 screen', p0);
  console.log('framing', JSON.stringify(await page.evaluate(() => [0, 15, 74, 108, 213, 300, 280, 318].map((i) => [i, window.__DOMINO__.worldToScreen(i).map(Math.round)]))));
  if (p0) { await page.mouse.move(p0[0], p0[1]); await sleep(120); await page.mouse.click(p0[0], p0[1]); }
  await sleep(4000);
  console.log('after click', JSON.stringify(await stats()));
  await shot('02-after-click.png');
  console.log('logs:', logs.slice(0, 20).join('\n') || '(none)');
  await browser.close();
  process.exit(0);
}

/* ============================== FULL TEST ============================== */
const results = {};
const check = (name, ok, detail = '') => { results[name] = { ok, detail }; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); };

// ---- 1. remove a domino with a real click in idle state, then reset ----
{
  const pa = await page.evaluate(() => window.__DOMINO__.worldToScreen(150));
  await page.mouse.move(pa[0], pa[1]); await sleep(250);
  await shot('02-hover.png');
  await page.mouse.click(pa[0], pa[1]); await sleep(500);
  const s = await stats();
  check('idle-remove-click', s.removed === 1 && s.state === 'idle', `removed=${s.removed}`);
  await shot('03-removed.png');
  await page.evaluate(() => window.__DOMINO__.reset());
  await sleep(600);
  const s2 = await stats();
  check('reset-after-remove', s2.removed === 0 && s2.state === 'idle' && s2.toppled === 0, JSON.stringify({ removed: s2.removed, state: s2.state }));
}

// ---- 2. interrupt scenario: remove domino #90 (mid ascent) via API, start, fast-forward, expect "中断" ----
{
  await page.evaluate(() => { window.__DOMINO__.removeAt(90); window.__DOMINO__.start(); });
  await sleep(300);
  await page.evaluate(() => window.__DOMINO__.advance(50));
  await sleep(900);
  const s = await stats();
  check('interrupt-detected', s.state === 'done' && s.regions.ascent.toppled < s.regions.ascent.total && s.regions.vortex.toppled === 0, `state=${s.state} ascent=${JSON.stringify(s.regions.ascent)} vortex=${s.regions.vortex.toppled} toppled=${s.toppled}`);
  await shot('04-interrupted.png');
  await page.evaluate(() => window.__DOMINO__.reset());
  await sleep(600);
  const s2 = await stats();
  check('reset-after-interrupt', s2.removed === 0 && s2.state === 'idle' && s2.toppled === 0, `removed=${s2.removed} state=${s2.state}`);
}

// ---- 3. full chain, real-time at 1x, started with a real mouse click on domino #0 ----
await sleep(600);
{
  const p0 = await page.evaluate(() => window.__DOMINO__.worldToScreen(0));
  await page.mouse.move(p0[0], p0[1]); await sleep(250);
  await shot('05-armed.png');
  await page.mouse.click(p0[0], p0[1]);
  await sleep(300);
  const s = await stats();
  check('click-first-starts', s.state === 'running', `state=${s.state}`);
}

const marks = [
  [2.0, '06-ignite.png'], [5.5, '07-descent.png'], [13.0, '08-ball1.png'], [19.5, '09-fork.png'],
  [23.5, '10-lever.png'], [29.0, '11-ascent.png'], [42.0, '12-chute.png'], [55.0, '13-vortex-early.png'],
  [72.0, '14-vortex-mid.png'], [86.0, '15-vortex-late.png'],
];
let mi = 0;
const timeline = [];
let pausedTested = false, slowTested = false, dragTested = false;
const runStart = Date.now();
let lastLog = 0;
while (true) {
  const s = await stats();
  if (s.time - lastLog >= 1.0) { lastLog = s.time; timeline.push([+s.time.toFixed(1), s.toppled, s.state]); }
  while (mi < marks.length && s.time >= marks[mi][0]) { await shot(marks[mi][1]); mi++; }
  // pause / resume test around 8 s
  if (!pausedTested && s.time > 8.5) {
    pausedTested = true;
    await page.keyboard.press('Space'); await sleep(200);
    const a = await stats(); await sleep(700); const b = await stats();
    check('pause-freezes-sim', a.paused === true && Math.abs(b.time - a.time) < 0.02, `t ${a.time.toFixed(2)} -> ${b.time.toFixed(2)}`);
    await shot('08b-paused.png');
    await page.keyboard.press('Space'); await sleep(200);
    const c = await stats(); await sleep(500); const d = await stats();
    check('resume-continues', c.paused === false && d.time > c.time + 0.2, `t ${c.time.toFixed(2)} -> ${d.time.toFixed(2)}`);
  }
  // slow motion test around 10.5 s
  if (!slowTested && s.time > 10.5) {
    slowTested = true;
    await page.evaluate(() => window.__DOMINO__.setSpeed(0.25));
    await sleep(300);
    const a = await stats(); const w0 = Date.now(); await sleep(1200); const b = await stats(); const wall = (Date.now() - w0) / 1000;
    const ratio = (b.time - a.time) / wall;
    check('slowmo-0.25x', ratio > 0.12 && ratio < 0.4, `sim/wall = ${ratio.toFixed(3)}`);
    await shot('08c-slowmo.png');
    await page.evaluate(() => window.__DOMINO__.setSpeed(1));
    await sleep(200);
  }
  if (s.state === 'done' || Date.now() - runStart > 165000) break;
  await sleep(400);
}
const fin = await stats();
console.log('final stats', JSON.stringify(fin));
check('full-chain-complete', fin.state === 'done' && fin.toppled === fin.total, `state=${fin.state} toppled=${fin.toppled}/${fin.total} time=${fin.time.toFixed(1)}`);
await sleep(3500);
await shot('16-finale.png');
const banner = await page.evaluate(() => ({ cls: document.getElementById('finale').className, title: document.getElementById('fin-title').textContent, sub: document.getElementById('fin-sub').textContent, st: document.getElementById('fin-stats').textContent }));
console.log('finale banner', JSON.stringify(banner));
check('finale-banner', banner.cls.includes('show'), banner.cls);

// ---- 4. drag rotate + wheel zoom in free mode after finish ----
{
  const c0 = await page.evaluate(() => window.__DOMINO__.camera());
  await page.mouse.move(700, 450); await page.mouse.down();
  await page.mouse.move(520, 400, { steps: 12 }); await page.mouse.up();
  await sleep(700);
  const c1 = await page.evaluate(() => window.__DOMINO__.camera());
  check('drag-rotates-camera', Math.abs(c1.yaw - c0.yaw) > 0.3, `yaw ${c0.yaw.toFixed(2)} -> ${c1.yaw.toFixed(2)}`);
  await page.mouse.move(700, 450); await page.mouse.wheel(0, -600); await sleep(250);
  await page.mouse.wheel(0, -600); await sleep(700);
  const c2 = await page.evaluate(() => window.__DOMINO__.camera());
  check('wheel-zooms', c2.dist < c1.dist - 1.5, `dist ${c1.dist.toFixed(1)} -> ${c2.dist.toFixed(1)}`);
  await shot('17-free-orbit.png');
}

// ---- 5. reset button (real click) ----
{
  await page.click('#btn-reset'); await sleep(1200);
  const s = await stats();
  check('reset-button', s.state === 'idle' && s.toppled === 0 && s.removed === 0 && s.time === 0, JSON.stringify({ state: s.state, toppled: s.toppled }));
  const c = await page.evaluate(() => window.__DOMINO__.camera());
  check('reset-camera-home', Math.abs(c.dist - 62) < 1.5 && Math.abs(c.yaw - 3.30) < 0.1, `dist=${c.dist.toFixed(1)} yaw=${c.yaw.toFixed(2)}`);
  const uiState = await page.evaluate(() => ({ status: document.getElementById('st-status').textContent, pause: document.getElementById('btn-pause').textContent, followOn: document.getElementById('btn-follow').classList.contains('on'), introHidden: document.getElementById('intro').classList.contains('hide'), finale: document.getElementById('finale').className }));
  console.log('ui after reset', JSON.stringify(uiState));
  await sleep(800);
  await shot('18-reset-idle.png');
}

// ---- 6. second full run with auto-follow disabled & follow toggle via button ----
{
  await page.click('#btn-follow'); await sleep(200);
  const f0 = await page.evaluate(() => window.__DOMINO__.follow);
  check('follow-toggle-off', f0 === false, `follow=${f0}`);
  // switch camera to a free overview and start from the UI-less API, then fast-forward in chunks while rendering
  await page.evaluate(() => window.__DOMINO__.setCamera(3.3, 0.9, 46, 4, 0.5, 2));
  await page.evaluate(() => window.__DOMINO__.start());
  await sleep(300);
  await page.evaluate(() => window.__DOMINO__.advance(5));
  await sleep(500);
  await shot('19-free-overview-running.png');
  check('follow-stays-off-in-free-mode', (await page.evaluate(() => window.__DOMINO__.follow)) === false, '');
  // turn follow back on mid-chain and watch it pick up the action
  await page.click('#btn-follow'); await sleep(400);
  const fr = await page.evaluate(() => window.__DOMINO__.follow);
  await page.evaluate(() => window.__DOMINO__.advance(30));
  await sleep(2600);
  const c = await page.evaluate(() => window.__DOMINO__.camera());
  const s = await stats();
  check('follow-engages', fr === true && c.dist < 14, `follow=${fr} dist=${c.dist.toFixed(1)} toppled=${s.toppled}`);
  await shot('20-follow-mid.png');
  // fast-forward to completion
  for (let k = 0; k < 80; k++) {
    const st = await stats();
    if (st.state === 'done') break;
    await page.evaluate(() => window.__DOMINO__.advance(2));
    await sleep(120);
  }
  await sleep(1500);
  const s2 = await stats();
  check('second-run-complete', s2.state === 'done' && s2.toppled === s2.total, `state=${s2.state} toppled=${s2.toppled}/${s2.total}`);
  await sleep(3500);
  await shot('21-finale-second.png');
}

console.log('\n=== timeline (simTime, toppled) ===');
console.log(timeline.map((t) => t.join(':')).join('  '));
console.log('\n=== console errors/warnings ===');
console.log(logs.length ? logs.slice(0, 30).join('\n') : '(none)');
const failed = Object.entries(results).filter(([, v]) => !v.ok).map(([k]) => k);
console.log('\n=== SUMMARY ===');
console.log(`${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`, failed.length ? 'FAILED: ' + failed.join(', ') : '');
await browser.close();
process.exit(failed.length ? 1 : 0);