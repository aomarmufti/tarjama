// Builds the extension into dist/: bundles TS with esbuild and copies static files + ONNX Runtime WASM.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const out = 'dist';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'ort'), { recursive: true });

const common = { bundle: true, target: 'chrome120', minify: !process.argv.includes('--dev'), sourcemap: false, logLevel: 'info', legalComments: 'none' };
await esbuild.build({ ...common, entryPoints: { content: 'src/content/index.ts' }, outdir: out, format: 'iife' });
await esbuild.build({
  ...common,
  entryPoints: {
    background: 'src/background.ts',
    offscreen: 'src/offscreen/offscreen.ts',
    'asr.worker': 'src/workers/asr.worker.ts',
    'mt.worker': 'src/workers/mt.worker.ts',
    check: 'src/check.ts',
  },
  outdir: out,
  format: 'esm',
  platform: 'browser',
  // onnxruntime-web loads its .wasm/.mjs at runtime from env.backends.onnx.wasm.wasmPaths (we copy them below)
  external: ['*.wasm'],
});

fs.cpSync('static', out, { recursive: true });
const ortDir = path.dirname(new URL(import.meta.resolve('onnxruntime-web')).pathname).replace(/\/dist.*$/, '/dist');
for (const f of fs.readdirSync(ortDir)) {
  if (/^ort-wasm-simd-threaded\.(jsep|asyncify)?\.?(mjs|wasm)$/.test(f)) fs.copyFileSync(path.join(ortDir, f), path.join(out, 'ort', f));
}
console.log('ort files:', fs.readdirSync(path.join(out, 'ort')).join(', '));
