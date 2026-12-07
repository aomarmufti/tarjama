// Benchmark Whisper models on Arabic clips (Node, CPU). Usage: node bench.mjs <model> <dtype> <audioDir>
import { pipeline } from '@huggingface/transformers';
import fs from 'node:fs';
import path from 'node:path';

const [model, dtype, dir] = process.argv.slice(2);
const refs = JSON.parse(fs.readFileSync(path.join(dir, 'refs.json'), 'utf8'));

function readWav(file) {
  const b = fs.readFileSync(file);
  const sr = b.readUInt32LE(24);
  let off = 12;
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4);
  const n = b.readUInt32LE(off + 4) / 2, start = off + 8;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(start + i * 2) / 32768;
  if (sr === 16000) return out;
  const ratio = sr / 16000, m = Math.floor(n / ratio), r = new Float32Array(m);
  for (let i = 0; i < m; i++) r[i] = out[Math.floor(i * ratio)];
  return r;
}

const t0 = performance.now();
const asr = await pipeline('automatic-speech-recognition', `onnx-community/${model}`, { dtype: JSON.parse(dtype), device: 'cpu' });
console.log(`# ${model} loaded in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

const files = process.argv[5] ? process.argv[5].split(',') : Object.keys(refs);
for (const f of files) {
  const audio = readWav(path.join(dir, f));
  const dur = audio.length / 16000;
  for (const task of ['transcribe', 'translate']) {
    const t = performance.now();
    const out = await asr(audio, { language: 'arabic', task, chunk_length_s: 30, stride_length_s: 0 });
    const s = (performance.now() - t) / 1000;
    console.log(`\n[${f} ${dur.toFixed(1)}s audio | ${task} took ${s.toFixed(2)}s]\n  OUT: ${out.text.trim()}`);
  }
  console.log(`  REF: ${refs[f]}`);
}
