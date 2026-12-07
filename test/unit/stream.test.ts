import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agreement } from '../../src/shared/stream';
import { Settler, STREAM_SETTLE } from '../../src/shared/settle';

test('an English word is shown once two translations in a row agree on it', () => {
  const a = new Agreement();
  assert.deepEqual(a.hypothesis('On the authority'), []); // first guess: nothing to compare with
  assert.deepEqual(a.hypothesis('On the authority of Ibn.'), ['On', 'the', 'authority']);
  assert.deepEqual(a.hypothesis('On the authority of Ibn Abbas,'), ['of', 'Ibn']); // full stop on the guess dropped
  assert.deepEqual(a.shown, ['On', 'the', 'authority', 'of', 'Ibn']);
});

test('a changing guess shows nothing new, and never changes what is shown', () => {
  const a = new Agreement();
  a.hypothesis('The house');
  a.hypothesis('The house is');
  assert.deepEqual(a.shown, ['The', 'house']);
  assert.deepEqual(a.hypothesis('The big house is'), []); // reordered: wait
  assert.deepEqual(a.hypothesis('The big house is old'), []); // still disagrees with what's shown
  assert.deepEqual(a.shown, ['The', 'house']);
});

test('the finished translation fills in the rest', () => {
  const a = new Agreement();
  a.hypothesis('He said');
  a.hypothesis('He said that');
  assert.deepEqual(a.final('He said that whoever sees something he dislikes should be patient.'), [
    'that', 'whoever', 'sees', 'something', 'he', 'dislikes', 'should', 'be', 'patient.',
  ]);
});

test('a differently worded final translation carries on after the last shown word, without repeating', () => {
  const a = new Agreement();
  a.hypothesis('The house');
  a.hypothesis('The house is');
  assert.deepEqual(a.final('The big house is very old.'), ['is', 'very', 'old.']);
  const b = new Agreement();
  b.hypothesis('Peace be');
  b.hypothesis('Peace be upon');
  assert.deepEqual(b.final('May God bless him and grant him peace.'), []); // nothing safe to add: keep what's shown
});

test('streaming phrases are cut at the end of the shown words, never splitting a blessing', () => {
  const got: string[] = [];
  const s = new Settler((p) => got.push(p), STREAM_SETTLE);
  const words = 'قال رسول الله صلى الله عليه وسلم ثم قال'.split(' ');
  let t = 0;
  for (let i = 1; i <= words.length; i++) {
    s.partial(words.slice(0, i).join(' '), t);
    t += 300;
    s.tick(t);
  }
  s.tick(t + 2000); // pause
  assert.equal(got.join(' '), words.join(' '));
  assert.ok(!got.some((p) => /^(الله|عليه|وسلم)/.test(p)), JSON.stringify(got));
  assert.ok(got.some((p) => p.startsWith('ثم')), JSON.stringify(got)); // cut before the clause opener
});
