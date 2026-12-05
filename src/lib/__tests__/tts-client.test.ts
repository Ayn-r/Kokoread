import { afterEach, describe, expect, it, vi } from 'vitest';
import { TTSClient } from '../tts';

class MockWorker {
  static instances: MockWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  messages: any[] = [];
  terminated = false;

  constructor() { MockWorker.instances.push(this); }

  postMessage(message: any) {
    this.messages.push(message);
    if (message.type === 'init') {
      queueMicrotask(() => this.onmessage?.({ data: {
        id: message.id, type: 'ready', engineMode: message.audioMode,
        voices: [{ id: 'af_heart', name: 'Heart', language: 'American English', gender: 'Female' }],
      } } as MessageEvent));
    }
    if (message.type === 'speak') {
      queueMicrotask(() => this.onmessage?.({ data: { id: message.id, type: 'cancelled' } } as MessageEvent));
    }
  }

  terminate() { this.terminated = true; }
}

afterEach(() => {
  MockWorker.instances = [];
  vi.unstubAllGlobals();
});

describe('TTSClient lifecycle', () => {
  it('shares one in-flight model initialization for concurrent callers', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const client = new TTSClient();
    const [first, second] = await Promise.all([
      client.init(undefined, 'wasm-q8'),
      client.init(undefined, 'wasm-q8'),
    ]);

    expect(first).toEqual(second);
    expect(first[0].id).toBe('af_heart');
    expect(MockWorker.instances).toHaveLength(1);
    expect(MockWorker.instances[0].messages.filter((message) => message.type === 'init')).toHaveLength(1);
    client.dispose();
  });

  it('rejects cancelled synthesis instead of leaving the caller pending', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const client = new TTSClient();

    await expect(client.speak('Hello.', 'af_heart', 1, 1)).rejects.toMatchObject({
      name: 'AbortError',
      message: 'TTS request was cancelled.',
    });

    client.dispose();
  });
});
