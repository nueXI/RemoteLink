import { AudioPlayer } from './audio';
import {
  ScreenConnection,
  type Command, type ConnectionStatus, type Quality, type ServerState, type ServerStats, type VideoPacket,
} from './connection';
import { Gestures, type GestureTarget, type PointerMode } from './gestures';
import { createRenderer, supportedRenderers, type Renderer, type RendererKind } from './renderers';
import { View, type Point } from './view';

export interface Settings {
  pointerMode: PointerMode;
  naturalScroll: boolean;
  video: 'auto' | 'jpeg';
}

export interface Snapshot {
  status: ConnectionStatus;
  server: ServerState | null;
  stats: ServerStats | null;
  renderer: RendererKind | null;
  /** The current stream has shown something. */
  hasFrame: boolean;
  /** Something is on screen, even if it is the last picture from before a reconnect. */
  hasPicture: boolean;
  /** The browser won't start the video until it is tapped. */
  blocked: boolean;
  /** Why the best kind of video isn't being used, if it isn't. */
  fallbackReason: string | null;
  fps: number;
  mbps: number;
  latencyMs: number | null;
  zoomed: boolean;
  rotated: boolean;
  control: boolean;
  audio: boolean;
  /** The next tap or click is a right-click. */
  rightClickNext: boolean;
  settings: Settings;
}

const SETTINGS_KEY = 'rl_screen_settings';
const FIRST_FRAME_TIMEOUT_MS = 6000;
/** A player that has worked before gets this many fresh starts before it is given up on. */
const MAX_RESTARTS = 3;
const POINTER_SYNC_MS = 400;
const TAPS = ['pointerup', 'touchend', 'click'] as const;

function loadSettings(): Settings {
  const defaults: Settings = { pointerMode: 'trackpad', naturalScroll: true, video: 'auto' };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }; }
  catch { return defaults; }
}

export interface StageElements { stage: HTMLElement; world: HTMLElement; surface: HTMLElement; pointer: HTMLElement }

/**
 * Owns one viewing session: socket, renderer, gestures and audio. React reads it through subscribe/getSnapshot
 * and never touches individual frames.
 */
export class ScreenSession implements GestureTarget {
  view!: View;
  private snapshot: Snapshot;
  private readonly listeners = new Set<() => void>();
  private connection: ScreenConnection | null = null;
  private renderer: Renderer | null = null;
  /** Keeps the last picture up until its successor has something to show. */
  private outgoing: Renderer | null = null;
  private failed = new Set<RendererKind>();
  private restarts = 0;
  private streaming = false;
  private gestures: Gestures | null = null;
  private elements: StageElements | null = null;
  private readonly audio = new AudioPlayer();

  private frames = 0;
  private bytes = 0;
  private meterTimer = 0;
  private firstFrameTimer = 0;

  private pointer: Point = { x: 0.5, y: 0.5 };
  private pointerMovedAt = 0;
  private pointerTimer = 0;
  private pendingMove = false;
  private wheel: Point = { x: 0, y: 0 };

  constructor() {
    this.snapshot = {
      status: 'connecting', server: null, stats: null, renderer: null,
      hasFrame: false, hasPicture: false, blocked: false, fallbackReason: null,
      fps: 0, mbps: 0, latencyMs: null, zoomed: false, rotated: false,
      control: false, audio: false, rightClickNext: false, settings: loadSettings(),
    };
  }

  // ── React bindings ────────────────────────────────────────────────────────

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.snapshot;

  private set(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  attach(elements: StageElements) {
    this.elements = elements;
    this.view = new View(elements.stage, elements.world, elements.surface, (zoom) => {
      if (zoom > 1 !== this.snapshot.zoomed) this.set({ zoomed: zoom > 1 });
    });
    this.gestures = new Gestures(elements.stage, this);
    this.connection = new ScreenConnection({
      onStatus: (status) => {
        if (status !== 'connected') this.streaming = false; // a new connection starts with no video selected
        this.set({ status });
      },
      onState: (server) => {
        this.set({ server });
        if (server.thisPc && this.snapshot.control) this.setControl(false);
        if (this.streaming) return;
        this.startStream();
        if (this.snapshot.audio) this.send({ t: 'audio', on: true });
      },
      onStats: (stats) => this.set({ stats }),
      onLatency: (latencyMs) => this.set({ latencyMs }),
      onVideo: (packet) => this.onVideo(packet),
      onAudio: (packet) => this.audio.push(packet),
    });
    document.addEventListener('visibilitychange', this.onVisibility);
    // Which of these counts as a tap differs between browsers.
    for (const type of TAPS) document.addEventListener(type, this.onTap, true);
    this.meterTimer = window.setInterval(() => {
      this.set({ fps: this.frames, mbps: (this.bytes * 8) / 1e6 });
      this.frames = this.bytes = 0;
    }, 1000);
  }

  detach() {
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const type of TAPS) document.removeEventListener(type, this.onTap, true);
    clearInterval(this.meterTimer);
    clearTimeout(this.pointerTimer);
    this.stopRenderer();
    this.gestures?.destroy();
    this.view.destroy();
    this.audio.stop();
    this.connection?.close();
    this.connection = this.gestures = this.elements = null;
  }

