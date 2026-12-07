// Picks models + device for this computer and the chosen quality.
import type { EnginePlan, Quality } from './types';

const LEVELS = ['fast', 'balanced', 'best'] as const;

export async function choosePlan(quality: Quality, cap?: Exclude<Quality, 'auto'>, betterMt = false): Promise<EnginePlan> {
  const mtModel = betterMt ? 'Xenova/nllb-200-distilled-600M' : 'Xenova/opus-mt-ar-en';
  let webgpu = false;
  let f16 = false;
  try {
    const adapter = await (navigator as any).gpu?.requestAdapter();
    if (adapter) {
      webgpu = true;
      f16 = adapter.features.has('shader-f16');
    }
  } catch {
    /* no WebGPU */
  }
  const threads = (self as any).crossOriginIsolated ? 'multi-thread' : 'single-thread';
  console.info('[tarjama] webgpu', webgpu, 'f16', f16, threads);
  let q: Exclude<Quality, 'auto'> = quality === 'auto' ? (webgpu ? 'best' : 'balanced') : quality;
  if (quality === 'auto' && cap && LEVELS.indexOf(cap) < LEVELS.indexOf(q)) q = cap;
  const device = webgpu ? 'webgpu' : 'wasm';
  if (q === 'best') {
    return {
      level: 'best',
      device,
      asrModel: 'onnx-community/whisper-large-v3-turbo',
      asrDtype: webgpu ? { encoder_model: f16 ? 'fp16' : 'q4', decoder_model_merged: 'q4' } : { encoder_model: 'q4', decoder_model_merged: 'q4' },
      mtModel,
      mtDevice: 'wasm',
      label: `Whisper turbo · ${webgpu ? 'GPU' : `CPU ${threads}`}`,
    };
  }
  if (q === 'balanced') {
    return {
      level: 'balanced',
      device,
      asrModel: 'onnx-community/whisper-small',
      asrDtype: webgpu ? { encoder_model: f16 ? 'fp16' : 'fp32', decoder_model_merged: 'q4' } : 'q8',
      mtModel,
      mtDevice: 'wasm',
      label: `Whisper small · ${webgpu ? 'GPU' : `CPU ${threads}`}`,
    };
  }
  return {
    level: 'fast',
    device,
    asrModel: 'onnx-community/whisper-base',
    asrDtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    mtModel,
    mtDevice: 'wasm',
    label: `Whisper base · ${webgpu ? 'GPU' : `CPU ${threads}`}`,
  };
}
