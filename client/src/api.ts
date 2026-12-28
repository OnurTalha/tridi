import type { UploadInfo } from '../../shared/types.ts';
import { t, tm } from './lib/i18n.tsx';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const hasBody = opts.body !== undefined;
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (hasBody ? 'POST' : 'GET'),
    headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? t('Request failed ({status})', { status: res.status }), res.status);
  return data as T;
}

/** A message to show the person, in their language (server messages arrive in English). */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? tm(err.message) : t('Something went wrong.');
}

/** Uploads a model file as the raw request body, reporting progress 0..1. `to`: somewhere other than a new upload. */
export function uploadModel(file: File, onProgress: (fraction: number) => void, to = { method: 'POST', path: '/uploads' }) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<UploadInfo>((resolve, reject) => {
    xhr.open(to.method, `/api${to.path}?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data: { error?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as unknown as UploadInfo);
      else reject(new ApiError(data?.error ?? t('Upload failed ({status})', { status: xhr.status }), xhr.status));
    };
    xhr.onerror = () => reject(new ApiError(t('Upload failed. Check your connection and try again.'), 0));
    xhr.onabort = () => reject(new ApiError(t('Upload cancelled.'), 0));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}
