export type AudioModelDevice = 'webgpu' | 'wasm';

export const OFFICIAL_KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const WEBGPU_PATCHED_KOKORO_MODEL = 'DevAmarnadhCG/Kokoro-82M-v1.0-ONNX-webgpu';
export const WEBGPU_PATCHED_KOKORO_REVISION = '7d1a298';

export function getAudioModelConfig(device: AudioModelDevice): {
  modelId: string;
  revision?: string;
} {
  if (device === 'webgpu') {
    return {
      modelId: WEBGPU_PATCHED_KOKORO_MODEL,
      revision: WEBGPU_PATCHED_KOKORO_REVISION,
    };
  }
  return { modelId: OFFICIAL_KOKORO_MODEL };
}
