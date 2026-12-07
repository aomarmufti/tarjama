import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript, cleanTranslation, collapseRepeats, isHallucination } from '../../src/shared/text';

test('collapses runaway single-word loops (seen with whisper-base on Egyptian audio)', () => {
  const raw = 'نعم، فرق، ' + 'فرق، '.repeat(60);
  const out = collapseRepeats(raw, 3);
  assert.equal(out.split(' ').filter((w) => w === 'فرق،').length, 3);
});

test('collapses multi-word phrase loops in translations', () => {
  const raw = 'And we are getting to know ' + 'friends of '.repeat(40) + 'friends';
  const out = cleanTranslation(raw);
  assert.ok(out.length < 80, out);
  assert.ok(out.startsWith('And we are getting to know friends of friends of'));
});

test('keeps legitimate short repetition (قوي قوي قوي)', () => {
  assert.equal(collapseRepeats('واثقة من نفسها قوي قوي قوي', 3), 'واثقة من نفسها قوي قوي قوي');
});

test('drops well-known Whisper silence hallucinations', () => {
  assert.ok(isHallucination('ترجمة نانسي قنقر'));
  assert.ok(isHallucination('اشتركوا في القناة.'));
  assert.equal(cleanTranscript('ترجمة نانسي قنقر', 5), '');
  assert.equal(isHallucination('البرنامج ده مش برنامج كوميدي'), false);
});

test('caps implausibly long output for a short chunk', () => {
  const words = Array.from({ length: 80 }, (_, i) => `كلمة${i}`).join(' ');
  const out = cleanTranscript(words, 3);
  assert.ok(out.split(' ').length <= 20, out);
  assert.ok(out.endsWith('…'));
});
