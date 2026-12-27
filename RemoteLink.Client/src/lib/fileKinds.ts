export type FileKind = 'image' | 'video' | 'music' | 'document' | 'archive' | 'file';
export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'zip';

export const KIND_LABELS: Record<FileKind, string> = {
  image: 'Pictures', video: 'Videos', music: 'Music', document: 'Documents', archive: 'Archives', file: 'Other',
};

const list = (words: string) => new Set(words.split(' '));
const KINDS: [FileKind, Set<string>][] = [
  ['image', list('jpg jpeg jfif png gif webp svg bmp ico heic heif avif tif tiff')],
  ['video', list('mp4 m4v mov avi mkv webm wmv mpg mpeg 3gp')],
  ['music', list('mp3 wav ogg opus flac aac m4a wma')],
  ['document', list('pdf doc docx txt md rtf xls xlsx ppt pptx csv tsv odt')],
  ['archive', list('zip rar 7z tar gz')],
];
const TEXT = list('txt md log csv tsv json xml yml yaml toml ini cfg conf env js jsx ts tsx css scss html htm vue py cs java kt c h cpp hpp go rs rb php swift lua sh ps1 bat cmd sql srt vtt diff patch');
const OFFICE = list('doc docx xls xlsx ppt pptx');

const extension = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';

/** "photo.final.jpg" is "photo.final" and ".jpg". */
export function splitName(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? { stem: name, extension: '' } : { stem: name.slice(0, dot), extension: name.slice(dot) };
}

export const kindOf = (name: string): FileKind =>
  KINDS.find(([, known]) => known.has(extension(name)))?.[0] ?? (TEXT.has(extension(name)) ? 'document' : 'file');

/** How the viewer can show a file, or null when all it can do is offer the download. */
export function previewOf(name: string): PreviewKind | null {
  const ext = extension(name), kind = kindOf(name);
  if (kind === 'image' || kind === 'video') return kind;
  if (kind === 'music') return 'audio';
  if (ext === 'pdf' || ext === 'zip') return ext;
  return TEXT.has(ext) ? 'text' : null;
}

export const isTable = (name: string) => /\.(csv|tsv)$/i.test(name);

/** Worth asking the PC for a small picture. It may still not have one, e.g. music without cover art. */
export const mayHaveThumb = (name: string) =>
  ['image', 'video', 'audio', 'pdf'].includes(previewOf(name) ?? '') || OFFICE.has(extension(name));

/** Drawn by the browser itself; the PC's picture engine doesn't read these. */
export const isSvg = (name: string) => extension(name) === 'svg';

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) { bytes /= 1024; unit++; }
  return `${bytes.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
