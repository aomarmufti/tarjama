// Offscreen document: owns the AI workers and serves transcription/translation to tabs over ports.
import { decodePcm16 } from '../shared/audio';
import { choosePlan } from '../shared/plan';
import { DIALECTS, type DevicePref, type EnginePlan, type FromEngine, type Quality, type ToEngine } from '../shared/types';

type Job = { gid: number; port: chrome.runtime.Port; id: number };
type Level = Exclude<Quality, 'auto'>;

let plan: EnginePlan | null = null;
let planKey: string | null = null;
let planPromise: Promise<EnginePlan> | null = null;
let asrWorker: Worker | null = null;
let asrReady: Promise<void> | null = null;
let mtWorker: Worker | null = null;
let mtReady: Promise<void> | null = null;
const ports = new Set<chrome.runtime.Port>();
let gid = 0;
/** Latest status, replayed to a tab that (re)connects while a model is still loading. */
let lastStatus: FromEngine | null = null;
/** What the tabs asked for last, so recovery can re-plan. */
let wanted: { quality: Quality; cap?: Level; betterMt: boolean; device?: DevicePref } = { quality: 'auto', betterMt: false };
/** The graphics card failed once: stay on the CPU for this session unless the user explicitly asked for the GPU. */
let gpuFailed = false;
let asrLoaded = false;

// Queues keep work strictly in order; when we fall behind live playback we drop the oldest audio.
const MAX_ASR_BACKLOG = 3;
const asrQueue: { job: Job; audio: Float32Array; srcLang: string; needMt: boolean }[] = [];
let asrBusy = false;
const mtQueue: { job: Job; text: string; srcLang: string }[] = [];
let mtBusy = false;

// Watchdogs. Loading reports progress while downloading; after that, building the model (and compiling GPU
// shaders) gets this long. A single chunk is at most 7 s of speech, so a run longer than RUN_LIMIT is useless live.
const LOAD_STALL_MS = 180_000;
// The warm-up transcribes 1 s of silence (Whisper still encodes a full 30 s window) and compiles GPU shaders. A
// graphics card that needs longer than this can't keep up live anyway, so don't keep the user waiting.
const WARMUP_LIMIT_MS = 75_000;
const RUN_LIMIT_MS = 60_000;

function broadcast(msg: FromEngine) {
  if (msg.type === 'status') lastStatus = msg;
  for (const p of ports) safePost(p, msg);
}
function safePost(p: chrome.runtime.Port, msg: FromEngine) {
  try {
    p.postMessage(msg);
  } catch {
    ports.delete(p);
  }
}

/** A failure of the worker itself (crash, GPU lost, stalled), as opposed to an error in one request. */
class Fatal extends Error {}
const SWITCHED = 'model-switched';

// Work in flight on each worker, so a crash or a model switch rejects it instead of hanging.
const inflight = new Map<Worker, Set<(e: Error) => void>>();
function failAll(w: Worker, err: Error) {
  for (const rej of inflight.get(w) ?? []) rej(err);
  inflight.get(w)?.clear();
}
function kill(w: Worker | null, err: Error = new Error(SWITCHED)) {
  if (!w) return;
  w.terminate();
  failAll(w, err);
  inflight.delete(w);
}

function startWorker(url: string, name: string, p: EnginePlan, onProgress: (x: number, warmup: boolean) => void): { worker: Worker; ready: Promise<void> } {
  const worker = new Worker(new URL(url, location.href), { type: 'module', name });
  const pending = new Set<(e: Error) => void>();
  inflight.set(worker, pending);
  worker.addEventListener('error', (e) => {
    e.preventDefault();
    failAll(worker, new Fatal(e.message || 'the speech engine crashed (out of memory?)'));
  });
  worker.addEventListener('message', (ev) => {
    if (ev.data?.type === 'fatal') failAll(worker, new Fatal(ev.data.message));
  });
  const ready = new Promise<void>((resolve, reject) => {
    let lastActivity = Date.now();
    let warming = false;
    const stall = setInterval(() => {
      if (Date.now() - lastActivity > (warming ? WARMUP_LIMIT_MS : LOAD_STALL_MS)) failAll(worker, new Fatal('the model took too long to start'));
    }, 2000);
    const finish = () => {
      clearInterval(stall);
      worker.removeEventListener('message', onMsg);
      pending.delete(fail);
    };
    const fail = (e: Error) => {
      finish();
      reject(e);
    };
    pending.add(fail);
    const onMsg = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') {
        lastActivity = Date.now();
        warming = m.stage === 'warmup';
        onProgress(m.progress, warming);
      } else if (m.type === 'loaded') {
        finish();
        resolve();
      } else if (m.type === 'error' && m.id === undefined) {
        fail(new Error(m.message));
      }
    };
    worker.addEventListener('message', onMsg);
  });
  worker.postMessage({ type: 'load', plan: p });
  return { worker, ready };
}

function keyOf(w: typeof wanted) {
  return `${w.quality}:${w.cap ?? ''}:${w.betterMt}:${w.device ?? ''}`;
}

