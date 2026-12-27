import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

const GAP = 6, EDGE = 8;

interface Props {
  id: string;
  /** What it belongs to. The button needs `popoverTarget={id}`, which also makes a second press close it. */
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onToggle: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}

/**
 * A panel next to its button. It lives in the browser's top layer, so no scrolling list or dialog can cut it off,
 * and the browser closes it on Escape or a press elsewhere.
 */
export default function Popup({ id, anchor, open, onToggle, className = '', children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const toggle = useRef(onToggle);
  useEffect(() => { toggle.current = onToggle; });

  useEffect(() => {
    const popup = ref.current!;
    const listener = (e: Event) => toggle.current((e as ToggleEvent).newState === 'open');
    popup.addEventListener('toggle', listener);
    return () => popup.removeEventListener('toggle', listener);
  }, []);

  useLayoutEffect(() => {
    const popup = ref.current!;
    if (!open) return;

    function place() {
      const button = anchor.current?.getBoundingClientRect();
      if (!button) return;
      popup.style.minWidth = `${Math.min(button.width, 400)}px`;
      popup.style.maxHeight = '';
      const below = innerHeight - button.bottom - GAP - EDGE, above = button.top - GAP - EDGE;
      const height = popup.offsetHeight;
      const up = height > below && above > below;
      if (height > Math.max(above, below)) {
        // A phone on its side: cover the button rather than show half a panel.
        popup.style.maxHeight = `${innerHeight - 2 * EDGE}px`;
        popup.style.top = `${Math.max(EDGE, innerHeight - EDGE - height)}px`;
      } else {
        popup.style.top = `${up ? button.top - GAP - height : button.bottom + GAP}px`;
      }
      popup.style.left = `${Math.max(EDGE, Math.min(button.left, innerWidth - popup.offsetWidth - EDGE))}px`;
      popup.dataset.placed = up ? 'above' : 'below';
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(popup);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      removeEventListener('resize', place);
      removeEventListener('scroll', place, true);
      delete popup.dataset.placed;
    };
  }, [open, anchor]);

  return <div id={id} ref={ref} popover="auto" className={`popup ${className}`}>{open && children}</div>;
}
