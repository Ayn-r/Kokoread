import { describe, expect, it } from 'vitest';
import { completedProgressPercent, readingProgressPercent } from '../reading-progress';

describe('reading progress', () => {
  it('starts at zero and remains below complete while the final sentence is playing', () => {
    expect(readingProgressPercent(0, 12)).toBe(0);
    expect(readingProgressPercent(11, 12)).toBe(92);
    expect(readingProgressPercent(0, 1)).toBe(0);
  });

  it('clamps invalid and out-of-range sentence positions', () => {
    expect(readingProgressPercent(-5, 10)).toBe(0);
    expect(readingProgressPercent(50, 10)).toBe(90);
    expect(readingProgressPercent(Number.NaN, 10)).toBe(0);
    expect(readingProgressPercent(1, 0)).toBe(0);
  });

  it('marks completion only after the final audio segment finishes', () => {
    expect(completedProgressPercent()).toBe(100);
  });
});
