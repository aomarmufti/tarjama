// Live captions as cards, one per spoken phrase, like YouTube and Netflix subtitles.
//
// A card holds a phrase's Arabic words, the English for each word (word by word, filled in as each word is looked
// up), and the English for the whole phrase once the phrase is finished. The Arabic and English on screen always
// belong to the same phrase.
//
// Only one card is on screen. The next phrase's words wait (they're still heard and kept) until the card on screen
// has been up long enough to read its English, unless the wait would leave the captions too far behind the speaker.

export interface Card {
  id: number;
  /** Arabic words, in order. */
  ar: string[];
  /** English for each Arabic word (null until it's known). */
  gloss: (string | null)[];
  /** When (ms) each word was heard. */
  heard: number[];
  /** English for the whole phrase (null until the phrase is finished and translated). */
  en: string | null;
  /** The phrase is finished: no more words will be added (except a leftover word or two at a pause). */
  done: boolean;
  doneAt?: number;
  /** When the current English went on screen (or arrived, if the card wasn't on screen yet). */
  enAt?: number;
  /** When the card went on screen. */
  shownAt?: number;
}

export interface CaptionTiming {
  /** Reading time for a caption: base + per character of English, within [minRead, maxRead]. */
  baseMs: number;
  perCharMs: number;
  minReadMs: number;
  maxReadMs: number;
  /** How long to wait for a finished phrase's English before moving on without it. */
  enWaitMs: number;
  /** The next phrase never waits longer than this after its first word was heard (keeps captions near the speech). */
  maxWaitMs: number;
  /** Even when hurrying, a phrase's English stays up at least this long. */
  hurryReadMs: number;
  /** Leftover words at a pause (this many or fewer) join the phrase before, if it's still on screen or waiting. */
  leftoverWords: number;
}

export const CAPTION_TIMING: CaptionTiming = {
  baseMs: 500,
  perCharMs: 40,
  minReadMs: 1200,
  maxReadMs: 4000,
  enWaitMs: 1200,
  maxWaitMs: 1500,
  hurryReadMs: 600,
  leftoverWords: 2,
};

/** How long a caption with this text should stay up to be read (like subtitle reading speeds: ~15-20 characters a
 * second, never shorter than minRead or longer than maxRead). */
export function readingMs(text: string, o: CaptionTiming = CAPTION_TIMING): number {
  return Math.max(o.minReadMs, Math.min(o.maxReadMs, o.baseMs + o.perCharMs * text.length));
}

export class CaptionQueue {
  /** cards[0] is on screen (or about to be); the rest wait, the last may still be open. */
  cards: Card[] = [];
  private nextId = 0;

  constructor(
    private o: CaptionTiming = CAPTION_TIMING,
    /** How long a card takes to read (by default its English, or its Arabic until there is English). */
    readonly readMs: (c: Card) => number = (c) => readingMs(c.en ?? c.ar.join(' '), o),
  ) {}

  private get open(): Card | undefined {
    const last = this.cards[this.cards.length - 1];
    return last && !last.done ? last : undefined;
  }

  /** Words of the phrase being spoken have settled. */
  addWords(words: string[], heard: number[]) {
    if (!words.length) return;
    let c = this.open;
    if (!c) {
      c = { id: ++this.nextId, ar: [], gloss: [], heard: [], en: null, done: false };
      this.cards.push(c);
    }
    c.ar.push(...words);
    c.gloss.push(...words.map(() => null));
    c.heard.push(...heard);
  }

  /**
   * The phrase is finished; `words` are any of its words not added yet. Returns the card to translate: the finished
   * card, or the card before it if the phrase was only a leftover word or two (it means little alone: "من" → "Who?").
   */
  finish(words: string[], heard: number[], now: number): Card | null {
    this.addWords(words, heard);
    const c = this.open;
    if (!c) return null;
    c.done = true;
    c.doneAt = now;
    const i = this.cards.indexOf(c);
    const prev = i > 0 ? this.cards[i - 1] : undefined;
    if (prev && c.ar.length <= this.o.leftoverWords && c.shownAt === undefined) {
      prev.ar.push(...c.ar);
      prev.gloss.push(...c.gloss);
      prev.heard.push(...c.heard);
      prev.doneAt = now;
      this.cards.splice(i, 1);
      return prev;
    }
    return c;
  }

  /** The English for a finished phrase arrived. */
  setEn(c: Card, en: string, now: number) {
    if (c.en === en) return;
    c.en = en;
    c.enAt = now;
  }

  /** The card to show now (null: nothing), moving on to the next one when it's time. */
  current(now: number): Card | null {
    for (;;) {
      const c = this.cards[0];
      if (!c) return null;
      if (c.shownAt === undefined) {
        if (!c.ar.length) return null;
        c.shownAt = now;
        if (c.en !== null) c.enAt = now; // its English is first seen now
      }
      const next = this.cards[1];
      if (!c.done) return c;
      // The English has been up long enough to read (or isn't coming).
      const read = c.en !== null ? Math.max(c.enAt!, c.shownAt) + this.readMs(c) : c.doneAt! + this.o.enWaitMs;
      if (next?.ar.length) {
        // Hurry when the next phrase has been waiting too long.
        const hurry = now - next.heard[0] >= this.o.maxWaitMs || this.cards.length > 2;
        const minUp = c.en !== null ? Math.max(c.enAt!, c.shownAt) + this.o.hurryReadMs : c.doneAt! + Math.min(this.o.enWaitMs, this.o.hurryReadMs);
        if (now >= read || (hurry && now >= minUp)) {
          this.cards.shift();
          continue;
        }
        return c;
      }
      // Nothing waiting: stay up a while after it's been read, then fade out.
      if (now >= read + Math.min(3000, this.readMs(c))) {
        this.cards.shift();
        continue;
      }
      return c;
    }
  }

  clear() {
    this.cards = [];
  }
}
