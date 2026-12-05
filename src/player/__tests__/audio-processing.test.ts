import { describe, expect, it } from 'vitest';
import { trimSilence } from '../SentencePlayer';

describe('trimSilence', () => {
  it('removes quiet edges while retaining roughly 30 ms around the signal', () => {
    const sampleRate = 1000;
    const audio = new Float32Array(200);
    audio.fill(0.01, 60, 140);
    const trimmed = trimSilence(audio, sampleRate);
    expect(trimmed.length).toBe(140);
    expect(trimmed[0]).toBe(0);
    expect(trimmed[30]).toBeCloseTo(0.01, 6);
    expect(trimmed[109]).toBeCloseTo(0.01, 6);
  });

  it('leaves an all-quiet clip unchanged rather than producing an empty buffer', () => {
    const audio = new Float32Array(128).fill(0.001);
    expect(trimSilence(audio, 24000)).toBe(audio);
  });
});
