import { isAxiosError } from 'axios';
import client from './client';
import { getToken } from './auth';

export interface RemoteFile {
  name: string;
  size: number;
  modified: string;
}

export async function listFiles(): Promise<RemoteFile[]> {
  const { data } = await client.get<RemoteFile[]>('/api/files');
  return data;
}

/** Resolves to the names the files got on the PC, which differ when a name was already taken. */
export async function uploadFiles(
  files: Iterable<File>,
  onProgress?: (percent: number) => void,
): Promise<string[]> {
  const form = new FormData();
  for (const file of Array.from(files)) form.append('files', file);

  const token = getToken();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };

    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve((JSON.parse(xhr.responseText) as { uploaded: string[] }).uploaded)
        : reject(new Error(`${xhr.status}`));
    xhr.onerror  = () => reject(new Error('Network error'));
    xhr.onabort  = () => reject(new Error('Aborted'));

    xhr.send(form);
  });
}

export function downloadUrl(fileName: string): string {
  const token = getToken();
  return `/api/files/download/${encodeURIComponent(fileName)}?token=${encodeURIComponent(token ?? '')}`;
}

/** `stem` is the new name without its extension. */
export async function renameFile(fileName: string, stem: string): Promise<{ name: string } | { problem: 'invalid' | 'taken' | 'in-use' | 'failed' }> {
  try {
    const { data } = await client.patch<{ name: string }>(`/api/files/${encodeURIComponent(fileName)}`, { name: stem });
    return data;
  } catch (error) {
    const reason = isAxiosError(error) ? error.response?.data : null;
    return { problem: reason === 'invalid' || reason === 'taken' || reason === 'in-use' ? reason : 'failed' };
  }
}

export async function deleteFile(fileName: string): Promise<void> {
  await client.delete(`/api/files/${encodeURIComponent(fileName)}`);
}

export async function openUploadFolder(): Promise<void> {
  await client.get('/api/files/open-folder');
}
