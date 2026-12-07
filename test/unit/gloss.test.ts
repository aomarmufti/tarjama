import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanGloss, Glossary, normAr } from '../../src/shared/gloss';

test('a translator answer becomes a short gloss', () => {
  assert.equal(cleanGloss('Religion.'), 'religion');
  assert.equal(cleanGloss('Inherited it'), 'inherited it');
  assert.equal(cleanGloss('God'), 'God');
  assert.equal(cleanGloss('Muhammad.'), 'Muhammad');
  assert.equal(cleanGloss('"Peace"'), 'peace');
  assert.equal(cleanGloss('So he will suffice you against them'), 'so he will suffice…');
});

test('spellings of the same word share a lookup', () => {
  assert.equal(normAr('إِلَى'), 'الى');
  assert.equal(normAr('أنَّ،'), 'ان');
});

test('common small words have fixed meanings; others are looked up once and remembered', async () => {
  const asked: string[] = [];
  const g = new Glossary(async (w) => {
    asked.push(w);
    return w === 'دين' ? 'Religion.' : 'X';
  });
  assert.equal(await g.lookup('مِنْ'), 'from / who');
  assert.equal(g.peek('دين'), undefined);
  const [a, b] = await Promise.all([g.lookup('دين'), g.lookup('دين')]);
  assert.equal(a, 'religion');
  assert.equal(b, 'religion');
  assert.equal(await g.lookup('دِين'), 'religion');
  assert.deepEqual(asked, ['دين']); // asked once
  assert.equal(g.peek('دين'), 'religion');
});
