// "Check my computer" page: detects hardware and benchmarks each speech model on an Arabic sample, on the
// graphics card and on the CPU, so the extension knows what actually runs live here.
import { choosePlan, probeGpu, type GpuInfo } from './shared/plan';
import { DEFAULT_SETTINGS, type DevicePref, type Quality } from './shared/types';

type Level = Exclude<Quality, 'auto'>;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Building a model (after it is downloaded) gets this long; a single 6.6 s test clip gets RUN_LIMIT_MS. */
const LOAD_STALL_MS = 180_000;
const RUN_LIMIT_MS = 90_000;

async function facts(gpu: GpuInfo) {
  const box = $('facts');
  const add = (label: string, value: string, cls = '') => {
    const d = document.createElement('div');
    d.className = 'fact';
    d.innerHTML = `<b>${label}</b><span class="${cls}">${value}</span>`;
    box.append(d);
  };
  add(
    'Graphics card (WebGPU)',
    gpu.available ? `Yes · ${gpu.name}${gpu.f16 ? ' · fp16' : ''}${gpu.weak ? '<br><small>Older/integrated: the CPU may be faster</small>' : ''}` : 'Not available',
    gpu.available && !gpu.weak ? 'ok' : 'warn',
  );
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

/**
 * Sends one request to the worker. Rejects if the worker crashes, reports a lost graphics card, or goes quiet for
 * longer than `quietMs` (progress messages count as signs of life), so the page can never sit on "Testing…" forever.
 */
function runWorker(worker: Worker, msg: any, quietMs: number, onProgress?: (p: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    let timer = 0;
    const arm = () => {
      clearTimeout(timer);
      timer = self.setTimeout(() => finish(new Error(`no answer after ${Math.round(quietMs / 1000)} s`)), quietMs);
    };
    const finish = (err: Error | null, value?: any) => {
      clearTimeout(timer);
      worker.removeEventListener('message', on);
      worker.removeEventListener('error', onErr);
      if (err) reject(err);
      else resolve(value);
    };
    const on = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') {
        onProgress?.(m.progress);
        arm();
      } else if (m.type === 'error' || m.type === 'fatal') finish(new Error(m.message));
      else finish(null, m);
    };
    const onErr = (e: ErrorEvent) => {
      e.preventDefault();
      finish(new Error(e.message || 'the speech engine crashed (out of memory?)'));
    };
    worker.addEventListener('message', on);
    worker.addEventListener('error', onErr);
    arm();
    worker.postMessage(msg);
  });
}

interface Row {
  q: Level;
  /** 'pick' = whichever of CPU / graphics card ran Fast quicker. */
  device: DevicePref | 'pick';
  name: string;
  desc: string;
  on: boolean;
  el: HTMLElement;
}

interface Result {
  q: Level;
  device: DevicePref;
  speed: number;
}

const DEVICE_NAME: Record<DevicePref, string> = { gpu: 'graphics card', cpu: 'CPU' };

async function bench(row: Row, device: DevicePref, audio: Float32Array): Promise<Result | null> {
  const res = row.el.querySelector('.res') as HTMLElement;
  const out = row.el.querySelector('.out') as HTMLElement;
  const bar = row.el.querySelector('.bar') as HTMLElement;
  const nameEl = row.el.querySelector('.name') as HTMLElement;
  if (row.device === 'pick') nameEl.textContent = `${row.name} · on the ${DEVICE_NAME[device]}`;
  const plan = await choosePlan(row.q, undefined, false, device);
  const started = performance.now();
  let phase = 'Loading';
  const tick = () => (res.textContent = `${phase}… ${Math.round((performance.now() - started) / 1000)} s`);
  tick();
  const ticker = setInterval(tick, 1000);
  bar.style.display = 'block';
  out.textContent = '';
  const w = new Worker('asr.worker.js', { type: 'module' });
  try {
    await runWorker(w, { type: 'load', plan }, LOAD_STALL_MS, (p) => {
      (bar.firstElementChild as HTMLElement).style.width = `${Math.round(p * 100)}%`;
      phase = p < 1 ? `Downloading ${Math.round(p * 100)}%` : `Starting on the ${DEVICE_NAME[device]}`;
    });
    bar.style.display = 'none';
    const secs = audio.length / 16000;
    let total = 0;
    let runs = 0;
    let text = '';
    for (let i = 0; i < 3; i++) {
      phase = `Testing ${i + 1} of 3`;
      tick();
      const r = await runWorker(w, { type: 'run', id: i, audio: audio.slice() }, RUN_LIMIT_MS);
      total += r.ms;
      runs++;
      text = r.text;
      if (secs / (r.ms / 1000) < 0.5) break; // clearly too slow: no need to measure it three times
    }
    const ms = total / runs;
    const speed = secs / (ms / 1000);
    const cls = speed >= 1.5 ? 'ok' : speed >= 1 ? 'warn' : 'no';
    const label = speed >= 1.5 ? 'Live ✓' : speed >= 1 ? 'Just about' : 'Too slow';
    res.innerHTML = `<span class="${cls}">${speed.toFixed(1)}× · ${label}</span><br><small style="color:var(--muted);font-weight:500">${(ms / 1000).toFixed(2)} s per ${secs.toFixed(1)} s · ${plan.label}</small>`;
    out.textContent = text;
    return { q: row.q, device, speed };
  } catch (e: any) {
    const slow = /no answer/.test(e?.message);
    res.innerHTML = `<span class="no">${slow ? 'Too slow' : 'Failed'}</span>`;
    out.style.direction = 'ltr';
    out.style.fontSize = '14px';
    out.textContent = slow
      ? `Stopped: ${e.message} on the ${DEVICE_NAME[device]}.`
      : `On the ${DEVICE_NAME[device]}: ${String(e?.message || e)}`;
    return null;
  } finally {
    clearInterval(ticker);
    bar.style.display = 'none';
    w.terminate();
  }
}

