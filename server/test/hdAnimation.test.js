import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import { animateHdVideo, frameTimeline, hdDimensions } from '../src/services/hdAnimation.js';
import { analyzeUpload, getAnalyzedInput, discardAnalysis } from '../src/services/videoAnalysis.js';

const exec = promisify(execFile);

test('HD sizes preserve portrait and landscape framing', () => {
  assert.deepEqual(hdDimensions(1920, 1080, '720'), { width: 1280, height: 720 });
  assert.deepEqual(hdDimensions(1080, 1920, '1080'), { width: 1080, height: 1920 });
  assert.deepEqual(hdDimensions(512, 512, '720'), { width: 720, height: 720 });
});

test('real tiled HD rendering preserves irregular frame timestamps and original AAC packets', { timeout: 180000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'vidgrab-hd-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'vfr.mp4');
  await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=3:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-vf', "settb=1/1000,setpts='if(eq(N,0),0,if(eq(N,1),200,700))'",
    '-vsync', 'vfr', '-enc_time_base', '1/1000', '-c:v', 'libx264', '-bf', '0', '-c:a', 'aac', input]);
  const before = await frameTimeline(input);
  assert.equal(before.length, 3);
  assert.equal(before[1].pts, 200000);
  const upload = join(directory, 'upload.mp4'); await copyFile(input, upload);
  const analysis = await analyzeUpload(upload, ffmpeg);
  assert.equal(analysis.suggestions.length, 4);
  assert.ok(analysis.suggestions.every((p) => p.reason && p.id));
  assert.ok(getAnalyzedInput(analysis.id));
  discardAnalysis(analysis.id);
  assert.throws(() => getAnalyzedInput(analysis.id), /expired/);
  const output = join(directory, 'hd.mp4');
  const result = await animateHdVideo({ inputPath: input, outputPath: output, directory, ffmpegPath: ffmpeg,
    resolution: '720', characterId: 'protagonist' });
  assert.equal(result.width, 1280); assert.equal(result.height, 720);
  assert.equal(result.frames, before.length);
  const after = await frameTimeline(output);
  assert.deepEqual(after.map((f) => f.pts), before.map((f) => f.pts));
  assert.ok(result.synchronization.maxFrameDriftMs <= 1);
  const packets = async (path) => JSON.parse((await exec(ffprobe.path,
    ['-v', 'error', '-select_streams', 'a:0', '-show_packets', '-show_data_hash', 'sha256',
      '-show_entries', 'packet=pts_time,data_hash', '-of', 'json', path])).stdout).packets;
  const oldAudio = await packets(input), newAudio = await packets(output);
  assert.deepEqual(newAudio, oldAudio, 'AAC packet contents and timestamps must be unchanged');
});
