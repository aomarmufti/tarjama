// Subtitle overlay drawn over the video (follows the player, including fullscreen).
import { OVERLAY_CSS } from './styles';

export class SubtitleOverlay {
  private host = document.createElement('tarjama-subtitles');
  private root: ShadowRoot;
  private ov: HTMLDivElement;
  private arEl: HTMLDivElement;
  private enEl: HTMLDivElement;
  private box: HTMLDivElement;
  private raf = 0;
  private visible = false;
  private arText = '';
  private fittedW = 0;
  private enText = '';
  private enabled = true;
  private scale = 1;
  private showLangs: 'both' | 'en' | 'ar' = 'both';
  private mode: 'pop' | 'roll' = 'pop';

  constructor(private getVideo: () => HTMLVideoElement | null) {
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    this.ov = document.createElement('div');
    this.ov.className = 'ov hide';
    const box = (this.box = document.createElement('div'));
    box.className = 'box';
    this.arEl = document.createElement('div');
    this.arEl.className = 'ar';
    this.enEl = document.createElement('div');
    this.enEl.className = 'en';
    box.append(this.arEl, this.enEl);
    this.ov.append(box);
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

  /** Text size (1 = automatic size for the player) and which languages to show. */
  setStyle(scale: number, show: 'both' | 'en' | 'ar') {
    this.scale = scale;
    this.showLangs = show;
    this.arEl.style.display = show === 'en' ? 'none' : '';
    this.enEl.style.display = show === 'ar' ? 'none' : '';
  }

  /** Would this text fit in its language's area of the (fixed-size) box? */
  fits(kind: 'ar' | 'en', text: string): boolean {
    const el = kind === 'ar' ? this.arEl : this.enEl;
    const max = parseFloat(el.style.height);
    if (el.style.display === 'none' || !max) return true;
    const old = el.textContent;
    el.textContent = text;
    const ok = el.scrollHeight <= max + 1;
    el.textContent = old;
    return ok;
  }

  /** The end of the text that fits, cut at a word (only for text too long for the box). */
  private fit(kind: 'ar' | 'en', text: string): string {
    if (!text || this.fits(kind, text)) return text;
    const words = text.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const t = `… ${words.slice(i).join(' ')}`;
      if (this.fits(kind, t)) return t;
    }
    return words[words.length - 1];
  }

  /** Whole captions (saved transcript, private mode): each one replaces the last. */
  show(ar: string, en: string) {
    this.setMode('pop');
    this.position();
    const w = this.ov.offsetWidth;
    if (this.fittedW !== w) {
      // The player changed size (fullscreen, theatre mode): fit the text again.
      this.fittedW = w;
      this.arText = this.enText = '\u0000';
    }
    if (this.arText !== ar) this.arEl.textContent = this.fit('ar', (this.arText = ar));
    if (this.enText !== en) this.enEl.textContent = this.fit('en', (this.enText = en));
    this.setVisible(!!(ar || en));
  }

  clear() {
    this.show('', '');
  }

  /**
   * Live captions, like live TV: words are added at the end of the bottom line as they come; a full line moves up
   * and the oldest disappears. Finished lines never reflow, and the box never changes size.
   */
  rollAppend(kind: 'ar' | 'en', words: string[], newLine = false) {
    this.setMode('roll');
    this.position();
    const el = kind === 'ar' ? this.arEl : this.enEl;
    if (!words.length || el.style.display === 'none') return;
    let line = el.lastElementChild as HTMLDivElement | null;
    if (!line || (newLine && line.textContent)) line = this.newLine(el);
    for (const w of words) {
      const span = document.createElement('span');
      span.className = 'fresh';
      span.textContent = line.textContent ? ` ${w}` : w;
      line.append(span);
      if (line.childNodes.length > 1 && line.scrollWidth > line.clientWidth + 1) {
        span.remove();
        line = this.newLine(el);
        span.textContent = w;
        line.append(span);
      }
    }
    const rows = this.rows(kind);
    while (el.children.length > rows) el.firstElementChild!.remove();
    this.setVisible(true);
  }

  /** Live captions: the speaker stopped for a while, fade the box out. */
  rollClear() {
    if (this.mode !== 'roll') return;
    this.arEl.replaceChildren();
    this.enEl.replaceChildren();
    this.setVisible(false);
  }

  private newLine(el: HTMLDivElement) {
    const line = document.createElement('div');
    line.className = 'line';
    el.append(line);
    return line;
  }

  private setMode(m: 'pop' | 'roll') {
    if (this.mode === m) return;
    this.mode = m;
    this.box.classList.toggle('roll', m === 'roll');
    this.arEl.replaceChildren();
    this.enEl.replaceChildren();
    this.arText = this.enText = '';
  }

  private setVisible(on: boolean) {
    this.visible = on;
    this.ov.classList.toggle('hide', !(this.enabled && this.visible));
  }

  /** Lines per language: 2 of English and 1 of Arabic live (2 of Arabic if that's all that's shown). */
  private rows(kind: 'ar' | 'en') {
    if (kind === 'en') return 2;
    return this.mode === 'roll' && this.showLangs === 'both' ? 1 : 2;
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
    // English is the main line (YouTube-caption size); Arabic sits above it, a touch smaller.
    const enSize = Math.round(Math.max(16, Math.min(34, r.width / 42)) * this.scale);
    const arSize = Math.round(enSize * (this.showLangs === 'ar' ? 1.1 : 0.92));
    const s = this.ov.style;
    s.left = `${Math.round(r.left + (r.width - w) / 2)}px`;
    s.width = `${w}px`;
    // Sit above YouTube's control bar, and above YouTube's own captions when those are on.
    let bottom = Math.max(8, window.innerHeight - r.bottom + Math.max(48, r.height * 0.1));
    const cc = document.querySelector<HTMLElement>('.ytp-caption-window-container .caption-window');
    if (cc && cc.textContent?.trim()) {
      const c = cc.getBoundingClientRect();
      if (c.height && c.bottom > r.top && c.top < r.bottom) bottom = Math.max(bottom, window.innerHeight - c.top + 6);
    }
    s.bottom = `${Math.round(bottom)}px`;
    // A fixed box: always the same width, and the same height for the same number of lines.
    const bw = `${w}px`;
    if (this.box.style.width !== bw) this.box.style.width = bw;
    this.setArea(this.arEl, arSize, 1.5, this.rows('ar'));
    this.setArea(this.enEl, enSize, 1.3, this.rows('en'));
  }

  private setArea(el: HTMLDivElement, size: number, lh: number, lines: number) {
    const fs = `${size}px`;
    const line = Math.ceil(size * lh);
    const lhs = `${line}px`;
    const h = `${line * lines}px`;
    if (el.style.fontSize !== fs) el.style.fontSize = fs;
    if (el.style.lineHeight !== lhs) el.style.lineHeight = lhs;
    if (el.style.height !== h) el.style.height = h;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.host.remove();
  }
}
