import { splitMatches } from '../lib/highlight';

/** Text with every search match marked. */
export default function Highlight({ text, terms }: { text: string; terms: string[] }) {
  return splitMatches(text, terms).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
