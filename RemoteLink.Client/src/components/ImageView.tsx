import { useEffect, useRef, useState } from 'react';
import { mediaUrl, thumbUrl, type PreviewFile } from '../api/previews';
import { View, type Point } from '../screen/view';

const BROWSER_READS = /\.(jpe?g|jfif|png|gif|webp|svg|bmp|ico|avif)$/i;
const HUGE = 15 * 1024 * 1024; // above this the PC's shrunken copy is quicker and still sharper than any phone

const between = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

interface Props { file: PreviewFile; onStep: (by: number) => void; onFail: () => void }

/** Pinch, wheel or double-tap to zoom, drag to look around, swipe to the next file. */
export default function ImageView({ file, onStep, onFail }: Props) {
  const direct = BROWSER_READS.test(file.name) && (file.size ?? 0) < HUGE;
  const [useCopy, setUseCopy] = useState(!direct);
  const [loaded, setLoaded] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View>(null);
  const stepRef = useRef(onStep);
  useEffect(() => { stepRef.current = onStep; });

  useEffect(() => {
    const stage = stageRef.current!;
    const view = new View(stage, worldRef.current!, surfaceRef.current!, (zoom) => stage.toggleAttribute('data-zoomed', zoom > 1));
    viewRef.current = view;
    const fingers = new Map<number, Point>();
    let start: Point | null = null, lastTap = { time: 0, at: { x: 0, y: 0 } }, moved = false;
    const at = (e: MouseEvent) => view.toStage({ x: e.clientX, y: e.clientY });
    const abort = new AbortController(), options = { signal: abort.signal, passive: false };

    stage.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      try { stage.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
      fingers.set(e.pointerId, at(e));
      start = fingers.size === 1 ? at(e) : null; // two fingers never swipe
      moved = fingers.size > 1;
    }, options);
    stage.addEventListener('pointermove', (e) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      const now = at(e);
      if (start && between(now, start) > 8) moved = true;
      if (fingers.size === 1) {
        if (view.zoom > 1) view.panBy({ x: now.x - before.x, y: now.y - before.y });
      } else if (fingers.size === 2) {
        const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
        const from = middle(before, other), to = middle(now, other);
        view.panBy({ x: to.x - from.x, y: to.y - from.y });
        view.zoomBy(between(now, other) / between(before, other), to);
      }
      fingers.set(e.pointerId, now);
    }, options);
    const lift = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || e.type === 'pointercancel') return;
      const end = at(e);
      if (moved) {
        const dx = start ? end.x - start.x : 0, dy = start ? end.y - start.y : 0;
        if (view.zoom === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepRef.current(dx < 0 ? 1 : -1);
      } else if (e.timeStamp - lastTap.time < 320 && between(end, lastTap.at) < 32) {
        if (view.zoom > 1) view.reset(); else view.zoomBy(2.5, end);
        lastTap = { time: 0, at: end };
      } else lastTap = { time: e.timeStamp, at: end };
    };
    stage.addEventListener('pointerup', lift, options);
    stage.addEventListener('pointercancel', lift, options);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); view.zoomBy(Math.exp(-e.deltaY / 400), at(e)); }, options);
    return () => { abort.abort(); view.destroy(); };
  }, []);

  return (
    <div className="image-view" ref={stageRef} data-loading={!loaded || undefined}>
      <div className="world" ref={worldRef}>
        <div className="surface" ref={surfaceRef}>
          <img src={useCopy ? thumbUrl(file, 2400) : mediaUrl(file)} alt={file.name} draggable={false}
            onLoad={(e) => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              if (naturalWidth && naturalHeight) viewRef.current?.setAspect(naturalWidth / naturalHeight);
              setLoaded(true);
            }}
            onError={() => (useCopy ? onFail() : setUseCopy(true))} />
        </div>
      </div>
    </div>
  );
}
