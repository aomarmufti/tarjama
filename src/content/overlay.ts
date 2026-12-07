// Subtitle overlay drawn over the video (follows the player, including fullscreen).
import { OVERLAY_CSS } from './styles';

export class SubtitleOverlay {
  private host = document.createElement('tarjama-subtitles');
  private root: ShadowRoot;
  private ov: HTMLDivElement;
  private arEl: HTMLDivElement;
  private enEl: HTMLDivElement;
  private raf = 0;
  private visible = false;
  private enabled = true;
  private scale = 1;

  constructor(private getVideo: () => HTMLVideoElement | null) {
    this.root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    this.ov = document.createElement('div');
    this.ov.className = 'ov hide';
    const box = document.createElement('div');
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
    this.arEl.style.display = show === 'en' ? 'none' : '';
    this.enEl.style.display = show === 'ar' ? 'none' : '';
  }

  show(ar: string, en: string) {
    if (this.arEl.textContent !== ar) this.arEl.textContent = ar;
    if (this.enEl.textContent !== en) this.enEl.textContent = en;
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
    if (!v || !this.visible) return;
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
    this.arEl.style.fontSize = `${arSize}px`;
    this.enEl.style.fontSize = `${enSize}px`;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.host.remove();
  }
}