async function ensureAsr(w: typeof wanted): Promise<void> {
  if (gpuFailed && !w.device) w = { ...w, device: 'cpu', quality: w.quality === 'best' ? 'auto' : w.quality, cap: w.quality === 'best' ? undefined : w.cap };
  const key = keyOf(w);
  if (asrReady && planKey === key) return asrReady;
  wanted = w;
  planKey = key;
  planPromise = choosePlan(w.quality, w.cap, w.betterMt, w.device);
  const p = await planPromise;
  if (planKey !== key) return asrReady ?? undefined; // superseded while choosing
  const prev = plan;
  plan = p;
  // Only reload what actually changed.
  if (prev && prev.mtModel !== p.mtModel) {
    kill(mtWorker);
    mtWorker = null;
    mtReady = null;
  }
  if (prev && asrReady && prev.asrModel === p.asrModel && JSON.stringify(prev.asrDtype) === JSON.stringify(p.asrDtype) && prev.device === p.device) return asrReady;
  kill(asrWorker);
  asrLoaded = false;
  const name = p.label.split(' · ')[0];
  broadcast({ type: 'status', stage: 'loading', message: `Loading ${name}…`, progress: 0, plan: p });
  const { worker, ready } = startWorker('asr.worker.js', 'asr', p, (x, warmup) =>
    broadcast({
      type: 'status',
      stage: 'loading',
      message: warmup
        ? `Starting ${name} on the ${p.device === 'webgpu' ? 'graphics card' : 'CPU'}…`
        : x < 1
          ? `Downloading speech model (first time only)… ${Math.round(x * 100)}%`
          : 'Preparing speech model…',
      progress: x,
      plan: p,
    }),
  );
  asrWorker = worker;
  const thisReady: Promise<void> = ready.then(
    () => {
      asrLoaded = true;
      broadcast({ type: 'status', stage: 'ready', message: 'Listening', plan: p });
    },
    (e) => {
      if (asrReady === thisReady) asrReady = null;
      if (e.message === SWITCHED) throw e;
      if (e instanceof Fatal) return recover(p, e);
      broadcast({ type: 'status', stage: 'error', message: `Speech model failed to load: ${e.message}`, plan: p });
      throw e;
    },
  );
  asrReady = thisReady;
  return asrReady;
}

/**
 * The speech model crashed, stalled or was hopelessly slow. Move off the graphics card first (old integrated
 * GPUs are often slower than the CPU and can hang on big models), then step down to Fast.
 */
let recovering: Promise<void> | null = null;
function recover(failed: EnginePlan, err: Error): Promise<void> {
  if (recovering) return recovering;
  if (plan !== failed) return asrReady ?? Promise.resolve();
  kill(asrWorker, new Fatal(err.message));
  asrWorker = null;
  asrReady = null;
  let next: typeof wanted;
  let message: string;
  if (failed.device === 'webgpu') {
    gpuFailed = true;
    // Best on the CPU is far too slow, so let Auto pick the CPU level.
    next = { ...wanted, quality: failed.level === 'best' ? 'auto' : wanted.quality, cap: undefined, device: 'cpu' };
    message = `Switched to the CPU: ${err.message} on the graphics card. Run "Check my computer" in settings to compare.`;
  } else if (failed.level !== 'fast') {
    next = { ...wanted, quality: 'fast', cap: undefined, device: 'cpu' };
    message = `Switched to Fast: ${err.message} with the bigger model on this computer.`;
  } else {
    broadcast({ type: 'status', stage: 'error', message: `The speech model stopped working: ${err.message}. Close other heavy tabs and press Start again.`, plan: failed });
    return Promise.reject(err);
  }
  console.warn('[tarjama] recovering:', err.message, '→', next);
  recovering = (async () => {
    const p = await choosePlan(next.quality, next.cap, next.betterMt, next.device);
    broadcast({ type: 'fallback', device: 'cpu', level: p.level, message });
    planKey = null;
    await ensureAsr(next);
  })().finally(() => {
    recovering = null;
  });
  return recovering;
}

async function ensureMt() {
  if (mtReady) return mtReady;
  const p = plan ?? (await (planPromise ??= choosePlan(wanted.quality, wanted.cap, wanted.betterMt, wanted.device)));
  if (mtReady) return mtReady;
  broadcast({ type: 'status', stage: 'loading', message: 'Downloading translation model (first time only)…', progress: 0, plan: p });
  const { worker, ready } = startWorker('mt.worker.js', 'mt', p, (x) =>
    broadcast({ type: 'status', stage: 'loading', message: x < 1 ? `Downloading translation model… ${Math.round(x * 100)}%` : 'Preparing translator…', progress: x, plan: p }),
  );
  mtWorker = worker;
  mtReady = ready.then(
    () => {
      // Only say "Listening" if speech recognition is ready too; otherwise its own progress carries on.
      if (asrLoaded) broadcast({ type: 'status', stage: 'ready', message: 'Listening', plan: plan ?? p });
    },
    (e) => {
      mtReady = null;
      broadcast({ type: 'status', stage: 'error', message: `Translator failed to load: ${e.message}`, plan: p });
      throw e;
    },
  );
  return mtReady;
}

