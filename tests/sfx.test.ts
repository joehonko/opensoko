import { describe, expect, it } from 'vitest';
import { Sfx } from '../src/audio/sfx';
import type { AudioContextLike } from '../src/audio/sfx';
import { SOUNDS, soundDuration } from '../src/audio/sounds';
import type { SoundName } from '../src/audio/sounds';
import { defaultSettings, loadSettings, saveSettings, SETTINGS_KEY } from '../src/storage/settings';

/** A fake audio context that counts what gets created and started. */
function fakeContext(state = 'running') {
  const counts = { oscillators: 0, noiseSources: 0, gains: 0, resumed: 0, closed: 0 };
  const param = () => ({
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  });
  const node = () => ({ connect: () => undefined, start: () => undefined, stop: () => undefined });
  const ctx = {
    currentTime: 0,
    destination: {},
    sampleRate: 8000,
    state,
    resume: async () => {
      counts.resumed++;
      await Promise.resolve(); // like a real context, not running until later
      ctx.state = 'running';
    },
    close: async () => void counts.closed++,
    createGain: () => {
      counts.gains++;
      return { ...node(), gain: param() };
    },
    createOscillator: () => {
      counts.oscillators++;
      return { ...node(), frequency: param(), type: 'sine' };
    },
    createBuffer: (_c: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => {
      counts.noiseSources++;
      return { ...node(), buffer: null };
    },
  };
  return { ctx: ctx as unknown as AudioContextLike, counts, raw: ctx };
}

/** Let pending promise callbacks run. */
const settle = () => new Promise((r) => setTimeout(r));

const names = Object.keys(SOUNDS) as SoundName[];

describe('sound definitions', () => {
  for (const name of names) {
    it(`${name} has valid tones and is short`, () => {
      const tones = SOUNDS[name];
      expect(tones.length).toBeGreaterThan(0);
      for (const t of tones) {
        expect(t.duration).toBeGreaterThan(0);
        expect(t.start).toBeGreaterThanOrEqual(0);
        expect(t.gain).toBeGreaterThan(0);
        expect(t.gain).toBeLessThanOrEqual(1);
        if (t.wave !== 'noise') {
          expect(t.from).toBeGreaterThan(0);
          expect(t.to).toBeGreaterThan(0);
        }
      }
      expect(soundDuration(tones)).toBeLessThan(1);
    });
  }
});

describe('Sfx', () => {
  it('schedules one source per tone', () => {
    const { ctx, counts } = fakeContext();
    const sfx = new Sfx(() => ctx);
    sfx.play('win');
    const tones = SOUNDS.win;
    expect(counts.oscillators).toBe(tones.filter((t) => t.wave !== 'noise').length);
    sfx.play('bump');
    expect(counts.noiseSources).toBe(1);
  });

  // 'suspended' is the autoplay policy; 'interrupted' is iOS after a phone call or Siri.
  for (const state of ['suspended', 'interrupted']) {
    it(`resumes ${state} audio, then plays only the latest sound`, async () => {
      const { ctx, counts } = fakeContext(state);
      const sfx = new Sfx(() => ctx);
      sfx.play('step');
      sfx.play('step');
      expect(counts.oscillators).toBe(0);
      await settle();
      expect(counts.resumed).toBeGreaterThan(0);
      expect(counts.oscillators).toBe(1);
    });
  }

  it('drops a sound that waited too long for the audio to come back', async () => {
    let now = 0;
    const { ctx, counts } = fakeContext('interrupted');
    new Sfx(
      () => ctx,
      false,
      () => now,
    ).play('step');
    now = 5000;
    await settle();
    expect(counts.oscillators).toBe(0);
  });

  it('wake resumes interrupted audio, but not while muted or before the first sound', async () => {
    const { ctx, counts, raw } = fakeContext();
    const sfx = new Sfx(() => ctx);
    sfx.wake();
    sfx.play('step');
    sfx.wake();
    expect(counts.resumed).toBe(0);
    raw.state = 'interrupted';
    sfx.setMuted(true);
    sfx.wake();
    expect(counts.resumed).toBe(0);
    sfx.setMuted(false);
    sfx.wake();
    expect(counts.resumed).toBe(1);
  });

  it('starts new audio when the old one cannot be resumed', async () => {
    const dead = fakeContext('interrupted');
    dead.raw.resume = () => Promise.reject(new Error('Failed to start the audio device'));
    const fresh = fakeContext();
    const contexts = [dead.ctx, fresh.ctx];
    const sfx = new Sfx(() => contexts.shift()!);
    sfx.play('step');
    await settle();
    sfx.play('step');
    expect(dead.counts.closed).toBe(1);
    expect(fresh.counts.oscillators).toBe(1);
  });

  it('starts new audio when the clock is stuck although it claims to be running', () => {
    let now = 0;
    const stuck = fakeContext();
    const fresh = fakeContext();
    const contexts = [stuck.ctx, fresh.ctx];
    const sfx = new Sfx(
      () => contexts.shift()!,
      false,
      () => now,
    );
    sfx.play('step');
    now = 100;
    sfx.play('step'); // too soon to tell
    expect(stuck.counts.oscillators).toBe(2);
    now = 5000;
    sfx.play('step');
    expect(stuck.counts.closed).toBe(1);
    expect(fresh.counts.oscillators).toBe(1);
  });

  it('does nothing, and never creates a context, while muted', () => {
    let created = 0;
    const { ctx, counts } = fakeContext();
    const sfx = new Sfx(() => {
      created++;
      return ctx;
    }, true);
    sfx.play('goal');
    expect(created).toBe(0);
    expect(counts.oscillators).toBe(0);
    sfx.setMuted(false);
    sfx.play('goal');
    expect(created).toBe(1);
    expect(counts.oscillators).toBeGreaterThan(0);
  });

  it('survives an unavailable or throwing audio context', () => {
    expect(() => new Sfx(() => null).play('step')).not.toThrow();
    expect(() =>
      new Sfx(() => {
        throw new Error('no audio');
      }).play('step'),
    ).not.toThrow();
  });
});

describe('settings', () => {
  const store = (initial?: string) => {
    const data = new Map<string, string>();
    if (initial !== undefined) data.set(SETTINGS_KEY, initial);
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it('round-trips the mute preference', () => {
    const s = store();
    expect(saveSettings(s, { muted: true, tutorialDone: true })).toBe(true);
    expect(loadSettings(s)).toEqual({ muted: true, tutorialDone: true });
  });

  it('loads settings saved before the tutorial existed, defaulting it to not done', () => {
    expect(loadSettings(store('{"muted":true}'))).toEqual({ muted: true, tutorialDone: false });
  });

  it('falls back to defaults for missing, corrupt or inaccessible storage', () => {
    expect(loadSettings(store())).toEqual(defaultSettings());
    expect(loadSettings(store('{oops'))).toEqual(defaultSettings());
    expect(loadSettings(store('null'))).toEqual(defaultSettings());
    expect(loadSettings(null)).toEqual(defaultSettings());
    expect(saveSettings(null, defaultSettings())).toBe(false);
  });
});
