import { describe, expect, it } from 'vitest';
import { chunkText } from '../text-chunking';

describe('TTS text chunking', () => {
  it('does not split short text', () => {
    expect(chunkText('A short sentence.')).toEqual(['A short sentence.']);
  });

  it('keeps all words in order while keeping chunks within the limit', () => {
    const input = Array.from({ length: 220 }, (_, index) => `word${index}`).join(' ');
    const chunks = chunkText(input, 120);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 120)).toBe(true);
    expect(chunks.join(' ')).toBe(input);
  });

  it('handles a single unbroken token without losing characters', () => {
    const input = 'x'.repeat(700);
    const chunks = chunkText(input, 100);
    expect(chunks.join('')).toBe(input);
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true);
  });
});
