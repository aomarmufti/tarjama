// Runs the extension's "Check my computer" page headlessly and prints the benchmark results.
// Usage: node test/e2e/check.mjs [--webgpu] [--only fast,balanced,best]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const webgpu = process.argv.includes('--webgpu');
const only = arg('--only', 'fast,balanced,best').split(',');
const outDir = path.resolve('test/e2e/out');
fs.mkdirSync(outDir, { recursive: true });
const dist = path.resolve('dist');
const args = [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`];
if (webgpu) args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader');
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tj-check-')), { channel: 'chromium', headless: true, args, viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[console error]', m.text()); });
await page.goto(`chrome-extension://${id}/check.html`);
await page.waitForTimeout(1500);
for (const row of await page.locator('.test').all()) {
  const q = (await row.locator('.name').textContent()).split(' ')[0].toLowerCase();
  await row.locator('input').setChecked(only.includes(q));
}
await page.click('#run');
await page.waitForFunction(() => document.body.dataset.done === '1', null, { timeout: 40 * 60 * 1000, polling: 2000 });
console.log(await page.evaluate(() => [...document.querySelectorAll('.fact')].map((f) => f.innerText.replace('\n', ': ')).join('\n')));
console.log(await page.evaluate(() => [...document.querySelectorAll('.test')].map((t) => `${t.querySelector('.name').textContent} → ${t.querySelector('.res').innerText.replace('\n', ' | ')}\n   ${t.querySelector('.out').textContent}`).join('\n')));
console.log(await page.evaluate(() => document.getElementById('verdict').innerText));
await page.screenshot({ path: `${outDir}/check${webgpu ? '-webgpu' : ''}.png`, fullPage: true });
await ctx.close();
