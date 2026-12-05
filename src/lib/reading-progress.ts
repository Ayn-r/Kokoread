// Progress while a sentence is playing must remain below 100%.
// The player marks a book complete only after the final audio segment ends.
export function readingProgressPercent(sentenceIndex: number, totalSentences: number): number {
  if (!Number.isFinite(totalSentences) || totalSentences <= 0) return 0;
  if (!Number.isFinite(sentenceIndex)) return 0;
  const index = Math.max(0, Math.min(Math.floor(sentenceIndex), totalSentences - 1));
  return Math.max(0, Math.min(99, Math.round((index / totalSentences) * 100)));
}

export function completedProgressPercent(): number {
  return 100;
}
