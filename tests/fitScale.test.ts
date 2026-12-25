import { describe, expect, it } from 'vitest';
import { fitScale } from '../src/render/renderer';

describe('fitScale', () => {
  it('uses half steps from 1 up to 3', () => {
    expect(fitScale(100, 100, 100, 100)).toBe(1);
    expect(fitScale(100, 100, 190, 500)).toBe(1.5);
    expect(fitScale(100, 100, 5000, 5000)).toBe(3);
  });

  it('shrinks a board that does not fit, as on a landscape phone', () => {
    expect(320 * fitScale(320, 288, 667, 190)).toBeLessThanOrEqual(667);
    expect(288 * fitScale(320, 288, 667, 190)).toBeCloseTo(190);
  });

  it('never shrinks below half size', () => {
    expect(fitScale(320, 288, 667, 20)).toBe(0.5);
    expect(fitScale(320, 288, 0, 0)).toBe(0.5);
  });
});
