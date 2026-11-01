import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import express from 'express';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import router from '../src/routes/videoRoutes.js';
import { configureStylize, shutdownStylize } from '../src/services/stylizeService.js';
import { probeVideo, readFrames, toTensorData } from '../src/services/animationPipeline.js';
import { verifyAnimationModel } from '../src/services/animationModel.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const exec = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('decoder reconstructs frames across arbitrary pipe chunks and rejects truncation', async () => {
  const frames = [];
  for await (const frame of readFrames(Readable.from([Buffer.from([1]), Buffer.from([2, 3, 4, 5, 6])]), 3)) frames.push([...frame]);
  assert.deepEqual(frames, [[1, 2, 3], [4, 5, 6]]);
  await assert.rejects(async () => { for await (const _ of readFrames(Readable.from([Buffer.alloc(2)]), 3)) { /* drain */ } }, /incomplete/);
  const values = toTensorData(Buffer.alloc(512 * 512 * 3, 255));
  assert.equal(values[0], 1);
  assert.equal(values[512 * 512], 1);
});

test('real neural upload → job → audio/video MP4 → preview ranges; validation and cancellation', { timeout: 180_000 }, async (t) => {
  await verifyAnimationModel();
  const directory = await mkdtemp(join(tmpdir(), 'vidgrab-animation-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'phone.mp4');
  await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=240x160:rate=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input]);
  const rotated = join(directory, 'phone.mov');
  await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', input, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', rotated]);
  const info = await probeVideo(rotated);
  assert.equal(info.width, 160); assert.equal(info.height, 240); assert.equal(info.hasAudio, true);
  await assert.rejects(probeVideo(rotated, { maxDuration: 0.1 }), /seconds or less/);
  const badFile = join(directory, 'broken.mp4');
  await writeFile(badFile, 'not a video');
  await assert.rejects(probeVideo(badFile));

  configureStylize({ ffmpegPath: ffmpeg, ffmpegAvailable: true });
  t.after(shutdownStylize);
  const app = express(); app.use(express.json());
  app.get('/source.mp4', (_req, res) => res.sendFile(input));
  app.use('/api/video', router); app.use(errorHandler);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); instance.on('error', reject);
  });
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}/api/video/stylize`;
  const submit = async (style, bytes = null, filename = 'phone.mov') => {
    const form = new FormData();
    form.append('video', new Blob([bytes || await readFile(rotated)]), filename);
    form.append('style', style); form.append('strength', '1');
    return fetch(base, { method: 'POST', body: form });
  };
  const badStyle = await submit('unknown'); assert.equal(badStyle.status, 400);
  const badType = await submit('anime', Buffer.from('hello'), 'file.txt'); assert.equal(badType.status, 400);
  const accepted = await submit('anime'); assert.equal(accepted.status, 202);
  let job = await accepted.json();
  const cancelResponse = await submit('anime'); const toCancel = await cancelResponse.json();
  const cancelled = await fetch(`${base}/${toCancel.id}`, { method: 'DELETE' });
  assert.equal((await cancelled.json()).status, 'cancelled');
  const analysisForm = new FormData();
  analysisForm.append('video', new Blob([await readFile(rotated)]), 'phone.mov');
  const analysisResponse = await fetch(`${base}/analyze`, { method: 'POST', body: analysisForm });
  assert.equal(analysisResponse.status, 200);
  const analysis = await analysisResponse.json();
  assert.equal(analysis.suggestions.length, 4);
  const renderAnalysis = (mode) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ analysisId: analysis.id, style: 'anime', resolution: '720', characterId: analysis.suggestions[0].id, mode }) });
  assert.equal((await renderAnalysis('replace')).status, 503, 'never silently substitute a style for replacement');
  const hdAccepted = await renderAnalysis('retain');
  assert.equal(hdAccepted.status, 202);
  const hdJob = await hdAccepted.json();
  assert.equal(hdJob.resolution, '720');
  assert.equal((await renderAnalysis('retain')).status, 404, 'analysis token is consumed once');
  await fetch(`${base}/${hdJob.id}`, { method: 'DELETE' });
  const notReady = await fetch(`${base}/${job.id}/preview`); assert.equal(notReady.status, 409);
  const deadline = Date.now() + 120_000;
  while (['queued', 'processing'].includes(job.status) && Date.now() < deadline) {
    await sleep(250);
    job = await (await fetch(`${base}/${job.id}`)).json();
  }
  assert.equal(job.status, 'completed', job.message);
  assert.equal(job.progress, 100);
  assert.equal(job.metadata.frames, 4);
  const response = await fetch(`${base}/${job.id}/download`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /attachment/);
  const output = join(directory, 'animated.mp4');
  await writeFile(output, Buffer.from(await response.arrayBuffer()));
  const { stdout } = await exec(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output]);
  const media = JSON.parse(stdout);
  const video = media.streams.find((s) => s.codec_type === 'video');
  const audio = media.streams.find((s) => s.codec_type === 'audio');
  assert.equal(video.codec_name, 'h264'); assert.equal(video.width, 160); assert.equal(video.height, 240);
  assert.equal(audio.codec_name, 'aac');
  assert.ok(Math.abs(Number(video.duration) - Number(audio.duration)) < 0.15, 'audio stays in sync');
  assert.equal(video.nb_frames, '4');
  // Verify the neural engine changed decoded pixels (not merely the container).
  const rawArgs = ['-v', 'error', '-i', '', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
  rawArgs[3] = rotated; const original = (await exec(ffmpeg, rawArgs, { encoding: 'buffer' })).stdout;
  rawArgs[3] = output; const converted = (await exec(ffmpeg, rawArgs, { encoding: 'buffer' })).stdout;
  assert.equal(original.length, converted.length);
  let difference = 0;
  for (let i = 0; i < original.length; i++) difference += Math.abs(original[i] - converted[i]);
  assert.ok(difference / original.length > 5, 'neural redraw changes the actual frames');
  for (const [range, status, size] of [['bytes=0-99', 206, 100], ['bytes=-80', 206, 80], ['bytes=999999999-', 416, null]]) {
    const partial = await fetch(`${base}/${job.id}/preview`, { headers: { Range: range } });
    assert.equal(partial.status, status);
    if (size) assert.equal((await partial.arrayBuffer()).byteLength, size);
  }
  // Exercise the old styles too, with a silent WebM source.
  const silent = join(directory, 'silent.webm');
  await exec(ffmpeg, ['-v', 'error', '-i', input, '-an', '-c:v', 'libvpx-vp9', silent]);
  const legacyResponse = await submit('sketch', await readFile(silent), 'silent.webm');
  let legacy = await legacyResponse.json();
  while (['queued', 'processing'].includes(legacy.status) && Date.now() < deadline) {
    await sleep(250); legacy = await (await fetch(`${base}/${legacy.id}`)).json();
  }
  assert.equal(legacy.status, 'completed', legacy.message);
  assert.equal(legacy.metadata.hasAudio, false);
  // Real yt-dlp generic extraction from a local video server, then conversion.
  const fromUrl = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ style: 'sepia', url: `http://127.0.0.1:${server.address().port}/source.mp4` }) });
  assert.equal(fromUrl.status, 202);
  let urlJob = await fromUrl.json();
  while (['queued', 'processing'].includes(urlJob.status) && Date.now() < deadline) {
    await sleep(250); urlJob = await (await fetch(`${base}/${urlJob.id}`)).json();
  }
  assert.equal(urlJob.status, 'completed', urlJob.message);
  // Cancel an already running neural conversion (and its decoder/encoder).
  const runningResponse = await submit('anime');
  let running = await runningResponse.json();
  while (running.status === 'queued' && Date.now() < deadline) {
    await sleep(100); running = await (await fetch(`${base}/${running.id}`)).json();
  }
  assert.equal(running.status, 'processing');
  const stopped = await fetch(`${base}/${running.id}`, { method: 'DELETE' });
  assert.equal((await stopped.json()).status, 'cancelled');
});
