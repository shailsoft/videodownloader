import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { HttpError } from "../middleware/errorHandler.js";
import { resolveYtdlp, resolveFfmpeg } from "./ytdlpBootstrap.js";
import { configureStylize } from "./stylizeService.js";
import {
  downloadYoutubeToDirectory,
  fetchYoutubeInfo,
  isYoutubeUrl,
} from "./youtubeService.js";

// These are populated by initYtdlp() before the server starts accepting requests.
let YTDLP = process.env.YTDLP_PATH || "yt-dlp";
let YTDLP_AVAILABLE = false;
let FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
let FFMPEG_AVAILABLE = false;
let COOKIE_FILE = null; // resolved once at startup
const executeFile = promisify(execFile);
const DEFAULT_RENDER_COOKIE_FILE = "/etc/secrets/cookies.txt";
const MAX_DURATION = Number(process.env.MAX_DURATION_SECONDS || 3600);

/** Called once at server startup — resolves binary paths (downloads yt-dlp if needed). */
export async function initYtdlp() {
  if (/^(1|true|yes)$/i.test((process.env.YTDLP_DISABLED || "").trim())) {
    console.warn("[bootstrap] yt-dlp disabled; pure Node.js YouTube mode is enabled");
  } else {
    try {
      YTDLP = await resolveYtdlp();
      YTDLP_AVAILABLE = true;
    } catch (err) {
      console.warn(`[bootstrap] yt-dlp unavailable: ${err.message}`);
      console.warn("[bootstrap] continuing with pure Node.js YouTube support");
      if (/^(1|true|yes)$/i.test((process.env.YTDLP_REQUIRED || "").trim())) throw err;
    }
  }
  const ff = await resolveFfmpeg();
  FFMPEG = ff.path;
  FFMPEG_AVAILABLE = ff.available;
  if (!FFMPEG_AVAILABLE) {
    if (process.env.FFMPEG_REQUIRED === "true") throw new Error("FFmpeg is required but unavailable on this server.");
    console.warn("[bootstrap] ffmpeg is unavailable; video-only fallback mode is enabled");
  }
  configureStylize({ ffmpegPath: FFMPEG, ffmpegAvailable: FFMPEG_AVAILABLE });

  // ── Cookie resolution (priority order) ──────────────────────────────────────
  //
  // 1. YTDLP_COOKIES_B64  — base64-encoded cookies.txt content.
  //    Best for Render / Railway / Fly.io — set as an env var in the dashboard.
  //    Decoded once at startup into a tmp file.
  //
  // 2. YTDLP_COOKIES_FILE — path to a Netscape cookies.txt already on disk.
  //    Good for Docker, Render Secret Files, or a traditional VPS. If unset,
  //    we also look for Render's conventional /etc/secrets/cookies.txt path.
  //
  // 3. YTDLP_COOKIES_FROM_BROWSER — "chrome" | "firefox" | "edge" | …
  //    Local dev only. Will fail on Render (no browser installed).

  const b64 = (process.env.YTDLP_COOKIES_B64 || "").trim();
  if (b64) {
    try {
      const decoded = Buffer.from(b64, "base64").toString("utf8");
      const tmp = join(tmpdir(), "ytdlp-cookies.txt");
      writeFileSync(tmp, decoded, "utf8");
      COOKIE_FILE = tmp;
      console.log("[ytdlp] cookies loaded from YTDLP_COOKIES_B64 ->", tmp);
    } catch (err) {
      console.error("[ytdlp] failed to decode YTDLP_COOKIES_B64:", err.message);
    }
    return;
  }

  const configuredFile = (process.env.YTDLP_COOKIES_FILE || "").trim();
  const file = configuredFile || (existsSync(DEFAULT_RENDER_COOKIE_FILE) ? DEFAULT_RENDER_COOKIE_FILE : "");
  if (file) {
    if (existsSync(file)) {
      COOKIE_FILE = file;
      console.log("[ytdlp] cookies loaded from YTDLP_COOKIES_FILE ->", file);
    } else {
      console.warn(
        `[ytdlp] YTDLP_COOKIES_FILE "${file}" not found — skipping cookies`,
      );
    }
    return;
  }

  const browser = (process.env.YTDLP_COOKIES_FROM_BROWSER || "").trim();
  if (browser) {
    console.log(
      `[ytdlp] will use --cookies-from-browser ${browser} (local dev only)`,
    );
  }
}

