// Streaming English that never changes once shown.
//
// While a phrase is still being spoken, the translator is asked again each time a new Arabic word settles. Early
// guesses at the English change (Arabic word order differs), so an English word is shown only once two translations
// in a row agree on it, and everything before it ("local agreement", as in simultaneous-interpretation research).
// When the phrase is finished, its full translation fills in whatever hasn't been shown yet.

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
const split = (t: string) => t.split(/\s+/).filter(Boolean);
/** Mid-phrase, the translator ends its guess with a full stop or comma that may not belong there. */
const bare = (w: string) => w.replace(/[.,;:!?…]+$/, '');

export class Agreement {
  /** English words on screen for this phrase (never changed, only added to). */
  shown: string[] = [];
  private prev: string[] | null = null;

  /** A translation of the phrase so far. Returns the words that are now safe to show. */
  hypothesis(en: string): string[] {
    const w = split(en);
    const prev = this.prev;
    this.prev = w;
    if (!prev) return [];
    let k = 0;
    while (k < w.length && k < prev.length && norm(w[k]) === norm(prev[k])) k++;
    if (k <= this.shown.length) return [];
    for (let i = 0; i < this.shown.length; i++) if (norm(w[i]) !== norm(this.shown[i])) return [];
    const add = w.slice(this.shown.length, k).map(bare).filter((x) => norm(x));
    this.shown.push(...add);
    return add;
  }

  /** The finished phrase's full translation. Returns what's left to show after the words already shown. */
  final(en: string): string[] {
    const w = split(en);
    const n = this.shown.length;
    let rest: string[];
    if (n === 0) rest = w;
    else if (w.length >= n && this.shown.every((x, i) => norm(x) === norm(w[i]))) rest = w.slice(n);
    else {
      // The full translation words it differently: carry on after the last word already shown, if it's there
      // (near where it would be); otherwise keep what's shown rather than repeat or contradict it.
      const last = norm(this.shown[n - 1]);
      let at = -1;
      for (let j = Math.min(w.length - 1, n + 3); j >= Math.max(0, n - 4); j--) {
        if (norm(w[j]) === last) {
          at = j;
          break;
        }
      }
      rest = at >= 0 ? w.slice(at + 1) : [];
    }
    this.shown.push(...rest);
    this.prev = w;
    return rest;
  }
}
