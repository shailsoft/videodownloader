import { readFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { animateVideo, probeVideo } from '../services/animationPipeline.js';
import { animateHdVideo } from '../services/hdAnimation.js';

const task = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const abort = new AbortController();
process.on('SIGTERM', () => abort.abort());
const report = (data) => console.log(JSON.stringify(data));

async function runFilter(inputPath) {
  const metadata = await probeVideo(inputPath, { maxDuration: task.maxDuration, signal: abort.signal });
  await new Promise((resolve, reject) => {
    const child = spawn(task.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', inputPath,
      '-map', `0:${metadata.videoIndex}`, '-map', '0:a:0?', '-sn', '-dn',
      '-vf', `scale=${metadata.width}:${metadata.height}:flags=lanczos,setsar=1,${task.filter}`,
      '-r', String(metadata.fps), '-filter_threads', '1', '-threads', '2',
      '-c:v', 'libx264', '-crf', '18', '-preset', 'fast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-t', String(metadata.duration), '-movflags', '+faststart',
      '-progress', 'pipe:1', task.outputPath], { signal: abort.signal, windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.stdout.on('data', (chunk) => {
      const match = chunk.toString().match(/out_time_us=(\d+)/);
      if (match) report({ type: 'progress', stage: 'filtering', progress: Math.min(97, Math.round(Number(match[1]) / 1e6 / metadata.duration * 100)) });
    });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || 'Video filter failed.')));
  });
  return metadata;
}

try {
  let inputPath = task.inputPath;
  if (!inputPath) {
    report({ type: 'progress', stage: 'downloading', progress: 0 });
    const { initYtdlp, prepareDownload } = await import('../services/ytdlpService.js');
    await initYtdlp();
    const directory = join(task.directory, 'source');
    mkdirSync(directory);
    const source = await prepareDownload({ url: task.url, quality: '720', audio: false,
      maxBytes: task.maxBytes, maxDurationSeconds: task.maxDuration, directory });
    inputPath = join(task.directory, 'input');
    renameSync(source.path, inputPath);
    source.cleanup();
  }
  if (statSync(inputPath).size > task.maxBytes) throw new Error('The source exceeds the 250 MB size limit.');
  report({ type: 'progress', stage: 'preparing', progress: 0 });
  const metadata = task.resolution && task.resolution !== 'sd'
    ? await animateHdVideo({ ...task, inputPath, signal: abort.signal,
      onProgress: (data) => report({ type: 'progress', ...data }) })
    : task.style === 'anime'
    ? await animateVideo({ ...task, inputPath, signal: abort.signal,
      onProgress: (data) => report({ type: 'progress', ...data }) })
    : await runFilter(inputPath);
  report({ type: 'result', metadata });
} catch (error) {
  report({ type: 'error', message: abort.signal.aborted ? 'Conversion cancelled.' : error.message });
  process.exitCode = 1;
}
