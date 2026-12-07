// Word-by-word English: each Arabic word looked up on its own and shown under it, so you can see which English goes
// with which Arabic. The whole phrase's (natural) translation is shown separately.
//
// A translator given a lone word does well on most words ("ورثه" → "inherited it"), but small, common words alone
// get odd or inconsistent answers ("من" → "Who?"). Those have fixed, short meanings here.

/** Strip vowel marks and tatweel, and unify alef forms, so spellings of the same word share a lookup. */
export const normAr = (w: string) =>
  w
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[.,،؛:!?؟"«»()\[\]]/g, '');

const FIXED: Record<string, string> = {
  في: 'in', من: 'from / who', عن: 'about', على: 'on', علي: 'on', الى: 'to', الي: 'to', الا: 'except', ان: 'that',
  انه: 'that he', انها: 'that she', لا: 'no / not', ما: 'what / not', لم: 'did not', لن: 'will not', لقد: 'indeed',
  قد: 'has', هذا: 'this', هذه: 'this', ذلك: 'that', تلك: 'that', هو: 'he', هي: 'she', هم: 'they', نحن: 'we',
  انا: 'I', انت: 'you', انتم: 'you (all)', الذي: 'who / which', التي: 'who / which', الذين: 'those who', و: 'and',
  ف: 'so', او: 'or', ثم: 'then', لكن: 'but', ولكن: 'but', بل: 'rather', حتى: 'until / even', اذا: 'if / when',
  لو: 'if', كل: 'every / all', بعض: 'some', مع: 'with', عند: 'at / with', بين: 'between', كان: 'was', كانت: 'was',
  يا: 'O', هل: '(question)', لان: 'because', كما: 'as', مثل: 'like', ايضا: 'also', جدا: 'very', الان: 'now',
  هنا: 'here', هناك: 'there', لماذا: 'why', كيف: 'how', متى: 'when', اين: 'where', ماذا: 'what', نعم: 'yes',
  الله: 'God', والله: 'by God', به: 'with it', له: 'for him', لها: 'for her', لهم: 'for them', فيه: 'in it',
  فيها: 'in it', منه: 'from it', عليه: 'on him', عليها: 'on her', عليهم: 'on them', يعني: 'meaning', اللي: 'who / which',
  مش: 'not', ده: 'this', دي: 'this', دا: 'this', ايه: 'what', ليش: 'why', شو: 'what', هيك: 'like this',
};

/** Names and words English always capitalises; anything else from the translator starts lower-case. */
const CAPS = /^(I|God|Allah|Muhammad|Mohammed|Islam|Islamic|Muslims?|Qur'?an|Koran|Arabs?|Arabic|Christians?|Jews?|Jewish|Jesus|Moses|Abraham|Mecca|Medina|Egypt(ian)?|Ramadan|Prophet)\b/;

/** Tidy a translator's answer for one word: no full stop, lower-case like a gloss, kept short. */
export function cleanGloss(en: string): string {
  let g = en.trim().replace(/[.!?;:,،]+$/, '').replace(/^["“”'«]+|["“”'»]+$/g, '').trim();
  if (g && !CAPS.test(g) && /^[A-Z][a-z]/.test(g)) g = g[0].toLowerCase() + g.slice(1);
  const words = g.split(/\s+/);
  if (words.length > 4) g = `${words.slice(0, 4).join(' ')}…`;
  return g;
}

export class Glossary {
  private known = new Map<string, string>();
  private asking = new Map<string, Promise<string>>();

  constructor(private translate: (word: string) => Promise<string>) {}

  /** The English for this word if it's already known (fixed, or looked up before). */
  peek(word: string): string | undefined {
    const k = normAr(word);
    return FIXED[k] ?? this.known.get(k);
  }

  /** The English for one Arabic word. */
  async lookup(word: string): Promise<string> {
    const k = normAr(word);
    const hit = this.peek(word);
    if (hit !== undefined) return hit;
    if (!k) return '';
    let p = this.asking.get(k);
    if (!p) {
      p = this.translate(word).then(
        (en) => {
          const g = cleanGloss(en);
          this.known.set(k, g);
          this.asking.delete(k);
          return g;
        },
        (e) => {
          this.asking.delete(k);
          throw e;
        },
      );
      this.asking.set(k, p);
    }
    return p;
  }
}
