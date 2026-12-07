// Shared transformers.js setup for workers running inside the extension.
import { env } from '@huggingface/transformers';

export function configureTransformers() {
  env.allowLocalModels = false;
  env.useBrowserCache = true; // models are cached after the first download
  const onnx = env.backends.onnx as any;
  // ONNX Runtime's WASM files are bundled with the extension (MV3 forbids loading code from a CDN).
  onnx.wasm.wasmPaths = new URL('/ort/', self.location.href).href;
  onnx.wasm.numThreads = (self as any).crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)) : 1;
}

/** Aggregates per-file download progress into one 0..1 number. */
export function progressTracker(post: (p: number, file: string) => void) {
  const files = new Map<string, { loaded: number; total: number }>();
  let last = 0;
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
      if (p - last > 0.01 || p >= 1) {
        last = p;
        post(p, e.file);
      }
    }
  };
}
