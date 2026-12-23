// Quick visual preview: jumps the simulation forward with advance() and captures follow-camera stills.
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'test-output', 'preview');
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio'],
});
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto('file://' + path.join(root, 'aureum.html'), { waitUntil: 'load' });
await page.waitForFunction(() => window.__DOMINO__?.ready === true, null, { timeout: 60000 });
const shot = async (n) => { await page.screenshot({ path: path.join(outDir, n) }); const s = await page.evaluate(() => window.__DOMINO__.stats()); console.log(n, 'toppled', s.toppled, 't', s.time.toFixed(1), 'state', s.state); };
const adv = (sec) => page.evaluate((x) => window.__DOMINO__.advance(x), sec);

await page.waitForTimeout(900);
await shot('p01-idle.png');
await page.evaluate(() => window.__DOMINO__.start());
await page.waitForTimeout(2700);
await shot('p02-ignite.png');
await adv(3.2); await page.waitForTimeout(2700); await shot("p03-descent.png");
await adv(5.2); await page.waitForTimeout(2700); await shot("p03b-fork.png");
await adv(4.5); await page.waitForTimeout(2700); await shot('p04-fork.png');
await adv(3.5); await page.waitForTimeout(2700); await shot('p05-lever.png');
await adv(5.5); await page.waitForTimeout(2700); await shot('p06-ascent.png');
await adv(17); await page.waitForTimeout(2800); await shot('p07-chute.png');
await adv(9); await page.waitForTimeout(2800); await shot('p08-vortex-early.png');
await adv(16); await page.waitForTimeout(2800); await shot('p09-vortex-mid.png');
await adv(13); await page.waitForTimeout(2800); await shot('p10-vortex-late.png');
await adv(6); await page.waitForTimeout(4500); await shot('p11-finale.png');
console.log('logs:', logs.join('\n') || '(none)');
await browser.close();