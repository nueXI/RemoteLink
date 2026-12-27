import type { VideoMode, VideoPacket } from './connection';
import { concat, initSegment, mediaSegment, parameterSets, splitNals, TIMESCALE } from './h264';

/**
 * Three ways to put the stream on screen, best first:
 *
 *  webcodecs  Lowest latency, but browsers only offer it on https:// or localhost.
 *  mse        H.264 through a <video>. Works on plain http://, which is how phones on the LAN connect.
 *  jpeg       Works everywhere, at several times the bandwidth.
 */
export type RendererKind = 'webcodecs' | 'mse' | 'jpeg';

export interface Renderer {
  readonly kind: RendererKind;
  readonly mode: VideoMode;
  readonly element: HTMLElement;
  push(packet: VideoPacket): void;
  destroy(): void;
}

export interface RendererEvents {
  onFrame(): void;
  /** Lost its place in the stream; needs a fresh keyframe. */
  onNeedKeyFrame(): void;
  /** Cannot play this stream at all. */
  onFail(reason: string): void;
}

type MediaSourceCtor = typeof MediaSource;
const MediaSourceImpl: MediaSourceCtor | undefined =
  // iPhones only have the "managed" variant.
  (globalThis as { ManagedMediaSource?: MediaSourceCtor }).ManagedMediaSource ?? globalThis.MediaSource;

export function supportedRenderers(h264Available: boolean): RendererKind[] {
  const kinds: RendererKind[] = [];
  if (h264Available && typeof VideoDecoder !== 'undefined') kinds.push('webcodecs');
  if (h264Available && MediaSourceImpl?.isTypeSupported('video/mp4; codecs="avc1.640032"')) kinds.push('mse');
  kinds.push('jpeg');
  return kinds;
}

export function createRenderer(kind: RendererKind, events: RendererEvents): Renderer {
  if (kind === 'webcodecs') return new WebCodecsRenderer(events);
  if (kind === 'mse') return new MseRenderer(events);
  return new JpegRenderer(events);
}

function draw(canvas: HTMLCanvasElement, source: CanvasImageSource, width: number, height: number) {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  canvas.getContext('2d', { alpha: false })?.drawImage(source, 0, 0);
}

class WebCodecsRenderer implements Renderer {
  readonly kind = 'webcodecs';
  readonly mode = 'h264';
  readonly element = document.createElement('canvas');
  private decoder: VideoDecoder | null = null;
  private codec = '';
  private errors = 0;
  private readonly events: RendererEvents;

  constructor(events: RendererEvents) { this.events = events; }

  push(packet: VideoPacket) {
    if (packet.keyFrame) {
      const sets = parameterSets(splitNals(packet.data));
      if (sets && (sets.codec !== this.codec || this.decoder?.state !== 'configured')) this.configure(sets.codec);
    }
    if (this.decoder?.state !== 'configured') return;
    if (this.decoder.decodeQueueSize > 8 && !packet.keyFrame) {
      this.reset();
      return;
    }
    this.decoder.decode(new EncodedVideoChunk({
      type: packet.keyFrame ? 'key' : 'delta',
      timestamp: packet.timeMs * 1000,
      data: packet.data,
    }));
  }

  private configure(codec: string) {
    this.closeDecoder();
    this.codec = codec;
    this.decoder = new VideoDecoder({
      output: (frame) => {
        draw(this.element, frame, frame.displayWidth, frame.displayHeight);
        frame.close();
        this.errors = 0;
        this.events.onFrame();
      },
      error: (error) => {
        if (++this.errors >= 3) this.events.onFail(error.message);
        else this.reset();
      },
    });
    this.decoder.configure({ codec, optimizeForLatency: true });
  }

  private reset() {
    this.closeDecoder();
    this.events.onNeedKeyFrame();
  }

  private closeDecoder() {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.decoder = null;
  }

  destroy() { this.closeDecoder(); }
}

class MseRenderer implements Renderer {
  readonly kind = 'mse';
  readonly mode = 'h264';
  readonly element = document.createElement('video');
  private readonly source = new MediaSourceImpl!();
  private readonly url = URL.createObjectURL(this.source);
  private readonly events: RendererEvents;
  private buffer: SourceBuffer | null = null;
  /** `mime` is set on the first segment after the codec changed. */
  private queue: { data: Uint8Array; mime?: string }[] = [];
  private config = '';
  private sequence = 0;
  private decodeTime = 0;
  private lastTimeMs = 0;
  private frameMs = 1000 / 30;
  private destroyed = false;

  constructor(events: RendererEvents) {
    this.events = events;
    const video = this.element;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.disableRemotePlayback = true; // iOS refuses to open the source otherwise
    video.src = this.url;
    video.addEventListener('error', () => this.fail(video.error?.message || 'video element error'));
    this.source.addEventListener('sourceopen', () => { this.flush(); });
    this.countFrames();
  }

