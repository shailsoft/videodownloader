import { spawn } from 'node:child_process';
import { once } from 'node:events';
import ffprobe from 'ffprobe-static';
import * as ort from 'onnxruntime-node';
import { verifyAnimationModel } from './animationModel.js';

// Fixed input size of the pinned Face Portrait v2 ONNX export.
const SIDE = 512;
const PIXELS = SIDE * SIDE;
const FRAME_BYTES = PIXELS * 3;

export function launch(command, args, { signal, onStdout } = {}) {
  const child = spawn(command, args, { windowsHide: true, signal });
  let stderr = '';
  child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-8000); });
  // Prevent an early encoder exit from turning EPIPE into an uncaught error.
  child.stdin.on('error', () => {});
  if (onStdout) child.stdout.on('data', onStdout);
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr.trim() || `Video process exited ${code}`)));
  });
  // The decoder and encoder can fail while inference is in progress.
  done.catch(() => {});
  return { child, done };
}

export async function probeVideo(path, { signal, maxDuration = 120 } = {}) {
  let output = '';
  const process = launch(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], {
    signal, onStdout: (data) => { output += data; },
  });
  await process.done;
  const info = JSON.parse(output);
  const video = info.streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video || !video.width || !video.height) throw new Error('The file does not contain a decodable video track.');
  const duration = Number(video.duration || info.format.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('The video duration could not be read. Live streams are not supported.');
  if (duration > maxDuration + 0.05) throw new Error(`Use a clip of ${maxDuration} seconds or less. This video is ${Math.ceil(duration)} seconds.`);
  const rate = String(video.avg_frame_rate || video.r_frame_rate || '24/1').split('/').map(Number);
  const fps = Math.min(30, Math.max(1, rate[0] / (rate[1] || 1) || 24));
  const rotation = Number(video.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0);
  const sar = String(video.sample_aspect_ratio || '1:1').split(':').map(Number);
  let width = video.width * (sar[0] / sar[1] || 1);
  let height = video.height;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  const scale = Math.min(1, SIDE / Math.max(width, height));
  const outputWidth = Math.max(4, Math.floor(width * scale / 4) * 4);
  const outputHeight = Math.max(4, Math.floor(height * scale / 4) * 4);
  return { duration, fps, width: outputWidth, height: outputHeight, videoIndex: video.index,
    sourceWidth: width, sourceHeight: height, sourceFps: rate[0] / (rate[1] || 1) || 24,
    audioCodec: info.streams.find((stream) => stream.codec_type === 'audio')?.codec_name,
    audioStart: Number(info.streams.find((stream) => stream.codec_type === 'audio')?.start_time || 0),
    hdr: ['smpte2084', 'arib-std-b67'].includes(video.color_transfer),
    hasAudio: info.streams.some((stream) => stream.codec_type === 'audio') };
}

export async function* readFrames(stream, frameSize = FRAME_BYTES) {
  let frame = Buffer.allocUnsafe(frameSize);
  let offset = 0;
  for await (const chunk of stream) {
    let cursor = 0;
    while (cursor < chunk.length) {
      const count = Math.min(frameSize - offset, chunk.length - cursor);
      chunk.copy(frame, offset, cursor, cursor + count);
      offset += count;
      cursor += count;
      if (offset === frameSize) {
        yield frame;
        frame = Buffer.allocUnsafe(frameSize);
        offset = 0;
      }
    }
  }
  if (offset) throw new Error('The decoder returned an incomplete video frame.');
}

export function toTensorData(frame) {
  const values = new Float32Array(FRAME_BYTES);
  for (let p = 0; p < PIXELS; p++) {
    for (let c = 0; c < 3; c++) values[c * PIXELS + p] = frame[p * 3 + c] / 127.5 - 1;
  }
  return values;
}

