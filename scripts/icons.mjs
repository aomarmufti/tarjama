// Renders the extension icons (gradient tile with the Arabic letter ت) using Playwright's Chromium.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const size of [16, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${size}px;border-radius:${size * 0.28}px;display:grid;place-items:center;
      background:linear-gradient(150deg,#34d399,#10b981 40%,#0d9488 70%,#0f5e59);
      color:#fff;font:700 ${Math.round(size * 0.66)}px 'Noto Naskh Arabic','DejaVu Sans',sans-serif;line-height:1;padding-bottom:${size * 0.12}px;box-sizing:border-box">ت</div></body></html>`);
  await page.screenshot({ path: `static/icons/${size}.png`, omitBackground: true });
}
await browser.close();
