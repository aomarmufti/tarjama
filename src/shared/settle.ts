// Calm live captions from a streaming recogniser whose guesses keep changing (Chrome / Google speech).
//
// Google rewrites the end of the sentence it's hearing many times a second. Showing every guess (and re-translating
// it each time) makes the text flicker and the English reshuffle, which is hard to read. Instead:
//  - a word is shown only once it has stopped changing for `stableMs` (or the speaker paused, or Google finalised it),
//    and a shown word is never taken back;
//  - shown words are grouped into short phrases, cut at a natural point (a pause, or a word that starts a new clause),
//    and each phrase is translated exactly once, so the English only ever grows.

export interface SettleOptions {
  /** A word must stay the same this long before it is shown. */
  stableMs: number;
  /** No new guess for this long = the speaker paused: show and send everything heard. */
  pauseMs: number;
  /** Never cut a phrase shorter than this (words). */
  minPhrase: number;
  /** From this many shown words, cut at the next natural break. */
  softPhrase: number;
  /** At this many shown words, cut anyway. */
  hardPhrase: number;
  /** A phrase whose first word was heard this long ago is cut (at a natural break if there is one), so captions
   * never wait for a long sentence to finish. */
  maxPhraseMs: number;
  /** Cut only at the end of the shown words (never leaving shown words for the next phrase): for streaming
   * translation, where the English shown so far must belong to the phrase being sent. */
  cutAtShown?: boolean;
}

export const SETTLE_DEFAULTS: SettleOptions = { stableMs: 400, pauseMs: 600, minPhrase: 3, softPhrase: 4, hardPhrase: 8, maxPhraseMs: 2200 };

/** For live caption cards: words settle fast (each shows with its English underneath straight away), and a phrase,
 * one caption, is about a clause: 5-10 words, cut at a natural break where there is one, at most 3.5 s. */
export const CAPTION_SETTLE: SettleOptions = { stableMs: 300, pauseMs: 550, minPhrase: 3, softPhrase: 5, hardPhrase: 10, maxPhraseMs: 3500, cutAtShown: true };

const norm = (w: string) =>
  w
    .replace(/[ً-ْـ]/g, '') // tashkeel, tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/[.,،؛:!?؟"«»()]/g, '');

/** Words that usually start a new clause: a good place to start a new phrase. */
const OPENERS = new Set(
  [
    'ثم', 'لكن', 'ولكن', 'بل', 'او', 'ام', 'فان', 'وان', 'ان', 'انه', 'اذا', 'واذا', 'فاذا', 'حتى', 'لان', 'لانه',
    'قال', 'وقال', 'فقال', 'قالت', 'وقالت', 'يقول', 'ويقول', 'يا', 'عندما', 'لما', 'ولما', 'فلما', 'الذي', 'التي',
    'الذين', 'اما', 'واما', 'كما', 'وكما', 'لذلك', 'ولذلك', 'اي', 'هل', 'لقد', 'ولقد', 'فقد', 'وقد', 'كان', 'وكان',
    'ليس', 'لو', 'ولو', 'فلو', 'لعل', 'اليوم', 'ايها', 'يايها', 'والله', 'فمن', 'ومن',
  ].map(norm),
);

/** Words that belong to the phrase before them (never start a phrase with these). */
const NO_START = new Set(['الله', 'عليه', 'وسلم', 'عنه', 'عنها', 'عنهما', 'عنهم', 'تعالى', 'وتعالى', 'سبحانه', 'وجل', 'السلام'].map(norm));

export class Settler {
  private words: string[] = []; // Google's current sentence
  private since: number[] = []; // when each word last changed
  private heard: number[] = []; // when a word was first heard at each position (kept through revisions)
  private committed = 0; // words of this sentence already sent as phrases
  private shownEnd = 0; // words of this sentence shown so far (>= committed)
  private lastChange = 0;

  constructor(
    /** A finished phrase, to translate once and keep, with when its first and last words (and each word) were first
     * heard. */
    private onPhrase: (text: string, heardFrom: number, heardTo: number, heard: number[]) => void,
    private o: SettleOptions = SETTLE_DEFAULTS,
  ) {}

