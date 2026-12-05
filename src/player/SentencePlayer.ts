import type { AudioMode } from '../types';

export type PlayerSentence = { text: string; chapter: number; block: number; index: number };
type Sentence = PlayerSentence;
type PlayerState = 'idle' | 'buffering' | 'playing' | 'paused';
type Generated = { sentence: Sentence; audio: Float32Array; sampleRate: number; duration: number };
type CachedAudio = { audio: Float32Array; sampleRate: number };
type Segment = Generated & { start: number; end: number; node: AudioBufferSourceNode; words: number[] };
export type PlayerConfig = {
  sentences: Sentence[]; voice: string; speed: number; audioMode: AudioMode; stopAtChapterBoundary: boolean;
  onState: (state: PlayerState) => void; onSentence: (sentence: number) => void;
  onWord: (sentence: number, word: number) => void; onProgress: (sentence: number, word: number) => void;
  onFinish: (chapterBoundary: boolean) => void; onError: (error: Error) => void;
};
type TTS = {
  engineMode: string;
  speak: (text: string, voice: string, speed: number, generation: number) => Promise<{ audio: Float32Array; sampleRate: number; rtf?: number }>;
  setGeneration: (generation: number) => void;
};

const LOOKAHEAD_SECONDS = 24;
const UNDERRUN_BUFFER_SENTENCES = 2;
const SLOW_RTF_THRESHOLD = 0.9;
const SLOW_INITIAL_PREROLL_SECONDS = 20;
const SLOW_UNDERRUN_PREROLL_SECONDS = 15;
const SENTENCE_PAUSE_SECONDS = 0.16;
const PARAGRAPH_PAUSE_SECONDS = 0.5;
const EDGE_THRESHOLD = 0.005;
const EDGE_KEEP_SECONDS = 0.03;
const CACHE_MAX_ENTRIES = 24;
const CACHE_MAX_BYTES = 48 * 1024 * 1024;

export function trimSilence(input: Float32Array, sampleRate: number): Float32Array {
  if (input.length < 2) return input;
  let first = -1, last = -1;
  for (let i = 0; i < input.length; i++) if (Number.isFinite(input[i]) && Math.abs(input[i]) >= EDGE_THRESHOLD) { first = i; break; }
  if (first < 0) return input;
  for (let i = input.length - 1; i >= first; i--) if (Number.isFinite(input[i]) && Math.abs(input[i]) >= EDGE_THRESHOLD) { last = i; break; }
  const keep = Math.round(sampleRate * EDGE_KEEP_SECONDS);
  return input.slice(Math.max(0, first - keep), Math.min(input.length, last + keep + 1));
}

function wordWeights(text: string): number[] {
  return (text.match(/\S+/g) || ['']).map((word) => Math.max(1, word.length));
}

const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function adaptivePreRollSeconds(rtf: number | null, hasStarted = false): number {
  if (rtf === null || !Number.isFinite(rtf) || rtf <= SLOW_RTF_THRESHOLD) return 0;
  return hasStarted ? SLOW_UNDERRUN_PREROLL_SECONDS : SLOW_INITIAL_PREROLL_SECONDS;
}

export class SentencePlayer {
  private config: PlayerConfig | null = null;
  private generation = 0;
  private nextToGenerate = 0;
  private queue: Generated[] = [];
  private segments: Segment[] = [];
  private nodes = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private timer: number | null = null;
  private raf: number | null = null;
  private state: PlayerState = 'idle';
  private buffering = false;
  private hasStarted = false;
  private allGenerated = false;
  private chapterBoundary = false;
  private currentSentence = -1;
  private currentWord = -1;
  private lastSavedAt = 0;
  private cache = new Map<string, CachedAudio>();
  private cacheBytes = 0;
  private averageRtf: number | null = null;
  private disposed = false;

  constructor(private context: AudioContext, private tts: TTS) {}

  get isActive(): boolean { return this.state === 'playing' || this.state === 'buffering'; }

  async play(index: number, nextConfig?: PlayerConfig): Promise<void> {
    if (nextConfig) this.config = nextConfig;
    if (this.disposed || !this.config || !this.config.sentences.length) return;
    this.stopGenerationAndAudio();
    const config = this.config;
    const first = Math.max(0, Math.min(index, config.sentences.length - 1));
    this.generation++;
    const generation = this.generation;
    this.tts.setGeneration(generation);
    this.nextToGenerate = first;
    this.queue = [];
    this.segments = [];
    this.allGenerated = false;
    this.chapterBoundary = false;
    this.hasStarted = false;
    this.averageRtf = null;
    this.buffering = true;
    this.currentSentence = first;
    this.currentWord = -1;
    this.lastSavedAt = performance.now();
    this.nextStartTime = this.context.currentTime + 0.04;
    this.setState('buffering');
    if (this.context.state === 'suspended') {
      try { await this.context.resume(); } catch (error) { this.fail(error); return; }
    }
    if (generation !== this.generation) return;
    this.timer = window.setInterval(() => this.scheduleReady(), 100);
    const tick = () => {
      if (generation !== this.generation) return;
      this.updateClock();
      this.raf = window.requestAnimationFrame(tick);
    };
    this.raf = window.requestAnimationFrame(tick);
    void this.generateAhead(generation);
  }

