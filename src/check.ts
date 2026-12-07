// "Check my computer" page: detects hardware and benchmarks each speech model on an Arabic sample.
import { choosePlan } from './shared/plan';
import { DEFAULT_SETTINGS, type Quality } from './shared/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function facts() {
  const box = $('facts');
  const add = (label: string, value: string, cls = '') => {
    const d = document.createElement('div');
    d.className = 'fact';
    d.innerHTML = `<b>${label}</b><span class="${cls}">${value}</span>`;
    box.append(d);
  };
  let gpu = 'Not available';
  let gpuCls = 'warn';
  try {
    const a = await (navigator as any).gpu?.requestAdapter();
    if (a) {
      const info = a.info || {};
      gpu = `Yes${info.vendor ? ` · ${info.vendor}` : ''}${info.architecture ? ` ${info.architecture}` : ''}${a.features.has('shader-f16') ? ' · fp16' : ''}`;
      gpuCls = 'ok';
    }
  } catch {
    /* ignore */
  }
  add('Graphics card (WebGPU)', gpu, gpuCls);
  add('CPU threads', String(navigator.hardwareConcurrency || '?'));
  add('Multi-threading', (self as any).crossOriginIsolated ? 'On' : 'Off', (self as any).crossOriginIsolated ? 'ok' : 'warn');
  let tr = 'Not in this browser';
  let trCls = 'warn';
  try {
    const T = (self as any).Translator;
    if (T) {
      const av = await T.availability({ sourceLanguage: 'ar', targetLanguage: 'en' });
      tr = av === 'available' ? 'Ready' : av === 'unavailable' ? 'Not supported' : 'Downloads on first use';
      trCls = av === 'unavailable' ? 'warn' : 'ok';
    }
  } catch {
    /* ignore */
  }
  add("Chrome's translator (ar→en)", tr, trCls);
}

const QUALITIES: { q: Exclude<Quality, 'auto'>; name: string; desc: string; on: boolean }[] = [
  { q: 'fast', name: 'Fast · Whisper base', desc: 'Smallest and quickest, but rough on dialects.', on: true },
  { q: 'balanced', name: 'Balanced · Whisper small', desc: 'Good middle ground.', on: true },
  { q: 'best', name: 'Best · Whisper large-v3-turbo', desc: 'Most accurate (handles Egyptian/Levantine much better). Needs a graphics card to be live.', on: true },
];

async function loadSample(): Promise<Float32Array> {
  const buf = await (await fetch('sample-ar.wav')).arrayBuffer();
  const dv = new DataView(buf);
  let off = 12;
  while (off < dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const size = dv.getUint32(off + 4, true);
    if (id === 'data') {
      const n = size / 2;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = dv.getInt16(off + 8 + i * 2, true) / 32768;
      return out;
    }
    off += 8 + size;
  }
  throw new Error('bad wav');
}

function runWorker(worker: Worker, msg: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const on = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') return;
      worker.removeEventListener('message', on);
      if (m.type === 'error') reject(new Error(m.message));
      else resolve(m);
    };
    worker.addEventListener('message', on);
    worker.postMessage(msg);
  });
}

const results: Record<string, number> = {};

async function bench(q: Exclude<Quality, 'auto'>, row: HTMLElement, audio: Float32Array) {
  const res = row.querySelector('.res') as HTMLElement;
  const out = row.querySelector('.out') as HTMLElement;
  const bar = row.querySelector('.bar') as HTMLElement;
  const plan = await choosePlan(q);
  res.textContent = 'Loading…';
  bar.style.display = 'block';
  const w = new Worker('asr.worker.js', { type: 'module' });
  w.addEventListener('message', (ev) => {
    if (ev.data.type === 'progress') (bar.firstElementChild as HTMLElement).style.width = `${Math.round(ev.data.progress * 100)}%`;
  });
  try {
    await runWorker(w, { type: 'load', plan });
    bar.style.display = 'none';
    res.textContent = 'Testing…';
    const secs = audio.length / 16000;
    let total = 0;
    let text = '';
    const runs = 3;
    for (let i = 0; i < runs; i++) {
      const r = await runWorker(w, { type: 'run', id: i, audio: audio.slice() });
      total += r.ms;
      text = r.text;
    }
    const ms = total / runs;
    const speed = secs / (ms / 1000);
    results[q] = speed;
    const cls = speed >= 1.5 ? 'ok' : speed >= 1 ? 'warn' : 'no';
    const label = speed >= 1.5 ? 'Live ✓' : speed >= 1 ? 'Just about' : 'Too slow';
    res.innerHTML = `<span class="${cls}">${speed.toFixed(1)}× · ${label}</span><br><small style="color:var(--muted);font-weight:500">${(ms / 1000).toFixed(2)} s per ${secs.toFixed(1)} s · ${plan.label}</small>`;
    out.textContent = text;
  } catch (e: any) {
    res.innerHTML = `<span class="no">Failed</span>`;
    out.textContent = String(e?.message || e);
  } finally {
    w.terminate();
  }
}

async function main() {
  void facts();
  const tests = $('tests');
  const rows = QUALITIES.map((t) => {
    const row = document.createElement('label');
    row.className = 'test';
    row.innerHTML = `<input type="checkbox" ${t.on ? 'checked' : ''}><span class="name">${t.name}</span><span class="res"></span><span class="desc">${t.desc}</span><div class="bar"><i></i></div><div class="out"></div>`;
    tests.append(row);
    return { ...t, row };
  });
  const runBtn = $<HTMLButtonElement>('run');
  const applyBtn = $<HTMLButtonElement>('apply');
  const verdict = $('verdict');
  let recommended: Quality | null = null;
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    runBtn.textContent = 'Testing… (keep this tab open)';
    const audio = await loadSample();
    for (const r of rows) if ((r.row.querySelector('input') as HTMLInputElement).checked) await bench(r.q, r.row, audio);
    const order: Exclude<Quality, 'auto'>[] = ['best', 'balanced', 'fast'];
    recommended = order.find((q) => (results[q] ?? 0) >= 1.5) ?? order.find((q) => (results[q] ?? 0) >= 1) ?? null;
    verdict.classList.add('show');
    verdict.innerHTML = recommended
      ? `<b>Recommendation: ${recommended[0].toUpperCase() + recommended.slice(1)}.</b> It's the most accurate model that keeps up with live speech on this computer.`
      : `<b>None of the tested models kept up in real time here.</b> Subtitles will lag behind. Try closing other heavy tabs, plugging in your laptop, or using a computer with a graphics card.`;
    applyBtn.style.display = recommended ? '' : 'none';
    runBtn.disabled = false;
    runBtn.textContent = 'Run again';
    document.body.dataset.done = '1';
  };
  applyBtn.onclick = async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...(settings || {}), quality: recommended } });
    applyBtn.textContent = 'Saved ✓';
  };
}

void main();
