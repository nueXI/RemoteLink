import { useEffect, useRef, useState } from 'react';
import { isTouch } from '../lib/device';
import { playSound } from '../lib/sounds';
import type { Quality } from '../screen/connection';
import type { ScreenSession, Snapshot } from '../screen/session';
import Icon from './Icon';
import Option from './Option';
import Select from './Select';

const RENDERER_NAMES = { webcodecs: 'H.264, direct', mse: 'H.264, video player', jpeg: 'JPEG images' };

const TRACKPAD_HELP: [string, string][] = [
  ['Slide one finger', 'Move the pointer'],
  ['Tap', 'Click'],
  ['Two-finger tap, or hold and release', 'Right-click'],
  ['Hold, then slide', 'Drag'],
  ['Slide two fingers', 'Scroll'],
  ['Pinch', 'Zoom'],
];
const TOUCH_HELP: [string, string][] = [
  ['Tap', 'Click there'],
  ['Hold and release', 'Right-click there'],
  ['Hold, then slide', 'Drag'],
  ['Slide one finger', 'Scroll, or move around when zoomed in'],
  ['Slide two fingers', 'Scroll'],
  ['Pinch', 'Zoom'],
];

type Row = 'display' | 'quality' | 'video' | 'pointer' | 'scroll' | 'rotate';

const QUALITY_ABOUT: Record<Quality, string> = {
  smooth: '720p at 60 fps. Best for video and quick movement.',
  balanced: '1080p at 30 fps. Good for everyday use.',
  sharp: '1440p at 30 fps. Best for reading small text.',
};

interface Props { session: ScreenSession; snapshot: Snapshot; onClose: () => void }

export default function ScreenSettings({ session, snapshot, onClose }: Props) {
  const { server, settings, stats } = snapshot;
  const panelRef = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState<Row>('quality');

  useEffect(() => { panelRef.current?.focus(); }, []);

  /** Fingers do nothing to the PC from the PC itself. */
  const controls = isTouch && !server?.thisPc;

  /** Pressing the choice that is already made may still do something, but saves nothing. */
  function save<T>(before: T, after: T, apply: () => void) {
    apply();
    if (before !== after) playSound('saved');
  }

  const about: Record<Row, string> = {
    display: 'Which of the PC’s displays to show. Changes it for everyone watching.',
    quality: server ? QUALITY_ABOUT[server.quality] : '',
    video: settings.video === 'auto'
      ? 'Smooth H.264 video whenever this browser can play it.'
      : 'Sends separate pictures. Uses more data, but works when video misbehaves.',
    pointer: settings.pointerMode === 'trackpad' ? 'Slide anywhere to move the pointer.' : 'Tap right where you want to click.',
    scroll: settings.naturalScroll ? 'The page moves the way your fingers do.' : 'The page moves the opposite way to your fingers.',
    rotate: 'Turns the picture, for when your phone won’t turn by itself.',
  };
  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Screen settings" tabIndex={-1} ref={panelRef}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <header>
          <h2>Screen settings</h2>
          <button type="button" className="btn btn-icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>

        <div className="options">
          {server && server.monitors.length > 1 && (
            <div className="option" data-selected={row === 'display' || undefined} onFocus={() => setRow('display')} onPointerDown={() => setRow('display')}>
              <span className="option-label">Display</span>
              <Select label="Display" value={server.screen} onChange={(index) => save(server.screen, index, () => session.selectScreen(index))}
                choices={server.monitors.map((m) => ({
                  value: m.index, label: `Display ${m.index + 1}${m.primary ? ' (main)' : ''}`, detail: `${m.width}×${m.height}`,
                }))} />
            </div>
          )}
          {server && (
            <Option<Quality> selected={row === 'quality'} onSelect={() => setRow('quality')} label="Picture" value={server.quality} onChange={(quality) => save(server.quality, quality, () => session.selectQuality(quality))}
              choices={[['smooth', 'Smooth'], ['balanced', 'Balanced'], ['sharp', 'Sharp']]} />
          )}
          <Option selected={row === 'video'} onSelect={() => setRow('video')} label="Video" value={settings.video} onChange={(video) => save(settings.video, video, () => session.update({ video }))}
            choices={[['auto', 'Automatic'], ['jpeg', 'JPEG']]} />
          {controls && (
            <>
              <Option selected={row === 'pointer'} onSelect={() => setRow('pointer')} label="Touch" value={settings.pointerMode} onChange={(pointerMode) => save(settings.pointerMode, pointerMode, () => session.update({ pointerMode }))}
                choices={[['trackpad', 'Trackpad'], ['touch', 'Touchscreen']]} />
              <Option selected={row === 'scroll'} onSelect={() => setRow('scroll')} label="Scrolling" value={settings.naturalScroll ? 'natural' : 'reversed'}
                onChange={(value) => save(settings.naturalScroll, value === 'natural', () => session.update({ naturalScroll: value === 'natural' }))}
                choices={[['natural', 'With fingers'], ['reversed', 'Reversed']]} />
            </>
          )}
          {isTouch && (
            <Option selected={row === 'rotate'} onSelect={() => setRow('rotate')} label="Sideways" value={snapshot.rotated ? 'on' : 'off'} onChange={(value) => save(snapshot.rotated, value === 'on', () => session.setRotated(value === 'on'))}
              choices={[['off', 'Off'], ['on', 'On']]} />
          )}
        </div>

        <p className="option-about" aria-live="polite">{about[row]}</p>

        {controls && (
          <dl className="gesture-help">
            {(settings.pointerMode === 'trackpad' ? TRACKPAD_HELP : TOUCH_HELP).map(([gesture, effect]) => (
              <div key={gesture}><dt>{gesture}</dt><dd>{effect}</dd></div>
            ))}
          </dl>
        )}

        <p className="sheet-stats">
          {snapshot.renderer && RENDERER_NAMES[snapshot.renderer]} · {snapshot.fps} fps · {snapshot.mbps.toFixed(1)} Mbps
          {snapshot.latencyMs !== null && ` · ${Math.round(snapshot.latencyMs)} ms network delay`}
          {settings.video === 'auto' && snapshot.fallbackReason && <><br />Not using H.264: {snapshot.fallbackReason}</>}
          {stats && <><br />PC: {stats.method} capture {stats.captureMs} ms, encode {stats.encodeMs} ms{stats.encoder && ` (${stats.encoder})`}</>}
        </p>
      </div>
    </>
  );
}
