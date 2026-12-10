import { createWriteStream, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { HttpError } from '../middleware/errorHandler.js';

let youtubeClientPromise;

async function loadYoutubeJs() {
  // Plesk exposes Node 16.17, which predates the built-in Fetch API. Undici is
  // only loaded on those older runtimes; Node 18+ keeps its native globals.
  if (typeof globalThis.fetch !== 'function') {
    const { default: undici } = await import('undici');
    Object.assign(globalThis, {
      fetch: undici.fetch,
      Headers: undici.Headers,
      Request: undici.Request,
      Response: undici.Response,
      FormData: undici.FormData,
      File: undici.File,
    });
  }
  if (typeof globalThis.structuredClone !== 'function') {
    globalThis.structuredClone = (value) => deserialize(serialize(value));
  }
  if (typeof Array.prototype.findLast !== 'function') {
    Object.defineProperty(Array.prototype, 'findLast', {
      configurable: true,
      writable: true,
      value(predicate, thisArg) {
        for (let index = this.length - 1; index >= 0; index -= 1) {
          if (predicate.call(thisArg, this[index], index, this)) return this[index];
        }
        return undefined;
      },
    });
  }
  return import('youtubei.js');
}

function getYoutubeClient() {
  if (!youtubeClientPromise) {
    youtubeClientPromise = loadYoutubeJs().then(({ Innertube }) => Innertube.create({
        // Avoid an extra request to YouTube's web page during initialization.
        // Player data is still retrieved when required to decipher media URLs.
        generate_session_locally: true,
        cookie: (process.env.YOUTUBE_COOKIE || '').trim() || undefined,
      })).catch((error) => {
      youtubeClientPromise = undefined;
      throw error;
    });
  }
  return youtubeClientPromise;
}

function youtubeHost(hostname) {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com');
}

/** Return the video id for supported YouTube URL shapes, otherwise null. */
export function extractYoutubeVideoId(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!youtubeHost(parsed.hostname)) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  let id = null;
  if (host === 'youtu.be') {
    [id] = parsed.pathname.split('/').filter(Boolean);
  } else if (parsed.pathname === '/watch') {
    id = parsed.searchParams.get('v');
  } else {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live'].includes(parts[0])) id = parts[1];
  }

  return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
}

export function isYoutubeUrl(rawUrl) {
  return extractYoutubeVideoId(rawUrl) !== null;
}

function extensionFor(format) {
  const type = String(format?.mime_type || '').split(';', 1)[0].toLowerCase();
  if (type === 'video/webm' || type === 'audio/webm') return 'webm';
  if (type === 'video/3gpp') return '3gp';
  if (type === 'audio/mp4') return 'm4a';
  return 'mp4';
}

function progressiveFormats(info) {
  return (info.streaming_data?.formats || []).filter(
    (format) => format.has_video && format.has_audio && hasDownloadUrl(format),
  );
}

function hasDownloadUrl(format) {
  return !format.drm_families?.length && Boolean(format.url || format.signature_cipher || format.cipher);
}

function adaptiveFormats(info) {
  return (info.streaming_data?.adaptive_formats || []).filter(hasDownloadUrl);
}

function preferredAudio(info) {
  return adaptiveFormats(info).filter((format) => format.has_audio && !format.has_video).sort((left, right) => {
    const preferredContainer = Number(extensionFor(right) === 'm4a') - Number(extensionFor(left) === 'm4a');
    return preferredContainer || (right.bitrate || 0) - (left.bitrate || 0);
  })[0];
}

function videoFormats(info, allowAdaptive) {
  const formats = progressiveFormats(info);
  if (!allowAdaptive || !preferredAudio(info)) return formats;
  return formats.concat(adaptiveFormats(info).filter((format) => format.has_video && !format.has_audio));
}

function formatScore(format) {
  const mp4 = extensionFor(format) === 'mp4' ? 2_000_000_000_000 : 0;
  const combined = format.has_audio ? 1_000_000_000_000 : 0;
  return mp4 + combined + (format.bitrate || 0);
}

function videoHeight(format) {
  return Number(format.height) || Number.parseInt(format.quality_label, 10) || 0;
}