function runOnce(worker: Worker, payload: any, transfer: Transferable[] = [], limitMs = 0): Promise<{ text: string; ms: number }> {
  return new Promise((resolve, reject) => {
    const set = inflight.get(worker) ?? new Set();
    inflight.set(worker, set);
    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMsg);
      set.delete(fail);
    };
    const fail = (e: Error) => {
      done();
      reject(e);
    };
    const onMsg = (ev: MessageEvent) => {
      if (ev.data.id !== payload.id) return;
      done();
      if (ev.data.type === 'result') resolve({ text: ev.data.text, ms: ev.data.ms });
      else reject(new Error(ev.data.message));
    };
    if (limitMs) timer = self.setTimeout(() => fail(new Fatal(`it took over ${Math.round(limitMs / 1000)} s for a few seconds of speech`)), limitMs);
    set.add(fail);
    worker.addEventListener('message', onMsg);
    worker.postMessage(payload, transfer);
  });
}

async function pumpAsr() {
  if (asrBusy) return;
  asrBusy = true;
  try {
    while (asrQueue.length) {
      while (asrQueue.length > MAX_ASR_BACKLOG) asrQueue.shift(); // stay live: drop stale audio
      const item = asrQueue.shift()!;
      const used = plan;
      try {
        const ready = asrReady ?? recovering;
        if (!ready) continue; // the model failed to load; the tab already shows why
        await ready;
        // copy: the buffer is transferred to the worker, and we may need to retry after a model switch
        const audio = item.audio.slice();
        const r = await runOnce(asrWorker!, { type: 'run', id: item.job.gid, audio }, [audio.buffer], RUN_LIMIT_MS);
        safePost(item.job.port, { type: 'asr', id: item.job.id, text: r.text, ms: r.ms });
        if (item.needMt && r.text) {
          mtQueue.push({ job: item.job, text: r.text, srcLang: item.srcLang });
          void pumpMt();
        }
      } catch (e: any) {
        if (e.message === SWITCHED) asrQueue.unshift(item);
        else if (e instanceof Fatal && used) {
          // The audio we were working on is stale by now: drop it and recover.
          await recover(used, e).catch(() => {});
        } else safePost(item.job.port, { type: 'status', stage: 'error', message: `Transcription error: ${e.message}` });
      }
    }
  } finally {
    asrBusy = false;
  }
}

async function pumpMt() {
  if (mtBusy) return;
  mtBusy = true;
  try {
    while (mtQueue.length) {
      const item = mtQueue.shift()!;
      try {
        await ensureMt();
        const r = await runOnce(mtWorker!, { type: 'run', id: item.job.gid, text: item.text, srcLang: item.srcLang });
        safePost(item.job.port, { type: 'mt', id: item.job.id, text: r.text, ms: r.ms });
      } catch (e: any) {
        if (e.message === SWITCHED) mtQueue.unshift(item);
        else safePost(item.job.port, { type: 'status', stage: 'error', message: `Translation error: ${e.message}` });
      }
    }
  } finally {
    mtBusy = false;
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'tarjama-engine') return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  port.onMessage.addListener(async (msg: ToEngine) => {
    if (msg.type === 'init') {
      const w = { quality: msg.quality, cap: msg.cap, betterMt: msg.betterMt, device: msg.device };
      if (msg.mtOnly) {
        // Instant mode with no Chrome translator: only the bundled translator is needed, not Whisper.
        if (!plan) wanted = w;
        ensureMt().catch(() => {});
        return;
      }
      // Same request as what's loading (or loaded): tell this tab where things stand right away, instead of
      // leaving it on "Starting…" until the next progress update.
      if (lastStatus && planKey === keyOf(w) && (asrReady || recovering)) safePost(port, lastStatus);
      ensureAsr(w).catch(() => {});
      if (msg.needMt) ensureMt().catch(() => {});
    } else if (msg.type === 'chunk') {
      const srcLang = DIALECTS.find((d) => d.id === msg.dialect)?.nllb ?? 'arb_Arab';
      asrQueue.push({ job: { gid: ++gid, port, id: msg.id }, audio: decodePcm16(msg.pcm16), srcLang, needMt: msg.needMt });
      if (asrQueue.length > 1) safePost(port, { type: 'busy', queued: asrQueue.length });
      void pumpAsr();
    } else if (msg.type === 'translate') {
      const srcLang = DIALECTS.find((d) => d.id === msg.dialect)?.nllb ?? 'arb_Arab';
      mtQueue.push({ job: { gid: ++gid, port, id: msg.id }, text: msg.text, srcLang });
      void pumpMt();
    }
  });
});

// Let the service worker know we're alive (it waits for this before telling the tab to connect).
chrome.runtime.sendMessage({ type: 'offscreen-ready' }).catch(() => {});