async function main() {
  const gpu = await probeGpu();
  void facts(gpu);
  const defs: Omit<Row, 'el'>[] = gpu.available
    ? [
        { q: 'fast', device: 'cpu', name: 'Fast · Whisper base · on the CPU', desc: 'Smallest and quickest, but rough on dialects.', on: true },
        { q: 'fast', device: 'gpu', name: 'Fast · Whisper base · on the graphics card', desc: 'Same model on the graphics card. Older built-in graphics are often slower than the CPU.', on: true },
        { q: 'balanced', device: 'pick', name: 'Balanced · Whisper small', desc: 'Good middle ground. Runs on whichever of the two above was faster.', on: true },
        {
          q: 'best',
          device: 'gpu',
          name: 'Best · Whisper large-v3-turbo · on the graphics card',
          desc: 'Most accurate (handles Egyptian/Levantine much better). Skipped if the graphics card can\'t run Fast live.',
          on: !gpu.integrated,
        },
      ]
    : [
        { q: 'fast', device: 'cpu', name: 'Fast · Whisper base', desc: 'Smallest and quickest, but rough on dialects.', on: true },
        { q: 'balanced', device: 'cpu', name: 'Balanced · Whisper small', desc: 'Good middle ground.', on: true },
        { q: 'best', device: 'cpu', name: 'Best · Whisper large-v3-turbo', desc: 'Needs a graphics card to be live; on the CPU expect about 0.2×.', on: false },
      ];
  const tests = $('tests');
  const rows: Row[] = defs.map((t) => {
    const el = document.createElement('label');
    el.className = 'test';
    el.innerHTML = `<input type="checkbox" ${t.on ? 'checked' : ''}><span class="name"></span><span class="res"></span><span class="desc"></span><div class="bar"><i></i></div><div class="out"></div>`;
    (el.querySelector('.name') as HTMLElement).textContent = t.name;
    (el.querySelector('.desc') as HTMLElement).textContent = t.desc;
    tests.append(el);
    return { ...t, el };
  });
  const runBtn = $<HTMLButtonElement>('run');
  const applyBtn = $<HTMLButtonElement>('apply');
  const verdict = $('verdict');
  let recommended: Result | null = null;
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    runBtn.textContent = 'Testing… (keep this tab open)';
    verdict.classList.remove('show');
    applyBtn.style.display = 'none';
    // Stop the live engine (if a video tab started one) so it isn't competing for the graphics card.
    await chrome.runtime.sendMessage({ type: 'stop-engine' }).catch(() => {});
    const audio = await loadSample();
    const results: Result[] = [];
    const speedOf = (q: Level, d: DevicePref) => results.find((r) => r.q === q && r.device === d)?.speed ?? 0;
    for (const r of rows) {
      const res = r.el.querySelector('.res') as HTMLElement;
      res.textContent = '';
      if (!(r.el.querySelector('input') as HTMLInputElement).checked) continue;
      let device: DevicePref;
      if (r.device === 'pick') device = speedOf('fast', 'gpu') > speedOf('fast', 'cpu') ? 'gpu' : 'cpu';
      else device = r.device;
      if (r.q === 'best' && device === 'gpu' && results.some((x) => x.q === 'fast') && speedOf('fast', 'gpu') < 1.5) {
        res.innerHTML = '<span class="warn">Skipped</span>';
        (r.el.querySelector('.out') as HTMLElement).textContent = '';
        r.el.querySelector('.desc')!.textContent = "Skipped: the graphics card couldn't run even Fast live, and this model is about 10× bigger.";
        continue;
      }
      const out = await bench(r, device, audio);
      if (out) results.push(out);
    }
    // Most accurate level that keeps up comfortably (else just about), on its fastest device.
    const pick = (min: number) => {
      for (const q of ['best', 'balanced', 'fast'] as Level[]) {
        const best = results.filter((r) => r.q === q && r.speed >= min).sort((a, b) => b.speed - a.speed)[0];
        if (best) return best;
      }
      return null;
    };
    recommended = pick(1.5) ?? pick(1);
    verdict.classList.add('show');
    verdict.innerHTML = recommended
      ? `<b>Recommendation: ${recommended.q[0].toUpperCase() + recommended.q.slice(1)} on the ${DEVICE_NAME[recommended.device]}.</b> It's the most accurate model that keeps up with live speech on this computer.`
      : `<b>None of the tested models kept up in real time here.</b> Subtitles will lag behind. Try closing other heavy tabs, plugging in your laptop, or using a computer with a graphics card.`;
    applyBtn.style.display = recommended ? '' : 'none';
    applyBtn.textContent = 'Use the recommended setting';
    runBtn.disabled = false;
    runBtn.textContent = 'Run again';
    document.body.dataset.done = '1';
  };
  applyBtn.onclick = async () => {
    if (!recommended) return;
    const { settings } = await chrome.storage.local.get('settings');
    const next = { ...DEFAULT_SETTINGS, ...(settings || {}), quality: recommended.q, device: recommended.device };
    delete (next as any).autoCap;
    await chrome.storage.local.set({ settings: next });
    applyBtn.textContent = 'Saved ✓ (press Start again on the video)';
  };
}

void main();
