import type { Point, View } from './view';

export type PointerMode = 'trackpad' | 'touch';

export interface GestureTarget {
  readonly view: View;
  readonly control: boolean;
  readonly pointerMode: PointerMode;
  /** Trackpad mode: nudge the remote pointer. */
  movePointerBy(delta: Point): void;
  /** Put the remote pointer at a spot on screen. */
  movePointerTo(ratio: Point): void;
  /** Click where given, or wherever the pointer already is. */
  click(button: number, at?: Point): void;
  setButton(button: number, down: boolean): void;
  /** Scroll so the content follows by this many pixels. */
  scroll(dx: number, dy: number, from: 'touch' | 'mouse'): void;
  /** A long press registered; `at` is in stage pixels. */
  onArmed(at: Point): void;
}

const SLOP = 8;             // px a finger may wobble and still count as a tap
const TAP_MS = 300;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 32;
const LONG_PRESS_MS = 420;

interface Finger { start: Point; last: Point }

type State =
  | 'idle'
  | 'pressed'   // one finger down, not yet moved
  | 'armed'     // held long enough: release = right-click, move = drag
  | 'moving'    // one finger moving
  | 'dragging'  // left button held on the PC
  | 'two'       // two fingers down, undecided
  | 'pinch'
  | 'scroll'
  | 'done';     // gesture over; waiting for remaining fingers to lift

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Turns fingers, pen and mouse on the stage into remote input or local pan and zoom. */
export class Gestures {
  private fingers = new Map<number, Finger>();
  private state: State = 'idle';
  private pressTimer = 0;
  private pressedAt = 0;
  private lastTap: { time: number; at: Point } | null = null;
  private secondTap = false;
  private pinchStart = { distance: 1, middle: { x: 0, y: 0 } };
  private pinchLast = { distance: 1, middle: { x: 0, y: 0 } };
  private mouseButtons = new Set<number>();
  private mousePan: Point | null = null;
  private readonly abort = new AbortController();
  private readonly el: HTMLElement;
  private readonly target: GestureTarget;

