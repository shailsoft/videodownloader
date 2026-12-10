import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractYoutubeVideoId,
  isYoutubeUrl,
  mapYoutubeFormats,
  selectProgressiveFormat,
} from '../src/services/youtubeService.js';
import { mapFormats } from '../src/services/ytdlpService.js';

test('extracts ids from normal, short, Shorts, embed, and live URLs', () => {
  const id = 'jNQXAC9IVRw';
  assert.equal(extractYoutubeVideoId(`https://www.youtube.com/watch?v=${id}&list=ignored`), id);
  assert.equal(extractYoutubeVideoId(`https://youtu.be/${id}?si=ignored`), id);
  assert.equal(extractYoutubeVideoId(`https://youtube.com/shorts/${id}`), id);
  assert.equal(extractYoutubeVideoId(`https://m.youtube.com/embed/${id}`), id);
  assert.equal(extractYoutubeVideoId(`https://www.youtube.com/live/${id}`), id);
});

test('does not accept lookalike hosts or non-video YouTube pages', () => {
  assert.equal(isYoutubeUrl('https://youtube.com.evil.example/watch?v=jNQXAC9IVRw'), false);
  assert.equal(isYoutubeUrl('https://www.youtube.com/@example'), false);
  assert.equal(isYoutubeUrl('not a url'), false);
});

test('maps only muxed formats and prefers MP4 at the same height', () => {
  const info = {
    streaming_data: {
      formats: [
        { itag: 43, height: 360, mime_type: 'video/webm; codecs="vp8, vorbis"', has_video: true, has_audio: true, bitrate: 900, content_length: 20, url: 'https://example.com/43' },
        { itag: 18, height: 360, mime_type: 'video/mp4; codecs="avc1, mp4a"', has_video: true, has_audio: true, bitrate: 500, content_length: 10, url: 'https://example.com/18' },
        { itag: 22, height: 720, mime_type: 'video/mp4; codecs="avc1, mp4a"', has_video: true, has_audio: true, bitrate: 1000, content_length: 30, url: 'https://example.com/22' },
        { itag: 999, height: 1080, mime_type: 'video/mp4', has_video: true, has_audio: false, bitrate: 2000 },
      ],
    },
  };

  assert.deepEqual(mapYoutubeFormats(info), [
    { id: '18', quality: '360p', ext: 'mp4', filesize: 10, hasAudio: true, hasVideo: true },
    { id: '22', quality: '720p', ext: 'mp4', filesize: 30, hasAudio: true, hasVideo: true },
  ]);
});

test('rejects a selected resolution when the fallback cannot deliver it', () => {
  const stream = { itag: 18, height: 360, has_video: true, has_audio: true, url: 'https://example.com/18' };
  const info = { streaming_data: { formats: [stream] } };
  assert.equal(selectProgressiveFormat(info, { formatId: '18', quality: '360p' }), stream);
  assert.equal(selectProgressiveFormat(info, { formatId: '43', quality: '360p' }), stream);
  assert.throws(() => selectProgressiveFormat(info, { formatId: '137', quality: '1080p' }), { status: 422 });
});

test('offers adaptive YouTube video only when it can be paired with playable audio', () => {
  const video = { itag: 136, height: 720, mime_type: 'video/mp4', has_video: true, url: 'https://example.com/136' };
  const audio = { itag: 140, mime_type: 'audio/mp4', has_audio: true, url: 'https://example.com/140' };
  const info = { streaming_data: { adaptive_formats: [video, audio] } };

  assert.deepEqual(mapYoutubeFormats(info), []);
  assert.deepEqual(mapYoutubeFormats(info, { allowAdaptive: true }), [
    { id: '136', quality: '720p', ext: 'mp4', filesize: 0, hasAudio: false, hasVideo: true },
  ]);
  assert.deepEqual(mapYoutubeFormats({ streaming_data: { adaptive_formats: [video, { ...audio, drm_families: ['drm'] }] } }, { allowAdaptive: true }), []);
  assert.deepEqual(mapYoutubeFormats({ streaming_data: { adaptive_formats: [video, { ...audio, url: undefined }] } }, { allowAdaptive: true }), []);
});

test('offers separate video streams when merging is available and prefers H.264 for the same resolution', () => {
  const formats = [
    { format_id: '18', height: 360, ext: 'mp4', vcodec: 'avc1.4d401e', acodec: 'mp4a.40.2' },
    { format_id: '248', height: 1080, ext: 'webm', vcodec: 'vp9', acodec: 'none', filesize: 300 },
    { format_id: '137', height: 1080, ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', filesize: 100 },
  ];
  assert.deepEqual(mapFormats(formats).map((item) => item.id), ['18']);
  assert.deepEqual(mapFormats(formats, true).map(({ id, ext }) => [id, ext]), [['18', 'mp4'], ['137', 'mp4']]);
});
