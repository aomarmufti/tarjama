// Messages and settings shared by the content script, offscreen document and workers.

export type Quality = 'auto' | 'fast' | 'balanced' | 'best';

/** Where Whisper runs. Unset = decided automatically from the hardware. */
export type DevicePref = 'gpu' | 'cpu';

/** Dialect choice; maps to NLLB source-language codes for translation. */
export type Dialect = 'msa' | 'egyptian' | 'levantine' | 'gulf' | 'iraqi' | 'maghrebi';

export const DIALECTS: { id: Dialect; label: string; nllb: string }[] = [
  { id: 'msa', label: 'MSA (فصحى)', nllb: 'arb_Arab' },
  { id: 'egyptian', label: 'Egyptian (مصري)', nllb: 'arz_Arab' },
  { id: 'levantine', label: 'Levantine (شامي)', nllb: 'apc_Arab' },
  { id: 'gulf', label: 'Gulf (خليجي)', nllb: 'ars_Arab' },
  { id: 'iraqi', label: 'Iraqi (عراقي)', nllb: 'acm_Arab' },
  { id: 'maghrebi', label: 'Maghrebi (مغربي)', nllb: 'ary_Arab' },
];

export interface Settings {
  /** instant: Chrome's streaming speech recognition (online, near-zero delay). private: Whisper on this computer. */
  engine: 'instant' | 'private';
  /** Small draggable, resizable box with the live line. */
  showFloat: boolean;
  /** Subtitles on the video: size multiplier and which languages. */
  overlaySize: number;
  overlayShow: 'both' | 'en' | 'ar';
  /** On the video (and in the transcript): each Arabic word's English directly under it. */
  wordByWord: boolean;
  float?: { x: number; y: number; w: number; h: number; font: number; show: 'both' | 'en' | 'ar' };
  quality: Quality;
  dialect: Dialect;
  showOverlay: boolean;
  /** Prefer Chrome's built-in on-device translator when available. */
  useChromeTranslator: boolean;
  /** Bundled translator: quick (opus-mt, ~0.5 s) or dialect-aware (NLLB, better but ~2-4 s on CPU). */
  betterTranslation: boolean;
  panelOpen: boolean;
  /** Vertical position of the edge tab, 0..1 of viewport height. */
  tabY: number;
  /** In Auto mode: highest level this computer kept up with last time (learned automatically). */
  autoCap?: Exclude<Quality, 'auto'>;
  /** Graphics card or CPU: set by the speed test, or learned when the graphics card stalls. */
  device?: DevicePref;
}

export const DEFAULT_SETTINGS: Settings = {
  engine: 'instant',
  showFloat: true,
  overlaySize: 1,
  overlayShow: 'both',
  wordByWord: true,
  quality: 'auto',
  dialect: 'msa',
  showOverlay: true,
  useChromeTranslator: true,
  betterTranslation: false,
  panelOpen: false,
  tabY: 0.42,
};

/** Engine plan chosen by the offscreen document based on hardware + quality setting. */
export interface EnginePlan {
  level: Exclude<Quality, 'auto'>;
  device: 'webgpu' | 'wasm';
  asrModel: string;
  asrDtype: Record<string, string> | string;
  mtModel: string;
  mtDevice: 'webgpu' | 'wasm';
  label: string;
}

// content -> offscreen
export type ToEngine =
  | { type: 'init'; quality: Quality; needMt: boolean; cap?: Exclude<Quality, 'auto'>; betterMt: boolean; device?: DevicePref; mtOnly?: boolean }
  | { type: 'chunk'; id: number; pcm16: string; t0: number; t1: number; dialect: Dialect; needMt: boolean }
  | { type: 'translate'; id: number; text: string; dialect: Dialect };

// offscreen -> content
export type FromEngine =
  | { type: 'status'; stage: 'loading' | 'ready' | 'error'; message: string; progress?: number; plan?: EnginePlan }
  | { type: 'asr'; id: number; text: string; ms: number }
  | { type: 'mt'; id: number; text: string; ms: number }
  | { type: 'busy'; queued: number }
  /** The engine gave up on the graphics card (stalled, crashed or far too slow) and moved to another setup. */
  | { type: 'fallback'; device: DevicePref; level: Exclude<Quality, 'auto'>; message: string };
