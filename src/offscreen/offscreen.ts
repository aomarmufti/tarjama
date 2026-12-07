// Offscreen document: owns the AI workers and serves transcription/translation to tabs over ports.
import { decodePcm16 } from '../shared/audio';
import { choosePlan } from '../shared/plan';
import { DIALECTS, type EnginePlan, type FromEngine, type Quality, type ToEngine } from '../shared/types';

type Job = { gid: number; port: chrome.runtime.Port; id: number };

let plan: EnginePlan | null = null;
let planQuality: Quality | null = null;
let planPromise: Promise<EnginePlan> | null = null;
let asrWorker: Worker | null = null;
let asrReady: Promise<void> | null = null;
let mtWorker: Worker | null = null;
let mtReady: Promise<void> | null = null;
const ports = new Set<chrome.runtime.Port>();
let gid = 0;

// Queues keep work strictly in order; when we fall behind live playback we drop the oldest audio.
const MAX_ASR_BACKLOG = 3;
const asrQueue: { job: Job; audio: Float32Array; srcLang: string; needMt: boolean }[] = [];
let asrBusy = false;
const mtQueue: { job: Job; text: string; srcLang: string }[] = [];
let mtBusy = false;

function broadcast(msg: FromEngine) {
  for (const p of ports) safePost(p, msg);
}
function safePost(p: chrome.runtime.Port, msg: FromEngine) {
  try {
    p.postMessage(msg);
  } catch {
    ports.delete(p);
  }
}

function startWorker(url: string, name: string, p: EnginePlan, onProgress: (x: number) => void): { worker: Worker; ready: Promise<void> } {
  const worker = new Worker(new URL(url, location.href), { type: 'module', name });
  const ready = new Promise<void>((resolve, reject) => {
    const onMsg = (ev: MessageEvent) => {
      const m = ev.data;
      if (m.type === 'progress') onProgress(m.progress);
      else if (m.type === 'loaded') {
        worker.removeEventListener('message', onMsg);
        resolve();
      } else if (m.type === 'error' && m.id === undefined) {
        worker.removeEventListener('message', onMsg);
        reject(new Error(m.message));
      }
    };
    worker.addEventListener('message', onMsg);
  });
  worker.postMessage({ type: 'load', plan: p });
  return { worker, ready };
}

// Work in flight on each worker, so switching models can hand it back to the queue instead of hanging.
const inflight = new Map<Worker, Set<(e: Error) => void>>();
const SWITCHED = 'model-switched';
function kill(w: Worker | null) {
  if (!w) return;
  w.terminate();
  for (const rej of inflight.get(w) ?? []) rej(new Error(SWITCHED));
  inflight.delete(w);
}

async function ensureAsr(quality: Quality, cap?: Exclude<Quality, 'auto'>, betterMt = false) {
  const key = `${quality}:${cap ?? ''}:${betterMt}` as Quality;
  if (asrReady && planQuality === key) return asrReady;
  planQuality = key;
  planPromise = choosePlan(quality, cap, betterMt);
  const p = await planPromise;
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
  broadcast({ type: 'status', stage: 'loading', message: `Downloading ${p.label.split(' · ')[0]} (first time only)…`, progress: 0, plan: p });
  const { worker, ready } = startWorker('asr.worker.js', 'asr', p, (x) =>
    broadcast({ type: 'status', stage: 'loading', message: x < 1 ? `Downloading speech model… ${Math.round(x * 100)}%` : 'Preparing speech model…', progress: x, plan: p }),
  );
  asrWorker = worker;
  asrReady = ready.then(
    () => broadcast({ type: 'status', stage: 'ready', message: 'Listening', plan: p }),
    (e) => {
      asrReady = null;
      broadcast({ type: 'status', stage: 'error', message: `Speech model failed to load: ${e.message}`, plan: p });
      throw e;
    },
  );
  return asrReady;
}

async function ensureMt() {
  if (mtReady) return mtReady;
  const p = plan ?? (await planPromise!);
  if (mtReady) return mtReady;
  broadcast({ type: 'status', stage: 'loading', message: 'Downloading translation model (first time only)…', progress: 0, plan: p });
  const { worker, ready } = startWorker('mt.worker.js', 'mt', p, (x) =>
    broadcast({ type: 'status', stage: 'loading', message: x < 1 ? `Downloading translation model… ${Math.round(x * 100)}%` : 'Preparing translator…', progress: x, plan: p }),
  );
  mtWorker = worker;
  mtReady = ready.then(
    () => broadcast({ type: 'status', stage: 'ready', message: 'Listening', plan: p }),
    (e) => {
      mtReady = null;
      broadcast({ type: 'status', stage: 'error', message: `Translator failed to load: ${e.message}`, plan: p });
      throw e;
    },
  );
  return mtReady;
}

function runOnce(worker: Worker, payload: any, transfer: Transferable[] = []): Promise<{ text: string; ms: number }> {
  return new Promise((resolve, reject) => {
    const set = inflight.get(worker) ?? new Set();
    inflight.set(worker, set);
    const done = () => {
      worker.removeEventListener('message', onMsg);
      set.delete(reject);
    };
    const onMsg = (ev: MessageEvent) => {
      if (ev.data.id !== payload.id) return;
      done();
      if (ev.data.type === 'result') resolve({ text: ev.data.text, ms: ev.data.ms });
      else reject(new Error(ev.data.message));
    };
    set.add(reject);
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
      try {
        await asrReady;
        // copy: the buffer is transferred to the worker, and we may need to retry after a model switch
        const audio = item.audio.slice();
        const r = await runOnce(asrWorker!, { type: 'run', id: item.job.gid, audio }, [audio.buffer]);
        safePost(item.job.port, { type: 'asr', id: item.job.id, text: r.text, ms: r.ms });
        if (item.needMt && r.text) {
          mtQueue.push({ job: item.job, text: r.text, srcLang: item.srcLang });
          void pumpMt();
        }
      } catch (e: any) {
        if (e.message === SWITCHED) asrQueue.unshift(item);
        else safePost(item.job.port, { type: 'status', stage: 'error', message: `Transcription error: ${e.message}` });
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
      if (plan && asrReady && planQuality === `${msg.quality}:${msg.cap ?? ''}:${msg.betterMt}`) {
        // Already loaded: tell this tab immediately.
        asrReady.then(() => safePost(port, { type: 'status', stage: 'ready', message: 'Listening', plan: plan! })).catch(() => {});
      }
      ensureAsr(msg.quality, msg.cap, msg.betterMt).catch(() => {});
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