  constructor(el: HTMLElement, target: GestureTarget) {
    this.el = el;
    this.target = target;
    const options = { signal: this.abort.signal, passive: false };
    el.addEventListener('pointerdown', this.onDown, options);
    el.addEventListener('pointermove', this.onMove, options);
    el.addEventListener('pointerup', this.onUp, options);
    el.addEventListener('pointercancel', this.onCancel, options);
    el.addEventListener('wheel', this.onWheel, options);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), options);
  }

  destroy() {
    this.abort.abort();
    this.releaseAll();
  }

  /** Lets go of anything held on the PC, e.g. when control is switched off mid-drag. */
  releaseAll() {
    clearTimeout(this.pressTimer);
    if (this.state === 'dragging') this.target.setButton(0, false);
    this.mouseButtons.forEach((b) => this.target.setButton(b, false));
    this.mouseButtons.clear();
    this.fingers.clear();
    this.mousePan = null;
    this.state = 'idle';
  }

  private at(e: PointerEvent): Point { return this.target.view.toStage({ x: e.clientX, y: e.clientY }); }

  // ── Dispatch ──────────────────────────────────────────────────────────────

  private onDown = (e: PointerEvent) => {
    try { this.el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    if (e.pointerType === 'mouse') { this.mouseDown(e); return; }
    e.preventDefault();
    const at = this.at(e);
    this.fingers.set(e.pointerId, { start: at, last: at });
    if (this.fingers.size === 1) this.firstFinger(at);
    else if (this.fingers.size === 2) this.secondFinger();
    else this.state = 'done';
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') { this.mouseMove(e); return; }
    const finger = this.fingers.get(e.pointerId);
    if (!finger) return;
    e.preventDefault();
    const at = this.at(e);
    const delta = { x: at.x - finger.last.x, y: at.y - finger.last.y };
    if (this.fingers.size === 1) this.oneFingerMove(finger, at, delta);
    finger.last = at;
    if (this.fingers.size === 2) this.twoFingerMove();
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') { this.mouseUp(e); return; }
    const finger = this.fingers.get(e.pointerId);
    if (!finger) return;
    this.fingers.delete(e.pointerId);
    clearTimeout(this.pressTimer);
    this.fingerUp(finger);
    if (this.fingers.size === 0) this.state = 'idle';
  };

  private onCancel = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    this.fingers.delete(e.pointerId);
    clearTimeout(this.pressTimer);
    if (this.state === 'dragging') this.target.setButton(0, false);
    this.state = this.fingers.size ? 'done' : 'idle';
  };

  // ── Touch ─────────────────────────────────────────────────────────────────

  private firstFinger(at: Point) {
    this.state = 'pressed';
    this.pressedAt = performance.now();
    this.secondTap = !!this.lastTap
      && this.pressedAt - this.lastTap.time < DOUBLE_TAP_MS
      && distance(at, this.lastTap.at) < DOUBLE_TAP_PX;
    if (this.target.control) {
      this.pressTimer = window.setTimeout(() => {
        if (this.state !== 'pressed') return;
        this.state = 'armed';
        navigator.vibrate?.(12);
        this.target.onArmed(at);
      }, LONG_PRESS_MS);
    }
  }

  private secondFinger() {
    clearTimeout(this.pressTimer);
    if (this.state === 'dragging') this.target.setButton(0, false);
    const [a, b] = [...this.fingers.values()];
    // Measure from here, not from where the first finger originally landed.
    a.start = a.last;
    this.pinchStart = { distance: Math.max(1, distance(a.last, b.last)), middle: middle(a.last, b.last) };
    this.pinchLast = this.pinchStart;
    this.pressedAt = performance.now();
    this.state = 'two';
  }

  private oneFingerMove(finger: Finger, at: Point, delta: Point) {
    const { target } = this;
    if (this.state === 'pressed' || this.state === 'armed') {
      if (distance(at, finger.start) < SLOP) return;
      clearTimeout(this.pressTimer);
      // Hold-then-move and tap-then-move both pick things up.
      const drag = target.control && (this.state === 'armed' || this.secondTap);
      if (drag) {
        if (target.pointerMode === 'touch') target.movePointerTo(target.view.toRatio(finger.start));
        target.setButton(0, true);
      } else if (target.control && target.pointerMode === 'touch' && target.view.zoom === 1) {
        target.movePointerTo(target.view.toRatio(finger.start)); // the wheel acts on whatever is under the pointer
      }
      this.state = drag ? 'dragging' : 'moving';
    }

    if (this.state === 'dragging') {
      if (target.pointerMode === 'touch') target.movePointerTo(target.view.toRatio(at));
      else target.movePointerBy(delta);
    } else if (this.state === 'moving') {
      if (!target.control) target.view.panBy(delta);
      else if (target.pointerMode === 'trackpad') target.movePointerBy(delta);
      else if (target.view.zoom > 1) target.view.panBy(delta);
      else target.scroll(delta.x, delta.y, 'touch');
    }
  }

  private twoFingerMove() {
    const { target } = this;
    const [a, b] = [...this.fingers.values()];
    const now = { distance: Math.max(1, distance(a.last, b.last)), middle: middle(a.last, b.last) };

    if (this.state === 'two') {
      const spread = Math.abs(now.distance - this.pinchStart.distance);
      const travel = distance(now.middle, this.pinchStart.middle);
      if (spread < 12 && travel < SLOP) return;
      this.state = !target.control || spread > travel ? 'pinch' : 'scroll';
      this.pinchLast = now;
      return;
    }

    const delta = { x: now.middle.x - this.pinchLast.middle.x, y: now.middle.y - this.pinchLast.middle.y };
    if (this.state === 'pinch') {
      target.view.zoomBy(now.distance / this.pinchLast.distance, now.middle);
      target.view.panBy(delta);
    } else if (this.state === 'scroll') {
      target.scroll(delta.x, delta.y, 'touch');
    }
    this.pinchLast = now;
  }

  private fingerUp(finger: Finger) {
    const { target } = this;
    const held = performance.now() - this.pressedAt;
    const spot = target.pointerMode === 'touch' ? target.view.toRatio(finger.start) : undefined;

    switch (this.state) {
      case 'dragging':
        target.setButton(0, false);
        break;
      case 'armed':
        target.click(1, spot);
        break;
      case 'two':
        if (target.control && held < TAP_MS) target.click(1, spot);
        break;
      case 'pressed':
        if (target.control) {
          // Windows only sees a double-click when both land on the same spot, which fingers never quite manage.
          const first = this.secondTap && this.lastTap && spot ? target.view.toRatio(this.lastTap.at) : spot;
          target.click(0, first);
          this.lastTap = { time: performance.now(), at: this.secondTap && this.lastTap ? this.lastTap.at : finger.start };
        } else if (this.secondTap) {
          if (target.view.zoom > 1) target.view.reset();
          else target.view.zoomBy(2.5, finger.start);
          this.lastTap = null;
        } else {
          this.lastTap = { time: performance.now(), at: finger.start };
        }
        break;
    }
    this.state = 'done';
  }

  // ── Mouse ─────────────────────────────────────────────────────────────────

  private static remoteButton(button: number) { return button === 2 ? 1 : button === 1 ? 2 : 0; }

  private mouseDown(e: PointerEvent) {
    if (!this.target.control) { this.mousePan = this.at(e); return; }
    if (e.button > 2) return;
    this.target.movePointerTo(this.target.view.toRatio(this.at(e)));
    this.pressMouse(Gestures.remoteButton(e.button));
  }

  private pressMouse(button: number) {
    this.mouseButtons.add(button);
    this.target.setButton(button, true);
  }

  private mouseMove(e: PointerEvent) {
    const at = this.at(e);
    if (!this.target.control) {
      if (!this.mousePan) return;
      this.target.view.panBy({ x: at.x - this.mousePan.x, y: at.y - this.mousePan.y });
      this.mousePan = at;
      return;
    }
    this.target.movePointerTo(this.target.view.toRatio(at));
    // With one button already held, others arrive as moves rather than pointerdown/up.
    for (const [bit, button] of [[1, 0], [2, 1], [4, 2]] as const) {
      const down = (e.buttons & bit) !== 0;
      if (down && !this.mouseButtons.has(button) && this.mouseButtons.size) this.pressMouse(button);
      else if (!down && this.mouseButtons.delete(button)) this.target.setButton(button, false);
    }
  }

  private mouseUp(e: PointerEvent) {
    this.mousePan = null;
    const button = Gestures.remoteButton(e.button);
    if (this.mouseButtons.delete(button)) this.target.setButton(button, false);
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
    if (!this.target.control || e.ctrlKey) {
      const factor = Math.exp(-e.deltaY * lines * (e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.002));
      this.target.view.zoomBy(factor, this.target.view.toStage({ x: e.clientX, y: e.clientY }));
    } else {
      this.target.scroll(-e.deltaX * lines, -e.deltaY * lines, 'mouse');
    }
  };
}
