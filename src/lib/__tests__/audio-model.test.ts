import { describe, expect, it } from 'vitest';
import {
  getAudioModelConfig,
  OFFICIAL_KOKORO_MODEL,
  WEBGPU_PATCHED_KOKORO_MODEL,
  WEBGPU_PATCHED_KOKORO_REVISION,
} from '../audio-model';

describe('audio model selection', () => {
  it('uses the pinned vocoder-patched model for WebGPU', () => {
    expect(getAudioModelConfig('webgpu')).toEqual({
      modelId: WEBGPU_PATCHED_KOKORO_MODEL,
      revision: WEBGPU_PATCHED_KOKORO_REVISION,
    });
  });

  it('keeps WASM on the official model', () => {
    expect(getAudioModelConfig('wasm')).toEqual({ modelId: OFFICIAL_KOKORO_MODEL });
  });
});
