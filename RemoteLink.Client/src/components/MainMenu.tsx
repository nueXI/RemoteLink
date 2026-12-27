import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { signOut } from '../api/auth';
import { moveWithArrows } from '../lib/arrowKeys';
import { isTouch } from '../lib/device';
import { playSound } from '../lib/sounds';
import Emblem, { type EmblemName } from './Emblem';
import Icon from './Icon';

interface Entry { id: string; label: string; emblem: EmblemName; about: string; href?: string }

const ENTRIES: Entry[] = [
  { id: 'chat', label: 'Chat', emblem: 'chat', href: '#chat', about: 'Send text and links between your phone and this PC.' },
  { id: 'files', label: 'Files', emblem: 'files', href: '#files', about: 'Send files to the PC, or take some with you.' },
  { id: 'screen', label: 'Screen', emblem: 'screen', href: '#screen', about: 'Watch the PC’s screen and control it from here.' },
  { id: 'send', label: 'Send files', emblem: 'send', about: 'Pick files on this device and send them to the PC.' },
  { id: 'days', label: 'History', emblem: 'days', href: '#days', about: 'Search and filter everything you’ve sent.' },
  { id: 'exit', label: 'Sign out', emblem: 'exit', about: 'Leave RemoteLink on this device.' },
];

interface Props { connected: boolean; unread: number; onSendFiles: () => void; onOptions: () => void }

export default function MainMenu({ connected, unread, onSendFiles, onOptions }: Props) {
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  // Arrow keys should work straight away.
  useEffect(() => { if (!isTouch) listRef.current?.querySelector<HTMLElement>('[data-stop]')?.focus(); }, []);

  /** With a mouse or the arrow keys. A finger goes straight to pressing, which has its own sound. */
  function select(i: number, audible: boolean) {
    if (i === selected) return;
    setSelected(i);
    if (audible) playSound('select');
  }

  return (
    <section className="menu">
      <header className="menu-head">
        <h1><Icon name="link" />RemoteLink</h1>
        <span className="status" data-status={connected ? 'connected' : 'connecting'}>{connected ? 'Connected' : 'Connecting…'}</span>
        <button type="button" className="btn btn-icon" aria-label="Options" title="Options" onClick={onOptions}><Icon name="gear" /></button>
      </header>

      <ul className="tiles" ref={listRef} onKeyDown={moveWithArrows}>
        {ENTRIES.map(({ id, label, emblem, href }, i) => {
          const shared = {
            className: 'tile', 'data-stop': true, 'data-selected': selected === i || undefined,
            onFocus: () => select(i, !isTouch),
            onPointerEnter: (e: PointerEvent<HTMLElement>) => {
              // The keyboard comes along, so Enter opens what is highlighted and the arrows go on from there.
              if (e.pointerType === 'mouse') e.currentTarget.focus({ preventScroll: true });
              else select(i, false);
            },
          };
          const content = <>
            <span className="tile-art"><Emblem name={emblem} /></span>
            <span className="tile-label">{label}</span>
            {id === 'chat' && unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{unread}</span>}
          </>;
          return (
            <li key={id} data-tile={id}>
              {href ? <a href={href} {...shared}>{content}</a> : <button type="button" onClick={id === 'send' ? onSendFiles : signOut} {...shared}>{content}</button>}
            </li>
          );
        })}
      </ul>

      <footer className="menu-foot">
        <p className="menu-about">{ENTRIES[selected].about}</p>
        <p className="hints"><span><kbd>← ↑ ↓ →</kbd> Choose</span><span><kbd>Enter</kbd> Open</span></p>
      </footer>
    </section>
  );
}
