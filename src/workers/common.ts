// Shared transformers.js setup for workers running inside the extension.
import { env } from '@huggingface/transformers';

export function configureTransformers() {
  env.allowLocalModels = false;
  env.useBrowserCache = true; // models are cached after the first download
  const onnx = env.backends.onnx as any;
  // ONNX Runtime's WASM files are bundled with the extension (MV3 forbids loading code from a CDN).
  onnx.wasm.wasmPaths = new URL('/ort/', self.location.href).href;
  // Leave a core for the page on big CPUs; on 2-4 thread laptops every core counts.
  const hc = navigator.hardwareConcurrency || 4;
  onnx.wasm.numThreads = (self as any).crossOriginIsolated ? Math.min(8, Math.max(1, hc > 4 ? hc - 1 : hc)) : 1;
}

/**
 * If the graphics card is lost (driver reset, GPU process crash, out of memory), ONNX Runtime never settles its
 * pending work, so the worker would hang forever. Report it as a fatal error instead.
 */
export async function watchGpu() {
  try {
    // Available once the first WebGPU session exists. If it isn't, the engine's watchdog timers still catch a hang.
    const device: GPUDevice | undefined = await (env.backends.onnx as any).webgpu?.device;
    device?.lost.then((info) => {
      if (info.reason === 'destroyed') return;
      (self as any).postMessage({ type: 'fatal', message: `the graphics card stopped responding${info.message ? ` (${info.message})` : ''}` });
    });
    if (!device) console.warn('[tarjama] could not watch the WebGPU device');
  } catch (e) {
    console.warn('[tarjama] could not watch the WebGPU device', e);
  }
}

/** Aggregates per-file download progress into one 0..1 number. */
export function progressTracker(post: (p: number, file: string) => void) {
  const files = new Map<string, { loaded: number; total: number }>();
  let last = 0;
  let lastAt = 0;
  return (e: any) => {
    if (e.status === 'progress' && e.total) {
      files.set(e.file, { loaded: e.loaded, total: e.total });
      let l = 0;
      let t = 0;
      for (const f of files.values()) {
        l += f.loaded;
        t += f.total;
      }
      const p = t ? l / t : 0;
      // also every couple of seconds on slow connections, so the engine knows the download isn't stuck
      if (p - last > 0.01 || p >= 1 || performance.now() - lastAt > 2000) {
        last = p;
        lastAt = performance.now();
        post(p, e.file);
      }
    }
  };
}
