// Translation worker (fallback when Chrome's built-in Translator isn't available):
// NLLB-200 (dialect-aware) or the small opus-mt-ar-en model.
import { pipeline } from '@huggingface/transformers';
import { configureTransformers, progressTracker } from './common';
import { cleanTranslation } from '../shared/text';
import type { EnginePlan } from '../shared/types';

configureTransformers();

let mt: any = null;
let isNllb = false;

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data;
  try {
    if (msg.type === 'load') {
      const plan: EnginePlan = msg.plan;
      isNllb = plan.mtModel.includes('nllb');
      const onProgress = progressTracker((p, file) => (self as any).postMessage({ type: 'progress', progress: p, file }));
      mt = await pipeline('translation', plan.mtModel, { device: plan.mtDevice, dtype: 'q8' as any, progress_callback: onProgress });
      (self as any).postMessage({ type: 'loaded' });
    } else if (msg.type === 'run') {
      const t = performance.now();
      const opts: any = { max_new_tokens: 160 };
      if (isNllb) Object.assign(opts, { src_lang: msg.srcLang || 'arb_Arab', tgt_lang: 'eng_Latn' });
      const out = await mt(msg.text, opts);
      const text = cleanTranslation(String(out?.[0]?.translation_text ?? ''));
      (self as any).postMessage({ type: 'result', id: msg.id, text, ms: performance.now() - t });
    }
  } catch (err: any) {
    (self as any).postMessage({ type: 'error', id: msg.id, message: String(err?.message || err) });
  }
};
