// Speech recognition worker: Whisper via transformers.js (WebGPU when available, otherwise WASM).
import { pipeline } from '@huggingface/transformers';
import { configureTransformers, progressTracker, watchGpu } from './common';
import { cleanTranscript } from '../shared/text';
import type { EnginePlan } from '../shared/types';

configureTransformers();

let asr: any = null;

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') {
      const plan: EnginePlan = msg.plan;
      const onProgress = progressTracker((p, file) => (self as any).postMessage({ type: 'progress', progress: p, file }));
      asr = await pipeline('automatic-speech-recognition', plan.asrModel, {
        device: plan.device,
        dtype: plan.asrDtype as any,
        progress_callback: onProgress,
      });
      if (plan.device === 'webgpu') await watchGpu();
      (self as any).postMessage({ type: 'progress', progress: 1, file: '', stage: 'warmup' });
      // Warm up so the first real chunk isn't slow (compiles WebGPU shaders).
      await asr(new Float32Array(16000), { language: 'arabic', task: 'transcribe', max_new_tokens: 4 });
      (self as any).postMessage({ type: 'loaded' });
    } else if (msg.type === 'run') {
      const audio: Float32Array = msg.audio;
      const seconds = audio.length / 16000;
      const t = performance.now();
      const out = await asr(audio, {
        language: 'arabic',
        task: 'transcribe',
        max_new_tokens: Math.min(180, Math.ceil(seconds * 9) + 16),
      });
      const text = cleanTranscript(String(out.text ?? ''), seconds);
      (self as any).postMessage({ type: 'result', id: msg.id, text, ms: performance.now() - t });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: 'error', id: msg.id, message: String(err?.message || err) });
  }
};
