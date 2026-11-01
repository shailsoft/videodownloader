export function isValidUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function detectPlatform(value) {
  if (!isValidUrl(value)) return null;
  const host = new URL(value.trim()).hostname.replace(/^www\./, '').toLowerCase();
  if (host.includes('youtube') || host === 'youtu.be') return 'YouTube';
  if (host.includes('instagram')) return 'Instagram';
  if (host.includes('tiktok')) return 'TikTok';
  if (host.includes('twitter') || host === 'x.com') return 'X / Twitter';
  if (host.includes('facebook') || host === 'fb.watch') return 'Facebook';
  if (host.includes('vimeo')) return 'Vimeo';
  return 'Video link';
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const s = String(wholeSeconds % 60).padStart(2, '0');
  const m = Math.floor((wholeSeconds / 60) % 60);
  const h = Math.floor(wholeSeconds / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Size varies';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(size < 10 ? 1 : 0)} ${units[unit]}`;
}

export function safeFilename(value, fallback = 'video') {
  const safe = String(value || '')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 70);
  return safe || fallback;
}
