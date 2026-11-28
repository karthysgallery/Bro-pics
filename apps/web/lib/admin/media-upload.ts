/**
 * Admin media upload, shared by the Media library page and the media picker.
 *
 * The file goes straight from the browser to Cloud Storage with a short-lived signed PUT link
 * (/api/admin/media/upload-url), then a media record is created (/api/admin/media). The website
 * server never holds the bytes, so a video is not limited by the site's own request size or time.
 *
 * The browser PUT only works from websites listed in the bucket's CORS setting (repo `cors.json`,
 * applied with `gcloud storage buckets update --cors-file`). Until 2026-11-28 that list had no
 * karthysgallery.in, so every upload from the live Admin was blocked by the browser.
 */

export const MEDIA_TYPES: Record<string, 'image' | 'video'> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/avif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
};

const BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

/** Largest files accepted. Videos play straight from storage on the shop, so a smaller file also loads faster for customers. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

/** The file's type: what the browser says, else from its extension (phones and Windows often leave .mov files blank). */
export function mediaContentType(file: { name: string; type: string }): string | null {
  const given = file.type.toLowerCase();
  if (given && MEDIA_TYPES[given]) return given;
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  return BY_EXTENSION[ext] ?? null;
}

/** Why this file cannot be uploaded, in the admin's words, or null when it is fine. */
export function mediaFileProblem(file: { name: string; type: string; size: number }): string | null {
  const type = mediaContentType(file);
  if (!type) return 'This file type is not supported. Use a photo (JPG, PNG, WebP) or a video (MP4, MOV, WebM).';
  const kind = MEDIA_TYPES[type];
  const max = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (file.size > max) {
    const mb = Math.round(file.size / (1024 * 1024));
    return kind === 'video'
      ? `This video is ${mb} MB; the limit is ${MAX_VIDEO_BYTES / (1024 * 1024)} MB. Export it smaller (1080p is plenty for the website) and try again.`
      : `This photo is ${mb} MB; the limit is ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`;
  }
  if (file.size === 0) return 'This file is empty.';
  return null;
}

/** Width and height (and a video's length) read in the browser; a fallback size when the file cannot be read here. */
export function readMediaSize(file: File, kind: 'image' | 'video'): Promise<{ width: number; height: number; durationSec?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const done = (v: { width: number; height: number; durationSec?: number }) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const fallback = { width: kind === 'video' ? 1080 : 1200, height: kind === 'video' ? 1920 : 800 };
    if (kind === 'image') {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth || fallback.width, height: img.naturalHeight || fallback.height });
      img.onerror = () => done(fallback);
      img.src = url;
      return;
    }
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const timer = setTimeout(() => done(fallback), 8000);
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      done({ width: video.videoWidth || fallback.width, height: video.videoHeight || fallback.height, durationSec: Number.isFinite(video.duration) ? video.duration : undefined });
    };
    video.onerror = () => {
      clearTimeout(timer);
      done(fallback); // e.g. a .mov this browser cannot decode: it still uploads, just without its exact size
    };
    video.src = url;
  });
}

/** PUT with real progress (fetch cannot report upload progress). */
function putWithProgress(url: string, file: File, contentType: string, onProgress: (fraction: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else if (xhr.status === 403 || xhr.status === 400) reject(new Error('The upload link expired or was refused. Please try again.'));
      else reject(new Error(`Storage refused the upload (error ${xhr.status}). Please try again.`));
    };
    xhr.onerror = () =>
      reject(new Error('The upload could not reach storage. Check your internet connection and try again. If it keeps failing, this website may not be allowed to upload yet (storage CORS setting).'));
    xhr.ontimeout = () => reject(new Error('The upload took too long. Check your connection, or try a smaller file.'));
    xhr.send(file);
  });
}

export interface UploadedMedia {
  id: string;
  path: string;
  type: 'image' | 'video';
  [key: string]: unknown;
}

/**
 * Uploads one file to the media library and returns the new media record. `onProgress` gets 0..1 across the whole
 * job (the byte upload is most of it). Throws an Error with an admin-readable message.
 */
export async function uploadMediaFile(opts: {
  file: File;
  token: string;
  alt: string;
  tags: string[];
  onProgress?: (fraction: number) => void;
  fetchImpl?: typeof fetch;
}): Promise<UploadedMedia> {
  const { file, token, alt, tags } = opts;
  const onProgress = opts.onProgress ?? (() => undefined);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const problem = mediaFileProblem(file);
  if (problem) throw new Error(problem);
  const contentType = mediaContentType(file)!;
  const kind = MEDIA_TYPES[contentType]!;

  onProgress(0.02);
  const size = await readMediaSize(file, kind);

  const signedRes = await fetchImpl('/api/admin/media/upload-url', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, contentType }),
  });
  if (!signedRes.ok) {
    const body = (await signedRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(signedRes.status === 403 || signedRes.status === 401 ? 'Your account is not allowed to upload media. Sign in again, or ask the owner for access.' : body.error ?? 'Could not start the upload. Please try again.');
  }
  const { uploadUrl, path } = (await signedRes.json()) as { uploadUrl: string; path: string };
  onProgress(0.05);

  await putWithProgress(uploadUrl, file, contentType, (f) => onProgress(0.05 + f * 0.9));

  const createRes = await fetchImpl('/api/admin/media', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, type: kind, width: size.width, height: size.height, sizeBytes: file.size, alt, tags }),
  });
  if (!createRes.ok) throw new Error('The file was uploaded but could not be added to the media library. Please try again.');
  const created = (await createRes.json()) as { media: UploadedMedia };
  onProgress(1);
  return created.media;
}
