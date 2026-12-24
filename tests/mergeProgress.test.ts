import { describe, expect, it } from 'vitest';
import { emptyProgress, mergeProgress, recordCompletion } from '../src/storage/progress';

describe('mergeProgress', () => {
  it('keeps levels completed in another tab', () => {
    const mine = recordCompletion(emptyProgress(), 'a', 5, 2).progress;
    const stored = recordCompletion(emptyProgress(), 'b', 7, 3).progress;
    expect(Object.keys(mergeProgress(mine, stored).levels).sort()).toEqual(['a', 'b']);
  });

  it('keeps the lowest moves and pushes for the same level', () => {
    const mine = recordCompletion(emptyProgress(), 'a', 5, 4).progress;
    const stored = recordCompletion(emptyProgress(), 'a', 9, 2).progress;
    expect(mergeProgress(mine, stored).levels.a).toEqual({ bestMoves: 5, bestPushes: 2 });
  });

  it('loses nothing when storage is empty or unavailable', () => {
    const mine = { ...recordCompletion(emptyProgress(), 'a', 5, 2).progress, lastLevel: 'a' };
    expect(mergeProgress(mine, emptyProgress())).toEqual(mine);
  });
});