  push(packet: VideoPacket) {
    const nals = splitNals(packet.data);
    if (packet.keyFrame) this.configure(nals, packet);
    if (!this.config) return;

    // Samples are laid end to end so the buffer never has a gap to stall on; their length follows the real
    // frame rate, smoothed so network jitter doesn't show up as uneven motion.
    const delta = packet.timeMs - this.lastTimeMs;
    this.lastTimeMs = packet.timeMs;
    if (delta > 0 && delta < 250) this.frameMs += (delta - this.frameMs) * 0.1;
    const duration = Math.round(this.frameMs * (TIMESCALE / 1000));

    this.queue.push({ data: mediaSegment(nals, packet.keyFrame, ++this.sequence, this.decodeTime, duration) });
    this.decodeTime += duration;
    this.flush();
    this.chaseLiveEdge();
  }

  private configure(nals: Uint8Array[], packet: VideoPacket) {
    const sets = parameterSets(nals);
    if (!sets) return;
    const config = `${sets.sps}|${sets.pps}`;
    if (config === this.config) return;
    this.config = config;
    const mime = `video/mp4; codecs="${sets.codec}"`;
    if (!MediaSourceImpl!.isTypeSupported(mime)) { this.fail(`${sets.codec} is not supported`); return; }
    this.queue.push({ data: initSegment(sets, packet.width, packet.height), mime });
  }

  private flush() {
    if (this.destroyed || this.source.readyState !== 'open' || !this.queue.length || this.buffer?.updating) return;
    try {
      const mime = this.queue[0].mime;
      if (!this.buffer) {
        this.buffer = this.source.addSourceBuffer(mime!);
        this.buffer.addEventListener('updateend', () => { this.trim(); this.flush(); });
      } else if (mime) {
        this.buffer.changeType(mime);
      }
      // Everything up to the next codec change can go in at once.
      const next = this.queue.findIndex((segment, i) => i > 0 && segment.mime);
      const ready = this.queue.splice(0, next < 0 ? this.queue.length : next);
      this.buffer.appendBuffer(concat(ready.map((segment) => segment.data)));
      if (this.element.paused) this.element.play().catch(() => { /* resumes on the next frame */ });
    } catch (error) {
      this.fail(String(error));
    }
  }

  /** Drops video that has already been shown. */
  private trim() {
    const { buffer, element } = this;
    if (!buffer || buffer.updating || !buffer.buffered.length) return;
    if (element.currentTime - buffer.buffered.start(0) > 20) buffer.remove(0, element.currentTime - 8);
  }

  /** A <video> plays at its own pace; nudge it so that delay never accumulates. */
  private chaseLiveEdge() {
    const { element: video } = this;
    const ranges = video.buffered;
    if (!ranges.length) return;
    const lag = ranges.end(ranges.length - 1) - video.currentTime;
    if (lag > 1 || lag < 0) {
      video.currentTime = Math.max(0, ranges.end(ranges.length - 1) - 0.05);
      return;
    }
    const rate = lag > 0.4 ? 2 : lag > 0.2 ? 1.3 : lag > 0.1 ? 1.08 : 1;
    if (video.playbackRate !== rate) video.playbackRate = rate;
  }

  private countFrames() {
    const video = this.element;
    if ('requestVideoFrameCallback' in video) {
      const next = () => {
        if (this.destroyed) return;
        this.events.onFrame();
        video.requestVideoFrameCallback(next);
      };
      video.requestVideoFrameCallback(next);
    } else {
      (video as HTMLVideoElement).addEventListener('timeupdate', () => this.events.onFrame());
    }
  }

  private fail(reason: string) {
    if (!this.destroyed) this.events.onFail(reason);
  }

  destroy() {
    this.destroyed = true;
    this.element.removeAttribute('src');
    this.element.load();
    URL.revokeObjectURL(this.url);
  }
}

class JpegRenderer implements Renderer {
  readonly kind = 'jpeg';
  readonly mode = 'jpeg';
  readonly element = document.createElement('canvas');
  private next: VideoPacket | null = null;
  private busy = false;
  private readonly events: RendererEvents;

  constructor(events: RendererEvents) { this.events = events; }

  push(packet: VideoPacket) {
    this.next = packet; // anything still waiting is already out of date
    if (!this.busy) void this.drain();
  }

  private async drain() {
    this.busy = true;
    while (this.next) {
      const packet = this.next;
      this.next = null;
      try {
        const image = await createImageBitmap(new Blob([packet.data], { type: 'image/jpeg' }));
        draw(this.element, image, image.width, image.height);
        image.close();
        this.events.onFrame();
      } catch { /* a damaged frame; the next one replaces it */ }
    }
    this.busy = false;
  }

  destroy() { this.next = null; }
}
