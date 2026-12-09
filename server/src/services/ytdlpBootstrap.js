import { existsSync, mkdirSync, createWriteStream, chmodSync, renameSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get } from 'node:https';
import { arch, platform } from 'node:os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const BIN_DIR = join(__dirname, '..', '..', 'bin');
const IS_WIN = platform() === 'win32';
const LOCAL_BIN = join(BIN_DIR, IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');

function releaseAsset() {
  if (platform() === 'win32') return arch() === 'arm64' ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe';
  if (platform() === 'darwin') return 'yt-dlp_macos';
  if (platform() === 'linux' && arch() === 'x64') return 'yt-dlp_linux';
  if (platform() === 'linux' && arch() === 'arm64') return 'yt-dlp_linux_aarch64';
  throw new Error(`No standalone yt-dlp build is configured for ${platform()}/${arch()}`);
}

function releaseUrl() {
  const channel = (process.env.YTDLP_CHANNEL || 'nightly').toLowerCase();
  const repository = channel === 'stable' ? 'yt-dlp/yt-dlp' : 'yt-dlp/yt-dlp-nightly-builds';
  return `https://github.com/${repository}/releases/latest/download/${releaseAsset()}`;
}

/** Returns true if `cmd --version` succeeds. Used to detect a binary on PATH. */
function isOnPath(cmd, versionFlag = '--version') {
  try {
    const r = spawnSync(cmd, [versionFlag], { windowsHide: true, stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
}

/**
 * Follow up to 5 redirects and stream the body to `dest`.
 * GitHub release URLs redirect to a CDN, so we must follow.
 */
function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects'));
    const req = get(url, { headers: { 'User-Agent': 'VidGrab yt-dlp installer' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(downloadFile(res.headers.location, dest, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Download failed: HTTP ${res.statusCode}`));
      }
      const file = createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error('yt-dlp download timed out')));
  });
}

/** Download and validate the official standalone binary for this OS/CPU. */
export async function installYtdlp({ force = false } = {}) {
  if (!force && isOnPath(LOCAL_BIN)) {
    console.log(`[bootstrap] yt-dlp is ready at ${LOCAL_BIN}`);
    return LOCAL_BIN;
  }

  const url = releaseUrl();
  const partial = `${LOCAL_BIN}.download`;
  console.log(`[bootstrap] downloading standalone yt-dlp from ${url}`);
  if (!existsSync(BIN_DIR)) mkdirSync(BIN_DIR, { recursive: true });

  try {
    if (existsSync(partial)) unlinkSync(partial);
    await downloadFile(url, partial);
    if (!IS_WIN) chmodSync(partial, 0o755);
    if (!isOnPath(partial)) throw new Error('Downloaded binary failed its version check');
    // Some shared Windows hosts allow the verified download to execute but
    // reject replacing or renaming an executable. Keep the validated download
    // in place and use it directly on Windows.
    if (IS_WIN) {
      console.log(`[bootstrap] yt-dlp is ready at ${partial}`);
      return partial;
    }
    if (existsSync(LOCAL_BIN)) unlinkSync(LOCAL_BIN);
    renameSync(partial, LOCAL_BIN);
    console.log(`[bootstrap] yt-dlp installed at ${LOCAL_BIN}`);
    return LOCAL_BIN;
  } catch (err) {
    try { if (existsSync(partial)) unlinkSync(partial); } catch { /* ignore cleanup failure */ }
    throw new Error(`Unable to install yt-dlp: ${err.message}`);
  }
}

/**
 * Resolve a usable yt-dlp binary path. Order:
 *   1. Explicit $YTDLP_PATH
 *   2. Existing local binary at server/bin/yt-dlp(.exe)
 *   3. "yt-dlp" on PATH
 *   4. Download the official standalone build to server/bin/
 *
 * Returns the resolved absolute path or command name.
 */
export async function resolveYtdlp() {
  const configured = (process.env.YTDLP_PATH || '').trim();
  if (configured) {
    if (!isOnPath(configured)) {
      throw new Error(`YTDLP_PATH does not point to a working executable: ${configured}`);
    }
    console.log(`[bootstrap] using yt-dlp from PATH (${configured})`);
    return configured;
  }

  if (isOnPath(LOCAL_BIN)) {
    console.log(`[bootstrap] using local yt-dlp at ${LOCAL_BIN}`);
    return LOCAL_BIN;
  }

  if (isOnPath('yt-dlp')) {
    console.log('[bootstrap] using yt-dlp from PATH (yt-dlp)');
    return 'yt-dlp';
  }

  // This normally runs during the deployment build. Keeping it here as a
  // fallback makes a fresh server checkout self-bootstrapping too.
  return installYtdlp();
}

/**
 * Resolve ffmpeg. Order:
 *   1. $FFMPEG_PATH or "ffmpeg" on PATH
 *   2. The binary bundled by the `ffmpeg-static` npm package
 * Returns { path, available }.
 */
export async function resolveFfmpeg() {
  const configured = process.env.FFMPEG_PATH || 'ffmpeg';
  if (process.env.FFMPEG_DISABLED === 'true') return { path: configured, available: false };
  if (isOnPath(configured, '-version')) {
    console.log(`[bootstrap] using ffmpeg from PATH (${configured})`);
    return { path: configured, available: true };
  }

  try {
    // ffmpeg-static exports the absolute path to a prebuilt binary for the
    // current platform/arch. The package installs the binary into node_modules.
    const mod = await import('ffmpeg-static');
    const bundled = mod.default || mod;
    if (bundled && existsSync(bundled)) {
      if (!IS_WIN) {
        try { chmodSync(bundled, 0o755); } catch { /* readonly fs is fine */ }
      }
      console.log(`[bootstrap] using bundled ffmpeg at ${bundled}`);
      return { path: bundled, available: true };
    }
  } catch (err) {
    console.warn('[bootstrap] ffmpeg-static not available:', err.message);
  }

  console.warn('[bootstrap] ⚠ ffmpeg not found. Install ffmpeg-static or ffmpeg system-wide.');
  return { path: configured, available: false };
}
