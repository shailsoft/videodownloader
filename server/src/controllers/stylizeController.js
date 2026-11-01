import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { enqueueStylize, getJob, cancelJob, listStyles, streamJobFile, STYLIZE_LIMITS, getStylizeRuntime } from '../services/stylizeService.js';
import { analyzeUpload, getAnalyzedInput, discardAnalysis } from '../services/videoAnalysis.js';
import { validateUrl } from '../services/ytdlpService.js';
import { HttpError } from '../middleware/errorHandler.js';

const UPLOAD_DIR = join(tmpdir(), 'vidgrab-uploads');
if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.3gp', '.mts', '.m2ts', '.mpeg', '.mpg']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = (file.originalname.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4').toLowerCase();
    cb(null, `${randomUUID()}${ext}`);
  },
});

export const uploadVideo = multer({
  storage,
  limits: { fileSize: STYLIZE_LIMITS.MAX_INPUT_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = (file.originalname.match(/\.[a-z0-9]+$/i)?.[0] || '').toLowerCase();
    if (ALLOWED_EXTS.has(ext)) cb(null, true);
    else cb(new HttpError(400, `Unsupported file type "${ext}". Allowed: ${[...ALLOWED_EXTS].join(', ')}`));
  },
}).single('video');

/** GET /api/video/stylize/styles — list available styles for the UI. */
export function getStyles(_req, res) {
  res.json({ styles: listStyles(), limits: STYLIZE_LIMITS });
}

/**
 * POST /api/video/stylize
 * Accepts EITHER:
 *   - multipart/form-data with `video` file + `style` field
 *   - application/json body { url, style }
 */
export async function createStylizeJob(req, res, next) {
  try {
    const style = typeof req.body?.style === 'string' ? req.body.style.trim() : '';
    if (!style) throw new HttpError(400, 'style is required');
    if (!req.file && !req.body?.url && !req.body?.analysisId) {
      throw new HttpError(400, 'Provide either a `video` file upload or a `url` field');
    }
    const analysisId = req.body?.analysisId;
    const inputPath = analysisId ? getAnalyzedInput(analysisId) : req.file?.path;
    const job = enqueueStylize({
      inputPath,
      url: inputPath ? null : validateUrl(req.body.url),
      style, strength: req.body?.strength === undefined ? 1 : Number(req.body.strength),
      resolution: req.body?.resolution || 'sd', characterId: req.body?.characterId || 'protagonist', mode: req.body?.mode || 'retain',
    });
    if (analysisId) discardAnalysis(analysisId);
    res.status(202).json(job);
  } catch (err) {
    next(err);
  } finally {
    // Accepted jobs take ownership by moving the upload into their directory.
    if (req.file?.path && existsSync(req.file.path)) {
      try { unlinkSync(req.file.path); } catch { /* ignore */ }
    }
  }
}

export async function analyzeVideoUpload(req, res, next) {
  try {
    if (!req.file) throw new HttpError(400, 'Upload a video to analyze.');
    const result = await analyzeUpload(req.file.path, getStylizeRuntime().ffmpegPath);
    res.json(result);
  } catch (error) { next(error); }
  finally {
    if (req.file?.path && existsSync(req.file.path)) unlinkSync(req.file.path);
  }
}

export function deleteVideoAnalysis(req, res) {
  discardAnalysis(req.params.id);
  res.status(204).end();
}

export function getStylizeJob(req, res, next) {
  try { res.setHeader('Cache-Control', 'no-store'); res.json(getJob(req.params.id)); }
  catch (error) { next(error); }
}

export function cancelStylizeJob(req, res, next) {
  try { res.json(cancelJob(req.params.id)); }
  catch (error) { next(error); }
}

/** GET /api/video/stylize/:id/preview — inline streaming with Range support. */
export function previewStylized(req, res, next) {
  try {
    streamJobFile(req.params.id, req, res, { asAttachment: false });
  } catch (err) { next(err); }
}

/** GET /api/video/stylize/:id/download — same file, attachment headers. */
export function downloadStylized(req, res, next) {
  try {
    streamJobFile(req.params.id, req, res, { asAttachment: true });
  } catch (err) { next(err); }
}
