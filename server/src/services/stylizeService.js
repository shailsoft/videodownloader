import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../middleware/errorHandler.js';
import { MODEL_PATH } from './animationModel.js';
import { CHARACTER_PRESETS } from './characterPresets.js';

const ROOT = join(tmpdir(), 'vidgrab-animation-jobs');
mkdirSync(ROOT, { recursive: true });
const JOB_TTL_MS = 30 * 60_000;
const MAX_DURATION = 120;
const MAX_JOBS = 3;
const MAX_INPUT_SIZE = 250 * 1024 * 1024;
const WORKER = fileURLToPath(new URL('../workers/animationWorker.js', import.meta.url));
const jobs = new Map();
let active = null;
let stopping = false;
let ffmpegPath, ffmpegAvailable = false;

export function configureStylize(config) {
  ffmpegPath = config.ffmpegPath;
  ffmpegAvailable = config.ffmpegAvailable;
}

export function getStylizeRuntime() {
  if (!ffmpegAvailable) throw new HttpError(503, 'Video processing is unavailable.');
  return { ffmpegPath };
}

export const STYLES = {
  anime: { label: 'AI cartoon portrait', description: 'Neural redraw. Best for faces and portrait clips; preserves framing and audio.', engine: 'neural' },
  cartoon: { label: 'Comic filter', description: 'Color and edge enhancement, without an AI redraw.', filter: 'smartblur=lr=4:ls=-0.5,eq=saturation=1.9:contrast=1.35:gamma=1.05,unsharp=5:5:1.4:5:5:0.6' },
  sketch: { label: 'Pencil sketch filter', description: 'Monochrome contours.', filter: 'format=gray,edgedetect=mode=canny:low=0.06:high=0.18,negate,eq=contrast=1.3:brightness=0.05' },
  oilpainting: { label: 'Oil painting filter', description: 'Soft painted texture.', filter: 'avgblur=4,unsharp=7:7:2.5:5:5:0.5,eq=saturation=1.4:contrast=1.15' },
  sepia: { label: 'Sepia filter', description: 'Warm vintage colors.', filter: 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,eq=contrast=1.05' },
  retro: { label: 'Retro filter', description: 'Faded film colors.', filter: 'curves=preset=vintage,vignette=PI/5,eq=saturation=0.85' },
};

export function listStyles() {
  return Object.entries(STYLES).map(([id, s]) => ({ id, label: s.label, description: s.description,
    engine: s.engine || 'filter', available: ffmpegAvailable && (s.engine !== 'neural' || existsSync(MODEL_PATH)) }));
}

function describe(job) {
  return { id: job.id, style: job.style, status: job.status, stage: job.stage, progress: job.progress,
    resolution: job.resolution, characterId: job.characterId,
    message: job.message, metadata: job.metadata, size: job.size, expiresAt: job.expiresAt,
    previewUrl: job.status === 'completed' ? `/api/video/stylize/${job.id}/preview` : null,
    downloadUrl: job.status === 'completed' ? `/api/video/stylize/${job.id}/download` : null };
}

function cleanupInput(job) {
  for (const name of ['input', 'task.json']) rmSync(join(job.directory, name), { force: true });
}

function stopWorker(job) {
  if (!job.child) return;
  const kill = (signal) => {
    try {
      if (process.platform === 'win32') {
        // Windows has no Unix process groups; include FFmpeg/yt-dlp children.
        const killer = spawn('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.on('error', () => job.child?.kill());
      }
      else process.kill(-job.child.pid, signal);
    } catch { /* worker already stopped */ }
  };
  kill('SIGTERM');
  job.killTimer = setTimeout(() => kill('SIGKILL'), 3000);
  job.killTimer.unref();
}

function runNext() {
  if (active || stopping) return;
  const job = [...jobs.values()].find((item) => item.status === 'queued');
  if (!job) return;
  active = job.id;
  job.status = 'processing';
  job.stage = 'preparing';
  const child = spawn(process.execPath, [WORKER, join(job.directory, 'task.json')], {
    detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  job.child = child;
  let pending = '', stderr = '';
  child.stdout.on('data', (chunk) => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (job.status === 'cancelled') continue;
      try {
        const update = JSON.parse(line);
        if (update.type === 'progress') {
          job.progress = update.progress ?? job.progress;
          job.stage = update.stage || 'animating';
        } else if (update.type === 'result') job.metadata = update.metadata;
        else if (update.type === 'error') job.message = update.message;
      } catch { /* downloader diagnostics are not progress messages */ }
    }
  });
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  child.on('error', (error) => { job.message = error.message; });
  const timeout = setTimeout(() => {
    job.message = 'Conversion exceeded the processing time limit. Try a shorter clip.';
    stopWorker(job);
  }, (job.resolution === 'sd' ? 30 : 180) * 60_000);
  timeout.unref();
  child.on('close', (code) => {
    clearTimeout(timeout);
    clearTimeout(job.killTimer);
    job.child = null;
    if (job.status !== 'cancelled') {
      if (code === 0 && existsSync(job.outputPath)) {
        job.status = 'completed'; job.stage = 'completed'; job.progress = 100;
        job.size = statSync(job.outputPath).size;
      } else {
        job.status = 'failed'; job.stage = 'failed';
        job.message ||= stderr.trim().slice(-700) || 'Video conversion failed.';
      }
    }
    job.expiresAt = Date.now() + JOB_TTL_MS;
    cleanupInput(job);
    if (job.status !== 'completed') rmSync(job.outputPath, { force: true });
    rmSync(join(job.directory, 'source'), { force: true, recursive: true });
    active = null;
    runNext();
  });
}

export function enqueueStylize({ inputPath, url, style, strength = 1, resolution = 'sd', characterId = 'protagonist', mode = 'retain' }) {
  if (stopping) throw new HttpError(503, 'The server is restarting. Try again shortly.');
  if (!Object.hasOwn(STYLES, style)) throw new HttpError(400, 'Choose a valid animation style.');
  if (!ffmpegAvailable) throw new HttpError(503, 'Video processing is unavailable.');
  if (STYLES[style].engine === 'neural' && !existsSync(MODEL_PATH)) {
    throw new HttpError(503, 'AI animation is not installed. Run npm run prepare:animation in server/.');
  }
  if (!Number.isFinite(strength) || strength < 0.3 || strength > 1) throw new HttpError(400, 'Strength must be between 0.3 and 1.');
  if (!['sd', '720', '1080'].includes(resolution)) throw new HttpError(400, 'Choose SD, 720p, or 1080p.');
  if (mode !== 'retain') throw new HttpError(503, 'Character replacement requires a character-conditioned video model; this server currently supports retaining the original subject.');
  if (resolution !== 'sd' && (style !== 'anime' || !Object.hasOwn(CHARACTER_PRESETS, characterId))) throw new HttpError(400, 'Choose a valid anime character-style preset.');
  if ([...jobs.values()].filter((j) => ['queued', 'processing'].includes(j.status)).length >= MAX_JOBS) {
    throw new HttpError(429, 'The animation queue is full. Please try again when a conversion finishes.');
  }
  const id = randomUUID();
  const directory = mkdtempSync(join(ROOT, `${id}-`));
  const outputPath = join(directory, 'animated.mp4');
  try {
    if (inputPath) renameSync(inputPath, join(directory, 'input'));
    writeFileSync(join(directory, 'task.json'), JSON.stringify({
      inputPath: inputPath ? join(directory, 'input') : null, url, directory, outputPath, ffmpegPath,
      style, filter: STYLES[style].filter, strength, maxDuration: MAX_DURATION, maxBytes: MAX_INPUT_SIZE,
      resolution, characterId,
    }));
    const job = { id, style, directory, outputPath, resolution, characterId, status: 'queued', stage: 'queued', progress: 0 };
    jobs.set(id, job);
    setImmediate(runNext);
    return describe(job);
  } catch (error) {
    rmSync(directory, { force: true, recursive: true });
    throw error;
  }
}

function requireJob(id) {
  const job = jobs.get(id);
  if (!job || (job.expiresAt && job.expiresAt <= Date.now())) throw new HttpError(404, 'Conversion not found or expired. Submit the clip again.');
  return job;
}

export function getJob(id) { return describe(requireJob(id)); }

export function cancelJob(id) {
  const job = requireJob(id);
  if (['queued', 'processing'].includes(job.status)) {
    job.status = 'cancelled'; job.stage = 'cancelled'; job.expiresAt = Date.now() + JOB_TTL_MS;
    if (job.child) stopWorker(job);
    else cleanupInput(job);
  }
  return describe(job);
}

export async function shutdownStylize() {
  stopping = true;
  const pending = [];
  for (const job of jobs.values()) {
    if (job.child) {
      job.status = 'cancelled';
      pending.push(new Promise((resolve) => job.child.once('close', resolve)));
      stopWorker(job);
    }
  }
  await Promise.all(pending);
  for (const job of jobs.values()) rmSync(job.directory, { recursive: true, force: true });
  jobs.clear();
}

export function streamJobFile(id, req, res, { asAttachment = false } = {}) {
  const job = requireJob(id);
  if (job.status !== 'completed') throw new HttpError(409, 'This conversion is not ready to download.');
  if (!existsSync(job.outputPath)) throw new HttpError(404, 'Output file no longer exists.');
  res.setHeader('Cache-Control', 'no-store');
  const done = (error) => {
    if (!error) return;
    if (res.headersSent) res.destroy(error);
    else res.status(error.status || 500).end();
  };
  // Express/send implements Range requests, HEAD and stream error handling.
  if (asAttachment) res.download(job.outputPath, `animated-${job.style}-${id.slice(0, 8)}.mp4`, done);
  else res.sendFile(job.outputPath, done);
}

setInterval(() => {
  for (const [id, job] of jobs) {
    if (!job.child && job.expiresAt && job.expiresAt <= Date.now()) {
      rmSync(job.directory, { recursive: true, force: true });
      jobs.delete(id);
    }
  }
}, 60_000).unref();

export const STYLIZE_LIMITS = { MAX_INPUT_SIZE, MAX_DURATION, MAX_JOBS };