  pause(): void {
    if (this.disposed) return;
    const wasActive = this.isActive;
    this.stopGenerationAndAudio();
    this.generation++;
    this.tts.setGeneration(this.generation);
    this.queue = [];
    this.segments = [];
    this.buffering = false;
    this.allGenerated = false;
    this.setState('paused');
    if (wasActive && this.currentSentence >= 0) this.config?.onProgress(this.currentSentence, Math.max(0, this.currentWord));
  }

  seek(index: number, resume: boolean, config?: PlayerConfig): void {
    if (config) this.config = config;
    if (resume) { void this.play(index); return; }

    // A seek is a position change, not a user pause. Stop the old generation
    // without emitting its final progress callback, which could race the new
    // position's persistence and restore the sentence we just left.
    this.stopGenerationAndAudio();
    this.generation++;
    this.tts.setGeneration(this.generation);
    this.queue = [];
    this.segments = [];
    this.buffering = false;
    this.allGenerated = false;
    this.setState('paused');

    const list = this.config?.sentences || [];
    const sentence = list.length ? list[Math.max(0, Math.min(index, list.length - 1))] : undefined;
    if (sentence) {
      this.currentSentence = sentence.index;
      this.currentWord = 0;
      this.config?.onSentence(sentence.index);
      this.config?.onWord(sentence.index, 0);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopGenerationAndAudio();
    this.generation++;
    this.tts.setGeneration(this.generation);
    this.queue = [];
    this.segments = [];
    this.cache.clear();
    this.cacheBytes = 0;
    this.config = null;
    this.setState('idle');
  }

  private setState(state: PlayerState): void {
    if (this.state === state) return;
    this.state = state;
    this.config?.onState(state);
  }

  private stopGenerationAndAudio(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    if (this.raf !== null) window.cancelAnimationFrame(this.raf);
    this.raf = null;
    for (const node of this.nodes) {
      node.onended = null;
      try { node.stop(); } catch { /* already ended */ }
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
    this.nodes.clear();
  }

  private cacheKey(sentence: Sentence): string {
    const c = this.config!;
    return `${sentence.text}\u0000${c.voice}\u0000${c.speed}\u0000${this.tts.engineMode || c.audioMode}`;
  }

  private cacheGet(key: string): CachedAudio | undefined {
    const value = this.cache.get(key);
    if (!value) return undefined;
    this.cache.delete(key);
    this.cache.set(key, value);
    return value;
  }

  private cachePut(key: string, audio: Float32Array, sampleRate: number): void {
    const copy: CachedAudio = { audio: audio.slice(), sampleRate };
    const old = this.cache.get(key);
    if (old) { this.cacheBytes -= old.audio.byteLength; this.cache.delete(key); }
    this.cache.set(key, copy);
    this.cacheBytes += copy.audio.byteLength;
    while (this.cache.size > CACHE_MAX_ENTRIES || this.cacheBytes > CACHE_MAX_BYTES) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.cacheBytes -= this.cache.get(oldestKey)!.audio.byteLength;
      this.cache.delete(oldestKey);
    }
  }

  private async generateAhead(generation: number): Promise<void> {
    const config = this.config!;
    try {
      while (generation === this.generation && this.nextToGenerate < config.sentences.length) {
        const item = config.sentences[this.nextToGenerate];
        const previous = config.sentences[this.nextToGenerate - 1];
        if (config.stopAtChapterBoundary && previous && item.chapter !== previous.chapter) {
          this.chapterBoundary = true;
          this.allGenerated = true;
          this.scheduleReady();
          return;
        }
        if (!this.buffering && this.nextStartTime - this.context.currentTime > LOOKAHEAD_SECONDS) {
          await delay(180);
          continue;
        }
        this.nextToGenerate++;
        const key = this.cacheKey(item);
        const cached = this.cacheGet(key);
        let audio: Float32Array;
        let sampleRate: number;
        if (cached) { audio = cached.audio; sampleRate = cached.sampleRate; }
        else {
          const generated = await this.tts.speak(item.text, config.voice, config.speed, generation);
          if (generation !== this.generation) return;
          if (typeof generated.rtf === 'number' && Number.isFinite(generated.rtf)) {
            this.averageRtf = this.averageRtf === null ? generated.rtf : this.averageRtf * 0.7 + generated.rtf * 0.3;
            console.info('[Kokoread player] Synthesis RTF average', { rtf: Number(this.averageRtf.toFixed(3)), initialPreRollSeconds: adaptivePreRollSeconds(this.averageRtf), mode: this.tts.engineMode });
          }
          sampleRate = generated.sampleRate;
          audio = trimSilence(generated.audio, sampleRate);
          this.cachePut(this.cacheKey(item), audio, sampleRate);
        }
        if (generation !== this.generation) return;
        this.queue.push({ sentence: item, audio, sampleRate, duration: audio.length / sampleRate });
        this.scheduleReady();
      }
      if (generation === this.generation) { this.allGenerated = true; this.scheduleReady(); }
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    }
  }

  private scheduleReady(): void {
    if (!this.config || this.disposed) return;
    if (this.buffering && !this.allGenerated) {
      const bufferedSeconds = this.queue.reduce((total, item) => total + item.duration, 0);
      const targetSeconds = adaptivePreRollSeconds(this.averageRtf, this.hasStarted);
      const enoughSentences = this.queue.length >= (this.hasStarted ? UNDERRUN_BUFFER_SENTENCES : 1);
      const enoughAudio = targetSeconds > 0 && bufferedSeconds >= targetSeconds;
      if (!(enoughAudio || (targetSeconds === 0 && enoughSentences))) return;
      console.info('[Kokoread player] Buffer ready', { bufferedSeconds: Number(bufferedSeconds.toFixed(2)), targetSeconds, averageRtf: this.averageRtf });
    }
    if (this.buffering) {
      this.buffering = false;
      this.nextStartTime = Math.max(this.nextStartTime, this.context.currentTime + 0.035);
    }
    while (this.queue.length && this.nextStartTime - this.context.currentTime <= LOOKAHEAD_SECONDS) {
      const entry = this.queue.shift()!;
      const buffer = this.context.createBuffer(1, entry.audio.length, entry.sampleRate);
      buffer.copyToChannel(entry.audio, 0);
      const node = this.context.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = 1;
      node.connect(this.context.destination);
      const start = Math.max(this.nextStartTime, this.context.currentTime + 0.015);
      const end = start + buffer.duration;
      const segment: Segment = { ...entry, start, end, node, words: wordWeights(entry.sentence.text) };
      this.segments.push(segment);
      this.nodes.add(node);
      const nodeGeneration = this.generation;
      node.onended = () => {
        this.nodes.delete(node);
        try { node.disconnect(); } catch { /* already disconnected */ }
        if (this.generation !== nodeGeneration) return;
        if (this.nodes.size === 0) {
          if (this.allGenerated && this.queue.length === 0) this.finish();
          else if (!this.allGenerated) {
            this.buffering = true;
            this.nextStartTime = this.context.currentTime + 0.035;
            this.setState('buffering');
            this.scheduleReady();
          } else this.scheduleReady();
        }
      };
      node.start(start);
      this.nextStartTime = end + this.pauseAfter(entry.sentence);
      if (!this.hasStarted) this.hasStarted = true;
      this.setState('playing');
    }
    if (this.allGenerated && this.queue.length === 0 && this.nodes.size === 0 && this.hasStarted) this.finish();
  }

  private pauseAfter(sentence: Sentence): number {
    const next = this.config?.sentences[sentence.index + 1];
    if (!next || next.chapter !== sentence.chapter || next.block !== sentence.block) return PARAGRAPH_PAUSE_SECONDS;
    return SENTENCE_PAUSE_SECONDS;
  }

  private updateClock(): void {
    if (this.state !== 'playing' || !this.config) return;
    const now = this.context.currentTime;
    const active = this.segments.find((segment) => now >= segment.start && now < segment.end);
    if (!active) return;
    const sentenceIndex = active.sentence.index;
    const elapsed = Math.max(0, now - active.start);
    const totalWeight = active.words.reduce((sum, value) => sum + value, 0);
    let target = Math.min(totalWeight - 1, Math.floor(Math.min(1, elapsed / Math.max(0.001, active.duration)) * totalWeight));
    let word = 0;
    while (word < active.words.length - 1 && target >= active.words[word]) { target -= active.words[word]; word++; }
    if (sentenceIndex !== this.currentSentence) {
      this.currentSentence = sentenceIndex;
      this.currentWord = -1;
      this.config.onSentence(sentenceIndex);
    }
    if (word !== this.currentWord) { this.currentWord = word; this.config.onWord(sentenceIndex, word); }
    const stamp = performance.now();
    if (stamp - this.lastSavedAt >= 2000) { this.lastSavedAt = stamp; this.config.onProgress(sentenceIndex, word); }
    if (this.segments.length > 12) this.segments = this.segments.filter((segment) => segment.end >= now - 1);
  }

  private finish(): void {
    if (this.state === 'idle') return;
    this.stopGenerationAndAudio();
    this.queue = [];
    this.segments = [];
    this.buffering = false;
    this.setState('idle');
    this.config?.onFinish(this.chapterBoundary);
  }

  private fail(error: unknown): void {
    this.stopGenerationAndAudio();
    this.queue = [];
    this.segments = [];
    this.buffering = false;
    this.generation++;
    this.tts.setGeneration(this.generation);
    this.setState('idle');
    this.config?.onError(error instanceof Error ? error : new Error(String(error)));
  }
}
