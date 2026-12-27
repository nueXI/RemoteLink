import type { AudioPacket } from './connection';

const START_DELAY = 0.08;
const MAX_DELAY = 0.4;

export class AudioPlayer {
  private context: AudioContext | null = null;
  private playAt = 0;

  /** Must be called from a tap or click, or browsers keep the context suspended. */
  async start() {
    this.context = new AudioContext();
    this.playAt = 0;
    await this.context.resume();
  }

  stop() {
    void this.context?.close();
    this.context = null;
  }

  push({ channels, sampleRate, pcm }: AudioPacket) {
    const context = this.context;
    if (!context || context.state !== 'running') return;

    const frames = pcm.length / channels;
    const buffer = context.createBuffer(channels, frames, sampleRate);
    for (let c = 0; c < channels; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0; i < frames; i++) out[i] = pcm[i * channels + c] / 32768;
    }

    const now = context.currentTime;
    if (this.playAt < now) this.playAt = now + START_DELAY;   // ran dry
    else if (this.playAt > now + MAX_DELAY) return;           // built up a backlog; drop to stay in sync
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.start(this.playAt);
    this.playAt += buffer.duration;
  }
}
