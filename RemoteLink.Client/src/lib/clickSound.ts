import soundUrl from '../assets/button.wav';
import { getPreferences } from './preferences';

/** Anything that reacts to a press. Presses on the PC's picture belong to the PC, so those stay silent. */
const CONTROLS = 'a[href], button, input:not([type="file"]), textarea, label, summary, [role="option"], [data-clicks]';
const SLEEP_AFTER_MS = 20_000;

let context: AudioContext | null = null;
let sound: AudioBuffer | null = null;
let sleepTimer = 0;
let lastPlayed = 0;

/** Web Audio rather than <audio>: that one lags on phones, cuts itself off, and takes over the media controls. */
export async function playClick() {
  if (!sound) return;
  context ??= new AudioContext();
  clearTimeout(sleepTimer);
  sleepTimer = window.setTimeout(() => void context?.suspend(), SLEEP_AFTER_MS); // running costs battery
  if (context.state !== 'running') await context.resume();
  const node = context.createBufferSource();
  node.buffer = sound;
  node.connect(context.destination);
  node.start();
}

export function startClickSounds() {
  fetch(soundUrl)
    .then((response) => response.arrayBuffer())
    .then((data) => new OfflineAudioContext(1, 1, 44_100).decodeAudioData(data))
    .then((decoded) => { sound = decoded; })
    .catch(() => { /* silence is fine */ });

  // Keyboard presses arrive here as clicks too.
  document.addEventListener('click', (e) => {
    if (!getPreferences().sound || !(e.target as Element).closest?.(CONTROLS)) return;
    if (e.timeStamp - lastPlayed < 50) return; // a label passes its click on to its input
    lastPlayed = e.timeStamp;
    playClick().catch(() => { /* the browser wants another tap first */ });
  }, true);
}
