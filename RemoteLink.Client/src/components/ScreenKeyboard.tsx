import { useEffect, useRef, useState } from 'react';
import type { Command } from '../screen/connection';
import { charToVk, diffText, VK, type Modifier } from '../screen/keys';

const MODIFIERS: { name: Modifier; label: string }[] = [
  { name: 'Control', label: 'Ctrl' }, { name: 'Alt', label: 'Alt' },
  { name: 'Shift', label: 'Shift' }, { name: 'Win', label: 'Win' },
];
const KEYS: { label: string; title: string; vk: number }[] = [
  { label: 'Esc', title: 'Escape', vk: VK.Escape },
  { label: 'Tab', title: 'Tab', vk: VK.Tab },
  { label: '←', title: 'Left', vk: VK.ArrowLeft },
  { label: '↑', title: 'Up', vk: VK.ArrowUp },
  { label: '↓', title: 'Down', vk: VK.ArrowDown },
  { label: '→', title: 'Right', vk: VK.ArrowRight },
  { label: 'Del', title: 'Delete', vk: VK.Delete },
  { label: 'Home', title: 'Home', vk: VK.Home },
  { label: 'End', title: 'End', vk: VK.End },
  { label: 'PgUp', title: 'Page up', vk: VK.PageUp },
  { label: 'PgDn', title: 'Page down', vk: VK.PageDown },
];

// Invisible characters kept in front of the text, so Backspace still changes the field when it looks empty.
const PAD = '\u200b'.repeat(16);

/** Special keys plus a text box that mirrors everything typed, swiped, dictated or pasted into it to the PC. */
export default function ScreenKeyboard({ send }: { send: (command: Command) => void }) {
  const [held, setHeld] = useState<Modifier[]>([]);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const sentRef = useRef(PAD);

  function resetField() {
    const area = areaRef.current!;
    area.value = PAD;
    area.setSelectionRange(PAD.length, PAD.length);
    sentRef.current = PAD;
  }

  useEffect(() => {
    resetField();
    areaRef.current!.focus();
  }, []);

  function press(vk: number) {
    send({ t: 'key', vk, mods: held.map((name) => VK[name]) });
    setHeld([]);
  }

  function pressKey(vk: number) {
    press(vk);
    resetField(); // the caret moved on the PC, so what's in the field no longer lines up
  }

  function onInput(e: React.FormEvent<HTMLTextAreaElement>) {
    const { value } = e.currentTarget;
    const composing = (e.nativeEvent as InputEvent).isComposing;
    const { backspaces, insert } = diffText(sentRef.current, value);
    sentRef.current = value;

    // A held modifier turns the next character into a shortcut.
    const shortcut = held.length && [...insert].length === 1 ? charToVk(insert) : null;
    if (shortcut !== null) {
      press(shortcut);
      resetField();
      return;
    }
    for (let i = 0; i < backspaces; i++) send({ t: 'key', vk: VK.Backspace });
    if (insert) send({ t: 'text', text: insert });
    // Start over after each line, and whenever the padding is being eaten into.
    if (!composing && (insert.endsWith('\n') || value.length < PAD.length)) resetField();
  }

  const keepFocus = (e: React.PointerEvent) => e.preventDefault();

  return (
    <div className="keys">
      <div className="keys-row" onPointerDown={keepFocus}>
        {MODIFIERS.map(({ name, label }) => (
          <button type="button" key={name} aria-pressed={held.includes(name)}
            onClick={() => setHeld(held.includes(name) ? held.filter((m) => m !== name) : [...held, name])}>
            {label}
          </button>
        ))}
        {KEYS.map(({ label, title, vk }) => (
          <button type="button" key={title} aria-label={title} onClick={() => pressKey(vk)}>{label}</button>
        ))}
      </div>
      <textarea ref={areaRef} rows={1} aria-label="Type on the PC" autoCapitalize="off" autoComplete="off" spellCheck={false}
        onInput={onInput}
        onKeyDown={(e) => {
          if (e.key === 'Tab') { e.preventDefault(); pressKey(VK.Tab); }
          if (e.key === 'Escape') { e.preventDefault(); pressKey(VK.Escape); }
        }} />
    </div>
  );
}
