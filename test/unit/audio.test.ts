import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePcm16, encodePcm16, resampleTo16k, VadChunker, type Chunk } from '../../src/shared/audio';

const tone = (secs: number, amp = 0.3, rate = 16000) => {
  const a = new Float32Array(Math.round(secs * rate));
  for (let i = 0; i < a.length; i++) a[i] = amp * Math.sin((2 * Math.PI * 220 * i) / rate);
  return a;
};
const silence = (secs: number, rate = 16000) => new Float32Array(Math.round(secs * rate));
const opts = { minSeconds: 2.5, maxSeconds: 7, pauseSeconds: 0.35, silenceRms: 0.012 };

test('resamples 48k to 16k', () => {
  assert.equal(resampleTo16k(new Float32Array(48000), 48000).length, 16000);
  assert.equal(resampleTo16k(new Float32Array(44100), 44100).length, 16000);
});

test('pcm16 base64 round-trip', () => {
  const a = tone(0.1);
  const b = decodePcm16(encodePcm16(a));
  assert.equal(b.length, a.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-3);
});

test('cuts at a natural pause after the minimum length', () => {
  const chunks: Chunk[] = [];
  const c = new VadChunker(opts, (x) => chunks.push(x));
  // feed in 85ms pieces like the ScriptProcessor does
  const feed = (a: Float32Array, t: number) => { for (let i = 0; i < a.length; i += 1365) c.push(a.subarray(i, i + 1365), t + i / 16000); };
  feed(tone(3), 10);
  assert.equal(chunks.length, 0);
  feed(silence(0.5), 13);
  assert.equal(chunks.length, 1);
  assert.ok(Math.abs(chunks[0].t0 - 10) < 0.01);
  assert.ok(chunks[0].t1 > 12.9 && chunks[0].t1 < 13.6);
});

test('forces a cut at maxSeconds in continuous speech', () => {
  const chunks: Chunk[] = [];
  const c = new VadChunker(opts, (x) => chunks.push(x));
  const a = tone(15);
  for (let i = 0; i < a.length; i += 1365) c.push(a.subarray(i, i + 1365), i / 16000);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].samples.length / 16000 <= 7.1);
});

test('drops chunks that are only silence (prevents Whisper hallucinations)', () => {
  const chunks: Chunk[] = [];
  const c = new VadChunker(opts, (x) => chunks.push(x));
  const s = silence(8);
  for (let i = 0; i < s.length; i += 1365) c.push(s.subarray(i, i + 1365), i / 16000);
  c.flush();
  assert.equal(chunks.length, 0);
});