/** Map available YouTube streams to the frontend's existing API shape. */
export function mapYoutubeFormats(info, { allowAdaptive = false } = {}) {
  const byHeight = new Map();
  for (const format of videoFormats(info, allowAdaptive)) {
    const height = videoHeight(format);
    if (height < 1) continue;
    const current = byHeight.get(height);
    if (!current || formatScore(format) > formatScore(current)) byHeight.set(height, format);
  }

  return [...byHeight.entries()]
    .sort(([left], [right]) => left - right)
    .map(([height, format]) => ({
      id: String(format.itag),
      quality: `${height}p`,
      ext: format.has_audio ? extensionFor(format) : 'mp4',
      filesize: format.content_length || 0,
      hasAudio: Boolean(format.has_audio),
      hasVideo: true,
    }));
}

function checkDuration(info, maxDurationSeconds) {
  const duration = Number(info.basic_info?.duration);
  if (maxDurationSeconds > 0 && Number.isFinite(duration) && duration > maxDurationSeconds) {
    throw new HttpError(413, `Video too long (max ${maxDurationSeconds}s)`);
  }
}

export function selectProgressiveFormat(info, { formatId, quality } = {}) {
  return selectVideoFormat(info, { formatId, quality });
}

function selectVideoFormat(info, { formatId, quality, allowAdaptive } = {}) {
  let formats = videoFormats(info, allowAdaptive);
  if (!formats.length) {
    throw new HttpError(422, 'YouTube did not provide a video stream containing both video and audio.');
  }

  const requestedHeight = Number.parseInt(quality, 10);
  if (formatId) {
    const exact = formats.find((format) => String(format.itag) === String(formatId));
    if (exact) return exact;
    formats = formats.filter((format) => videoHeight(format) === requestedHeight);
    if (!formats.length) throw new HttpError(422, 'The selected YouTube resolution is currently unavailable. Fetch the video again to see available options.');
  } else if (Number.isFinite(requestedHeight)) {
    const withinLimit = formats.filter((format) => videoHeight(format) <= requestedHeight);
    if (withinLimit.length) formats = withinLimit;
  }

  return formats.sort((left, right) => {
    const heightDifference = videoHeight(right) - videoHeight(left);
    return heightDifference || formatScore(right) - formatScore(left);
  })[0];
}

function upstreamError(error, action) {
  if (error instanceof HttpError) return error;
  const detail = String(error?.message || error || 'unknown error').slice(0, 300);
  return new HttpError(502, `Unable to ${action} this YouTube video: ${detail}`);
}

async function loadYoutubeInfo(rawUrl, { allowAdaptive = false, audio = false, formatId, quality } = {}) {
  const id = extractYoutubeVideoId(rawUrl);
  if (!id) throw new HttpError(400, 'A valid YouTube video URL is required');
  try {
    const client = await getYoutubeClient();
    const configuredClient = process.env.YOUTUBE_CLIENT?.trim();
    let info = await client.getBasicInfo(id, { client: configuredClient || 'ANDROID' });
    const canDownload = (response) => {
      if (audio) return Boolean(preferredAudio(response) || progressiveFormats(response).length);
      const formats = videoFormats(response, allowAdaptive);
      if (!formatId) return formats.length > 0 || Boolean(preferredAudio(response));
      return formats.some((format) => String(format.itag) === String(formatId) || videoHeight(format) === Number.parseInt(quality, 10));
    };
    if (!configuredClient && allowAdaptive && !canDownload(info)) {
      // Some Android responses list formats without direct URLs. The iOS
      // client can return separate audio and video tracks for the same video.
      try {
        const iosInfo = await client.getBasicInfo(id, { client: 'IOS' });
        if (iosInfo.playability_status?.status === 'OK' && canDownload(iosInfo)) info = iosInfo;
      } catch {
        // Preserve the Android result if iOS playback is unavailable.
      }
    }
    if (info.playability_status?.status === 'LOGIN_REQUIRED') {
      throw new HttpError(502, 'YouTube requires sign-in for this server to access the video.');
    }
    return info;
  } catch (error) {
    throw upstreamError(error, 'read');
  }
}