export function getDownloaderStatus() {
  return {
    youtube: YTDLP_AVAILABLE ? "yt-dlp" : "youtubei.js",
    ytdlpAvailable: YTDLP_AVAILABLE,
    ffmpegAvailable: FFMPEG_AVAILABLE,
  };
}

/**
 * Returns the yt-dlp cookie arguments to append to every spawn call.
 * Priority: base64/file (resolved at startup) -> browser (local dev).
 */
function cookieArgs() {
  if (COOKIE_FILE && existsSync(COOKIE_FILE)) {
    return ["--cookies", COOKIE_FILE];
  }
  const browser = (process.env.YTDLP_COOKIES_FROM_BROWSER || "").trim();
  if (browser) {
    return ["--cookies-from-browser", browser];
  }
  return [];
}

function baseYtdlpArgs() {
  return [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    "--no-progress",
    "--socket-timeout", "20",
    "--retries", "3",
    "--fragment-retries", "3",
    // yt-dlp only enables Deno by default. The app already ships with Node,
    // so explicitly use the current executable for YouTube's JS challenges.
    "--js-runtimes", `node:${process.execPath}`,
    ...cookieArgs(),
  ];
}

function hasCookiesConfigured() {
  return Boolean(cookieArgs().length);
}

function isCookieAuthError(stderr) {
  return /sign in to confirm|not a bot|--cookies|cookies-from-browser/i.test(stderr || "");
}

function ytDlpFailureMessage(code, stderr, fallbackLength = 500) {
  if (isCookieAuthError(stderr)) {
    if (hasCookiesConfigured()) {
      return "The provider rejected the configured cookies. Replace them with a fresh Netscape-format cookies file and restart the service.";
    }
    return "The provider rejected this server's anonymous request. Public videos normally need no configuration, but this video or hosting IP requires optional account cookies.";
  }
  return `yt-dlp exited ${code}: ${stderr.trim().slice(-fallbackLength) || "unknown error"}`;
}

/** Used by the stylize controller when given a URL — downloads to a temp file. */
export async function downloadToFile(url, outputPath) {
  url = validateUrl(url);
  if (isYoutubeUrl(url)) {
    try {
      const download = await downloadYoutubeToDirectory(url, dirname(outputPath));
      if (download.path !== outputPath) renameSync(download.path, outputPath);
      return outputPath;
    } catch (err) {
      if (!YTDLP_AVAILABLE) throw err;
      console.warn(`[youtube] pure Node download failed; falling back to yt-dlp: ${err.message}`);
    }
  }
  if (!YTDLP_AVAILABLE) {
    throw new HttpError(503, "This provider requires yt-dlp, which is unavailable on this server.");
  }
  return new Promise((resolve, reject) => {
    const args = [
      ...baseYtdlpArgs(),
      "-f",
      FFMPEG_AVAILABLE ? "bv*+ba/b" : "best[ext=mp4]/best",
    ];
    if (FFMPEG_AVAILABLE)
      args.push("--merge-output-format", "mp4", "--ffmpeg-location", FFMPEG);
    args.push("-o", outputPath, url);

    const child = spawn(YTDLP, args, { windowsHide: true });
    let stderr = "";
    child.stdout.resume();
    child.stderr.on("data", (c) => {
      stderr += c.toString();
    });
    child.on("error", (err) =>
      reject(new HttpError(500, `Failed to spawn yt-dlp: ${err.message}`)),
    );
    child.on("close", (code) => {
      if (code === 0) resolve(outputPath);
      else
        reject(
          new HttpError(
            502,
            ytDlpFailureMessage(code, stderr, 300),
          ),
        );
    });
  });
}

/** Validate URL: must be http(s). Returns the parsed URL or throws HttpError. */
export function validateUrl(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new HttpError(400, "URL is required");
  }
  let parsed;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HttpError(400, "Invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HttpError(400, "Only http(s) URLs are allowed");
  }
  return parsed.toString();
}

