// Instant mode: Chrome's streaming speech recognition, fed the video's own audio track (not the microphone).
// For Arabic this runs on Google's speech service (like Google Translate's conversation mode): words arrive while
// the speaker is still talking, so subtitles are near-instant even on a slow computer.
import type { Dialect } from '../shared/types';

/** Google speech language codes per dialect. */
const LANGS: Record<Dialect, string> = {
  msa: 'ar-SA',
  egyptian: 'ar-EG',
  levantine: 'ar-JO',
  gulf: 'ar-AE',
  iraqi: 'ar-IQ',
  maghrebi: 'ar-MA',
};

export interface InstantHandlers {
  /** Words heard so far in the current sentence (may still change). */
  onPartial(text: string): void;
  /** A finished sentence. */
  onFinal(text: string): void;
  /** Recognition can't work here; the caller should fall back to the on-device engine. */
  onFatal(message: string): void;
}

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

function recognizerClass(): (new () => Rec) | null {
  // Test hook: the e2e test page can script fake recognition results (Chromium builds have no Google speech keys).
  if (document.getElementById('tarjama-test-speech')) return FakeRecognition as any;
  return (self as any).SpeechRecognition || (self as any).webkitSpeechRecognition || null;
}

/** Chrome 135+ accepts an audio track in start(); older versions would silently use the microphone instead. */
export function instantSupported(): boolean {
  if (!recognizerClass()) return false;
  if (document.getElementById('tarjama-test-speech')) return true;
  const brands: { brand: string; version: string }[] = (navigator as any).userAgentData?.brands ?? [];
  const chromium = brands.find((b) => /Chromium|Google Chrome/.test(b.brand));
  const major = Number(chromium?.version ?? navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? 0);
  return major >= 135;
}

export class InstantRecognizer {
  private rec: Rec | null = null;
  private running = false;
  private stream: MediaStream | null = null;
  private restarts: number[] = [];
  private heardAnything = false;

  constructor(
    private video: HTMLVideoElement,
    private dialect: Dialect,
    private h: InstantHandlers,
  ) {}

  async start() {
    this.running = true;
    const track = await this.audioTrack();
    if (!this.running) return;
    if (!track) {
      this.h.onFatal("Couldn't get the video's sound for instant mode.");
      return;
    }
    this.listen(track);
  }

  private async audioTrack(): Promise<MediaStreamTrack | null> {
    const cap = (this.video as any).captureStream as (() => MediaStream) | undefined;
    if (!cap) return null;
    this.stream = cap.call(this.video);
    const now = this.stream.getAudioTracks()[0];
    if (now) return now;
    // YouTube attaches the audio a moment after the stream is created.
    return new Promise((resolve) => {
      const done = (t: MediaStreamTrack | null) => {
        clearTimeout(timer);
        this.stream?.removeEventListener('addtrack', on);
        resolve(t);
      };
      const on = () => done(this.stream?.getAudioTracks()[0] ?? null);
      const timer = setTimeout(() => done(null), 8000);
      this.stream!.addEventListener('addtrack', on);
    });
  }

  private listen(track: MediaStreamTrack) {
    const R = recognizerClass()!;
    const rec = new R();
    this.rec = rec;
    rec.lang = LANGS[this.dialect] ?? 'ar-SA';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      this.heardAnything = true;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = String(r[0]?.transcript ?? '').trim();
        if (!text) continue;
        if (r.isFinal) this.h.onFinal(text);
        else interim += (interim ? ' ' : '') + text;
      }
      this.h.onPartial(interim);
    };
    rec.onerror = (e: any) => {
      const code = String(e?.error || 'unknown');
      if (code === 'no-speech' || code === 'aborted') return; // silence / our own stop: onend restarts
      if (code === 'network') return this.fatal("Instant mode needs an internet connection (Chrome's speech recognition is online for Arabic).");
      if (code === 'not-allowed' || code === 'service-not-allowed') return this.fatal("Chrome didn't allow speech recognition on this page.");
      if (code === 'language-not-supported') return this.fatal("Chrome's speech recognition doesn't support this Arabic dialect here.");
      if (code === 'audio-capture') return this.fatal("Chrome couldn't listen to the video's sound.");
      console.warn('[tarjama] speech recognition error', code, e?.message);
    };
    // Chrome ends a session after a long pause or about a minute: start a new one straight away.
    rec.onend = () => {
      if (!this.running || this.rec !== rec) return;
      const now = Date.now();
      this.restarts = this.restarts.filter((t) => now - t < 30_000);
      this.restarts.push(now);
      if (this.restarts.length > 12 && !this.heardAnything) return this.fatal("Chrome's speech recognition keeps stopping on this page.");
      this.h.onPartial('');
      setTimeout(() => this.running && this.rec === rec && this.safeStart(rec, track), this.restarts.length > 6 ? 1000 : 50);
    };
    this.safeStart(rec, track);
  }

  private safeStart(rec: Rec, track: MediaStreamTrack) {
    try {
      if (track.readyState !== 'live') throw new Error('the video sound stopped');
      rec.start(track);
    } catch (e: any) {
      if (/already started/i.test(String(e?.message))) return;
      this.fatal(`Couldn't start instant mode: ${e?.message || e}`);
    }
  }

  /** YouTube swapped the video's media (next video): listen to the new audio track. */
  async refresh() {
    if (!this.running) return;
    const old = this.rec;
    this.rec = null;
    old?.abort();
    const track = await this.audioTrack();
    if (track && this.running) this.listen(track);
  }

  private fatal(message: string) {
    if (!this.running) return;
    this.stop();
    this.h.onFatal(message);
  }

  stop() {
    this.running = false;
    const r = this.rec;
    this.rec = null;
    try {
      r?.abort();
    } catch {
      /* ignore */
    }
    this.stream = null;
  }
}

/**
 * Scripted stand-in for SpeechRecognition used by the end-to-end test. The page provides
 * <script type="application/json" id="tarjama-test-speech">[{"at":1.0,"text":"...","final":false}, ...]</script>
 * with times in video seconds.
 */
class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;
  private timer = 0;
  start(track?: MediaStreamTrack) {
    if (!track) throw new Error('fake recognition needs a track');
    const script: { at: number; text: string; final: boolean }[] = JSON.parse(document.getElementById('tarjama-test-speech')!.textContent || '[]');
    const video = document.querySelector('video')!;
    let next = script.findIndex((s) => s.at >= video.currentTime);
    if (next < 0) next = script.length;
    this.timer = window.setInterval(() => {
      while (next < script.length && script[next].at <= video.currentTime) {
        const s = script[next++];
        const result = Object.assign([{ transcript: s.text }], { isFinal: s.final });
        this.onresult?.({ resultIndex: 0, results: [result] });
      }
    }, 50);
  }
  stop() {
    this.abort();
  }
  abort() {
    clearInterval(this.timer);
  }
}