  send = (command: Command) => { this.connection?.send(command); };

  // ── Picture ───────────────────────────────────────────────────────────────

  /** Picks the best renderer that hasn't failed yet and asks the server for matching video. */
  private startStream() {
    const { server, settings } = this.snapshot;
    if (!server || document.hidden) return;
    const usable = supportedRenderers(server.h264Available && settings.video !== 'jpeg')
      .filter((kind) => !this.failed.has(kind));
    const kind = usable[0] ?? 'jpeg';

    this.retireRenderer();
    const renderer = createRenderer(kind, {
      onFrame: () => {
        if (this.renderer !== renderer) return;
        this.frames++;
        if (this.snapshot.hasFrame && !this.snapshot.blocked) return;
        clearTimeout(this.firstFrameTimer);
        this.dropOutgoing();
        this.set({ hasFrame: true, hasPicture: true, blocked: false });
        this.report(`playing ${kind} ${renderer.describe()}`.trim());
      },
      onBlocked: () => {
        if (this.renderer !== renderer || this.snapshot.blocked) return;
        clearTimeout(this.firstFrameTimer); // nothing is wrong with the player
        this.report(`${kind} is waiting for a tap`);
        this.set({ blocked: true });
      },
      onNeedKeyFrame: () => this.send({ t: 'keyframe' }),
      onFail: (reason) => { if (this.renderer === renderer) this.rendererFailed(reason); },
    });
    renderer.element.className = 'screen-picture';
    this.renderer = renderer;
    this.elements?.surface.prepend(renderer.element); // underneath the outgoing picture, if there is one
    this.streaming = true;
    this.set({ renderer: kind, hasFrame: false, blocked: false });
    if (kind === 'jpeg' && settings.video !== 'jpeg' && !this.snapshot.fallbackReason) {
      this.set({ fallbackReason: server.h264Available ? 'this browser has no H.264 player' : 'the PC cannot encode H.264' });
      this.report(`using jpeg: ${this.snapshot.fallbackReason}`);
    }
    this.send({ t: 'mode', mode: renderer.mode });
  }

  private rendererFailed(reason: string) {
    const kind = this.renderer?.kind;
    if (!kind || kind === 'jpeg') return;
    this.report(`${kind} failed: ${reason}`);
    if (!this.snapshot.hasFrame || ++this.restarts > MAX_RESTARTS) {
      this.failed.add(kind);
      this.set({ fallbackReason: reason });
    }
    this.startStream();
  }

  private report(text: string) {
    console.info('Screen:', text);
    this.send({ t: 'report', text });
  }

  /** Makes room for a new renderer without blanking the picture. */
  private retireRenderer() {
    clearTimeout(this.firstFrameTimer);
    this.firstFrameTimer = 0;
    const { renderer } = this;
    this.renderer = null;
    this.streaming = false;
    if (!renderer) return;
    if (this.snapshot.hasFrame) {
      this.dropOutgoing();
      this.outgoing = renderer;
    } else {
      renderer.element.remove();
      renderer.destroy();
    }
  }

  private dropOutgoing() {
    this.outgoing?.element.remove();
    this.outgoing?.destroy();
    this.outgoing = null;
  }

  private stopRenderer() {
    this.retireRenderer();
    this.dropOutgoing();
    this.set({ hasFrame: false, hasPicture: false, blocked: false });
  }

  private onTap = () => { if (this.snapshot.blocked) this.renderer?.resume?.(); };

  private onVideo(packet: VideoPacket) {
    const renderer = this.renderer;
    if (!renderer || packet.jpeg !== (renderer.mode === 'jpeg')) return; // left over from before a switch
    this.bytes += packet.data.length;
    if (!this.snapshot.hasFrame && !this.snapshot.blocked && !this.firstFrameTimer) {
      this.firstFrameTimer = window.setTimeout(
        () => { if (this.renderer === renderer) this.rendererFailed(`no picture after ${FIRST_FRAME_TIMEOUT_MS / 1000} s (${renderer.describe()})`); },
        FIRST_FRAME_TIMEOUT_MS);
    }
    this.view.setAspect(packet.width / packet.height);
    renderer.push(packet);
    if (packet.cursor && performance.now() - this.pointerMovedAt > POINTER_SYNC_MS) this.pointer = packet.cursor;
  }

