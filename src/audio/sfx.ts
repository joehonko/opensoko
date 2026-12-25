import { SOUNDS } from './sounds';
import type { SoundName, Tone } from './sounds';

/** The small part of the Web Audio API this player uses (so tests can fake it). */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: AudioNode;
  readonly sampleRate: number;
  /** 'running', 'suspended', 'closed', or on iOS 'interrupted' (a phone call, Siri, app switch). */
  readonly state: string;
  resume(): Promise<void>;
  close(): Promise<void>;
  createGain(): GainNode;
  createOscillator(): OscillatorNode;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource(): AudioBufferSourceNode;
}

const MASTER_GAIN = 0.35;
const ATTACK = 0.004;
/** A sound that had to wait longer than this for the audio to come back is dropped. */
const MAX_WAIT_MS = 300;
/** A running audio clock that has not moved for this long is broken. */
const STALLED_MS = 1000;

/** Plays the sounds in sounds.ts. The audio context is created on first use (after a user input). */
export class Sfx {
  private ctx: AudioContextLike | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private _muted: boolean;
  /** The latest sound asked for while the audio was not running. */
  private waiting: { name: SoundName; at: number } | null = null;
  /** The audio clock when a sound last played, to notice when it has stopped. */
  private lastPlay: { audio: number; wall: number } | null = null;

  constructor(
    private readonly createContext: () => AudioContextLike | null,
    muted = false,
    private readonly now: () => number = () => performance.now(),
  ) {
    this._muted = muted;
  }

  get muted(): boolean {
    return this._muted;
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
  }

  play(name: SoundName): void {
    if (this._muted) return;
    if (this.isStalled()) this.discard();
    const ctx = this.context();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      // The clock is stopped: scheduling now would pile sounds up and play them all at once later.
      this.waiting = { name, at: this.now() };
      this.resume(ctx);
      return;
    }
    this.playNow(ctx, name);
  }

  /**
   * Restart audio that the system stopped. Call on any user input and when the page is shown again:
   * iOS only allows it at those moments.
   */
  wake(): void {
    if (!this._muted && this.ctx && this.ctx.state !== 'running') this.resume(this.ctx);
  }

  private playNow(ctx: AudioContextLike, name: SoundName): void {
    const t0 = ctx.currentTime;
    this.lastPlay = { audio: t0, wall: this.now() };
    for (const tone of SOUNDS[name]) this.schedule(ctx, tone, t0);
  }

  private resume(ctx: AudioContextLike): void {
    this.lastPlay = null;
    ctx.resume().then(
      () => {
        const waiting = this.waiting;
        if (this.ctx !== ctx || ctx.state !== 'running') return;
        this.waiting = null;
        if (!waiting || this._muted || this.now() - waiting.at > MAX_WAIT_MS) return;
        this.playNow(ctx, waiting.name);
      },
      () => {
        // This context cannot be revived, so the next sound starts a new one.
        if (this.ctx === ctx) this.discard();
      },
    );
  }

  /** iOS can report 'running' after an interruption while the audio clock stands still. */
  private isStalled(): boolean {
    return (
      this.ctx?.state === 'running' &&
      this.lastPlay !== null &&
      this.ctx.currentTime === this.lastPlay.audio &&
      this.now() - this.lastPlay.wall > STALLED_MS
    );
  }

  private discard(): void {
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.waiting = null;
    this.lastPlay = null;
  }

  private context(): AudioContextLike | null {
    if (this.ctx?.state === 'closed') this.discard();
    if (this.ctx) return this.ctx;
    try {
      this.ctx = this.createContext();
    } catch {
      this.ctx = null;
    }
    if (!this.ctx) return null;
    this.master = this.ctx.createGain();
    this.master.gain.value = MASTER_GAIN;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  private noiseBuffer(ctx: AudioContextLike): AudioBuffer {
    if (!this.noise) {
      const length = Math.floor(ctx.sampleRate * 0.25);
      this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    return this.noise;
  }

  private schedule(ctx: AudioContextLike, tone: Tone, t0: number): void {
    const start = t0 + tone.start;
    const end = start + tone.duration;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(tone.gain, start + Math.min(ATTACK, tone.duration / 2));
    env.gain.exponentialRampToValueAtTime(0.0001, end);
    env.connect(this.master!);

    if (tone.wave === 'noise') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer(ctx);
      src.connect(env);
      src.start(start);
      src.stop(end);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = tone.wave;
    osc.frequency.setValueAtTime(tone.from, start);
    if (tone.to !== tone.from) osc.frequency.exponentialRampToValueAtTime(tone.to, end);
    osc.connect(env);
    osc.start(start);
    osc.stop(end);
  }
}

/** A real browser AudioContext, or null where Web Audio is unavailable. */
export function browserAudioContext(): AudioContextLike | null {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}
