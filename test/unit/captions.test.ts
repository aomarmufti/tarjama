import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaptionQueue, readingMs, type CaptionTiming } from '../../src/shared/captions';

const T: CaptionTiming = { baseMs: 700, perCharMs: 50, minReadMs: 1600, maxReadMs: 5000, enWaitMs: 2500, maxWaitMs: 3500, hurryReadMs: 900, leftoverWords: 2 };
const w = (t: string) => t.split(' ');
const at = (n: number, t: number) => Array.from({ length: n }, () => t);

test('words appear on the card as they come; Arabic and English on screen are the same phrase', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('من رأى'), at(2, 0));
  let c = q.current(100)!;
  assert.deepEqual(c.ar, ['من', 'رأى']);
  assert.equal(c.en, null);
  q.addWords(w('منكم منكرا'), at(2, 300));
  const first = q.finish([], [], 600)!;
  assert.equal(q.current(700), first);
  q.setEn(first, 'Whoever of you sees an evil', 800);
  // The next phrase starts while the first is being read: it waits, the first stays up with its own English.
  q.addWords(w('فليغيره بيده'), at(2, 900));
  c = q.current(1000)!;
  assert.equal(c, first);
  assert.equal(c.en, 'Whoever of you sees an evil');
  // Once read (700 + 50/char, at least 1.6 s, after the English went up), the next phrase replaces it.
  const read = readingMs('Whoever of you sees an evil', T);
  assert.equal(q.current(800 + read - 10), first);
  const second = q.current(800 + read)!;
  assert.deepEqual(second.ar, ['فليغيره', 'بيده']);
  assert.equal(second.en, null);
});

test('a phrase never waits too long: the caption on screen is cut short when the next has waited maxWaitMs', () => {
  const q = new CaptionQueue({ ...T, maxReadMs: 20_000, perCharMs: 500 });
  q.addWords(w('أ ب ت'), at(3, 0));
  const a = q.finish([], [], 500)!;
  q.current(500);
  q.setEn(a, 'a long english sentence that takes a while to read', 600);
  q.addWords(w('ث ج'), at(2, 1000));
  assert.equal(q.current(4000), a); // still reading
  assert.deepEqual(q.current(4500)!.ar, ['ث', 'ج']); // next phrase heard 3.5 s ago: move on
});

test('a finished phrase whose English never comes is left after enWaitMs if another is waiting', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('أ ب ت'), at(3, 0));
  q.finish([], [], 100);
  q.current(100);
  q.addWords(w('ث'), at(1, 200));
  assert.deepEqual(q.current(2000)!.ar, ['أ', 'ب', 'ت']);
  assert.deepEqual(q.current(2600)!.ar, ['ث']);
});

test('a leftover word or two at a pause joins the phrase before it while that is still up', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('الحمد لله رب'), at(3, 0));
  const a = q.finish([], [], 500)!;
  q.current(500);
  q.setEn(a, 'Praise be to God, Lord', 600);
  const got = q.finish(w('العالمين'), at(1, 900), 1000);
  assert.equal(got, a); // translate the joined phrase again
  assert.deepEqual(a.ar, w('الحمد لله رب العالمين'));
  assert.equal(q.cards.length, 1);
  q.setEn(a, 'Praise be to God, Lord of the worlds', 1100);
  assert.equal(q.current(1200)!.en, 'Praise be to God, Lord of the worlds');
});

test('a leftover is its own caption once the phrase before has gone', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('الحمد لله رب'), at(3, 0));
  const a = q.finish([], [], 500)!;
  q.current(500);
  q.setEn(a, 'Praise be to God', 600);
  assert.equal(q.current(20_000), null); // read and faded out
  const b = q.finish(w('العالمين'), at(1, 20_100), 20_200);
  assert.notEqual(b, a);
  assert.deepEqual(q.current(20_300)!.ar, ['العالمين']);
});

test('the last caption fades out a while after it has been read', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('أ ب ت'), at(3, 0));
  const a = q.finish([], [], 0)!;
  q.current(0);
  q.setEn(a, 'abc', 100);
  const read = readingMs('abc', T);
  assert.equal(q.current(100 + read + 1000), a);
  assert.equal(q.current(100 + read + Math.min(3000, read) + 1), null);
});

test('when falling behind (two phrases waiting) the caption moves on after the short minimum', () => {
  const q = new CaptionQueue(T);
  q.addWords(w('أ ب ت'), at(3, 0));
  const a = q.finish([], [], 100)!;
  q.current(100);
  q.setEn(a, 'one two three four five six seven eight', 200);
  q.addWords(w('ث ج ح'), at(3, 300));
  q.finish([], [], 400);
  q.addWords(w('خ'), at(1, 500));
  assert.equal(q.current(1000), a);
  assert.deepEqual(q.current(1100)!.ar, ['ث', 'ج', 'ح']); // 900 ms after its English went up
});