function runYtdlp(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(YTDLP, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      if (err.code === "ENOENT") {
        reject(
          new HttpError(
            500,
            `yt-dlp binary not found at "${YTDLP}". Check server console for [bootstrap] errors.`,
          ),
        );
      } else {
        reject(new HttpError(500, `Failed to spawn yt-dlp: ${err.message}`));
      }
    });
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else
        reject(
          new HttpError(
            502,
            ytDlpFailureMessage(code, stderr, 500),
          ),
        );
    });
  });
}

function runYtdlpToFile(args, directory) {
  const outputTemplate = join(directory, "download.%(ext)s");
  return new Promise((resolve, reject) => {
    const child = spawn(YTDLP, [...args, "-o", outputTemplate], { windowsHide: true });
    let stderr = "";
    let spawnError = null;
    child.stdout.resume();
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (err) => {
      spawnError = err;
    });
    child.on("close", (code) => {
      if (spawnError) {
        reject(new HttpError(500, `Failed to spawn yt-dlp: ${spawnError.message}`));
        return;
      }
      if (code !== 0) {
        reject(new HttpError(502, ytDlpFailureMessage(code, stderr, 500)));
        return;
      }
      let file;
      try {
        file = readdirSync(directory).find((name) => !name.endsWith(".part") && !name.endsWith(".ytdl"));
      } catch (err) {
        reject(new HttpError(500, `Unable to read the completed download: ${err.message}`));
        return;
      }
      if (!file) {
        reject(new HttpError(502, "yt-dlp completed without producing a downloadable file"));
        return;
      }
      resolve(join(directory, file));
    });
  });
}

const WATERMARK_REMOVABLE_HOSTS = ["tiktok.com", "douyin.com"];

function isWatermarkRemovable(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return WATERMARK_REMOVABLE_HOSTS.some((h) => host.endsWith(h));
  } catch {
    return false;
  }
}

export function mapFormats(formats = [], canMerge = false) {
  const byQuality = new Map();
  for (const f of formats) {
    if (!f.vcodec || f.vcodec === "none") continue;
    const hasAudio = Boolean(f.acodec && f.acodec !== "none");
    if (!hasAudio && !canMerge) continue;
    const height = f.height || 0;
    if (height < 240) continue;
    const existing = byQuality.get(height);
    const filesize = f.filesize || f.filesize_approx || 0;
    const compatible = /^(?:avc[13]|h264)(?:\.|$)/i.test(f.vcodec);
    if (!existing || (compatible && !existing.compatible) ||
      (compatible === existing.compatible && filesize > existing.filesize)) {
      byQuality.set(height, { source: f, hasAudio, filesize, compatible });
    }
  }
  return [...byQuality.entries()].sort(([left], [right]) => left - right)
    .map(([height, { source, hasAudio, filesize }]) => ({
      id: source.format_id,
      quality: `${height}p`,
      ext: canMerge ? "mp4" : source.ext || "mp4",
      filesize,
      hasAudio,
      hasVideo: true,
    }));
}

function defaultAudioFormats() {
  return [
    { id: "mp3-128", bitrate: "128", ext: "mp3", filesize: 0 },
    { id: "mp3-192", bitrate: "192", ext: "mp3", filesize: 0 },
    { id: "mp3-320", bitrate: "320", ext: "mp3", filesize: 0 },
  ];
}

async function fetchYtdlpInfo(url) {
  const stdout = await runYtdlp([
    "-J",
    ...baseYtdlpArgs(),
    url,
  ]);

  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw new HttpError(502, "Failed to parse yt-dlp output");
  }

  if (
    MAX_DURATION > 0 &&
    Number.isFinite(info.duration) &&
    info.duration > MAX_DURATION
  ) {
    throw new HttpError(413, `Video too long (max ${MAX_DURATION}s)`);
  }

  const formats = mapFormats(info.formats, FFMPEG_AVAILABLE);
  if (!formats.length) throw new HttpError(502, "The provider did not return a supported video format.");
  const hasAudio = info.formats?.some((format) => format.acodec && format.acodec !== "none");
  return {
    id: info.id,
    title: info.title || "Untitled",
    uploader: info.uploader || info.channel || null,
    thumbnail: info.thumbnail || (info.thumbnails?.at(-1)?.url ?? null),
    duration: info.duration ?? null,
    platform: info.extractor_key?.toLowerCase() || null,
    formats,
    audioFormats: FFMPEG_AVAILABLE && hasAudio ? defaultAudioFormats() : [],
    watermarkRemovable: isWatermarkRemovable(url),
    webpage_url: info.webpage_url || url,
    ffmpegAvailable: FFMPEG_AVAILABLE,
  };
}

