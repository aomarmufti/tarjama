// Picks models + device for this computer and the chosen quality.
import type { DevicePref, EnginePlan, Quality } from './types';

const LEVELS = ['fast', 'balanced', 'best'] as const;
type Level = (typeof LEVELS)[number];

export interface GpuInfo {
  available: boolean;
  f16: boolean;
  /** Old integrated or software GPU: WebGPU works but is often slower than the CPU and can stall on big models. */
  weak: boolean;
  /** Integrated GPU (shares memory with the CPU): fine for small models, not for Whisper turbo. */
  integrated: boolean;
  name: string;
}

let gpuCache: Promise<GpuInfo> | null = null;

export function probeGpu(): Promise<GpuInfo> {
  gpuCache ??= (async () => {
    const none: GpuInfo = { available: false, f16: false, weak: false, integrated: false, name: '' };
    try {
      const adapter = await Promise.race([
        (navigator as any).gpu?.requestAdapter(),
        new Promise((r) => setTimeout(() => r(null), 5000)), // some broken GPU drivers never answer
      ]);
      if (!adapter) return none;
      const info = adapter.info || {};
      const vendor = String(info.vendor || '').toLowerCase();
      const arch = String(info.architecture || '').toLowerCase();
      const desc = `${vendor} ${arch} ${info.device || ''} ${info.description || ''}`.toLowerCase();
      const software = !!(info.isFallbackAdapter || adapter.isFallbackAdapter) || /swiftshader|llvmpipe|software|microsoft basic/.test(desc);
      // Intel gen-9 to gen-11 (2015-2020 laptops: HD/UHD/Iris Plus) are slow and often stall under heavy compute.
      const oldIntel = vendor === 'intel' && /^gen-([0-9]|1[01])$/.test(arch);
      // Intel Arc discrete cards report xe-hpg / alchemist / battlemage; everything else from Intel is integrated.
      const intelIntegrated = vendor === 'intel' && !/hpg|alchemist|battlemage|xe2-hpg/.test(arch);
      return {
        available: true,
        f16: adapter.features.has('shader-f16'),
        weak: software || oldIntel,
        integrated: software || intelIntegrated,
        name: [info.vendor, info.architecture].filter(Boolean).join(' ') || 'unknown',
      };
    } catch {
      return none;
    }
  })();
  return gpuCache;
}

/** The level Auto starts at on this computer. */
export function autoLevel(gpu: GpuInfo, device: 'webgpu' | 'wasm'): Level {
  if (device === 'webgpu') return gpu.integrated ? 'balanced' : 'best';
  // CPU only: Balanced is borderline even on 4 fast cores, so it needs a big CPU.
  return (navigator.hardwareConcurrency || 4) >= 8 ? 'balanced' : 'fast';
}

export async function choosePlan(quality: Quality, cap?: Level, betterMt = false, devicePref?: DevicePref): Promise<EnginePlan> {
  const mtModel = betterMt ? 'Xenova/nllb-200-distilled-600M' : 'Xenova/opus-mt-ar-en';
  const gpu = await probeGpu();
  const threads = (self as any).crossOriginIsolated ? 'multi-thread' : 'single-thread';
  // Device: what the user (or the speed test) chose, else the GPU unless it's a weak one. Best on the CPU is
  // hopeless (0.2x), so an explicit Best still tries a weak GPU.
  let device: 'webgpu' | 'wasm';
  if (!gpu.available || devicePref === 'cpu') device = 'wasm';
  else if (devicePref === 'gpu') device = 'webgpu';
  else device = gpu.weak && quality !== 'best' ? 'wasm' : 'webgpu';
  const webgpu = device === 'webgpu';
  const f16 = webgpu && gpu.f16;
  console.info('[tarjama] gpu', gpu, 'device', device, threads);

  let q: Level = quality === 'auto' ? autoLevel(gpu, device) : quality;
  if (quality === 'auto' && cap && LEVELS.indexOf(cap) < LEVELS.indexOf(q)) q = cap;
  const where = webgpu ? 'GPU' : `CPU ${threads}`;
  if (q === 'best') {
    return {
      level: 'best',
      device,
      asrModel: 'onnx-community/whisper-large-v3-turbo',
      asrDtype: webgpu ? { encoder_model: f16 ? 'fp16' : 'q4', decoder_model_merged: 'q4' } : { encoder_model: 'q4', decoder_model_merged: 'q4' },
      mtModel,
      mtDevice: 'wasm',
      label: `Whisper turbo · ${where}`,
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
      label: `Whisper small · ${where}`,
    };
  }
  return {
    level: 'fast',
    device,
    asrModel: 'onnx-community/whisper-base',
    asrDtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    mtModel,
    mtDevice: 'wasm',
    label: `Whisper base · ${where}`,
  };
}
