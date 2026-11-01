import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { once } from 'node:events';
import ffprobe from 'ffprobe-static';
import * as ort from 'onnxruntime-node';
import { launch, readFrames, probeVideo, toTensorData } from './animationPipeline.js';
import { verifyAnimationModel } from './animationModel.js';
import { CHARACTER_PRESETS } from './characterPresets.js';

const SIDE = 512, PIXELS = SIDE * SIDE;
export const MAX_HD_FRAMES = 600;

export function hdDimensions(width, height, resolution) {
  const landscape = width >= height;
  const long = resolution === '1080' ? 1920 : 1280;
  const short = resolution === '1080' ? 1080 : 720;
  const scale = Math.min((landscape ? long : short) / width, (landscape ? short : long) / height);
  return { width: Math.max(4, Math.floor(width * scale / 4) * 4), height: Math.max(4, Math.floor(height * scale / 4) * 4) };
}

export async function frameTimeline(path, signal, videoIndex = 'v:0') {
  let output = '';
  const task = launch(ffprobe.path, ['-v', 'error', '-select_streams', String(videoIndex), '-show_frames',
    '-show_entries', 'frame=best_effort_timestamp_time,pkt_duration_time', '-of', 'json', path],
  { signal, onStdout: (chunk) => { output += chunk; } });
  await task.done;
  const frames = JSON.parse(output).frames;
  if (!frames.length || frames.length > MAX_HD_FRAMES) throw new Error(`HD supports clips up to ${MAX_HD_FRAMES} frames. Trim this video to a shorter clip first.`);
  const timeline = frames.map((frame) => ({ pts: Math.round(Number(frame.best_effort_timestamp_time) * 1e6),
    duration: Math.round(Number(frame.pkt_duration_time) * 1e6) }));
  for (let i = 0; i < timeline.length; i++) {
    if (!Number.isFinite(timeline[i].pts) || (i && timeline[i].pts <= timeline[i - 1].pts)) {
      throw new Error('The source has missing or non-increasing frame timestamps. Remux it before HD conversion.');
    }
    if (i < timeline.length - 1) timeline[i].duration = timeline[i + 1].pts - timeline[i].pts;
  }
  return timeline;
}

export function timestampFilter(timeline, origin = 0) {
  // No B-frames in our encoder: packet index == decoded source frame index.
  // A flat sum avoids nested-expression depth limits. 600 frames stays below
  // the process argument limit and preserves each packet's original timing.
  const pts = timeline.map((frame, i) => `eq(N,${i})*${frame.pts - origin}`).join('+');
  const duration = timeline.map((frame, i) => `eq(N,${i})*${frame.duration}`).join('+');
  return `setts=ts='${pts}':duration='${duration}':time_base=1/1000000`;
}

function starts(length) {
  if (length <= SIDE) return [0];
  const result = [];
  for (let x = 0; x < length - SIDE; x += 384) result.push(x);
  result.push(length - SIDE);
  return result;
}

async function infer(session, rgb) {
  const input = new ort.Tensor('float32', toTensorData(rgb), [1, 3, SIDE, SIDE]);
  let outputs;
  try {
    outputs = await session.run({ [session.inputNames[0]]: input });
    const values = outputs[session.outputNames[0]].data;
    const rgbOutput = Buffer.allocUnsafe(PIXELS * 3);
    for (let p = 0; p < PIXELS; p++) for (let c = 0; c < 3; c++) {
      rgbOutput[p * 3 + c] = Math.round(Math.max(0, Math.min(255, (values[c * PIXELS + p] + 1) * 127.5)));
    }
    return rgbOutput;
  } finally {
    input.dispose();
    if (outputs) for (const tensor of Object.values(outputs)) tensor.dispose();
  }
}

export async function renderHdFrame(session, frame, width, height, strength, signal) {
  const sum = new Float32Array(width * height * 3);
  const weights = new Float32Array(width * height);
  // Whole-frame context anchors the appearance of subjects crossing tiles.
  const fit = Math.min(SIDE / width, SIDE / height);
  const fitW = Math.max(1, Math.floor(width * fit)), fitH = Math.max(1, Math.floor(height * fit));
  const padX = Math.floor((SIDE - fitW) / 2), padY = Math.floor((SIDE - fitH) / 2);
  const context = Buffer.alloc(PIXELS * 3);
  for (let y = 0; y < fitH; y++) for (let x = 0; x < fitW; x++) {
    const source = (Math.min(height - 1, Math.floor(y / fit)) * width + Math.min(width - 1, Math.floor(x / fit))) * 3;
    frame.copy(context, ((y + padY) * SIDE + x + padX) * 3, source, source + 3);
  }
  signal?.throwIfAborted();
  const global = await infer(session, context);
  for (const top of starts(height)) for (const left of starts(width)) {
    signal?.throwIfAborted();
    const patch = Buffer.allocUnsafe(PIXELS * 3);
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
      const source = (Math.min(height - 1, top + y) * width + Math.min(width - 1, left + x)) * 3;
      frame.copy(patch, (y * SIDE + x) * 3, source, source + 3);
    }
    const rendered = await infer(session, patch);
    for (let y = 0; y < Math.min(SIDE, height - top); y++) for (let x = 0; x < Math.min(SIDE, width - left); x++) {
      const weight = Math.min(1, (x + 1) / 64, (SIDE - x) / 64) * Math.min(1, (y + 1) / 64, (SIDE - y) / 64);
      const p = (top + y) * width + left + x;
      weights[p] += weight;
      for (let c = 0; c < 3; c++) sum[p * 3 + c] += rendered[(y * SIDE + x) * 3 + c] * weight;
    }
  }
  const result = Buffer.allocUnsafe(frame.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const ctx = ((Math.min(fitH - 1, Math.floor(y * fit)) + padY) * SIDE + Math.min(fitW - 1, Math.floor(x * fit)) + padX) * 3;
    for (let c = 0; c < 3; c++) {
      const neural = sum[p * 3 + c] / weights[p] * 0.7 + global[ctx + c] * 0.3;
      result[p * 3 + c] = Math.round(neural * strength + frame[p * 3 + c] * (1 - strength));
    }
  }
  return result;
}

