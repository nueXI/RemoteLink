import { getToken } from '../api/auth';

export interface Monitor { index: number; width: number; height: number; primary: boolean }
export type Quality = 'smooth' | 'balanced' | 'sharp';
export type VideoMode = 'none' | 'h264' | 'jpeg';
export type ConnectionStatus = 'connecting' | 'connected' | 'unauthorized';

export interface ServerState {
  /** This browser runs on the PC being shown, so there is nothing to control or play from here. */
  thisPc: boolean;
  screen: number;
  quality: Quality;
  h264Available: boolean;
  monitors: Monitor[];
}
export interface ServerStats { method: string; encoder: string | null; captureMs: number; encodeMs: number }

export interface VideoPacket {
  jpeg: boolean;
  keyFrame: boolean;
  width: number;
  height: number;
  /** Pointer position as a 0..1 ratio, or null while it is on another display. */
  cursor: { x: number; y: number } | null;
  timeMs: number;
  data: Uint8Array<ArrayBuffer>;
}
export interface AudioPacket { channels: number; sampleRate: number; pcm: Int16Array<ArrayBuffer> }

export type Command =
  | { t: 'mode'; mode: VideoMode }
  | { t: 'keyframe' }
  | { t: 'screen'; index: number }
  | { t: 'quality'; quality: Quality }
  | { t: 'audio'; on: boolean }
  /** A line for the PC's log: which player is in use, or why one gave up. */
  | { t: 'report'; text: string }
  | { t: 'move'; x: number; y: number }
  | { t: 'button'; button: number; down: boolean }
  | { t: 'click'; button: number; x?: number; y?: number }
  | { t: 'wheel'; dx: number; dy: number }
  | { t: 'text'; text: string }
  | { t: 'key'; vk: number; mods?: number[] };

interface Handlers {
  onStatus(status: ConnectionStatus): void;
  onState(state: ServerState): void;
  onStats(stats: ServerStats): void;
  onLatency(ms: number): void;
  onVideo(packet: VideoPacket): void;
  onAudio(packet: AudioPacket): void;
}

const HEADER = 16; // layout documented in RemoteLink.Api/Screens/FramePacket.cs
const PING_MS = 2000;
const UNAUTHORIZED = 1008;

/** The /ws/screen socket. Reconnects forever, because phones drop it every time they sleep. */
export class ScreenConnection {
  private socket: WebSocket | null = null;
  private retryDelay = 500;
  private retryTimer = 0;
  private pingTimer = 0;
  private closed = false;
  private readonly handlers: Handlers;

  constructor(handlers: Handlers) {
    this.handlers = handlers;
    document.addEventListener('visibilitychange', this.onVisible);
    this.open();
  }

  send(command: Command) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(command));
  }

  close() {
    this.closed = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.socket?.close();
  }

  private onVisible = () => {
    if (document.hidden || this.closed || this.socket) return;
    clearTimeout(this.retryTimer);
    this.open();
  };

  private open() {
    this.handlers.onStatus('connecting');
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}/ws/screen`);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    socket.onopen = () => {
      socket.send(JSON.stringify({ t: 'auth', token: getToken() ?? '' }));
      const ping = () => socket.readyState === WebSocket.OPEN
        && socket.send(JSON.stringify({ t: 'ping', id: performance.now() }));
      ping();
      this.pingTimer = window.setInterval(ping, PING_MS);
    };

    socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
      if (typeof event.data === 'string') this.onJson(JSON.parse(event.data));
      else this.onBinary(event.data);
    };

    socket.onclose = (event) => {
      clearInterval(this.pingTimer);
      this.socket = null;
      if (this.closed) return;
      if (event.code === UNAUTHORIZED) {
        this.closed = true;
        this.handlers.onStatus('unauthorized');
        return;
      }
      this.handlers.onStatus('connecting');
      this.retryTimer = window.setTimeout(() => this.open(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 5000);
    };
  }

  private onJson(message: { t: string; id?: number }) {
    if (message.t === 'state') {
      this.retryDelay = 500;
      this.handlers.onStatus('connected');
      this.handlers.onState(message as unknown as ServerState);
    } else if (message.t === 'stats') {
      this.handlers.onStats(message as unknown as ServerStats);
    } else if (message.t === 'pong') {
      this.handlers.onLatency(performance.now() - (message.id ?? 0));
    }
  }

  private onBinary(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    const kind = view.getUint8(0);
    if (kind === 3) {
      this.handlers.onAudio({
        channels: view.getUint8(1),
        sampleRate: view.getUint32(4, true),
        pcm: new Int16Array(buffer, HEADER),
      });
      return;
    }
    const flags = view.getUint8(1);
    this.handlers.onVideo({
      jpeg: kind === 2,
      keyFrame: (flags & 1) !== 0,
      width: view.getUint16(2, true),
      height: view.getUint16(4, true),
      cursor: flags & 2
        ? { x: view.getUint16(6, true) / 65535, y: view.getUint16(8, true) / 65535 }
        : null,
      timeMs: view.getUint32(12, true),
      data: new Uint8Array(buffer, HEADER),
    });
  }
}
