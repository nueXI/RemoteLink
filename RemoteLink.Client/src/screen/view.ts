export interface Point { x: number; y: number }

export const MAX_ZOOM = 6;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Where the remote picture sits inside the stage. Three coordinate spaces:
 *
 *  client  what pointer events report
 *  stage   pixels from the stage's top-left, turned 90° when the view is rotated
 *  ratio   0..1 across the remote screen, which is what the server understands
 *
 * Writes styles directly rather than through React so gestures stay at the display's frame rate.
 */
export class View {
  zoom = 1;
  private center: Point = { x: 0, y: 0 };  // offset of the picture's centre from the stage's centre
  private stage = { width: 1, height: 1 };
  private aspect = 16 / 9;
  private rotated = false;
  private readonly stageEl: HTMLElement;
  private readonly worldEl: HTMLElement;
  private readonly surfaceEl: HTMLElement;
  private readonly observer: ResizeObserver;
  private readonly onZoom: (zoom: number) => void;

  constructor(stage: HTMLElement, world: HTMLElement, surface: HTMLElement, onZoom: (zoom: number) => void) {
    this.stageEl = stage;
    this.worldEl = world;
    this.surfaceEl = surface;
    this.onZoom = onZoom;
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(stage);
    this.measure();
  }

  destroy() { this.observer.disconnect(); }

  setAspect(aspect: number) {
    if (Math.abs(aspect - this.aspect) < 0.001) return;
    this.aspect = aspect;
    this.reset();
  }

  setRotated(rotated: boolean) {
    this.rotated = rotated;
    this.reset();
  }

  get isLandscape() { return this.aspect > 1; }

  get size() {
    return this.rotated
      ? { width: this.stage.height, height: this.stage.width }
      : { width: this.stage.width, height: this.stage.height };
  }

  private get picture() {
    const { width, height } = this.size;
    const fit = Math.min(width, height * this.aspect);
    return { width: fit * this.zoom, height: (fit / this.aspect) * this.zoom };
  }

  toStage(client: Point): Point {
    const rect = this.stageEl.getBoundingClientRect();
    const x = client.x - rect.left, y = client.y - rect.top;
    return this.rotated ? { x: y, y: rect.width - x } : { x, y };
  }

  toRatio(stage: Point): Point {
    const { width, height } = this.size, picture = this.picture;
    return {
      x: clamp((stage.x - width / 2 - this.center.x) / picture.width + 0.5, 0, 1),
      y: clamp((stage.y - height / 2 - this.center.y) / picture.height + 0.5, 0, 1),
    };
  }

  fromRatio(ratio: Point): Point {
    const { width, height } = this.size, picture = this.picture;
    return {
      x: width / 2 + this.center.x + (ratio.x - 0.5) * picture.width,
      y: height / 2 + this.center.y + (ratio.y - 0.5) * picture.height,
    };
  }

  toRatioDelta(delta: Point): Point {
    const picture = this.picture;
    return { x: delta.x / picture.width, y: delta.y / picture.height };
  }

  panBy(delta: Point) {
    this.center = { x: this.center.x + delta.x, y: this.center.y + delta.y };
    this.apply();
  }

  /** Zooms while keeping whatever is under `at` in place. */
  zoomBy(factor: number, at?: Point) {
    const { width, height } = this.size;
    const anchor = at ?? { x: width / 2, y: height / 2 };
    const zoom = clamp(this.zoom * factor, 1, MAX_ZOOM);
    const applied = zoom / this.zoom;
    const ax = anchor.x - width / 2, ay = anchor.y - height / 2;
    this.center = { x: ax - (ax - this.center.x) * applied, y: ay - (ay - this.center.y) * applied };
    this.zoom = zoom;
    this.apply();
    this.onZoom(zoom);
  }

  reset() {
    this.zoom = 1;
    this.center = { x: 0, y: 0 };
    this.apply();
    this.onZoom(1);
  }

  /** Pans just enough to keep a point comfortably on stage. */
  reveal(ratio: Point) {
    if (this.zoom === 1) return;
    const { width, height } = this.size;
    const p = this.fromRatio(ratio);
    const mx = width * 0.2, my = height * 0.2;
    this.panBy({ x: clamp(p.x, mx, width - mx) - p.x, y: clamp(p.y, my, height - my) - p.y });
  }

  private measure() {
    const rect = this.stageEl.getBoundingClientRect();
    this.stage = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    this.apply();
  }

  private apply() {
    const { width, height } = this.size, picture = this.picture;
    // Never pan past the picture's edge; centre it on any axis where it already fits.
    const maxX = Math.max(0, (picture.width - width) / 2), maxY = Math.max(0, (picture.height - height) / 2);
    this.center = { x: clamp(this.center.x, -maxX, maxX), y: clamp(this.center.y, -maxY, maxY) };

    this.worldEl.style.width = `${width}px`;
    this.worldEl.style.height = `${height}px`;
    this.worldEl.style.transform = this.rotated ? `translateX(${height}px) rotate(90deg)` : '';

    // Sized before zoom and scaled by the compositor, so pinching doesn't relayout the video.
    const fitW = picture.width / this.zoom, fitH = picture.height / this.zoom;
    this.surfaceEl.style.width = `${fitW}px`;
    this.surfaceEl.style.height = `${fitH}px`;
    const left = width / 2 + this.center.x - picture.width / 2;
    const top = height / 2 + this.center.y - picture.height / 2;
    this.surfaceEl.style.transform = `translate(${left}px, ${top}px) scale(${this.zoom})`;
  }
}
