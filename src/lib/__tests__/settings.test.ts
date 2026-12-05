import { describe, expect, it } from 'vitest';
import { normalizeSettings } from '../db';
import { DEFAULT_SETTINGS } from '../../types';

describe('normalizeSettings', () => {
  it('fills missing or invalid stored data with defaults', () => {
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps numeric values and rounds speed to supported quarter steps', () => {
    const settings = normalizeSettings({
      fontSize: 99,
      lineHeight: 0,
      margin: -4,
      speed: 3.13,
    });
    expect(settings.fontSize).toBe(32);
    expect(settings.lineHeight).toBe(1.4);
    expect(settings.margin).toBe(4);
    expect(settings.speed).toBe(3.25);
  });

  it('rejects unsupported enum values and malformed values', () => {
    const settings = normalizeSettings({
      theme: 'ultraviolet',
      audioMode: 'gpu-fast',
      fontFamily: 'comic',
      voice: '',
      serverUrl: 42,
      autoScroll: 'yes',
      backend: 'remote',
    });
    expect(settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(settings.audioMode).toBe(DEFAULT_SETTINGS.audioMode);
    expect(settings.fontFamily).toBe(DEFAULT_SETTINGS.fontFamily);
    expect(settings.voice).toBe(DEFAULT_SETTINGS.voice);
    expect(settings.serverUrl).toBe('');
    expect(settings.autoScroll).toBe(DEFAULT_SETTINGS.autoScroll);
    expect(settings.backend).toBe('local');
  });

  it('does not coerce null or numeric strings into valid settings', () => {
    const settings = normalizeSettings({ fontSize: null, speed: '2.5' });
    expect(settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(settings.speed).toBe(DEFAULT_SETTINGS.speed);
  });

  it('bounds voice identifiers and server URLs', () => {
    const settings = normalizeSettings({ voice: 'v'.repeat(129), serverUrl: 'x'.repeat(3000) });
    expect(settings.voice).toBe(DEFAULT_SETTINGS.voice);
    expect(settings.serverUrl).toHaveLength(2048);
  });
});
