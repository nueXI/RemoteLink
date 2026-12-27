import { useEffect, useRef, useState } from 'react';
import { getPreferences, setPreferences, usePreferences, type Preferences, type Theme } from '../lib/preferences';
import { playSound } from '../lib/sounds';
import Icon from './Icon';
import Option from './Option';

type Row = 'theme' | 'sound';

const THEME_ABOUT: Record<Theme, string> = {
  auto: 'Light or dark, whichever this device is set to.',
  light: 'Bright colours, day and night.',
  dark: 'Dark colours, easier on the eyes in a dim room.',
};

/** Options for the app itself, on this device. The Screen page has its own for the picture. */
export default function PreferencesDialog({ onClose }: { onClose: () => void }) {
  const { theme, sound } = usePreferences();
  const [row, setRow] = useState<Row>('theme');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current!;
    if (!dialog.open) dialog.showModal();
    dialog.focus();
  }, []);

  const about = row === 'theme' ? THEME_ABOUT[theme] : sound ? 'Plays sounds when you press something, move around the menu, save or sign in.' : 'The app stays quiet.';
  function save(change: Partial<Preferences>) {
    const before = JSON.stringify(getPreferences());
    setPreferences(change);
    if (JSON.stringify(getPreferences()) !== before) playSound('saved');
  }
  return (
    <dialog className="sheet preferences" ref={dialogRef} tabIndex={-1} aria-label="Options" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="preferences-body">
        <header>
          <h2>Options</h2>
          <button type="button" className="btn btn-icon" aria-label="Close" onClick={() => dialogRef.current?.close()}><Icon name="close" /></button>
        </header>
        <div className="options">
          <Option<Theme> label="Theme" selected={row === 'theme'} onSelect={() => setRow('theme')} value={theme}
            onChange={(next) => save({ theme: next })} choices={[['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']]} />
          <Option label="Sounds" selected={row === 'sound'} onSelect={() => setRow('sound')} value={sound ? 'on' : 'off'}
            onChange={(next) => save({ sound: next === 'on' })} choices={[['on', 'On'], ['off', 'Off']]} />
        </div>
        <p className="option-about" aria-live="polite">{about}</p>
      </div>
    </dialog>
  );
}
