// Audio helpers: resampling, PCM encoding, and a simple voice-activity chunker.

export const TARGET_RATE = 16000;

/** Resample mono Float32 audio from `fromRate` to 16 kHz by averaging (anti-aliased enough for speech). */
export function resampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === TARGET_RATE) return input.slice();
  const ratio = fromRate / TARGET_RATE;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : input[start] ?? 0;
  }
  return out;
}

export function rms(samples: Float32Array, start = 0, end = samples.length): number {
  let s = 0;
  for (let i = start; i < end; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / Math.max(1, end - start));
}

/** Float32 [-1,1] -> Int16 -> base64 (compact enough for extension messaging, which is JSON). */
export function encodePcm16(samples: Float32Array): string {
  const buf = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) buf[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
  const bytes = new Uint8Array(buf.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodePcm16(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const pcm = new Int16Array(bytes.buffer);
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
  return out;
}

export interface ChunkerOptions {
  /** Don't cut before this many seconds of audio. */
  minSeconds: number;
  /** Force a cut at this many seconds. */
  maxSeconds: number;
  /** A pause at least this long (s) after minSeconds ends the chunk. */
  pauseSeconds: number;
  /** RMS below this counts as silence. */
  silenceRms: number;
}

export interface Chunk {
  samples: Float32Array;
  /** Media time (seconds) of the first and last sample. */
  t0: number;
  t1: number;
}

/**
 * Collects 16 kHz audio and emits chunks at natural pauses so words aren't cut in half.
 * Chunks that are almost entirely silent are dropped (Whisper hallucinates on silence).
 */
export class VadChunker {
  private buf: Float32Array[] = [];
  private len = 0;
  private t0 = 0;
  private silentRun = 0;
  private voiced = 0;
  constructor(private opts: ChunkerOptions, private onChunk: (c: Chunk) => void) {}

  get bufferedSeconds() {
    return this.len / TARGET_RATE;
  }

  /** Push 16 kHz samples; `mediaTime` is the media time of the first sample in `samples`. */
  push(samples: Float32Array, mediaTime: number) {
    if (this.len === 0) this.t0 = mediaTime;
    this.buf.push(samples);
    this.len += samples.length;
    const frame = Math.floor(TARGET_RATE * 0.03);
    for (let i = 0; i + frame <= samples.length; i += frame) {
      const quiet = rms(samples, i, i + frame) < this.opts.silenceRms;
      if (quiet) this.silentRun += frame;
      else {
        this.silentRun = 0;
        this.voiced += frame;
      }
    }
    const secs = this.len / TARGET_RATE;
    const pause = this.silentRun / TARGET_RATE;
    if ((secs >= this.opts.minSeconds && pause >= this.opts.pauseSeconds) || secs >= this.opts.maxSeconds) this.flush();
  }

  /** Emit whatever is buffered (e.g. on pause/seek). */
  flush() {
    if (this.len === 0) return;
    const all = new Float32Array(this.len);
    let o = 0;
    for (const b of this.buf) {
      all.set(b, o);
      o += b.length;
    }
    const voicedSecs = this.voiced / TARGET_RATE;
    const t0 = this.t0;
    this.reset();
    if (voicedSecs < 0.4 || all.length < TARGET_RATE * 0.6) return; // nothing worth transcribing
    this.onChunk({ samples: all, t0, t1: t0 + all.length / TARGET_RATE });
  }

  reset() {
    this.buf = [];
    this.len = 0;
    this.silentRun = 0;
    this.voiced = 0;
  }
}
