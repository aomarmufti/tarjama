// Clean-up for Whisper output: repetition loops and known silence hallucinations.

/** Phrases Whisper is known to invent on silence/music in Arabic (and a few English ones). */
const HALLUCINATIONS = [
  'ترجمة نانسي قنقر',
  'نانسي قنقر',
  'اشتركوا في القناة',
  'اشترك في القناة',
  'لا تنسوا الاشتراك',
  'شكرا للمشاهدة',
  'شكراً للمشاهدة',
  'شكرا على المشاهدة',
  'موسيقى',
  'Thank you for watching',
  'Subscribe to the channel',
];

const stripMarks = (s: string) => s.replace(/[ً-ْـ]/g, '');

/**
 * Collapse runaway repetitions: any 1..6-word phrase repeated more than `maxRepeats`
 * times in a row is cut down to `maxRepeats` occurrences.
 */
export function collapseRepeats(text: string, maxRepeats = 3): string {
  let words = text.split(/\s+/).filter(Boolean);
  for (let n = 1; n <= 6; n++) {
    const out: string[] = [];
    let i = 0;
    while (i < words.length) {
      const phrase = words.slice(i, i + n).join(' ');
      let reps = 1;
      while (i + (reps + 1) * n <= words.length && words.slice(i + reps * n, i + (reps + 1) * n).join(' ') === phrase) reps++;
      if (reps > maxRepeats && phrase.length > 0) {
        for (let r = 0; r < maxRepeats; r++) out.push(...words.slice(i, i + n));
        i += reps * n;
      } else {
        out.push(words[i]);
        i += 1;
      }
    }
    words = out;
  }
  return words.join(' ');
}

/** Also catches loops inside a single long "word" sequence without spaces (rare). */
function truncateCharLoops(text: string): string {
  const m = text.match(/(.{2,20}?)\1{4,}/u);
  return m && m.index !== undefined ? text.slice(0, m.index + m[1].length * 2) : text;
}

export function isHallucination(text: string): boolean {
  const t = stripMarks(text).replace(/[.،,!؟?…\s]+/g, ' ').trim();
  if (!t) return true;
  return HALLUCINATIONS.some((h) => {
    const hh = stripMarks(h);
    return t === hh || (t.includes(hh) && t.length < hh.length + 12);
  });
}

/**
 * Final clean-up for a transcribed chunk. `seconds` is the chunk duration, used to cap
 * implausibly long outputs (people rarely say more than ~5 Arabic words per second).
 */
export function cleanTranscript(raw: string, seconds: number): string {
  let t = raw.replace(/\s+/g, ' ').trim();
  t = truncateCharLoops(t);
  t = collapseRepeats(t, 3);
  const maxWords = Math.ceil(Math.max(seconds, 1) * 5) + 4;
  const words = t.split(' ');
  if (words.length > maxWords) t = words.slice(0, maxWords).join(' ') + '…';
  if (isHallucination(t)) return '';
  return t;
}

/** Translation models sometimes loop too ("friends of friends of friends…"). */
export function cleanTranslation(raw: string): string {
  return collapseRepeats(truncateCharLoops(raw.replace(/\s+/g, ' ').trim()), 2);
}
