/** Words that must all appear. "Quoted words" stay together. Mirrors Terms() in the server's ChatLogService. */
export function searchTerms(query: string): string[] {
  return [...query.matchAll(/"([^"]+)"|[^\s"]+/g)].map((m) => m[1] ?? m[0]);
}

export const matchesAll = (text: string, terms: string[]) => {
  const lower = text.toLowerCase();
  return terms.every((term) => lower.includes(term.toLowerCase()));
};

/** Splits text so that every odd piece is a match. */
export function splitMatches(text: string, terms: string[]): string[] {
  if (!terms.length) return [text];
  const escaped = [...terms].sort((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
}

/** The part of a long message around its first match, on one line. */
export function snippet(text: string, terms: string[], length = 220): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= length) return flat;
  const lower = flat.toLowerCase();
  const hits = terms.map((t) => lower.indexOf(t.toLowerCase())).filter((i) => i >= 0);
  const start = Math.max(0, Math.min(flat.length - length, (hits.length ? Math.min(...hits) : 0) - 60));
  return `${start ? '…' : ''}${flat.slice(start, start + length)}${start + length < flat.length ? '…' : ''}`;
}
