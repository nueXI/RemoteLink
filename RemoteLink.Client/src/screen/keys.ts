/** Windows virtual-key codes for the keys a browser can name. */
export const VK = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, Escape: 0x1b, Space: 0x20,
  PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  Insert: 0x2d, Delete: 0x2e, Win: 0x5b,
  Shift: 0x10, Control: 0x11, Alt: 0x12,
} as const;

export type Modifier = 'Control' | 'Alt' | 'Shift' | 'Win';

/** Key code for a letter or digit, for shortcuts such as Ctrl+C. */
export function charToVk(char: string): number | null {
  const upper = char.toUpperCase();
  if (/^[A-Z0-9]$/.test(upper)) return upper.charCodeAt(0);
  if (char === ' ') return VK.Space;
  const oem: Record<string, number> = {
    ';': 0xba, '=': 0xbb, '+': 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe, '/': 0xbf, '`': 0xc0,
    '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde,
  };
  return oem[char] ?? null;
}

export type KeyAction = { text: string } | { vk: number; mods: number[] };

/** What a physical key press should do on the PC. Null for bare modifiers and keys we don't forward. */
export function translateKey(e: KeyboardEvent): KeyAction | null {
  const printable = [...e.key].length === 1;
  const altGr = e.getModifierState('AltGraph');
  if (printable && (altGr || (!e.ctrlKey && !e.altKey && !e.metaKey))) return { text: e.key };

  const named = VK[e.key as keyof typeof VK] as number | undefined;
  const fn = /^F([1-9]|1[0-2])$/.exec(e.key);
  if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return null;
  const vk = named ?? (fn ? 0x6f + Number(fn[1]) : printable ? charToVk(e.key) : null);
  if (vk == null) return null;

  const mods: number[] = [];
  if (e.ctrlKey) mods.push(VK.Control);
  if (e.altKey) mods.push(VK.Alt);
  if (e.shiftKey) mods.push(VK.Shift);
  if (e.metaKey) mods.push(VK.Win);
  return { vk, mods };
}

/**
 * Works out what to type on the PC from how a text field changed. Phone keyboards rewrite whole words
 * (autocorrect, swipe, voice), so individual key events can't be trusted.
 */
export function diffText(before: string, after: string): { backspaces: number; insert: string } {
  const a = [...before], b = [...after];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return { backspaces: a.length - same, insert: b.slice(same).join('') };
}