  /** Words shown right now that aren't part of a sent phrase yet (stable, never shrinks until sent). */
  get shown(): string {
    return this.words.slice(this.committed, Math.min(this.shownEnd, this.words.length)).join(' ');
  }

  /** When each shown word was first heard (performance.now). */
  get shownHeard(): number[] {
    return this.heard.slice(this.committed, Math.min(this.shownEnd, this.words.length));
  }

  /** Heard but not yet sent (shown or not): lets the caller note when a phrase started. */
  get pending(): boolean {
    return this.words.length > this.committed;
  }

  /** Google's latest guess at the sentence in progress. */
  partial(text: string, now: number) {
    const w = text.split(/\s+/).filter(Boolean);
    const since = w.map((x, i) => (this.words[i] === x ? this.since[i] : now));
    this.heard = w.map((_, i) => this.heard[i] ?? now);
    if (w.join(' ') !== this.words.join(' ')) this.lastChange = now;
    this.words = w;
    this.since = since;
    this.advance(now);
  }

  /** Google finalised the sentence: send whatever of it hasn't been sent. */
  final(text: string, now: number) {
    const w = text.split(/\s+/).filter(Boolean);
    const from = this.committed;
    const heard = w.map((_, i) => this.heard[i] ?? now);
    this.reset();
    if (w.length > from) this.onPhrase(w.slice(from).join(' '), heard[from], heard[w.length - 1], heard.slice(from));
  }

  /** Call regularly: words become stable with time, and silence means a pause. */
  tick(now: number) {
    this.advance(now);
    if (this.pending && now - this.lastChange >= this.o.pauseMs) this.flush();
  }

  /** Send everything heard so far (pause, or the recognition session ended). */
  flush() {
    this.send(this.words.length);
  }

  /** Send words up to (not including) `cut` as a phrase. */
  private send(cut: number) {
    const from = this.committed;
    if (cut <= from) return;
    this.committed = cut;
    this.shownEnd = Math.max(this.shownEnd, cut);
    this.onPhrase(this.words.slice(from, cut).join(' '), this.heard[from], this.heard[cut - 1], this.heard.slice(from, cut));
  }

  /** Forget the sentence in progress (seek, or a new recognition session). */
  reset() {
    this.words = [];
    this.since = [];
    this.heard = [];
    this.committed = this.shownEnd = 0;
  }

  private advance(now: number) {
    let k = Math.max(this.shownEnd, this.committed);
    while (k < this.words.length && now - this.since[k] >= this.o.stableMs) k++;
    this.shownEnd = k;
    if (this.o.cutAtShown) return this.cutShown(now);
    for (;;) {
      const end = Math.min(this.shownEnd, this.words.length);
      const n = end - this.committed;
      const old = n >= this.o.minPhrase && now - this.heard[this.committed] >= this.o.maxPhraseMs;
      if (n < this.o.softPhrase && !old) return;
      // Latest natural break among shown words, leaving at least minPhrase before it.
      let cut = -1;
      for (let j = end - 1; j >= this.committed + this.o.minPhrase; j--) {
        if (OPENERS.has(norm(this.words[j]))) {
          cut = j;
          break;
        }
      }
      if (cut < 0) {
        if (n < this.o.hardPhrase && !old) return;
        cut = end;
        // Don't split "صلى الله عليه وسلم" and the like.
        while (cut > this.committed + this.o.minPhrase && cut < this.words.length && NO_START.has(norm(this.words[cut]))) cut--;
      }
      this.send(cut);
    }
  }

  private cutShown(now: number) {
    const end = Math.min(this.shownEnd, this.words.length);
    const n = end - this.committed;
    if (n < this.o.minPhrase) return;
    const next = this.words[end]; // heard but not settled yet
    if (next !== undefined && NO_START.has(norm(next))) return; // don't split "صلى الله عليه وسلم"
    const boundary = next !== undefined && OPENERS.has(norm(next));
    const old = now - this.heard[this.committed] >= this.o.maxPhraseMs;
    if ((n >= this.o.softPhrase && boundary) || n >= this.o.hardPhrase || old) this.send(end);
  }
}