export async function animateHdVideo({ inputPath, outputPath, directory, ffmpegPath, resolution = '720', characterId = 'protagonist',
  signal, onProgress = () => {} }) {
  const preset = CHARACTER_PRESETS[characterId];
  if (!preset) throw new Error('Unknown character-style preset.');
  const metadata = await probeVideo(inputPath, { signal });
  const timeline = await frameTimeline(inputPath, signal, metadata.videoIndex);
  const last = timeline.at(-1);
  if (!Number.isFinite(last.duration) || last.duration <= 0) last.duration = Math.max(1, Math.round(metadata.duration * 1e6) - (last.pts - timeline[0].pts));
  const origin = Math.min(timeline[0].pts, metadata.hasAudio ? Math.round(metadata.audioStart * 1e6) : timeline[0].pts);
  const { width, height } = hdDimensions(metadata.sourceWidth, metadata.sourceHeight, resolution);
  const intermediate = join(directory, 'hd-frames.mp4');
  const model = await ort.InferenceSession.create(await verifyAnimationModel(), {
    executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1, enableCpuMemArena: false,
  });
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) stop.abort();
  let decoder, encoder, muxer, failure;
  const fail = (error) => { failure ||= error; abort(); };
  try {
    const tone = metadata.hdr ? 'zscale=t=linear:npl=100,format=gbrpf32le,tonemap=tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv,' : '';
    decoder = launch(ffmpegPath, ['-v', 'error', '-nostdin', '-i', inputPath, '-map', `0:${metadata.videoIndex}`,
      '-an', '-sn', '-dn', '-vf', `${tone}scale=${width}:${height}:flags=lanczos,setsar=1`, '-filter_threads', '1',
      '-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { signal: stop.signal });
    encoder = launch(ffmpegPath, ['-v', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${width}x${height}`,
      '-framerate', String(metadata.sourceFps), '-i', 'pipe:0', '-an', '-vf', preset.filter,
      '-c:v', 'libx264', '-threads', '2', '-filter_threads', '1', '-preset', 'fast', '-crf', '17',
      '-bf', '0', '-pix_fmt', 'yuv420p', intermediate], { signal: stop.signal, onStdout: () => {} });
    decoder.done.catch(fail); encoder.done.catch(fail);
    let count = 0;
    for await (const frame of readFrames(decoder.child.stdout, width * height * 3)) {
      if (count >= timeline.length) throw new Error('Decoded frame count does not match the source timeline.');
      const rendered = await renderHdFrame(model, frame, width, height, preset.strength, stop.signal);
      if (!encoder.child.stdin.write(rendered)) await once(encoder.child.stdin, 'drain', { signal: stop.signal });
      count++;
      onProgress({ stage: 'animating-hd', progress: Math.round(count / timeline.length * 94) });
    }
    await decoder.done;
    if (count !== timeline.length) throw new Error('Some source frames could not be decoded; refusing to change the video pacing.');
    encoder.child.stdin.end();
    await encoder.done;
    onProgress({ stage: 'synchronizing', progress: 96 });
    muxer = launch(ffmpegPath, ['-v', 'error', '-y', '-copyts', '-i', intermediate,
      '-itsoffset', String(-origin / 1e6), '-i', inputPath, '-map', '0:v:0', '-map', '1:a:0?',
      '-c:v', 'copy', '-bsf:v', timestampFilter(timeline, origin), '-video_track_timescale', '1000000',
      '-c:a', metadata.audioCodec === 'aac' ? 'copy' : 'aac', '-b:a', '192k',
      '-map_metadata', '-1', '-avoid_negative_ts', 'disabled', '-movflags', '+faststart', outputPath],
    { signal: stop.signal, onStdout: () => {} });
    await muxer.done;
    const actual = await frameTimeline(outputPath, stop.signal);
    const maxDriftUs = actual.length === timeline.length ? Math.max(...actual.map((f, i) => Math.abs(f.pts - (timeline[i].pts - origin)))) : Infinity;
    if (maxDriftUs > 1000) throw new Error('Output timing verification failed; the result was not published.');
    return { ...metadata, width, height, fps: metadata.sourceFps, frames: count, resolution, characterId,
      synchronization: { framesVerified: count, maxFrameDriftMs: maxDriftUs / 1000, audio: metadata.hasAudio ? metadata.audioCodec === 'aac' ? 'original AAC copied' : 'AAC re-encoded' : 'no audio' },
      renderMethod: 'Overlapping neural tiles with whole-frame guidance' };
  } catch (error) { throw failure || error; }
  finally {
    stop.abort();
    await Promise.allSettled([decoder?.done, encoder?.done, muxer?.done]);
    signal?.removeEventListener('abort', abort);
    await model.release();
    await rm(intermediate, { force: true });
  }
}
