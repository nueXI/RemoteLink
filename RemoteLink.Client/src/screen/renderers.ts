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
  /** Tries again to start, from inside a tap. Only needed after `onBlocked`. */
  resume?(): void;
  /** Internal state in a few words, for the PC's log. */
  describe(): string;
  destroy(): void;
}

export interface RendererEvents {
  onFrame(): void;
  /** Lost its place in the stream; needs a fresh keyframe. */
  onNeedKeyFrame(): void;
  /** The browser wants a tap before it plays anything. */
  onBlocked(): void;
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
  // The exact codec is only known once video arrives, and is checked again then.
  if (h264Available && ['640028', '4d4028', '42e028'].some((codec) =>
    MediaSourceImpl?.isTypeSupported(`video/mp4; codecs="avc1.${codec}"`))) kinds.push('mse');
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

  describe() { return `${this.codec || 'no keyframe yet'}, decoder ${this.decoder?.state ?? 'closed'}`; }

  destroy() { this.closeDecoder(); }
}

/** How far playback stays behind the newest frame, in seconds. It grows when the decoder or network needs more. */
const MIN_LAG = 0.1;
const MAX_LAG = 0.6;
/** Further behind than this, playing faster takes too long and it is better to skip ahead. */
const SKIP_LAG = 1.5;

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
  private codec = '';
  private sequence = 0;
  private decodeTime = 0;
  private lastTimeMs = 0;
  private frameMs = 1000 / 30;
  private destroyed = false;

  private shown = false;
  private playError = '';
  /** Start times of buffered keyframes, in seconds: the only places it is cheap to jump to or safe to cut at. */
  private keyTimes: number[] = [];
  private targetLag = MIN_LAG;
  private minLag = MIN_LAG;
  private lastArrival = 0;
  private lastStall = 0;
  private skipRequestedAt = 0;
  private skipAfter = 0;

  constructor(events: RendererEvents) {
    this.events = events;
    const video = this.element;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.disableRemotePlayback = true; // iOS refuses to open the source otherwise
    video.src = this.url;
    video.addEventListener('error', () => this.fail(video.error?.message || 'video element error'));
    video.addEventListener('waiting', () => this.onStall());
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
    this.lastArrival = performance.now();
    if (delta > 0 && delta < 250) this.frameMs += (delta - this.frameMs) * 0.1;
    const duration = Math.round(this.frameMs * (TIMESCALE / 1000));

    if (packet.keyFrame) this.keyTimes.push(this.decodeTime / TIMESCALE);
    this.queue.push({ data: mediaSegment(nals, packet.keyFrame, ++this.sequence, this.decodeTime, duration) });
    this.decodeTime += duration;
    this.flush();
    this.keepUp();
  }

  resume() { this.play(); }

  describe() {
    const { element: video, source, buffer } = this;
    const ranges = video.buffered;
    const buffered = ranges.length ? `${ranges.start(0).toFixed(2)}-${ranges.end(ranges.length - 1).toFixed(2)}` : 'nothing';
    return `${this.codec || 'no keyframe yet'}, source ${source.readyState}, buffered ${buffered}, at ${video.currentTime.toFixed(2)}, `
      + `readyState ${video.readyState}${video.paused ? ', paused' : ''}${video.seeking ? ', seeking' : ''}`
      + `${buffer?.updating ? ', appending' : ''}${this.playError && `, play: ${this.playError}`}`;
  }

  private configure(nals: Uint8Array[], packet: VideoPacket) {
    const sets = parameterSets(nals);
    if (!sets) return;
    const config = `${sets.sps}|${sets.pps}`;
    if (config === this.config) return;
    this.config = config;
    this.codec = sets.codec;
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
        this.buffer.addEventListener('updateend', () => this.onAppended());
      } else if (mime) {
        this.buffer.changeType(mime);
      }
      // Everything up to the next codec change can go in at once.
      const next = this.queue.findIndex((segment, i) => i > 0 && segment.mime);
      const ready = this.queue.splice(0, next < 0 ? this.queue.length : next);
      this.buffer.appendBuffer(concat(ready.map((segment) => segment.data)));
      if (this.element.paused) this.play();
    } catch (error) {
      this.fail(String(error));
    }
  }

  private onAppended() {
    if (this.destroyed || this.source.readyState !== 'open') return;
    // Without this a browser may take the end of the buffer for the end of the video, and stop there.
    if (this.source.duration !== Infinity && !this.buffer!.updating) this.source.duration = Infinity;
    this.trim();
    this.flush();
  }

  private play() {
    this.element.play().then(
      () => { this.playError = ''; },
      (error: DOMException) => {
        if (this.destroyed || error.name === 'AbortError') return; // interrupted, and tried again with the next frame
        this.playError = error.name;
        // Phones refuse to start video by themselves in battery saver modes, but a tap is enough.
        if (error.name === 'NotAllowedError') this.events.onBlocked();
      });
  }

  /** Drops video that has already been shown. Cuts at a keyframe, since browsers also drop what depends on the cut. */
  private trim() {
    const { buffer, element } = this;
    if (!buffer || buffer.updating || !buffer.buffered.length) return;
    if (element.currentTime - buffer.buffered.start(0) < 12) return;
    const cut = this.keyTimes.findLast((time) => time < element.currentTime - 1);
    if (cut === undefined || cut <= buffer.buffered.start(0)) return;
    this.keyTimes = this.keyTimes.filter((time) => time >= cut);
    buffer.remove(0, cut);
  }

  /** Ran out of frames: stay a little further behind from now on. */
  private onStall() {
    if (!this.shown || this.element.seeking) return;
    const now = performance.now();
    if (now - this.lastStall < 200) return; // still the same one
    this.lastStall = now;
    this.targetLag = Math.min(MAX_LAG, this.targetLag + (1.5 * this.frameMs) / 1000);
    // Frames were arriving on time, so it is the decoder that holds some back. That won't get better by itself.
    if (now - this.lastArrival < 2 * this.frameMs) this.minLag = this.targetLag;
  }

  /** A <video> plays at its own pace; nudge it so that delay stays small without ever running dry. */
  private keepUp() {
    const { element: video } = this;
    const ranges = video.buffered;
    if (!ranges.length || video.seeking) return; // starting over mid-jump could go on forever
    const now = performance.now();
    const lag = ranges.end(ranges.length - 1) - video.currentTime;

    if (lag > SKIP_LAG && this.shown) {
      this.skipAhead(now);
    } else {
      this.skipRequestedAt = 0;
    }

    if (now - this.lastStall > 30_000 && this.targetLag > this.minLag) {
      this.targetLag = Math.max(this.minLag, this.targetLag - 0.02);
      this.lastStall = now;
    }
    const excess = lag - this.targetLag;
    const current = video.playbackRate;
    let rate = current;
    if (excess > 0.4) rate = 1.5;
    else if (excess > 0.12) rate = 1.1;
    else if (excess < -0.04 && this.shown) rate = 0.92;
    else if (current > 1 ? excess < 0.03 : excess > -0.01) rate = 1;
    if (rate !== current) video.playbackRate = rate;
  }

  /** Jumps to a fresh keyframe. Anywhere else, a phone first has to decode seconds of video it will never show. */
  private skipAhead(now: number) {
    if (!this.skipRequestedAt || now - this.skipRequestedAt > 2000) {
      this.skipRequestedAt = now;
      this.skipAfter = this.decodeTime / TIMESCALE;
      this.events.onNeedKeyFrame();
      return;
    }
    const { element: video } = this;
    const key = this.keyTimes.findLast((time) => time >= this.skipAfter);
    if (key === undefined || video.buffered.end(video.buffered.length - 1) <= key) return;
    this.skipRequestedAt = 0;
    video.currentTime = key;
  }

  private countFrames() {
    const video: HTMLVideoElement = this.element;
    const onFrame = () => {
      if (video.paused) return; // the first frame shows even when the browser refuses to play the rest
      this.shown = true;
      this.events.onFrame();
    };
    if ('requestVideoFrameCallback' in video) {
      const next = () => {
        if (this.destroyed) return;
        onFrame();
        video.requestVideoFrameCallback(next);
      };
      video.requestVideoFrameCallback(next);
    } else {
      this.element.addEventListener('timeupdate', () => {
        if (!this.destroyed && this.element.currentTime > 0) onFrame();
      });
    }
  }

  private fail(reason: string) {
    if (!this.destroyed) this.events.onFail(`${reason} (${this.describe()})`);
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
  private destroyed = false;
  private onScreen: ImageBitmap | null = null;
  private readonly events: RendererEvents;

  constructor(events: RendererEvents) { this.events = events; }

  push(packet: VideoPacket) {
    this.next = packet; // anything still waiting is already out of date
    if (!this.busy) void this.drain();
  }

  private async drain() {
    this.busy = true;
    while (this.next && !this.destroyed) {
      const packet = this.next;
      this.next = null;
      try {
        const image = await createImageBitmap(new Blob([packet.data], { type: 'image/jpeg' }));
        // Drawing in step with the display means it never catches the canvas halfway through.
        await new Promise(requestAnimationFrame);
        if (this.destroyed) { image.close(); break; }
        draw(this.element, image, image.width, image.height);
        // The GPU may not have read this one yet, so only the picture before it is safe to free.
        this.onScreen?.close();
        this.onScreen = image;
        this.events.onFrame();
      } catch { /* a damaged frame; the next one replaces it */ }
    }
    this.busy = false;
  }

  describe() { return ''; }

  destroy() {
    this.destroyed = true;
    this.next = null;
    this.onScreen?.close();
    this.onScreen = null;
  }
}
