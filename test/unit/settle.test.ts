import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_SETTLE, Settler } from '../../src/shared/settle';

// Fixed timings, so the tests check the behaviour rather than the current tuning of the defaults.
const OPTS = { stableMs: 600, pauseMs: 900, minPhrase: 3, softPhrase: 6, hardPhrase: 11, maxPhraseMs: 60_000 };

function setup() {
  const phrases: string[] = [];
  const s = new Settler((p) => phrases.push(p), OPTS);
  return { s, phrases };
}

test('a word is shown only after it stops changing, and never taken back', () => {
  const { s } = setup();
  s.partial('من', 0);
  assert.equal(s.shown, '');
  s.partial('من رأى', 200);
  s.tick(500);
  assert.equal(s.shown, '');
  s.tick(650);
  assert.equal(s.shown, 'من'); // stable for 650 ms
  s.partial('من رأى منكم', 700); // the guess grows
  s.tick(800);
  assert.equal(s.shown, 'من رأى');
  s.partial('من', 850); // Google drops a shown word for a moment: it stays on screen until it comes back
  assert.equal(s.shown, 'من');
  s.partial('من رأى منكم', 900);
  assert.equal(s.shown, 'من رأى');
});

test('the last, still-changing word is held back while the speaker talks', () => {
  const { s } = setup();
  s.partial('عن ابن', 0);
  s.partial('عن ابن عب', 300);
  s.partial('عن ابن عباس', 500);
  s.tick(700);
  assert.equal(s.shown, 'عن ابن');
});

test('a pause sends everything heard as one phrase', () => {
  const { s, phrases } = setup();
  s.partial('عن ابن عباس رضي الله عنهما', 0);
  s.tick(950);
  assert.deepEqual(phrases, ['عن ابن عباس رضي الله عنهما']);
  assert.equal(s.shown, '');
  // Google keeps the same sentence going: only the new words make the next phrase.
  s.partial('عن ابن عباس رضي الله عنهما قال رسول الله', 1200);
  s.tick(2200);
  assert.deepEqual(phrases, ['عن ابن عباس رضي الله عنهما', 'قال رسول الله']);
});

test('long speech is cut at a natural break, each phrase sent once', () => {
  const { s, phrases } = setup();
  const words = 'عن ابن عباس رضي الله عنهما قال رسول الله صلى الله عليه وسلم من رأى من أميره شيئا يكرهه فليصبر'.split(' ');
  let t = 0;
  for (let i = 1; i <= words.length; i++) {
    s.partial(words.slice(0, i).join(' '), t);
    t += 250;
    s.tick(t);
  }
  s.final(words.join(' '), t);
  assert.equal(phrases.join(' '), words.join(' '), 'nothing lost or repeated');
  assert.ok(phrases.length >= 2, String(phrases));
  assert.ok(phrases.some((p) => p.startsWith('قال')), String(phrases)); // cut before "قال"
  assert.ok(!phrases.some((p) => /^(الله|عليه|وسلم)/.test(p)), String(phrases));
  for (const p of phrases) assert.ok(p.split(' ').length <= 11, p);
});

test('final sends only what is left, then starts a fresh sentence', () => {
  const { s, phrases } = setup();
  s.partial('الحمد لله رب', 0);
  s.tick(1000);
  s.final('الحمد لله رب العالمين', 1050);
  assert.deepEqual(phrases, ['الحمد لله رب', 'العالمين']);
  s.partial('الرحمن', 1100);
  s.final('الرحمن الرحيم', 1300);
  assert.deepEqual(phrases, ['الحمد لله رب', 'العالمين', 'الرحمن الرحيم']);
});

test('a phrase is cut once its first word was heard maxPhraseMs ago, with when it was heard', () => {
  const got: [string, number, number][] = [];
  const s = new Settler((p, a, b) => got.push([p, a, b]), { ...OPTS, maxPhraseMs: 2000 });
  const words = 'بدأت البحث عن الحقيقة في هذا العالم'.split(' ');
  for (let i = 1; i <= words.length; i++) {
    s.partial(words.slice(0, i).join(' '), i * 400);
    s.tick(i * 400 + 50);
  }
  s.tick(2500); // speaker still talking, no pause yet; first word heard at 400 ms
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.equal(got[0][1], 400); // first word first heard
  assert.ok(got[0][0].startsWith('بدأت البحث'), got[0][0]);
  assert.equal(got[0][2], 400 * got[0][0].split(' ').length); // last word first heard
});

test('caption phrases are cut at the end of the shown words, never splitting a blessing', () => {
  const got: string[] = [];
  const heards: number[][] = [];
  const s = new Settler((p, _a, _b, heard) => (got.push(p), heards.push(heard)), CAPTION_SETTLE);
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
  assert.deepEqual(heards.flat(), words.map((_, i) => i * 300)); // when each word was heard
});
