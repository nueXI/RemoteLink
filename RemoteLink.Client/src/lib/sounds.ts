import buttonUrl from '../assets/button.wav';
import navigateUrl from '../assets/navigate.mp3';
import savedUrl from '../assets/saved.mp3';
import signInUrl from '../assets/sign-in.mp3';
import { getPreferences } from './preferences';

/** The recordings differ a lot in loudness; the volumes bring them close together. */
const SOUNDS = {
  click: { url: buttonUrl, volume: 1 },
  navigate: { url: navigateUrl, volume: 1 },
  /** Something was sent, changed or deleted, and the PC or this device has it. */
  saved: { url: savedUrl, volume: 0.25 },
  signIn: { url: signInUrl, volume: 0.4 },
};
type Sound = keyof typeof SOUNDS;

/** Anything that reacts to a press. Presses on the PC's picture belong to the PC, so those stay silent. */
const CONTROLS = 'a[href], button, input:not([type="file"]), textarea, label, summary, [role="option"], [data-clicks]';
const SLEEP_AFTER_MS = 20_000;
/** A sound that has to wait longer than this for the browser no longer belongs to what happened. */
const TOO_LATE_MS = 1000;
const SILENCE = 0.005;

const loaded = new Map<Sound, { buffer: AudioBuffer; start: number }>();
let context: AudioContext | null = null;
let sleepTimer = 0;
let lastClickAt = 0;
let clicking: AudioBufferSourceNode | null = null;

/** Web Audio rather than <audio>: that one lags on phones, cuts itself off, and takes over the media controls. */
async function play(sound: Sound) {
  const recording = loaded.get(sound);
  if (!recording || !getPreferences().sound) return;
  context ??= new AudioContext();
  clearTimeout(sleepTimer);
  sleepTimer = window.setTimeout(() => void context?.suspend(), SLEEP_AFTER_MS); // running costs battery
  if (context.state !== 'running') {
    const asked = performance.now();
    await context.resume();
    if (performance.now() - asked > TOO_LATE_MS) return;
  }
  clicking?.stop(); // whatever the press led to speaks for it
  clicking = null;
  const node = context.createBufferSource();
  const gain = context.createGain();
  node.buffer = recording.buffer;
  gain.gain.value = SOUNDS[sound].volume;
  node.connect(gain).connect(context.destination);
  node.start(0, recording.start);
  if (sound === 'click') clicking = node;
}

export function playSound(sound: Sound) {
  play(sound).catch(() => { /* the browser wants another tap first */ });
}

async function load(sound: Sound) {
  const data = await (await fetch(SOUNDS[sound].url)).arrayBuffer();
  const buffer = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(data);
  // Some recordings begin with silence, which would feel like a slow app.
  const first = buffer.getChannelData(0).findIndex((level) => Math.abs(level) > SILENCE);
  loaded.set(sound, { buffer, start: Math.max(0, first / buffer.sampleRate - 0.005) });
}

export function startSounds() {
  for (const sound of Object.keys(SOUNDS) as Sound[]) load(sound).catch(() => { /* silence is fine */ });

  // Keyboard presses arrive here as clicks too.
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest?.(CONTROLS)) return;
    if (e.timeStamp - lastClickAt < 50) return; // a label passes its click on to its input
    lastClickAt = e.timeStamp;
    playSound('click');
  }, true);
  // Every page has its own address, so this covers links, buttons and the browser's Back alike.
  addEventListener('hashchange', () => playSound('navigate'));
}
