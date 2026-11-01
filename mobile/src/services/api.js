import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { safeFilename } from '../utils/format';

function defaultApiBase() {
  if (Platform.OS === 'android') return 'http://10.0.2.2:5050/api';
  return 'http://localhost:5050/api';
}

export const API_BASE = (process.env.EXPO_PUBLIC_API_BASE || defaultApiBase()).replace(/\/$/, '');

async function readApiError(response) {
  try {
    const body = await response.json();
    return body?.error || body?.message || `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

export async function fetchVideoInfo(url, signal) {
  const response = await fetch(`${API_BASE}/video/info`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  });
  if (!response.ok) throw new Error(await readApiError(response));
  return response.json();
}

export function buildDownloadUrl({ url, format, quality, audio, removeWatermark }) {
  const query = new URLSearchParams({
    url,
    format: format || '',
    quality: quality || '',
    audio: String(Boolean(audio)),
    removeWatermark: String(Boolean(removeWatermark)),
  });
  return `${API_BASE}/video/download?${query.toString()}`;
}

export async function downloadAndShare(options, onProgress) {
  const requestedExtension = String(options.extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const extension = options.audio ? 'mp3' : (requestedExtension || 'mp4');
  const filename = `${safeFilename(options.title)}.${extension}`;
  const destination = `${FileSystem.cacheDirectory}${Date.now()}-${filename}`;
  const resumable = FileSystem.createDownloadResumable(
    buildDownloadUrl(options),
    destination,
    {},
    ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
      if (totalBytesExpectedToWrite > 0) {
        onProgress?.(totalBytesWritten / totalBytesExpectedToWrite);
      }
    },
  );

  const result = await resumable.downloadAsync();
  if (!result?.uri) throw new Error('The server did not return a downloadable file.');
  if (result.status < 200 || result.status >= 300) {
    await FileSystem.deleteAsync(result.uri, { idempotent: true });
    throw new Error(`The server could not prepare this download (${result.status}).`);
  }

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error(`Saved to the app cache at ${result.uri}, but sharing is unavailable.`);
  }
  await Sharing.shareAsync(result.uri, {
    dialogTitle: `Save or share ${filename}`,
    mimeType: options.audio ? 'audio/mpeg' : `video/${extension === 'mov' ? 'quicktime' : extension}`,
    UTI: options.audio ? 'public.mp3' : 'public.movie',
  });
  return result.uri;
}