  private onVisibility = () => {
    if (document.hidden) {
      this.gestures?.releaseAll();
      this.send({ t: 'mode', mode: 'none' }); // don't burn battery on a hidden tab
      this.stopRenderer();
    } else if (this.snapshot.status === 'connected') {
      this.startStream();
    }
  };

  get landscapeStage() { const { width, height } = this.view.size; return width >= height; }
  get landscapePicture() { return this.view.isLandscape; }

  // ── Controls used by the UI ───────────────────────────────────────────────

  selectScreen(index: number) { this.view.reset(); this.send({ t: 'screen', index }); }
  selectQuality(quality: Quality) {
    this.send({ t: 'quality', quality });
    if (this.failed.size) this.retryVideo(); // a phone may manage one size and not another
  }

  private retryVideo() {
    this.failed.clear();
    this.restarts = 0;
    this.set({ fallbackReason: null });
    this.startStream();
  }

  setControl(control: boolean) {
    if (control && this.snapshot.server?.thisPc) return;
    if (!control) this.gestures?.releaseAll();
    this.set({ control, rightClickNext: false });
  }

  setRightClickNext(rightClickNext: boolean) { this.set({ rightClickNext }); }

  setRotated(rotated: boolean) {
    this.view.setRotated(rotated);
    this.set({ rotated });
  }

  update(change: Partial<Settings>) {
    const settings = { ...this.snapshot.settings, ...change };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    this.set({ settings });
    if (change.video) this.retryVideo(); // an explicit choice deserves a fresh attempt
  }

  async toggleAudio() {
    const audio = !this.snapshot.audio;
    this.set({ audio });
    if (audio) await this.audio.start();
    else this.audio.stop();
    this.send({ t: 'audio', on: audio });
  }

  // ── GestureTarget ─────────────────────────────────────────────────────────

  get control() { return this.snapshot.control; }
  get pointerMode() { return this.snapshot.settings.pointerMode; }

  movePointerBy(delta: Point) {
    // Slow movements stay precise, quick flicks cover ground.
    const gain = 1.1 + Math.min(1.6, Math.hypot(delta.x, delta.y) / 12);
    const step = this.view.toRatioDelta({ x: delta.x * gain, y: delta.y * gain });
    this.movePointerTo({
      x: Math.min(1, Math.max(0, this.pointer.x + step.x)),
      y: Math.min(1, Math.max(0, this.pointer.y + step.y)),
    });
    this.view.reveal(this.pointer);
    this.showPointer();
  }

  movePointerTo(ratio: Point) {
    this.pointer = ratio;
    this.pointerMovedAt = performance.now();
    if (this.pendingMove) return;
    this.pendingMove = true;
    requestAnimationFrame(() => this.flushMove()); // at most one move per displayed frame
  }

  private flushMove() {
    if (!this.pendingMove) return;
    this.pendingMove = false;
    this.send({ t: 'move', ...this.pointer });
  }

  click(button: number, at?: Point) {
    const remoteButton = this.snapshot.rightClickNext ? 1 : button;
    if (at) { this.pointer = at; this.pointerMovedAt = performance.now(); this.pendingMove = false; }
    else this.flushMove();
    this.send({ t: 'click', button: remoteButton, ...at });
    if (this.snapshot.rightClickNext) this.set({ rightClickNext: false });
  }

  setButton(button: number, down: boolean) {
    this.flushMove(); // the press has to land where the pointer is now
    if (this.snapshot.rightClickNext && button === 0) {
      if (down) return;
      this.click(1);
      return;
    }
    this.send({ t: 'button', button, down });
  }

  scroll(dx: number, dy: number, from: 'touch' | 'mouse') {
    this.flushMove();
    // Windows counts 120 per wheel notch, browsers about 100 px. Fingers travel less, so they get a boost.
    const scale = from === 'mouse' ? 1.2 : this.snapshot.settings.naturalScroll ? 2.5 : -2.5;
    this.wheel.x -= dx * scale;
    this.wheel.y += dy * scale;
    const x = Math.trunc(this.wheel.x), y = Math.trunc(this.wheel.y);
    if (!x && !y) return;
    this.wheel = { x: this.wheel.x - x, y: this.wheel.y - y };
    this.send({ t: 'wheel', dx: x, dy: y });
  }

  onArmed(at: Point) {
    const spot = this.pointerMode === 'touch' ? at : this.view.fromRatio(this.pointer);
    this.showPointer(spot, true);
  }

  /** Draws the pointer locally so it keeps up with the finger; the one in the video lags by a round trip. */
  private showPointer(at = this.view.fromRatio(this.pointer), armed = false) {
    const el = this.elements?.pointer;
    if (!el) return;
    el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    el.dataset.state = armed ? 'armed' : 'moving';
    clearTimeout(this.pointerTimer);
    this.pointerTimer = window.setTimeout(() => { el.dataset.state = 'hidden'; }, POINTER_SYNC_MS);
  }
}