export async function fetchInfo(rawUrl) {
  const url = validateUrl(rawUrl);
  const youtube = isYoutubeUrl(url);
  if (YTDLP_AVAILABLE) {
    try {
      return withOutputFormats(await fetchYtdlpInfo(url));
    } catch (err) {
      if (!youtube || err.status !== 502) throw err;
      console.warn(`[youtube] yt-dlp metadata unavailable; using YouTube.js: ${err.message}`);
    }
  } else if (!youtube) {
    throw new HttpError(503, "This provider requires yt-dlp, which is unavailable on this server.");
  }
  return withOutputFormats(await fetchYoutubeInfo(url, { maxDurationSeconds: MAX_DURATION, audioAvailable: FFMPEG_AVAILABLE }));
}

function withOutputFormats(info) {
  if (!FFMPEG_AVAILABLE) return info;
  return {
    ...info,
    formats: info.formats.flatMap((format) => format.ext === "webm" ? [{ ...format, output: "webm" }] : [
      format,
      { ...format, ext: "webm", output: "webm", filesize: 0 },
    ]),
    audioFormats: info.audioFormats.length ? [
      ...info.audioFormats,
      { id: "m4a-192", bitrate: "192", ext: "m4a", output: "m4a", filesize: 0 },
      { id: "wav", bitrate: null, ext: "wav", output: "wav", filesize: 0 },
    ] : [],
  };
}

function audioBitrate(quality) {
  const bitrate = String(quality);
  return ["128", "192", "320"].includes(bitrate) ? bitrate : "192";
}

async function prepareYoutubeFallback(url, directory, { formatId, quality, audio, maxBytes, maxDurationSeconds }) {
  const download = await downloadYoutubeToDirectory(url, directory, {
    formatId: audio ? null : formatId,
    quality: audio ? null : quality,
    audio,
    allowAdaptive: FFMPEG_AVAILABLE,
    maxBytes,
    maxDurationSeconds: maxDurationSeconds || MAX_DURATION,
  });
  if (download.audioPath) {
    const path = join(directory, "merged.mp4");
    try {
      await executeFile(FFMPEG, [
        "-nostdin", "-v", "error", "-i", download.path, "-i", download.audioPath,
        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-movflags", "+faststart", path,
      ], { windowsHide: true });
    } catch {
      throw new HttpError(502, "Unable to merge the downloaded YouTube video and audio.");
    }
    return { path, filename: `video-${Date.now()}.mp4` };
  }
  return { path: download.path, filename: `video-${Date.now()}.${download.ext}` };
}

async function convertAudio(download, directory, output, quality) {
  const path = join(directory, `audio.${output}`);
  const codec = { mp3: "libmp3lame", m4a: "aac", wav: "pcm_s16le" }[output];
  const bitrate = output === "wav" ? [] : ["-b:a", `${audioBitrate(quality)}k`];
  try {
    await executeFile(FFMPEG, [
      "-nostdin", "-v", "error", "-i", download.path, "-map", "0:a:0",
      "-c:a", codec, ...bitrate, path,
    ], { windowsHide: true });
  } catch {
    throw new HttpError(502, `Unable to convert the downloaded audio to ${output.toUpperCase()}.`);
  }
  return { path, filename: `audio-${Date.now()}.${output}` };
}

