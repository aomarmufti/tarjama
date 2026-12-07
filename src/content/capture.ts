// Captures the <video> element's audio without muting it, and feeds 16 kHz mono audio to a callback.
import { resampleTo16k } from '../shared/audio';

export type AudioSink = (samples16k: Float32Array, mediaTimeOfFirstSample: number) => void;

export class VideoAudioCapture {
  private ctx: AudioContext | null = null;
  private source: AudioNode | null = null;
  private proc: ScriptProcessorNode | null = null;
  private mute: GainNode | null = null;
  private stream: MediaStream | null = null;
  private elementSourceUsed = false;
  private onAddTrack = () => this.connectStream();

  constructor(private video: HTMLVideoElement, private sink: AudioSink, private shouldSkip: () => boolean) {}

  async start() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.proc = this.ctx.createScriptProcessor(4096, 2, 1);
    this.mute = this.ctx.createGain();
    this.mute.gain.value = 0; // processor must reach the destination to run; keep it silent
    this.proc.connect(this.mute).connect(this.ctx.destination);
    this.proc.onaudioprocess = (e) => {
      if (this.video.paused || this.video.seeking || this.shouldSkip()) return;
      const ib = e.inputBuffer;
      const ch0 = ib.getChannelData(0);
      let mono = ch0;
      if (ib.numberOfChannels > 1) {
        const ch1 = ib.getChannelData(1);
        mono = new Float32Array(ch0.length);
        for (let i = 0; i < ch0.length; i++) mono[i] = (ch0[i] + ch1[i]) / 2;
      }
      const secs = ib.duration * (this.video.playbackRate || 1);
      this.sink(resampleTo16k(mono, ib.sampleRate), Math.max(0, this.video.currentTime - secs));
    };
    this.connectStream();
  }

  /** captureStream() gives us the element's audio while it keeps playing normally. */
  private connectStream() {
    if (!this.ctx || !this.proc) return;
    try {
      if (!this.stream) {
        const cap = (this.video as any).captureStream || (this.video as any).mozCaptureStream;
        if (!cap) throw new Error('captureStream unsupported');
        this.stream = cap.call(this.video) as MediaStream;
        this.stream.addEventListener('addtrack', this.onAddTrack);
      }
      if (this.stream.getAudioTracks().length === 0) return; // wait for 'addtrack'
      this.source?.disconnect();
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.source.connect(this.proc);
    } catch {
      this.useElementSource();
    }
  }

  /** Fallback: route the element itself through Web Audio (we then must play it to the speakers ourselves). */
  private useElementSource() {
    if (!this.ctx || !this.proc || this.elementSourceUsed) return;
    this.elementSourceUsed = true;
    const src = this.ctx.createMediaElementSource(this.video);
    src.connect(this.ctx.destination);
    src.connect(this.proc);
    this.source = src;
  }

  /** Re-attach after YouTube swaps the media source (next video in the same <video> element). */
  refresh() {
    if (this.elementSourceUsed) return;
    this.connectStream();
  }

  stop() {
    this.stream?.removeEventListener('addtrack', this.onAddTrack);
    if (this.proc) this.proc.onaudioprocess = null;
    try {
      if (!this.elementSourceUsed) this.source?.disconnect();
      this.proc?.disconnect();
    } catch {
      /* ignore */
    }
    // If we hijacked the element's output we must keep the context alive or the video goes silent.
    if (!this.elementSourceUsed) this.ctx?.close();
    this.stream = null;
    this.source = null;
    this.proc = null;
  }
}
