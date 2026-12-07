// Tarjama content script: edge tab + panel UI, audio capture, live subtitles and per-video cache.
import { encodePcm16, VadChunker } from '../shared/audio';
import { DEFAULT_SETTINGS, DIALECTS, type EnginePlan, type FromEngine, type Quality, type Settings } from '../shared/types';
import { VideoAudioCapture } from './capture';
import { DEFAULT_FLOAT, FloatBox } from './float';
import { InstantRecognizer, instantSupported } from './instant';
import { Settler } from '../shared/settle';
import { SubtitleOverlay } from './overlay';
import { PANEL_CSS } from './styles';

if (!(window as any).__tarjama) {
  (window as any).__tarjama = true;
  void main();
}

interface Segment {
  id: number;
  t0: number;
  t1: number;
  ar: string;
  en: string | null;
  lag?: number;
}

const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);

const icons = {
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

const fmtTime = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

function findVideo(): HTMLVideoElement | null {
  const yt = document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video, video.html5-main-video');
  if (yt) return yt;
  let best: HTMLVideoElement | null = null;
  let area = 0;
  document.querySelectorAll('video').forEach((v) => {
    const r = v.getBoundingClientRect();
    if (r.width * r.height > area) {
      area = r.width * r.height;
      best = v;
    }
  });
  return best;
}

function currentVideoKey(v: HTMLVideoElement | null): string {
  if (IS_YT) {
    const u = new URL(location.href);
    const id = u.searchParams.get('v') || u.pathname.match(/\/(shorts|live|embed)\/([\w-]{6,})/)?.[2];
    if (id) return `yt:${id}`;
  }
  return `url:${location.origin}${location.pathname}|${v?.currentSrc ?? ''}`;
}

async function loadSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

async function main() {
  const settings = await loadSettings();
  const save = () => chrome.storage.local.set({ settings });

  // ---------------- UI ----------------
  const host = document.createElement('tarjama-panel');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = el('style');
  style.textContent = PANEL_CSS;
  const root = el('div', 'root');
  root.dataset.state = 'idle';

  const tab = el('div', 'tab', `<div class="glyph">ت</div><div class="word">TARJAMA</div><div class="pulse"></div>`);
  tab.title = 'Tarjama: live Arabic → English (Alt+Shift+T)';

  const panel = el('div', 'panel');
  const head = el('div', 'head');
  head.append(el('div', 'logo', 'ت'));
  const titles = el('div', 'titles', `<div class="title">Tarjama</div><div class="subtitle">Live Arabic → English</div>`);
  const gearBtn = el('button', 'icon-btn', icons.gear);
  gearBtn.title = 'Settings';
  const closeBtn = el('button', 'icon-btn', icons.close);
  closeBtn.title = 'Hide panel';
  head.append(titles, gearBtn, closeBtn);

  const status = el('div', 'status');
  const chip = el('span', 'chip', `<span class="dot"></span><span class="label">Ready when you are</span>`);
  const engineLbl = el('span', 'engine', '');
  status.append(chip, engineLbl);
  const progress = el('div', 'progress', '<i></i>');
  const notice = el('div', 'notice');

  const feed = el('div', 'feed');
  const empty = el(
    'div',
    'empty',
    `<div class="big">ع</div><p>Press <b>Start</b> and play an Arabic video.<br/>Arabic and English appear here and as subtitles on the video.</p>`,
  );
  feed.append(empty);

  const foot = el('div', 'foot');
  const row = el('div', 'row');
  const goBtn = el('button', 'go', `${icons.play}<span>Start translating</span>`);
  const dialectSel = el('select');
  dialectSel.title = 'Dialect (helps the translator)';
  for (const d of DIALECTS) {
    const o = el('option');
    o.value = d.id;
    o.textContent = d.label;
    dialectSel.append(o);
  }
  dialectSel.value = settings.dialect;
  row.append(goBtn, dialectSel);
  const toggles = el('div', 'toggles');
  const idleLag = () => (settings.engine === 'instant' ? 'Instant: words appear as spoken' : 'Runs free on this computer');
  const lag = el('span', 'lag', idleLag());
  const floatSwitch = el('label', 'switch', `<span>Floating box</span><input type="checkbox"><span class="track"></span>`);
  const floatInput = floatSwitch.querySelector('input')!;
  floatInput.checked = settings.showFloat;
  const ccSwitch = el('label', 'switch', `<span>On video</span><input type="checkbox"><span class="track"></span>`);
  const ccInput = ccSwitch.querySelector('input')!;
  ccInput.checked = settings.showOverlay;
  const switches = el('div', 'row');
  switches.style.gap = '14px';
  switches.append(floatSwitch, ccSwitch);
  toggles.append(lag, switches);
  foot.append(row, toggles);

  // Settings sheet
  const sheet = el('div', 'sheet');
  const qualities: { id: Quality; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'fast', label: 'Fast' },
    { id: 'balanced', label: 'Balanced' },
    { id: 'best', label: 'Best' },
  ];
  const segCtl = el('div', 'seg-ctl');
  for (const q of qualities) {
    const b = el('button', settings.quality === q.id ? 'on' : '', q.label);
    b.dataset.q = q.id;
    segCtl.append(b);
  }
  const sheetHead = el('div', 'row');
  const sheetTitle = el('div', 'titles', `<h3>Settings</h3>`);
  const sheetClose = el('button', 'icon-btn', icons.down);
  sheetHead.append(sheetTitle, sheetClose);
  const chromeTr = el('label', 'switch', `<input type="checkbox"><span class="track"></span>`);
  const chromeTrInput = chromeTr.querySelector('input')!;
  chromeTrInput.checked = settings.useChromeTranslator;
  const chromeField = el('div', 'field');
  chromeField.append(el('span', '', "Use Chrome's built-in translator when available"), chromeTr);
  const betterTr = el('label', 'switch', `<input type="checkbox"><span class="track"></span>`);
  const betterTrInput = betterTr.querySelector('input')!;
  betterTrInput.checked = settings.betterTranslation;
  const betterField = el('div', 'field');
  betterField.append(el('span', '', 'Better, dialect-aware translations (adds 1–4 s)'), betterTr);
  betterTrInput.onchange = () => {
    settings.betterTranslation = betterTrInput.checked;
    save();
    if (running) {
      stop();
      void start();
    }
  };
  const engineCtl = el('div', 'seg-ctl');
  engineCtl.style.gridTemplateColumns = '1fr 1fr';
  for (const [id, label] of [['instant', 'Instant (online)'], ['private', 'Private (this computer)']] as const) {
    const b = el('button', settings.engine === id ? 'on' : '', label);
    b.dataset.engine = id;
    engineCtl.append(b);
  }
  const engineHint = el('p', 'hint');
  const privateOnly = el('div');
  const privacyLine = el('div', 'privacy');
  const renderEngine = () => {
    engineCtl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.engine === settings.engine));
    engineHint.innerHTML =
      settings.engine === 'instant'
        ? "<b>Instant</b> uses Chrome's speech recognition, like Google Translate: words appear while they're spoken, even on a slow computer. The video's sound is sent to Google for this. Translation still happens on your computer."
        : '<b>Private</b> runs the Whisper speech model on your computer: nothing is uploaded, but subtitles arrive a few seconds after the speech (more on slower computers).';
    privateOnly.style.display = settings.engine === 'private' ? '' : 'none';
    privacyLine.innerHTML =
      settings.engine === 'instant'
        ? `${icons.lock}<span>Instant mode sends the video's sound to Google's speech service. Switch to Private to keep everything on this computer. Free either way.</span>`
        : `${icons.lock}<span>Everything runs on this computer. Audio and text are never uploaded, and it costs nothing.</span>`;
    if (!running) lag.textContent = idleLag();
  };
  engineCtl.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    settings.engine = b.dataset.engine as Settings['engine'];
    save();
    renderEngine();
    if (running) {
      stop();
      void start();
    }
  };
  // Subtitles on the video: size and languages.
  const ovField = el('div', 'field');
  const ovCtl = el('div', 'mini-row');
  const ovSmaller = el('button', 'mini', 'A−');
  const ovSize = el('span', 'mini-val');
  const ovBigger = el('button', 'mini', 'A+');
  const ovShowBtn = el('button', 'mini');
  ovCtl.append(ovSmaller, ovSize, ovBigger, ovShowBtn);
  ovField.append(el('span', '', 'Subtitles on video'), ovCtl);
  const renderOv = () => {
    ovSize.textContent = `${Math.round(settings.overlaySize * 100)}%`;
    ovShowBtn.textContent = settings.overlayShow === 'both' ? 'ع + En' : settings.overlayShow === 'en' ? 'En' : 'ع';
    ovShowBtn.title = 'Show Arabic, English or both on the video';
    overlay.setStyle(settings.overlaySize, settings.overlayShow);
  };
  const resizeOv = (d: number) => {
    settings.overlaySize = Math.round(Math.max(0.5, Math.min(1.8, settings.overlaySize + d)) * 10) / 10;
    renderOv();
    save();
  };
  ovSmaller.onclick = () => resizeOv(-0.1);
  ovBigger.onclick = () => resizeOv(0.1);
  ovShowBtn.onclick = () => {
    settings.overlayShow = settings.overlayShow === 'both' ? 'en' : settings.overlayShow === 'en' ? 'ar' : 'both';
    renderOv();
    save();
  };
  const clearBtn = el('button', 'ghost', 'Clear saved transcript for this video');
  const checkBtn = el('button', 'ghost', 'Check my computer: which setting runs live?');
  checkBtn.onclick = () => chrome.runtime.sendMessage({ type: 'open-check' });
  privateOnly.append(
    el(
      'p',
      'hint',
      '<b>Speech model.</b> Auto starts with <i>Best</i> (Whisper large-v3-turbo) if your computer has a graphics card, otherwise <i>Balanced</i>, and steps down automatically if it can\'t keep up live. Bigger models are more accurate but slower, and download more the first time (Best ≈ 0.8 GB, Balanced ≈ 0.25 GB, Fast ≈ 0.08 GB, cached afterwards).',
    ),
    segCtl,
    checkBtn,
  );
  sheet.style.overflowY = 'auto';
  sheet.append(
    sheetHead,
    engineCtl,
    engineHint,
    ovField,
    privateOnly,
    chromeField,
    el('p', 'hint', 'Chrome\'s translator runs on your computer and is very fast. When it isn\'t ready, Tarjama uses its own quick translator, or a slower dialect-aware one (NLLB) if you turn that on.'),
    betterField,
    clearBtn,
    privacyLine,
  );

  panel.append(head, status, progress, notice, feed, foot, sheet);
  root.append(tab, panel);
  shadow.append(style, root);
  document.documentElement.append(host);

  const overlay = new SubtitleOverlay(findVideo);
  overlay.setEnabled(settings.showOverlay);
  renderOv();
  const floatBox = new FloatBox(
    { ...DEFAULT_FLOAT, ...(settings.float || {}) },
    (p) => {
      settings.float = { ...p };
      save();
    },
    () => {
      settings.showFloat = false;
      floatInput.checked = false;
      save();
      updateFloat();
    },
    findVideo,
  );
  function updateFloat() {
    floatBox.setVisible(settings.showFloat && (running || segments.length > 0));
  }
  floatInput.onchange = () => {
    settings.showFloat = floatInput.checked;
    save();
    updateFloat();
  };

  // ---------------- Tab: click to open, drag to move ----------------
  const placeTab = () => (tab.style.top = `calc(${(settings.tabY * 100).toFixed(2)}vh - 68px)`);
  placeTab();
  let drag: { y: number; startY: number; moved: boolean } | null = null;
  tab.addEventListener('pointerdown', (e) => {
    drag = { y: e.clientY, startY: settings.tabY, moved: false };
    tab.setPointerCapture(e.pointerId);
  });
  tab.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 4) {
      drag.moved = true;
      tab.classList.add('dragging');
    }
    if (drag.moved) {
      settings.tabY = Math.min(0.9, Math.max(0.1, drag.startY + dy / window.innerHeight));
      placeTab();
    }
  });
  tab.addEventListener('pointerup', () => {
    const wasDrag = drag?.moved;
    drag = null;
    tab.classList.remove('dragging');
    if (wasDrag) save();
    else setOpen(true);
  });

  function setOpen(open: boolean) {
    settings.panelOpen = open;
    panel.classList.toggle('open', open);
    tab.classList.toggle('hidden', open);
    save();
  }
  closeBtn.onclick = () => setOpen(false);
  gearBtn.onclick = () => sheet.classList.add('open');
  sheetClose.onclick = () => sheet.classList.remove('open');
  if (settings.panelOpen) setOpen(true);
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'toggle-panel') setOpen(!settings.panelOpen);
  });

  // "Check my computer" (or another tab) may save a new model/device: pick it up so our next save doesn't undo it.
  chrome.storage.onChanged.addListener((changes, area) => {
    const next = area === 'local' ? (changes.settings?.newValue as Partial<Settings> | undefined) : undefined;
    if (!next) return;
    settings.quality = next.quality ?? settings.quality;
    settings.engine = next.engine ?? settings.engine;
    settings.device = next.device;
    settings.autoCap = next.autoCap;
    segCtl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.q === settings.quality));
  });

  ccInput.onchange = () => {
    settings.showOverlay = ccInput.checked;
    overlay.setEnabled(settings.showOverlay);
    save();
  };
  dialectSel.onchange = () => {
    settings.dialect = dialectSel.value as Settings['dialect'];
    save();
    if (running && instant) {
      stop();
      void start();
    }
  };
  chromeTrInput.onchange = () => {
    settings.useChromeTranslator = chromeTrInput.checked;
    save();
  };
  segCtl.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    settings.quality = b.dataset.q as Quality;
    if (settings.quality === 'auto') delete settings.autoCap; // re-learn
    segCtl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    save();
    if (running) {
      stop();
      void start();
    }
  };

  function setState(state: 'idle' | 'loading' | 'live' | 'error', label: string, p?: number) {
    root.dataset.state = state;
    chip.querySelector('.label')!.textContent = label;
    chip.title = label;
    if (p !== undefined) (progress.firstElementChild as HTMLElement).style.width = `${Math.round(p * 100)}%`;
    tab.classList.toggle('live', state === 'live');
  }
  function showNotice(text: string, isErr = false) {
    notice.textContent = text;
    notice.classList.toggle('show', !!text);
    notice.classList.toggle('err', isErr);
  }

  // ---------------- Transcript state & cache ----------------
  let videoKey = currentVideoKey(findVideo());
  let segments: Segment[] = [];
  let segId = 0;
  const segEls = new Map<number, HTMLDivElement>();

  async function loadCache() {
    const k = `tx:${videoKey}`;
    const got = await chrome.storage.local.get(k);
    segments = ((got[k] as Omit<Segment, "id">[] | undefined) || []).map((s: Omit<Segment, 'id'>) => ({ ...s, id: ++segId }));
    renderAll();
    floatBox.clear();
    updateFloat();
  }
  let saveTimer = 0;
  function saveCache() {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const k = `tx:${videoKey}`;
      const data = segments.filter((s) => s.ar).map(({ t0, t1, ar, en }) => ({ t0, t1, ar, en }));
      if (data.length) chrome.storage.local.set({ [k]: data });
    }, 800);
  }
  clearBtn.onclick = async () => {
    await chrome.storage.local.remove(`tx:${videoKey}`);
    segments = [];
    renderAll();
    sheet.classList.remove('open');
  };

  function renderSeg(s: Segment) {
    let card = segEls.get(s.id);
    if (!card) {
      card = el('div', 'seg');
      card.dataset.id = String(s.id);
      card.onclick = () => {
        const v = findVideo();
        if (v) v.currentTime = Math.max(0, s.t0 - 0.3);
      };
      segEls.set(s.id, card);
    }
    const lagTxt = s.lag !== undefined ? ` · ${s.lag.toFixed(1)}s behind` : '';
    card.innerHTML = `<div class="meta"><span class="time">${fmtTime(s.t0)}</span><span>${lagTxt}</span></div>`;
    const ar = el('div', 'ar');
    ar.textContent = s.ar;
    const en = el('div', s.en === null ? 'en pending' : 'en');
    en.textContent = s.en ?? '';
    card.append(ar, en);
    return card;
  }
  function renderAll() {
    feed.innerHTML = '';
    segEls.clear();
    const sorted = [...segments].sort((a, b) => a.t0 - b.t0);
    if (!sorted.length) feed.append(empty);
    for (const s of sorted) feed.append(renderSeg(s));
  }
  // Follow the newest line, unless the user has scrolled up to read (then leave them alone for a while).
  let userScrollAt = 0;
  let autoScrolling = false;
  feed.addEventListener('scroll', () => {
    if (!autoScrolling) userScrollAt = performance.now();
  });
  feed.addEventListener('wheel', () => (userScrollAt = performance.now()), { passive: true });
  function follow(card?: HTMLElement) {
    if (performance.now() - userScrollAt < 6000) return;
    autoScrolling = true;
    if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    else feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    setTimeout(() => (autoScrolling = false), 600);
  }
  function insertSeg(s: Segment) {
    empty.remove();
    const card = renderSeg(s);
    // keep the feed in media-time order
    const after = [...feed.querySelectorAll<HTMLDivElement>('.seg')].find((c) => {
      const o = segments.find((x) => x.id === Number(c.dataset.id));
      return o && o.t0 > s.t0;
    });
    feed.insertBefore(card, after ?? null);
    if (!after) follow();
  }

  // What to show right now: the segment covering the playhead (synced), else the newest live line.
  let lastLiveId = -1;
  let lastLiveAt = 0;
  let currentId = -1;
  setInterval(() => {
    const v = findVideo();
    if (!v) return;
    const t = v.currentTime;
    let cur = segments.find((s) => t >= s.t0 - 0.15 && t <= s.t1 + 0.6);
    if (!cur && running && performance.now() - lastLiveAt < 7000) cur = segments.find((s) => s.id === lastLiveId);
    if (instant) settler.tick(performance.now()); // words settle with time; silence = the speaker paused
    if (!renderInstantOverlay()) {
      if (cur) overlay.show(tail(cur.ar, 160), tail(cur.en ?? '', 220));
      else overlay.clear();
    }
    if (!running) floatBox.setNow(cur?.ar ?? '', cur?.en ?? '');
    const id = cur?.id ?? -1;
    if (id !== currentId) {
      segEls.get(currentId)?.classList.remove('current');
      segEls.get(id)?.classList.add('current');
      currentId = id;
      if (!running) follow(segEls.get(id));
    }
  }, 150);

  // ---------------- Engine session ----------------
  let running = false;
  let port: chrome.runtime.Port | null = null;
  let capture: VideoAudioCapture | null = null;
  let chunker: VadChunker | null = null;
  let translator: any = null;
  let plan: EnginePlan | null = null;
  let instant: InstantRecognizer | null = null;
  // Instant mode. Google's guesses keep changing, so the Settler only lets through words that have stopped changing,
  // and groups them into short phrases that are each translated once: what's on screen only ever grows.
  // Google returns its first guess at a word roughly this long after it's spoken (an estimate: it can't be measured
  // from here). Added to every "behind" figure so the number shown is honest, and used to time saved lines.
  const RECOGNITION_DELAY = 0.5;
  /** When (performance.now) each live line's first word was heard, for measuring how far behind its caption is. */
  const heardAt = new Map<number, number>();
  let instantId = 0;
  const settler = new Settler((text, from, to) => {
    const v = findVideo();
    if (v) addInstantLine(v, text, from, to);
    showLiveWords();
  });
  /** Show the settled words of the phrase in progress (floating box + video). */
  function showLiveWords() {
    floatBox.setNow(settler.shown, '');
    renderInstantOverlay();
  }
  // On the video, like YouTube captions: one finished phrase at a time (Arabic with its English), shown whole and
  // replaced by the next, instead of a growing block of text. The words still settling show in the floating box.
  // A caption is one or more finished lines; its text is read from them, so a line that gets a better
  // translation (a leftover word joined it) updates the caption in place.
  let caption: { segs: Segment[]; at: number; hold: number } | null = null;
  let captionQueue: Segment[] = [];
  const words = (t: string) => (t ? t.split(/\s+/).length : 0);
  const capAr = (segs: Segment[]) => segs.map((x) => x.ar).join(' ');
  const capEn = (segs: Segment[]) => segs.map((x) => shownEn.get(x.id) ?? '').filter(Boolean).join(' ');
  /** English as first shown for each live line. A later, better translation (after a leftover word joined the
   * line) replaces it on screen only if it just adds to the end; otherwise only the saved transcript gets it. */
  const shownEn = new Map<number, string>();
  const core = (t: string) => t.replace(/[\s.,!?…]+$/, '').toLowerCase();
  function updateShownEn(s: Segment): boolean {
    const old = shownEn.get(s.id);
    if (!s.en || (old !== undefined && !core(s.en).startsWith(core(old)))) return false;
    shownEn.set(s.id, s.en);
    return true;
  }
  function showCaption(seg: Segment) {
    if (!caption?.segs.includes(seg) && !captionQueue.includes(seg)) captionQueue.push(seg);
    renderInstantOverlay();
  }
  /** Put the next caption up, but give the current one time to be read first (unless we're falling behind). */
  function nextCaption() {
    while (captionQueue.length) {
      const now = performance.now();
      const seg = captionQueue[0];
      const cur = caption && now - caption.at < caption.hold ? caption : null;
      const curEn = cur ? capEn(cur.segs) || capAr(cur.segs) : '';
      const minRead = cur ? Math.min(2500, 900 + 120 * words(curEn)) : 0;
      const young = cur && now - cur.at < minRead;
      // A tiny phrase, or one arriving while the current caption is still being read, joins it if both fit.
      const joined = cur ? [...cur.segs, seg] : [seg];
      const small = words(seg.en || seg.ar) <= 3 || words(curEn) <= 3;
      const join = cur && (small || young) && overlay.fits('ar', capAr(joined)) && overlay.fits('en', capEn(joined));
      if (!join && young && captionQueue.length < 3) return; // wait a moment
      captionQueue.shift();
      noteInstantLag(seg); // measured when it's actually on the video
      const segs = join ? joined : [seg];
      // On screen until the next caption, or long enough to read once the speaker stops.
      const hold = Math.min(7000, 2500 + 300 * words(capEn(segs) || capAr(segs)));
      caption = join && cur ? { segs, at: cur.at, hold: hold + (now - cur.at) } : { segs, at: now, hold };
    }
  }

  function renderInstantOverlay(): boolean {
    if (!instant || !running) return false;
    nextCaption();
    if (caption && performance.now() - caption.at > caption.hold) caption = null;
    if (caption) overlay.show(capAr(caption.segs), capEn(caption.segs));
    else overlay.clear();
    return true;
  }
  const pending = new Map<number, Segment>();
  const lags: number[] = [];
  const asrMs: number[] = [];

  // Auto mode: if the model can't keep up with live speech, step down a level (and remember it).
  const speeds: number[] = [];
  let fallbackNotice = '';
  function checkSpeed(speed: number) {
    speeds.push(speed);
    if (speeds.length > 4) speeds.shift();
    root.dataset.speed = speed.toFixed(2);
    if (settings.quality !== 'auto' || !plan || plan.level === 'fast' || speeds.length < 2 || !port) return;
    const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    if (avg >= 1.6) return;
    const next = plan.level === 'best' ? 'balanced' : 'fast';
    const msg = `Switched to ${next === 'balanced' ? 'Balanced' : 'Fast'} so subtitles keep up: this computer was too slow for the bigger model. Choose a level in settings to override.`;
    showNotice(msg);
    setTimeout(() => notice.textContent === msg && showNotice(''), 12000);
    settings.autoCap = next;
    save();
    speeds.length = 0;
    port.postMessage({ type: 'init', quality: 'auto', cap: next, needMt: !translator, betterMt: settings.betterTranslation, device: settings.device });
  }

  function covered(t0: number, t1: number) {
    // true if a saved segment already covers most of this range (rewatching: nothing to do)
    let c = 0;
    for (const s of segments) c += Math.max(0, Math.min(t1, s.t1) - Math.max(t0, s.t0));
    return c / Math.max(0.1, t1 - t0) > 0.7;
  }

  const withTimeout = <T,>(p: Promise<T>, ms: number) =>
    Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  /**
   * Chrome's built-in on-device translator, used only once it is actually ready. Its language pack may need a
   * one-off download, so we never block on it: the bundled translator covers the gap.
   */
  let translatorPending: Promise<void> | null = null;
  async function setupChromeTranslator() {
    const T = (self as any).Translator;
    if (!settings.useChromeTranslator || !T || translator || translatorPending) return;
    try {
      const avail = await withTimeout<string>(T.availability({ sourceLanguage: 'ar', targetLanguage: 'en' }), 3000);
      if (avail === 'unavailable') return;
      // create() must be called while we still have the click's user activation
      const creating: Promise<any> = T.create({
        sourceLanguage: 'ar',
        targetLanguage: 'en',
        monitor(m: any) {
          m.addEventListener('downloadprogress', (e: any) => console.info(`[tarjama] Chrome translator download ${Math.round(e.loaded * 100)}%`));
        },
      });
      translatorPending = creating.then(
        (tr) => {
          translator = tr;
          console.info('[tarjama] Chrome translator ready');
          // The first translation is slow (the model loads): do it now, before the first real line needs it.
          trChain = trChain.then(() => tr.translate('السلام عليكم').catch(() => {}));
        },
        () => {},
      );
      await withTimeout(translatorPending, avail === 'available' ? 4000 : 1500).catch(() => {});
    } catch {
      /* not available: the bundled translator is used */
    }
  }

  async function translateSeg(s: Segment, chunkId: number) {
    const t = performance.now();
    try {
      const en = await translator.translate(s.ar);
      if (s.en !== null) return; // the bundled translator answered first
      s.en = en;
      pending.delete(-chunkId);
      finishSeg(s, performance.now() - t);
    } catch {
      /* leave it to the bundled translator, if it was asked */
    }
  }

  /** Instant mode: from when the phrase's first word was spoken to when its English is on screen. */
  function noteInstantLag(s: Segment) {
    const at = heardAt.get(s.id);
    heardAt.delete(s.id);
    const v = findVideo();
    if (at === undefined || !v || v.paused) return;
    noteLag(s, (performance.now() - at) / 1000 + RECOGNITION_DELAY);
    renderSeg(s);
  }

  function noteLag(s: Segment, seconds: number) {
    s.lag = Math.max(0, seconds);
    lags.push(s.lag);
    if (lags.length > 6) lags.shift();
    const avg = lags.reduce((a, b) => a + b, 0) / lags.length;
    lag.textContent = `≈ ${avg.toFixed(1)}s behind speech`;
    if (avg < 4 && notice.textContent?.startsWith('Your computer is falling')) showNotice('');
    root.dataset.lag = avg.toFixed(2);
  }

  function finishSeg(s: Segment, _ms: number) {
    const v = findVideo();
    if (v && !v.paused && !instant) noteLag(s, v.currentTime - s.t1); // instant mode measures when it's on screen
    renderSeg(s);
    if (s.en !== null && (!instant || updateShownEn(s))) floatBox.setLineEn(s.id, s.en);
    if (instant && s.en && running) {
      if (settings.showOverlay && settings.overlayShow !== 'ar') showCaption(s);
      else noteInstantLag(s);
    }
    saveCache();
  }

  function onEngine(msg: FromEngine) {
    if (msg.type === 'status' && instant) {
      if (msg.stage === 'error') showNotice(msg.message, true);
      else if (msg.stage === 'loading' && msg.progress !== undefined && msg.progress < 1) lag.textContent = `Getting translator ready… ${Math.round(msg.progress * 100)}%`;
      else lag.textContent = idleLag();
      return;
    }
    if (msg.type === 'status') {
      if (msg.plan) {
        plan = msg.plan;
        engineLbl.textContent = plan.label;
      }
      if (msg.stage === 'loading') setState('loading', msg.message, msg.progress);
      else if (msg.stage === 'ready') {
        setState('live', translator ? 'Listening · Chrome translator' : 'Listening');
        if (notice.textContent === fallbackNotice) {
          // keep "Switched to the CPU…" readable for a while after going live
          const shown = fallbackNotice;
          setTimeout(() => notice.textContent === shown && showNotice(''), 20000);
        } else showNotice('');
      } else {
        setState('error', 'Something went wrong');
        showNotice(msg.message, true);
      }
    } else if (msg.type === 'asr') {
      const s = pending.get(msg.id);
      pending.delete(msg.id);
      asrMs.push(msg.ms);
      if (asrMs.length > 8) asrMs.shift();
      root.dataset.asrMs = String(Math.round(asrMs.reduce((a, b) => a + b, 0) / asrMs.length));
      if (s) checkSpeed((s.t1 - s.t0) / Math.max(0.05, msg.ms / 1000));
      if (!s) return;
      if (!msg.text) return; // silence / music
      s.ar = msg.text;
      s.en = null;
      segments.push(s);
      lastLiveId = s.id;
      lastLiveAt = performance.now();
      insertSeg(s);
      floatBox.addLine(s.id, s.ar, null);
      pending.set(-msg.id, s); // the engine's 'mt' answer is keyed by chunk id
      if (translator) void translateSeg(s, msg.id);
    } else if (msg.type === 'mt') {
      const s = pending.get(-msg.id);
      pending.delete(-msg.id);
      if (!s || (s.en !== null && !instant)) return; // (private mode: Chrome's translator answered first)
      s.en = msg.text;
      finishSeg(s, msg.ms);
    } else if (msg.type === 'fallback') {
      // The graphics card stalled or crashed: remember, so next time starts straight on the CPU.
      settings.device = msg.device;
      if (settings.quality === 'auto') settings.autoCap = msg.level;
      else {
        settings.quality = msg.level;
        segCtl.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.q === msg.level));
      }
      speeds.length = 0;
      save();
      fallbackNotice = msg.message;
      showNotice(msg.message);
    } else if (msg.type === 'busy') {
      if (msg.queued >= 3 && settings.quality !== 'auto') showNotice('Your computer is falling a little behind. Switch to Fast (or Auto) in settings if the lag keeps growing.');
    }
  }

  async function start() {
    const v = findVideo();
    if (!v) {
      showNotice('No video found on this page yet. Open a video, then press Start.', true);
      return;
    }
    running = true;
    goBtn.className = 'go stop';
    goBtn.innerHTML = `${icons.stop}<span>Stop</span>`;
    setState('loading', 'Starting…', 0);
    showNotice('');
    updateFloat();

    await setupChromeTranslator(); // must run first: needs the click's user activation
    if (settings.engine === 'instant' && instantSupported()) return startInstant(v);
    return startPrivate(v);
  }

  /** Chrome's streaming speech recognition on the video's audio; Chrome's (or the bundled) translator for English. */
  async function startInstant(v: HTMLVideoElement) {
    engineLbl.textContent = translator ? 'Instant · Chrome translator' : 'Instant';
    if (!translator) {
      // No Chrome translator: the engine's bundled translator does the English (finished sentences only).
      const res = await chrome.runtime.sendMessage({ type: 'ensure-engine' }).catch(() => null);
      if (!running) return;
      if (res?.ok) {
        port = chrome.runtime.connect({ name: 'tarjama-engine' });
        port.onMessage.addListener(onEngine);
        port.onDisconnect.addListener(() => (port = null));
        port.postMessage({ type: 'init', quality: settings.quality, needMt: true, betterMt: settings.betterTranslation, mtOnly: true });
      }
    }
    const rec = new InstantRecognizer(v, settings.dialect, {
      onPartial: (text) => {
        if (!text) {
          settler.flush(); // the session ended mid-sentence: keep what we heard
          settler.reset();
        } else {
          settler.partial(text, performance.now());
          if (root.dataset.state !== 'live') setState('live', 'Listening · instant');
        }
        showLiveWords();
      },
      onFinal: (text) => {
        settler.final(text, performance.now());
        showLiveWords();
      },
      onFatal: (message) => {
        if (!running || instant !== rec) return;
        instant = null;
        resetLive();
        try {
          port?.disconnect();
        } catch {
          /* ignore */
        }
        port = null;
        fallbackNotice = `${message} Using the private on-device engine instead (a few seconds behind).`;
        showNotice(fallbackNotice, true);
        void startPrivate(v);
      },
    });
    instant = rec;
    floatBox.setLive(true);
    await rec.start();
    if (!running || instant !== rec) return;
    setState('live', 'Listening · instant');
    lag.textContent = idleLag();
    v.addEventListener('seeking', onSeek);
  }

  function resetLive() {
    settler.reset();
    caption = null;
    captionQueue = [];
    shownEn.clear();
    floatBox.setNow('', '');
    renderInstantOverlay();
  }

  // Phrases are translated one at a time, in order, so the English is appended in the order it was spoken.
  let trChain: Promise<unknown> = Promise.resolve();
  function addInstantLine(v: HTMLVideoElement, text: string, heardFrom: number, heardTo: number) {
    // Video time when the first and last words were spoken (heard, less Google's delay).
    const now = performance.now();
    const rate = v.paused ? 0 : v.playbackRate;
    const at = (p: number) => v.currentTime - ((now - p) / 1000) * rate - RECOGNITION_DELAY;
    const t0 = Math.max(0, at(heardFrom));
    const t1 = Math.max(t0 + 0.4, at(heardTo) + 0.4);
    // A word or two left over at a pause means little alone ("من" → "Who?"): it joins the line just before it,
    // which is translated again as a whole.
    const prev = segments.find((x) => x.id === lastLiveId);
    if (prev && words(text) <= 2 && now - lastLiveAt < 3000 && words(prev.ar) + words(text) <= 11) {
      prev.ar = `${prev.ar} ${text}`;
      prev.t1 = Math.max(prev.t1, t1);
      lastLiveAt = now;
      renderSeg(prev);
      floatBox.setLineAr(prev.id, prev.ar);
      if (settings.overlayShow === 'ar') renderInstantOverlay();
      translateInstant(prev);
      return;
    }
    if (covered(t0, t1)) return; // already in the saved transcript
    const s: Segment = { id: ++segId, t0, t1, ar: text, en: null };
    heardAt.set(s.id, heardFrom);
    segments.push(s);
    lastLiveId = s.id;
    lastLiveAt = now;
    insertSeg(s);
    floatBox.addLine(s.id, s.ar, null);
    if (settings.overlayShow === 'ar') showCaption(s);
    translateInstant(s);
  }

  function translateInstant(s: Segment) {
    if (translator) {
      const tr = translator;
      trChain = trChain.then(() => {
        const ar = s.ar; // the line's text when its turn comes (a leftover word may have joined it)
        return tr.translate(ar).then(
          (en: string) => {
            if (s.ar !== ar) return; // changed meanwhile: the newer request will answer
            s.en = en;
            finishSeg(s, 0);
          },
          () => {},
        );
      });
    } else if (port) {
      const id = ++instantId;
      pending.set(-id, s);
      port.postMessage({ type: 'translate', id, text: s.ar, dialect: settings.dialect });
    }
  }


  /** Whisper on this computer (the original engine). */
  async function startPrivate(v: HTMLVideoElement) {
    engineLbl.textContent = '';
    floatBox.setLive(true);
    const res = await chrome.runtime.sendMessage({ type: 'ensure-engine' }).catch((e) => ({ ok: false, error: String(e) }));
    if (!running) return;
    if (!res?.ok) {
      setState('error', 'Engine failed to start');
      showNotice(res?.error || 'Could not start the engine.', true);
      return;
    }
    port = chrome.runtime.connect({ name: 'tarjama-engine' });
    port.onMessage.addListener(onEngine);
    port.onDisconnect.addListener(() => {
      port = null;
      if (running) {
        stop();
        setState('error', 'Engine stopped');
        showNotice('The translation engine stopped. Press Start to restart it.', true);
      }
    });
    const heard = new Promise<void>((r) => port!.onMessage.addListener(() => r()));
    const silent = setTimeout(() => {
      if (!running || root.dataset.state !== 'loading' || chip.textContent !== 'Starting…') return;
      setState('error', 'Engine not responding');
      showNotice('The translation engine did not respond. Go to chrome://extensions, click the reload arrow on Tarjama, reload this page, and press Start again.', true);
    }, 30000);
    void heard.then(() => clearTimeout(silent));
    port.postMessage({
      type: 'init',
      quality: settings.quality,
      cap: settings.quality === 'auto' ? settings.autoCap : undefined,
      needMt: !translator,
      betterMt: settings.betterTranslation,
      device: settings.device,
    });

    let chunkId = 0;
    chunker = new VadChunker({ minSeconds: 2.5, maxSeconds: 7, pauseSeconds: 0.35, silenceRms: 0.012 }, (c) => {
      if (!port || covered(c.t0, c.t1)) return;
      const id = ++chunkId;
      pending.set(id, { id: ++segId, t0: c.t0, t1: c.t1, ar: '', en: null });
      port.postMessage({ type: 'chunk', id, pcm16: encodePcm16(c.samples), t0: c.t0, t1: c.t1, dialect: settings.dialect, needMt: !translator });
    });
    const isAd = () => !!document.querySelector('#movie_player.ad-showing');
    capture = new VideoAudioCapture(v, (samples, t) => chunker?.push(samples, t), isAd);
    try {
      await capture.start();
    } catch (e: any) {
      stop();
      setState('error', 'Could not capture audio');
      showNotice(String(e?.message || e), true);
      return;
    }
    v.addEventListener('seeking', onSeek);
    v.addEventListener('pause', onPause);
  }

  const onSeek = () => {
    chunker?.reset();
    if (instant) resetLive();
  };
  const onPause = () => chunker?.flush();

  function stop() {
    running = false;
    instant?.stop();
    instant = null;
    resetLive();
    floatBox.setLive(false);
    const v = findVideo();
    v?.removeEventListener('seeking', onSeek);
    v?.removeEventListener('pause', onPause);
    chunker?.flush();
    capture?.stop();
    capture = null;
    chunker = null;
    try {
      port?.disconnect();
    } catch {
      /* ignore */
    }
    port = null;
    goBtn.className = 'go';
    goBtn.innerHTML = `${icons.play}<span>Start translating</span>`;
    setState('idle', segments.length ? 'Paused: press Start to continue' : 'Ready when you are');
    lag.textContent = idleLag();
    updateFloat();
  }

  goBtn.onclick = () => (running ? stop() : void start());

  // YouTube is a single-page app: watch for navigation to a new video.
  setInterval(() => {
    const k = currentVideoKey(findVideo());
    if (k === videoKey) return;
    chunker?.reset();
    videoKey = k;
    pending.clear();
    lags.length = 0;
    void loadCache();
    capture?.refresh();
    void instant?.refresh();
  }, 1000);

  renderEngine();
  await loadCache();
}

/** The end of a long line, cut at a word, so subtitles never grow past a couple of lines. */
function tail(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const sp = cut.indexOf(' ');
  return `… ${sp > 0 && sp < 30 ? cut.slice(sp + 1) : cut}`;
}
