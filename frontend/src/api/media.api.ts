import type { AxiosInstance } from 'axios';
import type { ApiSuccessResponse } from '../types/api';

export interface UploadMediaPayload {
  file?: File;
  base64?: string;
  filename: string;
  category?: string;
  parentId?: string;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

export async function uploadStudioMedia<T>(
  api: AxiosInstance,
  endpoint: string,
  payload: UploadMediaPayload,
): Promise<T> {
  const onUploadProgress = (e: { loaded: number; total?: number }) => {
    if (!payload.onProgress) return;
    const total = e.total || payload.file?.size || 1;
    // Keep 0–90% for network transfer; reserve 90–100% for server Cloudinary + DB persistence
    const transferPct = Math.min(90, Math.max(5, Math.round((e.loaded / total) * 90)));
    payload.onProgress(transferPct);
  };

  if (payload.file) {
    const form = new FormData();
    form.append('file', payload.file, payload.filename);
    form.append('filename', payload.filename);
    if (payload.category) form.append('category', payload.category);
    if (payload.parentId) form.append('parentId', payload.parentId);

    const res = await api.post<ApiSuccessResponse<T>>(endpoint, form, {
      signal: payload.signal,
      onUploadProgress,
    });
    return res.data.data;
  }

  const res = await api.post<ApiSuccessResponse<T>>(
    endpoint,
    {
      base64: payload.base64,
      filename: payload.filename,
      category: payload.category,
      ...(payload.parentId ? { parentId: payload.parentId } : {}),
    },
    {
      signal: payload.signal,
      onUploadProgress,
    },
  );
  return res.data.data;
}