function renderFrame(data, original, strength, previous, previousOriginal) {
  const output = Buffer.allocUnsafe(FRAME_BYTES);
  for (let p = 0; p < PIXELS; p++) {
    const i = p * 3;
    // Blend only nearly unchanged pixels. Moving pixels and cuts use the
    // current frame, avoiding the trails caused by a global temporal blend.
    const stable = previous && Math.abs(original[i] - previousOriginal[i]) +
      Math.abs(original[i + 1] - previousOriginal[i + 1]) + Math.abs(original[i + 2] - previousOriginal[i + 2]) < 18;
    for (let c = 0; c < 3; c++) {
      const neural = Math.max(0, Math.min(255, (data[c * PIXELS + p] + 1) * 127.5));
      const value = neural * strength + original[i + c] * (1 - strength);
      output[i + c] = Math.round(stable ? value * 0.85 + previous[i + c] * 0.15 : value);
    }
  }
  return output;
}

export async function animateVideo({ inputPath, outputPath, ffmpegPath, strength = 1,
  onProgress = () => {}, signal, maxDuration = 120 }) {
  const metadata = await probeVideo(inputPath, { signal, maxDuration });
  const modelPath = await verifyAnimationModel();
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1,
    graphOptimizationLevel: 'all', enableCpuMemArena: false,
  });
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) stop.abort();
  const { width, height, fps } = metadata;
  const left = Math.floor((SIDE - width) / 2);
  const top = Math.floor((SIDE - height) / 2);
  const toneMap = metadata.hdr ? 'zscale=t=linear:npl=100,format=gbrpf32le,tonemap=tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv,' : '';
  let decoder, encoder, processError;
  try {
    decoder = launch(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-threads', '2', '-i', inputPath,
      '-map', `0:${metadata.videoIndex}`, '-an', '-sn', '-dn', '-t', String(maxDuration),
      '-vf', `${toneMap}setpts=PTS-STARTPTS,fps=${fps},scale=${width}:${height}:flags=lanczos,setsar=1,pad=${SIDE}:${SIDE}:${left}:${top}`,
      '-filter_threads', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { signal: stop.signal });
    encoder = launch(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', `${SIDE}x${SIDE}`, '-framerate', String(fps), '-i', 'pipe:0',
      '-i', inputPath, '-map', '0:v:0', '-map', '1:a:0?', '-sn', '-dn',
      '-vf', `crop=${width}:${height}:${left}:${top},setsar=1`, '-filter_threads', '1',
      '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-af', 'aresample=async=1:first_pts=0,apad',
      '-t', String(metadata.duration), '-shortest', '-map_metadata', '-1', '-movflags', '+faststart', outputPath],
    { signal: stop.signal, onStdout: () => {} });
    const fail = (error) => { processError ||= error; abort(); };
    decoder.done.catch(fail);
    encoder.done.catch(fail);
    let count = 0, previous = null, previousOriginal = null;
    for await (const frame of readFrames(decoder.child.stdout)) {
      if (stop.signal.aborted) throw new Error('Conversion stopped.');
      const tensor = new ort.Tensor('float32', toTensorData(frame), [1, 3, SIDE, SIDE]);
      const results = await session.run({ [session.inputNames[0]]: tensor });
      const output = results[session.outputNames[0]];
      const rendered = renderFrame(output.data, frame, strength, previous, previousOriginal);
      tensor.dispose();
      for (const value of Object.values(results)) value.dispose();
      if (!encoder.child.stdin.write(rendered)) await once(encoder.child.stdin, 'drain', { signal: stop.signal });
      previous = rendered;
      previousOriginal = frame;
      count++;
      onProgress({ progress: Math.min(95, Math.round(count / (metadata.duration * fps) * 95)), frames: count, ...metadata });
    }
    await decoder.done;
    if (!count) throw new Error('No frames could be decoded from this file.');
    encoder.child.stdin.end();
    onProgress({ progress: 97, stage: 'encoding' });
    await encoder.done;
    return { ...metadata, frames: count };
  } catch (error) {
    throw processError || error;
  } finally {
    stop.abort();
    await Promise.allSettled([decoder?.done, encoder?.done]);
    signal?.removeEventListener('abort', abort);
    await session.release();
  }
}
