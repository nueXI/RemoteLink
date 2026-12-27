import type { KeyboardEvent } from 'react';

const DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

/** Moves focus to the nearest [data-stop] in the arrow's direction, the way a game menu's cursor moves. */
export function moveWithArrows(e: KeyboardEvent<HTMLElement>) {
  const direction = DIRECTIONS[e.key];
  const from = (e.target as HTMLElement).closest<HTMLElement>('[data-stop]');
  if (!direction || !from || e.ctrlKey || e.altKey || e.metaKey) return;
  const center = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const [fx, fy] = center(from);
  let best: HTMLElement | null = null, bestCost = Infinity;
  for (const el of e.currentTarget.querySelectorAll<HTMLElement>('[data-stop]')) {
    if (el === from) continue;
    const [x, y] = center(el);
    const ahead = (x - fx) * direction[0] + (y - fy) * direction[1];
    if (ahead < 4) continue;
    const aside = Math.abs((x - fx) * direction[1]) + Math.abs((y - fy) * direction[0]);
    const cost = ahead + aside * 2;
    if (cost < bestCost) { best = el; bestCost = cost; }
  }
  e.preventDefault();
  best?.focus();
}
