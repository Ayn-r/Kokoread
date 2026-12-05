import { describe, expect, it } from 'vitest';
import { clampReadingPosition } from '../reader-position';

describe('saved reading position', () => {
  it('restores a valid sentence and word index', () => {
    expect(clampReadingPosition(2, 4, [8, 5, 7])).toEqual({ sentenceIndex: 2, wordIndex: 4 });
  });

  it('clamps stale sentence and word positions', () => {
    expect(clampReadingPosition(90, 90, [3, 2])).toEqual({ sentenceIndex: 1, wordIndex: 1 });
    expect(clampReadingPosition(-4, -2, [4])).toEqual({ sentenceIndex: 0, wordIndex: 0 });
  });

  it('handles empty books, empty sentences, and invalid stored values', () => {
    expect(clampReadingPosition(3, 2, [])).toEqual({ sentenceIndex: 0, wordIndex: 0 });
    expect(clampReadingPosition(Number.NaN, Number.NaN, [0, 4])).toEqual({ sentenceIndex: 0, wordIndex: 0 });
    expect(clampReadingPosition(0, 8, [Number.NaN])).toEqual({ sentenceIndex: 0, wordIndex: 0 });
  });
});