export async function fetchYoutubeInfo(rawUrl, { maxDurationSeconds = 0, audioAvailable = false } = {}) {
  const info = await loadYoutubeInfo(rawUrl, { allowAdaptive: audioAvailable });
  checkDuration(info, maxDurationSeconds);
  const basic = info.basic_info || {};
  const thumbnails = basic.thumbnail || [];
  const formats = mapYoutubeFormats(info, { allowAdaptive: audioAvailable });
  const hasAudio = audioAvailable && (formats.length > 0 || preferredAudio(info));
  if (!formats.length && !hasAudio) {
    throw new HttpError(422, 'YouTube did not provide a downloadable video stream for this URL.');
  }

  return {
    id: basic.id || extractYoutubeVideoId(rawUrl),
    title: basic.title || 'Untitled',
    uploader: basic.channel?.name || basic.author || null,
    thumbnail: thumbnails.at(-1)?.url || null,
    duration: basic.duration ?? null,
    platform: 'youtube',
    formats,
    audioFormats: hasAudio ? [
      { id: 'mp3-128', bitrate: '128', ext: 'mp3', filesize: 0 },
      { id: 'mp3-192', bitrate: '192', ext: 'mp3', filesize: 0 },
      { id: 'mp3-320', bitrate: '320', ext: 'mp3', filesize: 0 },
    ] : [],
    watermarkRemovable: false,
    webpage_url: `https://www.youtube.com/watch?v=${basic.id || extractYoutubeVideoId(rawUrl)}`,
    ffmpegAvailable: audioAvailable,
    downloader: 'youtubei.js',
  };
}

class SizeLimit extends Transform {
  constructor(maxBytes) {
    super();
    this.maxBytes = maxBytes;
    this.bytes = 0;
  }

  _transform(chunk, encoding, callback) {
    this.bytes += chunk.length;
    if (this.maxBytes > 0 && this.bytes > this.maxBytes) {
      callback(new HttpError(413, `The source exceeds the ${this.maxBytes} byte size limit.`));
      return;
    }
    callback(null, chunk);
  }
}

function toNodeReadable(webStream) {
  if (typeof Readable.fromWeb === 'function') return Readable.fromWeb(webStream);
  return Readable.from((async function* readWebStream() {
    const reader = webStream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        yield Buffer.from(value);
      }
    } finally {
      reader.releaseLock();
    }
  })());
}

async function downloadYoutubeStream(info, directory, format, maxBytes, basename) {
  if (maxBytes > 0 && format.content_length > maxBytes) {
    throw new HttpError(413, `The source exceeds the ${maxBytes} byte size limit.`);
  }

  const ext = extensionFor(format);
  const outputPath = join(directory, `${basename}.${ext}`);
  try {
    const type = format.has_video && format.has_audio ? 'video+audio' : format.has_audio ? 'audio' : 'video';
    const webStream = await info.download({ itag: format.itag, type });
    const source = toNodeReadable(webStream);
    if (maxBytes > 0) {
      await pipeline(source, new SizeLimit(maxBytes), createWriteStream(outputPath));
    } else {
      await pipeline(source, createWriteStream(outputPath));
    }
  } catch (error) {
    try { rmSync(outputPath, { force: true }); } catch { /* ignore cleanup failure */ }
    throw upstreamError(error, 'download');
  }
  return { path: outputPath, ext, format };
}

/** Save the selected YouTube stream and any separate audio track. */
export async function downloadYoutubeToDirectory(rawUrl, directory, options = {}) {
  const info = await loadYoutubeInfo(rawUrl, options);
  checkDuration(info, options.maxDurationSeconds || 0);
  const maxBytes = Number(options.maxBytes) || 0;
  const audioFormat = options.allowAdaptive ? preferredAudio(info) : undefined;
  const format = (options.audio && audioFormat) || selectVideoFormat(info, options);
  const download = await downloadYoutubeStream(info, directory, format, maxBytes, 'download');
  if (format.has_audio || !audioFormat) return download;

  const audio = await downloadYoutubeStream(info, directory, audioFormat, maxBytes, 'soundtrack');
  return { ...download, audioPath: audio.path };
}
