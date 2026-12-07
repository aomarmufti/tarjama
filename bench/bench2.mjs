// Live-style benchmark: split clips into ~6s chunks, transcribe each (Arabic), translate with a separate MT model.
// Usage: node bench2.mjs <whisperModel> <dtypeJSON> <mtModel|none> <audioDir> <files>
import { pipeline } from '@huggingface/transformers';
import fs from 'node:fs';
import path from 'node:path';
const [model, dtype, mt, dir, filesArg] = process.argv.slice(2);
const refs = JSON.parse(fs.readFileSync(path.join(dir, 'refs.json'), 'utf8'));
function readWav(file) {
  const b = fs.readFileSync(file); const sr = b.readUInt32LE(24); let off = 12;
  while (b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4);
  const n = b.readUInt32LE(off + 4) / 2, start = off + 8, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(start + i * 2) / 32768;
  if (sr === 16000) return out;
  const ratio = sr / 16000, m = Math.floor(n / ratio), r = new Float32Array(m);
  for (let i = 0; i < m; i++) r[i] = out[Math.floor(i * ratio)]; return r;
}
let t0 = performance.now();
const asr = await pipeline('automatic-speech-recognition', `onnx-community/${model}`, { dtype: JSON.parse(dtype), device: 'cpu' });
console.log(`# ASR ${model} ${dtype} loaded ${((performance.now() - t0) / 1000).toFixed(1)}s`);
let tr = null;
if (mt !== 'none') { t0 = performance.now(); tr = await pipeline('translation', mt, { dtype: 'q8', device: 'cpu' }); console.log(`# MT ${mt} loaded ${((performance.now() - t0) / 1000).toFixed(1)}s`); }
const asrTimes = [], mtTimes = [];
for (const f of filesArg.split(',')) {
  const audio = readWav(path.join(dir, f)); const CH = 16000 * 6;
  console.log(`\n=== ${f} (${(audio.length / 16000).toFixed(1)}s)\nREF: ${refs[f]}`);
  for (let s = 0; s < audio.length; s += CH) {
    const chunk = audio.subarray(s, Math.min(audio.length, s + CH)); if (chunk.length < 16000) continue;
    let t = performance.now();
    const out = await asr(chunk, { language: 'arabic', task: 'transcribe', max_new_tokens: 96, no_repeat_ngram_size: 0 });
    const ta = (performance.now() - t) / 1000; asrTimes.push(ta);
    const ar = out.text.trim(); let en = '', tm = 0;
    if (tr && ar) {
      t = performance.now();
      const opts = mt.includes('nllb') ? { src_lang: 'arz_Arab', tgt_lang: 'eng_Latn' } : {};
      en = (await tr(ar, { ...opts, max_new_tokens: 128 }))[0].translation_text; tm = (performance.now() - t) / 1000; mtTimes.push(tm);
    }
    console.log(`  [${(s / 16000).toFixed(0)}s] asr ${ta.toFixed(2)}s mt ${tm.toFixed(2)}s\n    AR: ${ar}\n    EN: ${en}`);
  }
}
const avg = (a) => (a.reduce((x, y) => x + y, 0) / (a.length || 1)).toFixed(2);
console.log(`\n# SUMMARY ${model}: avg ASR per 6s chunk ${avg(asrTimes)}s (max ${Math.max(...asrTimes).toFixed(2)}s); avg MT ${avg(mtTimes)}s`);
