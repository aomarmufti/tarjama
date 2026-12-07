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

  /** Would this text fit in its (fixed-size) area of the box? */
  fits(kind: 'ar' | 'en', text: string): boolean {
    const el = kind === 'ar' ? this.arEl : this.enEl;
    if (el.style.display === 'none' || !el.clientHeight) return true;
    const old = el.textContent;
    el.textContent = text;
    const ok = el.scrollHeight <= el.clientHeight + 1;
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

  show(ar: string, en: string) {
    this.position();
    if (this.fittedW !== this.box.offsetWidth) {
      // The player changed size (fullscreen, theatre mode): fit the text again.
      this.fittedW = this.box.offsetWidth;
      this.arText = this.enText = '\u0000';
    }
    if (this.arText !== ar) this.arEl.textContent = this.fit('ar', (this.arText = ar));
    if (this.enText !== en) this.enEl.textContent = this.fit('en', (this.enText = en));
    this.visible = !!(ar || en);
    this.ov.classList.toggle('hide', !(this.enabled && this.visible));
  }

  clear() {
    this.show('', '');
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
    const w = Math.min(r.width * 0.86, 1100);
    const arSize = Math.round(Math.max(17, Math.min(34, r.width / 30)) * this.scale);
    const enSize = Math.round(arSize * (this.arEl.style.display === 'none' ? 0.85 : 0.68));
    const s = this.ov.style;
    s.left = `${r.left + (r.width - w) / 2}px`;
    s.width = `${w}px`;
    // sit above YouTube's control bar
    s.bottom = `${Math.max(8, window.innerHeight - r.bottom + Math.max(48, r.height * 0.1))}px`;
    // The box keeps one size (2 lines per language, 3 if only one is shown): text appears in place instead of the
    // box growing and shrinking around every word.
    const lines = this.showLangs === 'both' ? 2 : 3;
    const box = `${w}px`;
    if (this.box.style.width !== box) this.box.style.width = box;
    this.setArea(this.arEl, arSize, 1.6, lines);
    this.setArea(this.enEl, enSize, 1.4, lines);
  }

  private setArea(el: HTMLDivElement, size: number, lh: number, lines: number) {
    const fs = `${size}px`;
    const h = `${Math.ceil(size * lh * lines)}px`;
    if (el.style.fontSize !== fs) el.style.fontSize = fs;
    if (el.style.height !== h) el.style.height = h;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.host.remove();
  }
}
