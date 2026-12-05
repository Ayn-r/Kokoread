import { describe, expect, it } from 'vitest';
import { adaptivePreRollSeconds, trimSilence } from '../SentencePlayer';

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


describe('adaptivePreRollSeconds', () => {
  it('starts promptly when synthesis is comfortably faster than playback', () => {
    expect(adaptivePreRollSeconds(0.9)).toBe(0);
    expect(adaptivePreRollSeconds(0.55)).toBe(0);
    expect(adaptivePreRollSeconds(null)).toBe(0);
  });

  it('buffers longer when synthesis is close to or slower than real time', () => {
    expect(adaptivePreRollSeconds(0.91)).toBe(20);
    expect(adaptivePreRollSeconds(1.2)).toBe(20);
    expect(adaptivePreRollSeconds(1.2, true)).toBe(15);
  });
});
