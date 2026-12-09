import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { suggestCharacters } from './characterPresets.js';
import { HttpError } from '../middleware/errorHandler.js';

const entries = new Map();
let analyzing = false;

export async function analyzeUpload(inputPath, ffmpegPath) {
  if (analyzing || entries.size >= 3) throw new HttpError(429, 'Video analysis is busy. Close an existing analysis or try again shortly.');
  analyzing = true;
  const directory = mkdtempSync(join(tmpdir(), 'vidgrab-analysis-'));
  const path = join(directory, 'input');
  try {
    const [{ launch, probeVideo }, { frameTimeline }] = await Promise.all([
      import('./animationPipeline.js'),
      import('./hdAnimation.js'),
    ]);
    renameSync(inputPath, path);
    const signal = AbortSignal.timeout(60_000);
    const metadata = await probeVideo(path, { signal });
    const timeline = await frameTimeline(path, signal, metadata.videoIndex);
    let brightness = 0, saturation = 0, visualChange = 0, previous;
    for (const fraction of [0.05, 0.3, 0.6, 0.9]) {
      const chunks = [];
      // Seek to a real frame, not beyond the final frame of a sparse/VFR clip.
      const target = timeline[0].pts + metadata.duration * fraction * 1e6;
      const sample = [...timeline].reverse().find((frame) => frame.pts <= target) || timeline[0];
      const process = launch(ffmpegPath, ['-v', 'error', '-nostdin', '-ss', String(Math.max(0, sample.pts - timeline[0].pts) / 1e6), '-i', path,
        '-map', `0:${metadata.videoIndex}`, '-frames:v', '1', '-vf', 'scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
      { signal, onStdout: (chunk) => chunks.push(chunk) });
      await process.done;
      const frame = Buffer.concat(chunks);
      if (frame.length !== 64 * 64 * 3) throw new Error('Could not read a sample frame from this video.');
      for (let i = 0; i < frame.length; i += 3) {
        const [r, g, b] = frame.subarray(i, i + 3);
        brightness += (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
        saturation += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
        if (previous) visualChange += (Math.abs(r - previous[i]) + Math.abs(g - previous[i + 1]) + Math.abs(b - previous[i + 2])) / (3 * 255);
      }
      previous = frame;
    }
    const metrics = { brightness: brightness / (4 * 4096), saturation: saturation / (4 * 4096), visualChange: visualChange / (3 * 4096) };
    const id = randomUUID();
    const expiresAt = Date.now() + 10 * 60_000;
    entries.set(id, { path, directory, expiresAt });
    return { id, expiresAt, metadata, metrics, suggestions: suggestCharacters(metrics),
      method: 'Color and brightness measurements from four sampled frames. Suggestions are style presets, not face identification or character replacement.' };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  } finally { analyzing = false; }
}

export function getAnalyzedInput(id) {
  const entry = entries.get(id);
  if (!entry || entry.expiresAt <= Date.now() || !existsSync(entry.path)) throw new HttpError(404, 'Analysis expired. Upload the video again.');
  return entry.path;
}

export function discardAnalysis(id) {
  const entry = entries.get(id);
  if (entry) rmSync(entry.directory, { recursive: true, force: true });
  entries.delete(id);
}

setInterval(() => {
  for (const [id, entry] of entries) if (entry.expiresAt <= Date.now()) discardAnalysis(id);
}, 60_000).unref();
