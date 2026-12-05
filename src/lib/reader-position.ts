export function clampReadingPosition(
  sentenceIndex: number,
  wordIndex: number,
  sentenceWordCounts: number[],
): { sentenceIndex: number; wordIndex: number } {
  if (!sentenceWordCounts.length) return { sentenceIndex: 0, wordIndex: 0 };

  const requestedSentence = Number.isFinite(sentenceIndex) ? Math.floor(sentenceIndex) : 0;
  const safeSentence = Math.max(0, Math.min(requestedSentence, sentenceWordCounts.length - 1));
  const rawWordCount = sentenceWordCounts[safeSentence];
  const wordCount = Number.isFinite(rawWordCount) ? Math.max(0, Math.floor(rawWordCount)) : 0;
  const requestedWord = Number.isFinite(wordIndex) ? Math.floor(wordIndex) : 0;

  return {
    sentenceIndex: safeSentence,
    wordIndex: Math.max(0, Math.min(requestedWord, Math.max(0, wordCount - 1))),
  };
}
