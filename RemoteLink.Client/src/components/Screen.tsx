import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { signOut } from '../api/auth';
import { isTouch } from '../lib/device';
import { translateKey } from '../screen/keys';
import { ScreenSession } from '../screen/session';
import Icon, { type IconName } from './Icon';
import ScreenKeyboard from './ScreenKeyboard';
import ScreenSettings from './ScreenSettings';

export default function Screen() {
  const [session] = useState(() => new ScreenSession());
  const s = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [keyboard, setKeyboard] = useState(false);
  const [settings, setSettings] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [dockHidden, setDockHidden] = useState(false);
  const [captured, setCaptured] = useState(false); // the PC's own keyboard goes to the remote screen

  const rootRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    session.attach({
      stage: stageRef.current!, world: worldRef.current!, surface: surfaceRef.current!, pointer: pointerRef.current!,
    });
    return () => session.detach();
  }, [session]);

  useEffect(() => { if (s.status === 'unauthorized') signOut(); }, [s.status]);

  // Leaving with Esc or the back gesture only tells us through this event.
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) leaveImmersive(); };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  });

  function leaveImmersive() {
    setImmersive(false);
    setDockHidden(false);
    session.setRotated(false);
  }

  async function toggleImmersive() {
    if (immersive) {
      if (document.fullscreenElement) await document.exitFullscreen();
      leaveImmersive();
      return;
    }
    setImmersive(true); // iPhones have no fullscreen API; filling the page is the best available there
    try { await rootRef.current?.requestFullscreen?.(); } catch { /* same */ }
    if (!isTouch || session.landscapeStage || !session.landscapePicture) return;
    try {
      await (screen.orientation as ScreenOrientation & { lock(o: string): Promise<void> }).lock('landscape');
    } catch {
      session.setRotated(true);
    }
  }

  function setControl(control: boolean) {
    session.setControl(control);
    if (!control) setKeyboard(false);
    else if (!isTouch) stageRef.current?.focus();
  }

  function onStageKey(e: React.KeyboardEvent) {
    if (!s.control) return;
    const action = translateKey(e.nativeEvent);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if ('text' in action) session.send({ t: 'text', text: action.text });
    else session.send({ t: 'key', ...action });
  }

  const thisPc = !!s.server?.thisPc;
  const placeholder =
    s.status === 'connecting' ? 'Connecting to the PC…' :
    s.blocked ? 'Tap to start the picture' :
    !s.hasFrame ? 'Starting the picture…' : null;

  return (
    <section className={immersive ? 'screen immersive' : 'screen'} ref={rootRef} data-dock={dockHidden ? 'hidden' : undefined}>
      <div className="stage" ref={stageRef} tabIndex={0} aria-label="PC screen"
        data-control={s.control || undefined}
        onKeyDown={onStageKey} onFocus={() => setCaptured(true)} onBlur={() => setCaptured(false)}>
        <div className="world" ref={worldRef}>
          <div className="surface" ref={surfaceRef} />
          <div className="remote-pointer" ref={pointerRef} data-state="hidden" />
        </div>
        {placeholder && <p className="stage-note" role="status" data-over={s.blocked ? 'now' : s.hasPicture ? 'later' : undefined}>{placeholder}</p>}
      </div>

      {s.zoomed && (
        <button type="button" className="btn stage-fit" onClick={() => session.view.reset()}><Icon name="fit" />Fit</button>
      )}

      {keyboard && s.control && <ScreenKeyboard send={session.send} />}

      {dockHidden ? (
        <button type="button" className="dock-handle" aria-label="Show controls" onClick={() => setDockHidden(false)}><Icon name="chevronUp" /></button>
      ) : (
        <div className="dock" role="toolbar" aria-label="Screen controls">
          <div className="segmented dock-mode" role="group" aria-label="Mode">
            <button type="button" aria-pressed={!s.control} onClick={() => setControl(false)}><Icon name="eye" /><span>View</span></button>
            <button type="button" aria-pressed={s.control} disabled={thisPc} title={thisPc ? 'Only from another device' : undefined} onClick={() => setControl(true)}><Icon name="pointer" /><span>Control</span></button>
          </div>

          <span className="dock-info" title="Frames per second and network delay">
            {s.hasFrame && s.status === 'connected' && <>
              {s.latencyMs !== null && <Gauge ms={s.latencyMs} />}
              {`${s.fps} fps${s.latencyMs === null ? '' : ` · ${Math.round(s.latencyMs)} ms`}`}
            </>}
            {s.control && captured && !isTouch && ' · typing goes to the PC'}
            {thisPc && ' · This is the PC you’re watching, so it’s view only'}
          </span>

          <DockButton icon="keyboard" label="Keyboard" pressed={keyboard && s.control} disabled={!s.control} onClick={() => setKeyboard(!keyboard)} />
          {isTouch && (
            <DockButton icon="rightClick" label="Right-click with the next tap" pressed={s.rightClickNext} disabled={!s.control}
              onClick={() => session.setRightClickNext(!s.rightClickNext)} />
          )}
          <DockButton icon={s.audio ? 'sound' : 'muted'} label={thisPc ? 'PC sound only plays on another device' : s.audio ? 'Mute PC sound' : 'Play PC sound'} pressed={s.audio} disabled={thisPc} onClick={() => void session.toggleAudio()} />
          <DockButton icon={immersive ? 'shrink' : 'expand'} label={immersive ? 'Exit full screen' : 'Full screen'} onClick={() => void toggleImmersive()} />
          <DockButton icon="settings" label="Screen settings" pressed={settings} onClick={() => setSettings(!settings)} />
          {immersive && <DockButton icon="chevronDown" label="Hide controls" onClick={() => { setSettings(false); setDockHidden(true); }} />}
        </div>
      )}

      {settings && <ScreenSettings session={session} snapshot={s} onClose={() => setSettings(false)} />}
    </section>
  );
}

/** Connection health drawn like a game's health bar: full is instant, empty is a quarter of a second behind. */
function Gauge({ ms }: { ms: number }) {
  const level = ms < 40 ? 'good' : ms < 120 ? 'fair' : 'poor';
  return <span className="gauge" data-level={level}><span style={{ width: `${Math.max(8, 100 - ms / 2.5)}%` }} /></span>;
}

interface DockButtonProps { icon: IconName; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean }

function DockButton({ icon, label, onClick, pressed, disabled }: DockButtonProps) {
  return (
    <button type="button" className="btn btn-icon" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}
