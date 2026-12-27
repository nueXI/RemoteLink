import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import Icon from './Icon';
import Popup from './Popup';

export interface Choice<T> { value: T; label: string; detail?: string }

interface Props<T> { label: string; value: T; choices: Choice<T>[]; onChange: (value: T) => void }

/** A dropdown that looks like the rest of the app. Works like the browser's own, typing to jump included. */
export default function Select<T extends string | number>({ label, value, choices, onChange }: Props<T>) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = choices.find((c) => c.value === value);

  const popup = () => document.getElementById(id)!;

  return (
    <>
      <button type="button" className="select" ref={buttonRef} popoverTarget={id} role="combobox" aria-label={label}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={id}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); popup().showPopover(); } }}>
        <span>{current?.label}</span>
        <Icon name="chevronDown" />
      </button>
      <Popup id={id} anchor={buttonRef} open={open} onToggle={setOpen}>
        <List label={label} value={value} choices={choices}
          onPick={(picked) => {
            popup().hidePopover();
            buttonRef.current?.focus();
            if (picked !== value) onChange(picked);
          }} />
      </Popup>
    </>
  );
}

interface ListProps<T> { label: string; value: T; choices: Choice<T>[]; onPick: (value: T) => void }

/** Mounted afresh each time the dropdown opens. */
function List<T extends string | number>({ label, value, choices, onPick }: ListProps<T>) {
  const id = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [cursor, setCursor] = useState(() => Math.max(0, choices.findIndex((c) => c.value === value)));
  const typed = useRef({ text: '', at: 0 });

  useEffect(() => { listRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { listRef.current?.children[cursor]?.scrollIntoView({ block: 'nearest' }); }, [cursor]);

  function onKeyDown(e: KeyboardEvent) {
    const last = choices.length - 1;
    if (e.key === 'ArrowDown') setCursor(Math.min(last, cursor + 1));
    else if (e.key === 'ArrowUp') setCursor(Math.max(0, cursor - 1));
    else if (e.key === 'Home') setCursor(0);
    else if (e.key === 'End') setCursor(last);
    else if (e.key === 'Enter' || (e.key === ' ' && e.timeStamp - typed.current.at > 700) || e.key === 'Tab') {
      (listRef.current?.children[cursor] as HTMLElement).click();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const text = (e.timeStamp - typed.current.at > 700 ? '' : typed.current.text) + e.key.toLowerCase();
      typed.current = { text, at: e.timeStamp };
      const match = choices.findIndex((c) => c.label.toLowerCase().startsWith(text));
      if (match >= 0) setCursor(match);
    } else return; // Escape is the browser's
    e.preventDefault();
    e.stopPropagation(); // the page has its own arrow keys
  }

  return (
    <ul className="select-list" ref={listRef} role="listbox" aria-label={label} tabIndex={-1}
      aria-activedescendant={`${id}${cursor}`} onKeyDown={onKeyDown}>
      {choices.map((choice, i) => (
        <li key={choice.value} id={`${id}${i}`} role="option" aria-selected={choice.value === value} data-cursor={i === cursor || undefined}
          onPointerMove={() => setCursor(i)} onClick={() => onPick(choice.value)}>
          <span>{choice.label}</span>
          {choice.detail && <span className="select-detail">{choice.detail}</span>}
          <Icon name="check" />
        </li>
      ))}
    </ul>
  );
}
