import { useSyncExternalStore } from 'react';

export type Theme = 'auto' | 'light' | 'dark';
export interface Preferences { theme: Theme; sound: boolean }

/** Kept per device: a phone in bed and a PC at a desk rarely want the same. */
const KEY = 'rl_preferences';
const listeners = new Set<() => void>();
let current = load();

function load(): Preferences {
  const defaults: Preferences = { theme: 'auto', sound: true };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; }
  catch { return defaults; }
}

/**
 * Every colour in the stylesheet is a light-dark() pair that follows color-scheme. The rules that set it have to be
 * in the stylesheet too: the build rewrites the pairs for older browsers and only notices a color-scheme it can see.
 */
function apply() {
  document.documentElement.dataset.theme = current.theme;
}

export const getPreferences = () => current;

export function setPreferences(change: Partial<Preferences>) {
  current = { ...current, ...change };
  localStorage.setItem(KEY, JSON.stringify(current));
  apply();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const usePreferences = () => useSyncExternalStore(subscribe, getPreferences);

apply();
// Another tab changed it.
addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  current = load();
  apply();
  listeners.forEach((listener) => listener());
});
