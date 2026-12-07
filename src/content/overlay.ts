// Subtitle overlay drawn over the video (follows the player, including fullscreen).
//
// One caption at a time, centred like YouTube and Netflix captions. With word by word on, each Arabic word has its
// English directly underneath (so you can see which words go together), and the whole phrase's English is below.
import { OVERLAY_CSS } from './styles';

export interface CaptionView {
  /** Changes when it's a different caption (its words are then shown fresh). */
  key: number | string;
  ar: string[];
  /** English for each Arabic word (null: not known yet). */
  gloss: (string | null)[];
  /** English for the whole phrase (null: not ready yet). */
  en: string | null;
}

type Show = 'both' | 'en' | 'ar';

export class SubtitleOverlay {
  private host = document.createElement('tarjama-subtitles');
  private root: ShadowRoot;
  private ov: HTMLDivElement;
  private box: HTMLDivElement;
  private ilEl: HTMLDivElement;
  private arEl: HTMLDivElement;
  private enEl: HTMLDivElement;
  private raf = 0;
  private visible = false;
  private enabled = true;
  private scale = 1;
  private showLangs: Show = 'both';
  private wordByWord = true;
  private view: CaptionView | null = null;
  private key: number | string | null = null;
  private enText = '';
  private arText = '';
  private fittedW = 0;

  constructor(private getVideo: () => HTMLVideoElement | null) {
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    this.ov = document.createElement('div');
    this.ov.className = 'ov hide';
    this.box = document.createElement('div');
    this.box.className = 'box';
    this.ilEl = document.createElement('div');
    this.ilEl.className = 'il';
    this.arEl = document.createElement('div');
    this.arEl.className = 'ar';
    this.enEl = document.createElement('div');
    this.enEl.className = 'en';
    this.box.append(this.ilEl, this.arEl, this.enEl);
    this.ov.append(this.box);
    this.root.append(style, this.ov);
    document.documentElement.append(this.host);
    document.addEventListener('fullscreenchange', () => this.reparent());
    const loop = () => {
      this.position();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    this.ov.classList.toggle('hide', !(on && this.visible));
  }

  /** Text size (1 = automatic size for the player), which languages, and English under each Arabic word or not. */
  setStyle(scale: number, show: Show, wordByWord: boolean) {
    this.scale = scale;
    this.showLangs = show;
    this.wordByWord = wordByWord;
    this.box.dataset.mode = this.mode;
    this.key = null; // draw again in the new style
    this.render(this.view);
  }

  private get mode(): 'il' | 'lines' | 'en' | 'ar' {
    if (this.showLangs !== 'both') return this.showLangs;
    return this.wordByWord ? 'il' : 'lines';
  }

  /** Show this caption (null: none, fade out). */
  render(v: CaptionView | null) {
    this.view = v;
    this.position();
    const w = this.ov.offsetWidth;
    if (this.fittedW !== w) {
      // The player changed size (fullscreen, theatre mode): fit the text again.
      this.fittedW = w;
      this.key = null;
    }
    const mode = this.mode;
    const has = !!v && (mode === 'en' ? !!v.en : v.ar.length > 0);
    if (!v || !has) return this.setVisible(false); // keep the last text while it fades out
    const fresh = v.key !== this.key;
    if (fresh) {
      this.key = v.key;
      this.ilEl.replaceChildren();
      this.enText = this.arText = '\u0000';
    }
    if (mode === 'il') this.renderWords(v);
    if (mode === 'lines' || mode === 'ar') {
      const ar = v.ar.join(' ');
      if (ar !== this.arText) this.arEl.textContent = this.fit(this.arEl, (this.arText = ar));
    }
    if (mode !== 'ar') {
      const en = v.en ?? '';
      if (en !== this.enText) {
        this.enText = en;
        this.enEl.textContent = this.fit(this.enEl, en);
        this.enEl.classList.toggle('wait', !en);
        if (en && !fresh) this.fade(this.enEl);
      }
    }
    this.setVisible(true);
  }

  /** Arabic words, each with its English underneath; new words fade in where they'll stay. */
  private renderWords(v: CaptionView) {
    const cols = this.ilEl.children as HTMLCollectionOf<HTMLSpanElement>;
    for (let i = 0; i < v.ar.length; i++) {
      let col = cols[i];
      if (!col) {
        col = document.createElement('span');
        col.className = 'w fresh';
        col.innerHTML = '<span class="wa"></span><span class="wg"></span>';
        this.ilEl.append(col);
      }
      const wa = col.firstElementChild as HTMLSpanElement;
      const wg = col.lastElementChild as HTMLSpanElement;
      if (wa.textContent !== v.ar[i]) wa.textContent = v.ar[i];
      const g = v.gloss[i] ?? '';
      if (wg.textContent !== g) {
        wg.textContent = g;
        if (g) this.fade(wg);
      }
    }
    while (cols.length > v.ar.length) cols[cols.length - 1].remove();
    // Too long for the box (rare: a long saved line): show its end.
    for (const c of cols) c.hidden = false;
    const max = parseFloat(this.ilEl.style.maxHeight);
    for (let i = 0; max && this.ilEl.scrollHeight > max + 1 && i < cols.length - 1; i++) cols[i].hidden = true;
  }

  private fade(el: HTMLElement) {
    el.classList.remove('fresh');
    void el.offsetWidth; // restart the animation
    el.classList.add('fresh');
  }

  /** The end of the text that fits in the element's lines, cut at a word (only for text too long for the box). */
  private fit(el: HTMLDivElement, text: string): string {
    const max = parseFloat(el.style.maxHeight);
    const fits = (t: string) => {
      el.textContent = t;
      return !max || el.scrollHeight <= max + 1;
    };
    if (!text || fits(text)) return text;
    const words = text.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const t = `… ${words.slice(i).join(' ')}`;
      if (fits(t)) return t;
    }
    return words[words.length - 1];
  }

