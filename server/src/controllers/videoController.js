import { randomUUID } from 'node:crypto';
import { fetchInfo, prepareDownload } from '../services/ytdlpService.js';
import { HttpError } from '../middleware/errorHandler.js';

const PREPARED_DOWNLOAD_TTL_MS = 10 * 60 * 1000;
const preparedDownloads = new Map();

function rememberPreparedDownload(download) {
  const token = randomUUID();
  const timer = setTimeout(() => {
    const expired = preparedDownloads.get(token);
    if (!expired) return;
    preparedDownloads.delete(token);
    expired.download.cleanup();
  }, PREPARED_DOWNLOAD_TTL_MS);
  timer.unref?.();
  preparedDownloads.set(token, { download, timer });
  return token;
}

/** POST /api/video/info — body: { url } */
export async function getInfo(req, res, next) {
  try {
    const { url } = req.body || {};
    const info = await fetchInfo(url);
    res.json(info);
  } catch (err) {
    next(err);
  }
}

/**
 * GET or POST /api/video/download
 *
 * GET is used by the browser via window.location to trigger the native
 * download UX (so the response can stream as a file). POST is supported
 * for clients that prefer a JSON body.
 */
export async function downloadStream(req, res, next) {
  try {
    const src = req.method === 'GET' ? req.query : (req.body || {});
    const { url, format, quality, audio, output, removeWatermark } = src;
    if (!url) throw new HttpError(400, 'url is required');

    const download = await prepareDownload({
      url,
      formatId: format || null,
      quality: quality || null,
      audio: audio === true || audio === 'true',
      output,
      removeWatermark: removeWatermark === true || removeWatermark === 'true',
    });

    if (res.destroyed) {
      download.cleanup();
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.download(download.path, download.filename, (err) => {
      download.cleanup();
      if (!err) return;
      if (!res.headersSent) next(err);
      else res.destroy(err);
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/video/download/prepare
 *
 * Prepares the media while the client shows progress, then returns a short-lived
 * one-time URL. The final GET still uses res.download, so large files are not
 * buffered in browser memory.
 */
export async function prepareDownloadRequest(req, res, next) {
  try {
    const { url, format, quality, audio, output, removeWatermark } = req.body || {};
    if (!url) throw new HttpError(400, 'url is required');

    const download = await prepareDownload({
      url,
      formatId: format || null,
      quality: quality || null,
      audio: audio === true || audio === 'true',
      output,
      removeWatermark: removeWatermark === true || removeWatermark === 'true',
    });
    const token = rememberPreparedDownload(download);
    res.json({ downloadUrl: `/video/download/file/${token}` });
  } catch (err) {
    next(err);
  }
}

/** GET /api/video/download/file/:token — consumes a prepared download once. */
export function downloadPreparedFile(req, res, next) {
  const entry = preparedDownloads.get(req.params.token);
  if (!entry) {
    next(new HttpError(404, 'This download has expired or was already used. Please prepare it again.'));
    return;
  }

  preparedDownloads.delete(req.params.token);
  clearTimeout(entry.timer);
  const { download } = entry;

  if (res.destroyed) {
    download.cleanup();
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.download(download.path, download.filename, (err) => {
    download.cleanup();
    if (!err) return;
    if (!res.headersSent) next(err);
    else res.destroy(err);
  });
}
