/** Just enough H.264 and MP4 to feed the server's Annex-B stream to a browser's media buffer. */

export const TIMESCALE = 90_000;

const NAL_SPS = 7;
const NAL_PPS = 8;

export interface ParameterSets { sps: Uint8Array; pps: Uint8Array; codec: string }

/** Splits an Annex-B access unit on its 00 00 01 / 00 00 00 01 start codes. */
export function splitNals(data: Uint8Array): Uint8Array[] {
  const nals: Uint8Array[] = [];
  let start = -1;
  const push = (end: number) => {
    if (start < 0) return;
    while (end > start && data[end - 1] === 0) end--; // padding, or the first byte of a 4-byte start code
    if (end > start) nals.push(data.subarray(start, end));
  };
  for (let i = 2; i < data.length; i++) {
    if (data[i] > 1) { i += 2; continue; } // no start code can end at i, i+1 or i+2
    if (data[i] === 1 && data[i - 1] === 0 && data[i - 2] === 0) {
      push(i - 2);
      start = i + 1;
    }
  }
  push(data.length);
  return nals;
}

export function parameterSets(nals: Uint8Array[]): ParameterSets | null {
  const sps = nals.find((n) => (n[0] & 0x1f) === NAL_SPS);
  const pps = nals.find((n) => (n[0] & 0x1f) === NAL_PPS);
  if (!sps || !pps) return null;
  const hex = [sps[1], sps[2], sps[3]].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { sps, pps, codec: `avc1.${hex}` };
}

// ── MP4 boxes ───────────────────────────────────────────────────────────────

type Part = Uint8Array | number[];

function box(type: string, ...parts: Part[]): Uint8Array<ArrayBuffer> {
  const size = 8 + parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let offset = 8;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u64 = (n: number) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n % 2 ** 32)];
const zeros = (n: number): number[] => new Array<number>(n).fill(0);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const MATRIX = [...u32(0x10000), ...zeros(12), ...u32(0x10000), ...zeros(12), ...u32(0x40000000)];

export function initSegment({ sps, pps }: ParameterSets, width: number, height: number): Uint8Array<ArrayBuffer> {
  const avcC = box('avcC',
    [1, sps[1], sps[2], sps[3], 0xff, 0xe1], u16(sps.length), sps, [1], u16(pps.length), pps);
  const avc1 = box('avc1',
    zeros(6), u16(1), zeros(16), u16(width), u16(height),
    u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(24), u16(0xffff), avcC);
  const stbl = box('stbl',
    box('stsd', zeros(4), u32(1), avc1),
    box('stts', zeros(8)), box('stsc', zeros(8)), box('stsz', zeros(12)), box('stco', zeros(8)));
  const minf = box('minf',
    box('vmhd', u32(1), zeros(8)),
    box('dinf', box('dref', zeros(4), u32(1), box('url ', u32(1)))),
    stbl);
  const mdia = box('mdia',
    box('mdhd', zeros(12), u32(TIMESCALE), zeros(4), u16(0x55c4), zeros(2)),
    box('hdlr', zeros(8), ascii('vide'), zeros(12), ascii('RemoteLink'), [0]),
    minf);
  const trak = box('trak',
    box('tkhd', u32(3), zeros(8), u32(1), zeros(24), MATRIX, u32(width * 65536), u32(height * 65536)),
    mdia);
  const moov = box('moov',
    box('mvhd', zeros(12), u32(TIMESCALE), zeros(4), u32(0x10000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
    trak,
    box('mvex', box('trex', zeros(4), u32(1), u32(1), zeros(12))));
  return concat([box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso6avc1mp41')), moov]);
}

export function mediaSegment(
  nals: Uint8Array[], keyFrame: boolean, sequence: number, decodeTime: number, duration: number,
): Uint8Array<ArrayBuffer> {
  // Parameter sets live in the init segment; each remaining NAL gets a length prefix instead of a start code.
  const picture = nals.filter((n) => { const type = n[0] & 0x1f; return type !== NAL_SPS && type !== NAL_PPS; });
  const mdat = box('mdat', ...picture.flatMap((n): Part[] => [u32(n.length), n]));

  const flags = keyFrame ? 0x02000000 : 0x01010000;
  const moofWith = (dataOffset: number) => box('moof',
    box('mfhd', zeros(4), u32(sequence)),
    box('traf',
      box('tfhd', u32(0x020000), u32(1)),
      box('tfdt', u32(0x01000000), u64(decodeTime)),
      box('trun', u32(0x000701), u32(1), u32(dataOffset), u32(duration), u32(mdat.length - 8), u32(flags))));
  const moof = moofWith(moofWith(0).length + 8);
  return concat([moof, mdat]);
}

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