  private setVisible(on: boolean) {
    this.visible = on;
    this.ov.classList.toggle('hide', !(this.enabled && this.visible));
  }

  private reparent() {
    const fs = document.fullscreenElement;
    (fs && fs.contains(this.getVideo()) ? fs : document.documentElement).append(this.host);
  }

  private position() {
    const v = this.getVideo();
    if (!v) return;
    const r = v.getBoundingClientRect();
    if (r.width < 50) return;
    const w = Math.round(Math.min(r.width * 0.84, 1100));
    const base = Math.max(15, Math.min(32, r.width / 46)) * this.scale;
    const s = this.ov.style;
    s.left = `${Math.round(r.left + (r.width - w) / 2)}px`;
    s.width = `${w}px`;
    // Sit above YouTube's control bar, and above YouTube's own captions when those are on.
    let bottom = Math.max(8, window.innerHeight - r.bottom + Math.max(48, r.height * 0.1));
    for (const cc of document.querySelectorAll<HTMLElement>('.ytp-caption-segment, .caption-window')) {
      if (!cc.textContent?.trim()) continue;
      const c = cc.getBoundingClientRect();
      if (c.height && c.bottom > r.top && c.top < r.bottom) bottom = Math.max(bottom, window.innerHeight - c.top + 6);
    }
    s.bottom = `${Math.round(bottom)}px`;
    const mode = this.mode;
    // Word by word: two rows of Arabic words with their English, then the phrase's English (up to two lines).
    const arSize = Math.round(base * (mode === 'ar' ? 1.15 : mode === 'il' ? 1.08 : 0.95));
    const glossSize = Math.round(Math.max(11, base * 0.58));
    const enSize = Math.round(base * (mode === 'il' ? 0.92 : 1));
    const rowH = Math.ceil(arSize * 1.45) + Math.ceil(glossSize * 1.3) + 6;
    this.setVar('--ar', `${arSize}px`);
    this.setVar('--gl', `${glossSize}px`);
    const ilMax = `${rowH * 2 + 4}px`;
    if (this.ilEl.style.maxHeight !== ilMax) this.ilEl.style.maxHeight = ilMax;
    this.setArea(this.arEl, arSize, 1.5, 2);
    this.setArea(this.enEl, enSize, 1.3, 2);
  }

  private setVar(k: string, v: string) {
    if (this.box.style.getPropertyValue(k) !== v) this.box.style.setProperty(k, v);
  }

  private setArea(el: HTMLDivElement, size: number, lh: number, lines: number) {
    const fs = `${size}px`;
    const line = Math.ceil(size * lh);
    const lhs = `${line}px`;
    const h = `${line * lines}px`;
    if (el.style.fontSize !== fs) el.style.fontSize = fs;
    if (el.style.lineHeight !== lhs) el.style.lineHeight = lhs;
    if (el.style.maxHeight !== h) el.style.maxHeight = h;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.host.remove();
  }
}
