import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Action } from '../src/input/actions';
import { attachInput } from '../src/input/attach';

let keydown: (e: unknown) => void;

beforeEach(() => {
  vi.stubGlobal('window', {
    addEventListener: (_type: string, fn: (e: unknown) => void) => (keydown = fn),
    removeEventListener: () => undefined,
  });
});
afterEach(() => vi.unstubAllGlobals());

function press(key: string, target: unknown = { tagName: 'BODY' }, repeat = false) {
  const event = { key, target, repeat, preventDefault: vi.fn() };
  keydown(event);
  return event;
}

const stage = { addEventListener: () => undefined } as unknown as HTMLElement;

describe('attachInput keyboard', () => {
  it('turns game keys into actions', () => {
    const actions: Action[] = [];
    attachInput(stage, (a) => actions.push(a));
    const event = press('h');
    expect(actions).toEqual([{ type: 'hint' }]);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('repeats moves and undo while a key is held, but nothing else', () => {
    const actions: Action[] = [];
    attachInput(stage, (a) => actions.push(a));
    for (const key of ['ArrowUp', 'z', 'h', 'm', 'r', 'Escape']) {
      expect(press(key, undefined, true).preventDefault).toHaveBeenCalled();
    }
    expect(actions).toEqual([{ type: 'move', dir: 'up' }, { type: 'undo' }]);
  });

  it('leaves typing in a text field alone, so puzzle codes can be entered', () => {
    const actions: Action[] = [];
    attachInput(stage, (a) => actions.push(a));
    for (const key of [...'2h1a2b3cmwsdzr', 'Backspace', 'ArrowLeft']) {
      expect(press(key, { tagName: 'INPUT' }).preventDefault).not.toHaveBeenCalled();
    }
    expect(actions).toEqual([]);
  });

  it('does not block arrow-key scrolling while the menu is open', () => {
    let playing = false;
    attachInput(
      stage,
      () => undefined,
      () => playing,
    );
    expect(press('ArrowDown').preventDefault).not.toHaveBeenCalled();
    playing = true;
    expect(press('ArrowDown').preventDefault).toHaveBeenCalled();
  });
});
