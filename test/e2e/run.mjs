// End-to-end test: loads the built extension in Chromium, plays an Arabic video, records live subtitles.
// Usage: node test/e2e/run.mjs [--engine instant|private] [--fake-speech] [--quality auto|fast|balanced|best] [--device gpu|cpu] [--webgpu] [--seconds N]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const quality = arg('--quality', 'auto');
const seconds = Number(arg('--seconds', '110'));
const webgpu = process.argv.includes('--webgpu');
const media = arg('--media', process.env.TARJAMA_MEDIA || '');
const outDir = path.resolve(arg('--out', 'test/e2e/out'));
fs.mkdirSync(outDir, { recursive: true });

// tiny static server: test page from test/e2e, video from --media dir
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'watch.html';
  const file = name === 'watch.html' ? 'test/e2e/watch.html' : path.join(media, path.basename(name));
  if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const stat = fs.statSync(file);
  const type = file.endsWith('.html') ? 'text/html' : 'video/webm';
  const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
  if (range) {
    const start = Number(range[1]); const end = range[2] ? Number(range[2]) : stat.size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(file).pipe(res);
  }
});
await new Promise((r) => server.listen(8765, r));

const dist = path.resolve('dist');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tarjama-e2e-'));
const args = [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--autoplay-policy=no-user-gesture-required'];
if (webgpu) args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader');
const ctx = await chromium.launchPersistentContext(userData, {
  channel: 'chromium', headless: true, args, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2,
});
const log = [];
const page = await ctx.newPage();
page.on('console', (m) => log.push(`[page ${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => log.push(`[page error] ${e.message}`));

// Pre-seed settings (quality) before the content script reads them.
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const device = arg('--device', undefined); // gpu | cpu: force where Whisper runs
const engine = arg('--engine', 'instant'); // instant | private
await sw.evaluate(([q, d, e]) => chrome.storage.local.set({ settings: { quality: q, engine: e, ...(d ? { device: d } : {}) } }), [quality, device, engine]);

await page.goto('http://localhost:8765/watch.html');
// --fake-speech: script Chrome's speech recognition (this Chromium has no Google speech keys) to test instant mode.
if (process.argv.includes('--fake-speech')) {
  await page.evaluate(() => {
    // Like Google on a continuous lecture: one "sentence" keeps growing for ~25 s before it is finalised.
    const base = 'وهذا أمر ينبغي للعاقل أن يضبط نفسه بالمحصول من الكلام'.split(' ');
    const script = [];
    let t = 0.5;
    for (let k = 0; k < 6; k++) {
      const words = [];
      for (let i = 0; i < 50; i++) {
        const w = base[(i + k) % base.length];
        // Like Google: a half-heard guess at the newest word first, corrected a moment later.
        if (i % 3 === 1) {
          script.push({ at: t, text: [...words, w.slice(0, 2) + 'ق'].join(' '), final: false });
          t += 0.25;
          words.push(w);
          script.push({ at: t, text: words.join(' '), final: false });
          t += 0.25;
        } else {
          words.push(w);
          script.push({ at: t, text: words.join(' '), final: false });
          t += 0.5;
        }
        if (i % 9 === 8) t += 1.1; // the speaker pauses
      }
      script.push({ at: t, text: words.join(' '), final: true });
      t += 0.8;
    }
    const el = document.createElement('script');
    el.type = 'application/json';
    el.id = 'tarjama-test-speech';
    el.textContent = JSON.stringify(script);
    document.body.append(el);
    // And a stand-in for Chrome's translator (word by word from this list).
    const tr = document.createElement('script');
    tr.type = 'application/json';
    tr.id = 'tarjama-test-translator';
    tr.textContent = JSON.stringify({ وهذا: 'and this', أمر: 'matter', ينبغي: 'should', للعاقل: 'for the wise', أن: 'that', يضبط: 'control', نفسه: 'himself', بالمحصول: 'with the yield', من: 'of', الكلام: 'speech' });
    document.body.append(tr);
  });
}
const tab = page.locator('tarjama-panel .tab');
await tab.waitFor();
await page.waitForTimeout(800);
await page.screenshot({ path: `${outDir}/1-edge-tab.png` });
await tab.click();
await page.waitForTimeout(700);
await page.screenshot({ path: `${outDir}/2-panel-open.png` });

const t0 = Date.now();
await page.locator('tarjama-panel .go').click();
// Wait for models to download + warm up (print status changes as we go).
let lastChip = '';
for (;;) {
  const st = await page.evaluate(() => {
    const s = document.querySelector('tarjama-panel').shadowRoot;
    return { state: s.querySelector('.root').dataset.state, chip: s.querySelector('.chip').textContent, notice: s.querySelector('.notice').textContent };
  });
  if (log.length) { console.log(log.join('\n')); log.length = 0; }
  if (st.chip !== lastChip) { console.log(`  [${((Date.now() - t0) / 1000).toFixed(0)}s] ${st.state}: ${st.chip} ${st.notice}`); lastChip = st.chip; }
  if (st.state === 'live' || st.state === 'error') break;
  if (Date.now() - t0 > 30 * 60 * 1000) throw new Error('timed out loading models');
  await page.waitForTimeout(1000);
}
const loadSecs = (Date.now() - t0) / 1000;
const state = await page.evaluate(() => {
  const s = document.querySelector('tarjama-panel').shadowRoot;
  return { state: s.querySelector('.root').dataset.state, chip: s.querySelector('.chip').textContent, engine: s.querySelector('.engine').textContent, notice: s.querySelector('.notice').textContent };
});
console.log(`engine ready in ${loadSecs.toFixed(1)}s →`, state);
if (state.state === 'error') { console.log(log.join('\n')); await ctx.close(); server.close(); process.exit(1); }

// Play from the start and sample the UI every 250 ms.
await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
const seen = new Map();
const calm = { last: {}, rewrites: [], heights: new Set(), lags: [], mismatches: [], enShown: new Map(), enUp: null };
let lastAsrMs = '';
const shots = new Set([25, 55, 90]);
const start = Date.now();
while ((Date.now() - start) / 1000 < seconds) {
  const snap = await page.evaluate(() => {
    const s = document.querySelector('tarjama-panel').shadowRoot;
    const ov = document.querySelector('tarjama-subtitles')?.shadowRoot;
    return {
      t: document.querySelector('video').currentTime,
      segs: [...s.querySelectorAll('.seg')].map((c) => ({ id: c.dataset.id, time: c.querySelector('.time')?.textContent, ar: c.querySelector('.ar.il') ? [...c.querySelectorAll('.wa')].map((x) => x.textContent).join(' ') : c.querySelector('.ar')?.textContent, gloss: [...c.querySelectorAll('.wg')].map((x) => x.textContent).join(' | '), en: c.querySelector('.en')?.textContent, meta: c.querySelector('.meta')?.textContent })),
      overlay: ov ? { ar: [...ov.querySelectorAll('.il .w:not([hidden]) .wa')].map((x) => x.textContent).join(' ') || ov.querySelector('.ar')?.textContent, gloss: [...ov.querySelectorAll('.il .w:not([hidden]) .wg')].map((x) => x.textContent), en: ov.querySelector('.en')?.textContent ?? '', height: Math.round(ov.querySelector('.box').getBoundingClientRect().height), shown: !ov.querySelector('.ov').classList.contains('hide') } : null,
      floatNow: document.querySelector('tarjama-float')?.shadowRoot.querySelector('.now .ar')?.textContent ?? '',
      lag: s.querySelector('.lag').textContent,
      asrMs: s.querySelector('.root').dataset.asrMs,
      notice: s.querySelector('.notice').textContent,
    };
  });
  if (snap.asrMs) lastAsrMs = snap.asrMs;
  // Calm-display checks: shown words are never rewritten (only added to, or cleared), and the box keeps its size.
  for (const [key, val] of [['ovAr', snap.overlay?.ar ?? ''], ['ovEn', snap.overlay?.en ?? ''], ['floatNow', snap.floatNow]]) {
    const prev = calm.last[key] ?? '';
    const core = (t) => t.replace(/[\s.,!?…]+$/, '');
    if (prev && val && !val.startsWith(core(prev)) && !prev.startsWith(val) && val.startsWith(prev.slice(0, 8)) && val.length > prev.length * 0.6) calm.rewrites.push(`${key}: "${prev}" → "${val}"`);
    calm.last[key] = val;
  }
  const ov = snap.overlay?.shown ? snap.overlay : null;
  if (ov) calm.heights.add(ov.height);
  // In sync: English on the video is always the English of the Arabic above it (the same transcript line).
  if (ov?.en) {
    const line = snap.segs.find((x) => x.en === ov.en);
    if (!line || line.ar !== ov.ar) calm.mismatches.push(`"${ov.ar}" with "${ov.en}" (line: "${line?.ar}")`);
  }
  // How long each line's English stays on the video.
  const up = ov?.en || null;
  if (up !== calm.enUp?.en) {
    if (calm.enUp) calm.enShown.set(calm.enUp.en, (calm.enShown.get(calm.enUp.en) ?? 0) + (Date.now() - calm.enUp.at) / 1000);
    calm.enUp = up ? { en: up, at: Date.now() } : null;
  }
  if (snap.lag && /behind/.test(snap.lag)) calm.lags.push(parseFloat(snap.lag.replace(/[^0-9.]/g, '')));
  for (const sg of snap.segs) {
    const prev = seen.get(sg.id);
    if (!prev) seen.set(sg.id, { ...sg, arAt: snap.t, enAt: sg.en ? snap.t : null });
    else if (!prev.enAt && sg.en) Object.assign(prev, sg, { enAt: snap.t });
    else Object.assign(prev, { meta: sg.meta, ar: sg.ar, en: sg.en }); // lag and joined words arrive later
  }
  const el = Math.round((Date.now() - start) / 1000);
  if (shots.has(el)) { shots.delete(el); await page.screenshot({ path: `${outDir}/3-live-${el}s.png` }); }
  await page.waitForTimeout(250);
}
await page.screenshot({ path: `${outDir}/4-end.png` });
const final = await page.evaluate(() => document.querySelector('tarjama-panel').shadowRoot.querySelector('.lag').textContent);

const rows = [...seen.values()];
console.log(`\n${rows.length} subtitle lines. Final status: ${final}. Avg speech-model time per chunk: ${lastAsrMs} ms`);
for (const r of rows) console.log(`\n[${r.time}] ${r.meta?.trim()}\n  AR: ${r.ar}\n  EN: ${r.en}`);
const late = calm.lags.slice(Math.floor(calm.lags.length / 3)).sort((a, b) => a - b); // after warm-up
for (const r of rows) if (r.gloss) console.log(`  word by word: ${r.gloss}`);
const shownFor = [...calm.enShown.values()].sort((a, b) => a - b);
const missed = rows.filter((r) => r.en && !calm.enShown.has(r.en) && rows.indexOf(r) < rows.length - 1);
console.log(`\nCalm display: ${calm.rewrites.length} rewrites of shown text. On-video box heights: ${[...calm.heights].sort((a, b) => a - b).join(', ')}. Behind speech (after warm-up): median ${late[late.length >> 1]?.toFixed(1)} s, range ${late[0]?.toFixed(1)}–${late.at(-1)?.toFixed(1)} s`);
console.log(`In sync: ${calm.mismatches.length} samples with English not matching the Arabic above it. Lines whose English never reached the video: ${missed.length} of ${rows.length}. Each line's English was up for: min ${shownFor[0]?.toFixed(1)} s, median ${shownFor[shownFor.length >> 1]?.toFixed(1)} s, max ${shownFor.at(-1)?.toFixed(1)} s`);
for (const m of calm.mismatches.slice(0, 5)) console.log('  mismatch: ' + m);
for (const [en, secs] of [...calm.enShown].sort((a, b) => a[1] - b[1]).slice(0, 3)) console.log(`  shortest: ${secs.toFixed(1)} s "${en}"`);
for (const m of missed.slice(0, 5)) console.log('  missed: ' + m.ar + ' → ' + m.en);
for (const r of calm.rewrites.slice(0, 10)) console.log('  rewrite: ' + r);
fs.writeFileSync(`${outDir}/result-${quality}${webgpu ? '-webgpu' : ''}.json`, JSON.stringify({ quality, webgpu, loadSecs, state, final, rows, log }, null, 1));
// Rewatch: reload, don't press Start, play again: saved subtitles should appear on time with zero lag.
if (process.argv.includes('--replay')) {
  await page.reload();
  await page.locator('tarjama-panel .seg').first().waitFor();
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 0; return v.play(); });
  const checks = [];
  const t1 = Date.now();
  while ((Date.now() - t1) / 1000 < 30) {
    checks.push(await page.evaluate(() => ({ t: document.querySelector('video').currentTime, ov: [...(document.querySelector('tarjama-subtitles')?.shadowRoot.querySelectorAll('.il .w:not([hidden]) .wa') ?? [])].map((x) => x.textContent).join(' ') })));
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: `${outDir}/5-rewatch.png` });
  const byText = new Map();
  for (const c of checks) if (c.ov && !byText.has(c.ov)) byText.set(c.ov, c.t);
  console.log('\nREWATCH (no processing; subtitles from the saved transcript):');
  for (const r of rows) { const shownAt = byText.get(r.ar); const t0 = Number(r.time.split(':')[0]) * 60 + Number(r.time.split(':')[1]); if (t0 < 30) console.log(`  line at ${r.time}: shown at ${shownAt === undefined ? 'never' : shownAt.toFixed(1) + 's'}  (${r.ar.slice(0, 40)})`); }
}
const errs = log.filter((l) => /error/i.test(l));
if (errs.length) console.log('\nconsole errors:\n' + errs.slice(0, 20).join('\n'));
await ctx.close();
server.close();