async function convertToWebm(download, directory) {
  if (extname(download.path) === ".webm") return download;
  const path = join(directory, "video.webm");
  try {
    await executeFile(FFMPEG, [
      "-nostdin", "-v", "error", "-i", download.path,
      "-map", "0:v:0", "-map", "0:a:0?",
      "-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0",
      "-deadline", "realtime", "-cpu-used", "7", "-threads", "2", "-row-mt", "1",
      "-c:a", "libopus", path,
    ], { windowsHide: true });
  } catch {
    throw new HttpError(502, "Unable to convert the downloaded video to WebM.");
  }
  return { path, filename: `video-${Date.now()}.webm` };
}

export async function prepareDownload({ url, formatId, quality, audio, output, removeWatermark, maxBytes, maxDurationSeconds, directory: targetDirectory }) {
  url = validateUrl(url);
  const youtube = isYoutubeUrl(url);
  const allowedOutputs = audio ? ["mp3", "m4a", "wav"] : ["webm"];
  if (output != null && !allowedOutputs.includes(output)) {
    throw new HttpError(400, "Unsupported download output format.");
  }
  output ??= audio ? "mp3" : null;

  if (audio && !FFMPEG_AVAILABLE) {
    throw new HttpError(503, `FFmpeg is required for ${output.toUpperCase()} conversion on this server.`);
  }
  if (output === "webm" && !FFMPEG_AVAILABLE) {
    throw new HttpError(503, "FFmpeg is required for WebM conversion on this server.");
  }
  if (!YTDLP_AVAILABLE && !youtube) {
    throw new HttpError(503, "This provider requires yt-dlp, which is unavailable on this server.");
  }

  const directory = targetDirectory || mkdtempSync(join(tmpdir(), "vidgrab-download-"));
  const cleanup = () => {
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* ignore cleanup failure */ }
  };
  const options = { formatId, quality, audio, output, removeWatermark, maxBytes, maxDurationSeconds };

  try {
    let download;
    if (YTDLP_AVAILABLE) {
      try {
        download = await prepareYtdlpDownload(url, directory, options);
      } catch (err) {
        if (!youtube || err.status !== 502) throw err;
        console.warn(`[youtube] yt-dlp download unavailable; using YouTube.js: ${err.message}`);
      }
    }
    download ??= await prepareYoutubeFallback(url, directory, options);
    if (audio) download = await convertAudio(download, directory, output, quality);
    if (output === "webm") download = await convertToWebm(download, directory);
    return { ...download, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

async function prepareYtdlpDownload(url, directory, { formatId, quality, audio, output, removeWatermark, maxBytes, maxDurationSeconds }) {
  const args = [...baseYtdlpArgs()];
  if (maxBytes) args.push('--max-filesize', String(maxBytes));
  if (maxDurationSeconds) args.push('--match-filters', `duration <=? ${maxDurationSeconds} & !is_live`);
  if (FFMPEG_AVAILABLE) args.push("--ffmpeg-location", FFMPEG);

  if (audio) {
    args.push("-f", "bestaudio/best");
  } else {
    const wantsNoWatermark = removeWatermark && isWatermarkRemovable(url);
    let selector;
    if (wantsNoWatermark) {
      selector =
        "bv*[format_id^=play_addr]+ba/b[format_id^=play_addr]/bv*[format_id!*=download_addr]+ba/best";
    } else if (formatId && /^[\w.-]+$/.test(String(formatId))) {
      selector = FFMPEG_AVAILABLE
        ? `${formatId}+bestaudio[ext=m4a]/${formatId}+bestaudio/${formatId}`
        : String(formatId);
    } else if (!FFMPEG_AVAILABLE) {
      selector = "best[ext=mp4]/best";
    } else if (quality) {
      const maxHeight = Number.parseInt(quality, 10);
      selector = Number.isFinite(maxHeight)
        ? `bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}]/best`
        : "bestvideo+bestaudio/best";
    } else {
      selector = "bestvideo+bestaudio/best";
    }
    args.push("-f", selector);
    if (FFMPEG_AVAILABLE) {
      if (output === "webm") args.push("--merge-output-format", "mkv");
      else args.push("--merge-output-format", "mp4", "--remux-video", "mp4");
    }
  }

  args.push(url);
  const path = await runYtdlpToFile(args, directory);
  const filename = `${audio ? "audio" : "video"}-${Date.now()}${extname(path)}`;
  return { path, filename };
}
