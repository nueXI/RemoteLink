import { getToken } from './auth';
import client from './client';

/** `modified` goes into the address, so the browser can keep pictures and still notice a changed file. */
export interface PreviewFile { name: string; size?: number; modified?: string }

export interface PdfPageSize { width: number; height: number }
export interface TextPreview { text: string; truncated: boolean }
export interface ArchivePreview { count: number; size: number; entries: { name: string; size: number }[] }

function address(path: string, file: PreviewFile, options: Record<string, string | number> = {}) {
  const query = new URLSearchParams({ token: getToken() ?? '' });
  if (file.modified) query.set('v', String(Date.parse(file.modified)));
  Object.entries(options).forEach(([key, value]) => query.set(key, String(value)));
  return `/api/previews/${path}?${query}`;
}

const segment = (file: PreviewFile) => encodeURIComponent(file.name);

export const thumbUrl = (file: PreviewFile, size: 320 | 960 | 2400) => address(`thumb/${segment(file)}`, file, { size });
export const mediaUrl = (file: PreviewFile) => address(`media/${segment(file)}`, file);
export const pdfPageUrl = (file: PreviewFile, page: number, width: number) =>
  address(`pdf/${segment(file)}/${page}`, file, { width });

export const getPdfPages = async (file: PreviewFile) => (await client.get<PdfPageSize[]>(`/api/previews/pdf/${segment(file)}`)).data;
export const getText = async (file: PreviewFile) => (await client.get<TextPreview>(`/api/previews/text/${segment(file)}`)).data;
export const getArchive = async (file: PreviewFile) => (await client.get<ArchivePreview>(`/api/previews/archive/${segment(file)}`)).data;
