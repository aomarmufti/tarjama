// Floating box: a small window you can drag anywhere, resize, and zoom, showing the live line and the last few.
import { AR_FONT, UI_FONT } from './styles';

export interface FloatPrefs {
  x: number; // left, fraction of viewport width
  y: number; // top, fraction of viewport height
  w: number; // px
  h: number; // px
  font: number; // English font size, px (Arabic is a bit bigger)
  show: 'both' | 'en' | 'ar';
}

// Top-left by default, clear of the subtitles at the bottom of the video.
export const DEFAULT_FLOAT: FloatPrefs = { x: 0.02, y: 0.1, w: 480, h: 200, font: 17, show: 'both' };

const CSS = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; }
.box {
  position: fixed; z-index: 2147483646; display: flex; flex-direction: column;
  min-width: 220px; min-height: 90px; max-width: 96vw; max-height: 90vh;
  resize: both; overflow: hidden;
  border-radius: 16px; color: #f2f7f5; font-family: ${UI_FONT};
  background: rgba(10, 15, 14, 0.86);
  backdrop-filter: blur(14px) saturate(140%); -webkit-backdrop-filter: blur(14px) saturate(140%);
  border: 1px solid rgba(255,255,255,0.1);
  box-shadow: 0 18px 50px rgba(0,0,0,0.45);
  -webkit-font-smoothing: antialiased;
}
.box.hide { display: none; }
.bar {
  flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px;
  cursor: grab; user-select: none; touch-action: none;
  font-size: 11px; font-weight: 700; letter-spacing: .08em; color: #93a8a1; text-transform: uppercase;
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
.bar.dragging { cursor: grabbing; }
.bar .dot { width: 7px; height: 7px; border-radius: 50%; background: #64748b; }
.box.live .bar .dot { background: #10b981; box-shadow: 0 0 8px #10b981; }
.bar .grow { flex: 1; }
.bar button {
  height: 24px; min-width: 26px; padding: 0 7px; border-radius: 7px; border: 1px solid rgba(255,255,255,0.1);
  background: rgba(255,255,255,0.05); color: #f2f7f5; font: 700 11px ${UI_FONT}; cursor: pointer;
}
.bar button:hover { background: rgba(255,255,255,0.12); }
.lines {
  flex: 1; overflow-y: auto; padding: 8px 14px 10px; scroll-behavior: smooth;
  /* older lines fade out at the top instead of being cut through the middle */
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 36px); mask-image: linear-gradient(to bottom, transparent 0, #000 36px);
}
.lines::-webkit-scrollbar { width: 6px; }
.lines::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 6px; }
.line { padding: 5px 0; opacity: .55; transition: opacity .2s; }
.line.last, .line.now { opacity: 1; }
.ar { font-family: ${AR_FONT}; direction: rtl; text-align: right; line-height: 1.6; color: #fff; }
.en { line-height: 1.4; color: #f4e3b5; }
/* New words and translations fade in where they'll stay: nothing is rewritten once it's on screen. */
.fresh { animation: fresh .35s ease-out; }
@keyframes fresh { from { opacity: 0; } to { opacity: 1; } }
.now:empty, .ar:empty, .en:empty { display: none; }
.box[data-show="en"] .ar, .box[data-show="ar"] .en { display: none; }
.hint { color: #93a8a1; font-size: 13px; padding: 6px 0; }
`;

export class FloatBox {
  private host = document.createElement('tarjama-float');
  private box: HTMLDivElement;
  private lines: HTMLDivElement;
  private now: HTMLDivElement;
  private nowAr: HTMLDivElement;
  private nowEn: HTMLDivElement;
  private hint: HTMLDivElement;
  private items = new Map<number, { el: HTMLDivElement; en: HTMLDivElement }>();
  private stickBottom = true;

  constructor(
    private prefs: FloatPrefs,
    private savePrefs: (p: FloatPrefs) => void,
    private onClose: () => void,
    private getVideo: () => HTMLVideoElement | null,
  ) {
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.box = document.createElement('div');
    this.box.className = 'box hide';
    this.box.innerHTML = `<div class="bar"><span class="dot"></span><span>Tarjama</span><span class="grow"></span>
      <button data-a="show" title="Show Arabic, English or both"></button>
      <button data-a="smaller" title="Smaller text">A−</button><button data-a="bigger" title="Bigger text">A+</button>
      <button data-a="close" title="Hide the floating box">✕</button></div>
      <div class="lines"><div class="hint">Lines appear here as they're spoken. Drag the top bar to move me, drag my corner to resize.</div><div class="line now"><div class="ar"></div><div class="en"></div></div></div>`;
    root.append(style, this.box);
    this.lines = this.box.querySelector('.lines')!;
    this.hint = this.box.querySelector('.hint')!;
    this.now = this.box.querySelector('.now')!;
    this.nowAr = this.now.querySelector('.ar')!;
    this.nowEn = this.now.querySelector('.en')!;
    document.documentElement.append(this.host);
    this.applyPrefs();

    const bar = this.box.querySelector<HTMLDivElement>('.bar')!;
    bar.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('button')?.dataset.a;
      if (a === 'close') this.onClose();
      else if (a === 'bigger' || a === 'smaller') {
        this.prefs.font = Math.max(11, Math.min(40, this.prefs.font + (a === 'bigger' ? 2 : -2)));
        this.applyPrefs();
        this.savePrefs(this.prefs);
      } else if (a === 'show') {
        this.prefs.show = this.prefs.show === 'both' ? 'en' : this.prefs.show === 'en' ? 'ar' : 'both';
        this.applyPrefs();
        this.savePrefs(this.prefs);
      }
    });
    // Drag by the top bar.
    let drag: { dx: number; dy: number } | null = null;
    bar.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const r = this.box.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('dragging');
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const r = this.box.getBoundingClientRect();
      const x = Math.min(window.innerWidth - 60, Math.max(-r.width + 80, e.clientX - drag.dx));
      const y = Math.min(window.innerHeight - 40, Math.max(0, e.clientY - drag.dy));
      this.prefs.x = x / window.innerWidth;
      this.prefs.y = y / window.innerHeight;
      this.box.style.left = `${x}px`;
      this.box.style.top = `${y}px`;
    });
    bar.addEventListener('pointerup', () => {
      if (!drag) return;
      drag = null;
      bar.classList.remove('dragging');
      this.savePrefs(this.prefs);
    });
    // Resizing (CSS resize handle): remember the size.
    let resizeTimer = 0;
    new ResizeObserver(() => {
      if (this.box.classList.contains('hide')) return;
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const w = Math.round(this.box.offsetWidth);
        const h = Math.round(this.box.offsetHeight);
        if (w && h && (w !== this.prefs.w || h !== this.prefs.h)) {
          this.prefs.w = w;
          this.prefs.h = h;
          this.savePrefs(this.prefs);
        }
      }, 300);
    }).observe(this.box);
    // Follow the newest line unless the user scrolled up to read.
    this.lines.addEventListener('scroll', () => {
      this.stickBottom = this.lines.scrollHeight - this.lines.scrollTop - this.lines.clientHeight < 30;
    });
    // Stay visible in fullscreen.
    document.addEventListener('fullscreenchange', () => {
      const fs = document.fullscreenElement;
      (fs && fs.contains(this.getVideo()) ? fs : document.documentElement).append(this.host);
    });
    window.addEventListener('resize', () => this.applyPrefs());
  }

  private applyPrefs() {
    const p = this.prefs;
    const s = this.box.style;
    s.left = `${Math.min(window.innerWidth - 80, Math.max(0, p.x * window.innerWidth))}px`;
    s.top = `${Math.min(window.innerHeight - 40, Math.max(0, p.y * window.innerHeight))}px`;
    s.width = `${p.w}px`;
    s.height = `${p.h}px`;
    this.box.dataset.show = p.show;
    this.lines.style.fontSize = `${p.font}px`;
    this.box.querySelectorAll<HTMLElement>('.ar').forEach((e) => (e.style.fontSize = `${Math.round(p.font * 1.3)}px`));
    (this.box.querySelector('[data-a="show"]') as HTMLElement).textContent = p.show === 'both' ? 'ع + En' : p.show === 'en' ? 'En' : 'ع';
  }

  setVisible(on: boolean) {
    this.box.classList.toggle('hide', !on);
    if (on) this.applyPrefs();
  }

  setLive(on: boolean) {
    this.box.classList.toggle('live', on);
  }

  /** The sentence being spoken right now (changes as more words arrive). */
  setNow(ar: string, en: string) {
    const had = this.nowAr.textContent || '';
    if (had !== ar) {
      if (had && ar.startsWith(had)) this.nowAr.append(fresh(ar.slice(had.length))); // only the new words fade in
      else this.nowAr.replaceChildren(...(ar ? [fresh(ar)] : []));
    }
    const hadEn = this.nowEn.textContent || '';
    if (hadEn !== en) {
      if (hadEn && en.startsWith(hadEn)) this.nowEn.append(fresh(en.slice(hadEn.length)));
      else this.nowEn.replaceChildren(...(en ? [fresh(en)] : []));
    }
    if (ar) this.hint.remove();
    this.follow();
  }

  addLine(id: number, ar: string, en: string | null) {
    this.hint.remove();
    const el = document.createElement('div');
    el.className = 'line';
    const a = document.createElement('div');
    a.className = 'ar';
    a.textContent = ar;
    a.style.fontSize = `${Math.round(this.prefs.font * 1.3)}px`;
    const e = document.createElement('div');
    e.className = 'en';
    e.textContent = en ?? '';
    el.append(a, e);
    this.lines.insertBefore(el, this.now);
    this.lines.querySelectorAll('.line.last').forEach((x) => x.classList.remove('last'));
    el.classList.add('last');
    this.items.set(id, { el, en: e });
    // Keep it light: only the recent past.
    while (this.items.size > 40) {
      const [k, v] = this.items.entries().next().value!;
      v.el.remove();
      this.items.delete(k);
    }
    this.follow();
  }

  setLineAr(id: number, ar: string) {
    const it = this.items.get(id);
    const a = it?.el.querySelector('.ar');
    if (a) a.textContent = ar;
    this.follow();
  }

  setLineEn(id: number, en: string) {
    const it = this.items.get(id);
    if (it && it.en.textContent !== en) {
      it.en.textContent = en;
      it.en.classList.remove('fresh');
      void it.en.offsetWidth;
      it.en.classList.add('fresh');
    }
    this.follow();
  }

  clear() {
    for (const v of this.items.values()) v.el.remove();
    this.items.clear();
    this.setNow('', '');
  }

  private follow() {
    if (this.stickBottom) this.lines.scrollTop = this.lines.scrollHeight;
  }
}

function fresh(text: string) {
  const s = document.createElement('span');
  s.className = 'fresh';
  s.textContent = text;
  return s;
}
