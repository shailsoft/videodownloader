# Video Downloader — Full‑Stack React App

A modern full‑stack web application for downloading and processing videos from URLs. Built with **React + Vite + Tailwind CSS** on the frontend and **Node.js + Express** on the backend, using `yt-dlp` and `ffmpeg` for the heavy lifting.

> ⚠️ **Legal & Ethical Notice**
> Use only on content you own or have explicit permission to download. Most platforms (YouTube, Instagram, TikTok, etc.) prohibit downloading via their Terms of Service. Watermark removal can violate creator‑attribution requirements. You are responsible for how you use this tool.

---

## ✨ Features

| Feature                       | Description                                                       |
| ----------------------------- | ----------------------------------------------------------------- |
| 🎬 **Download by URL**         | Paste any supported URL, see thumbnail/title/duration             |
| 🎵 **Convert to MP3**          | Extract audio with selectable bitrate (128/192/320 kbps)          |
| 📺 **Multi‑quality video**    | Pick from available qualities (360p / 480p / 720p / 1080p / 4K)   |
| 🧽 **Watermark removal**      | For supported platforms (TikTok no‑watermark stream, etc.)        |
| 🎨 **Stylize / Animate**      | Neural cartoon portraits, plus separate sketch/painting/vintage filters |
| 📱 **Fully responsive**       | Mobile, tablet, desktop                                           |
| 🌗 **Loading & error states**  | Skeletons, spinners, friendly error messages                      |

---

## 🗂️ Project Structure

```
video-downloader/
├── client/                       # React frontend (Vite)
│   ├── public/
│   ├── src/
│   │   ├── components/           # Reusable UI building blocks
│   │   │   ├── Navbar.jsx
│   │   │   ├── Footer.jsx
│   │   │   ├── UrlInput.jsx
│   │   │   ├── VideoPreview.jsx
│   │   │   ├── DownloadOptions.jsx
│   │   │   ├── FeatureCard.jsx
│   │   │   ├── Loader.jsx
│   │   │   └── ErrorAlert.jsx
│   │   ├── pages/                # Route‑level components
│   │   │   ├── Home.jsx
│   │   │   ├── Download.jsx
│   │   │   ├── About.jsx
│   │   │   └── NotFound.jsx
│   │   ├── services/             # API layer (axios)
│   │   │   └── api.js
│   │   ├── hooks/                # Custom hooks
│   │   │   └── useVideoInfo.js
│   │   ├── utils/                # Pure helpers
│   │   │   └── validators.js
│   │   ├── App.jsx               # Routes
│   │   ├── main.jsx              # Entry
│   │   └── index.css             # Tailwind directives
│   ├── index.html
│   ├── package.json
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   └── vite.config.js
│
├── server/                       # Express backend
│   ├── src/
│   │   ├── controllers/
│   │   │   └── videoController.js
│   │   ├── routes/
│   │   │   └── videoRoutes.js
│   │   ├── services/
│   │   │   └── ytdlpService.js   # yt-dlp wrapper
│   │   ├── middleware/
│   │   │   └── errorHandler.js
│   │   └── server.js
│   ├── package.json
│   └── .env.example
│
└── README.md
```

---

## 🚀 Getting Started

### Prerequisite

**Node.js 22 or newer**. No global Python, `yt-dlp`, browser, or FFmpeg
installation is required. The server downloads the official standalone
`yt-dlp` build for its operating system and uses the FFmpeg binary supplied by
the `ffmpeg-static` npm package.

### Quick start (both services)

From the repository root, install the frontend and backend dependencies and start both development servers:

```bash
npm run install:all
npm run dev
```

Then open <http://localhost:5173>. The API runs at <http://localhost:5050>; press `Ctrl+C` to stop both services.

If you only want to preview the interface without `yt-dlp`, copy `client/.env.example` to `client/.env`, set
`VITE_USE_MOCK=true`, and run `npm run dev`.

The services can also be started separately as described below.

### 1. Backend

```bash
cd server
npm install
cp .env.example .env       # adjust PORT if needed
npm run dev                # http://localhost:5050
```

### 2. Frontend

```bash
cd client
npm install
npm run dev                # http://localhost:5173
```

The Vite dev server proxies `/api/*` to `http://localhost:5050` by default (see [vite.config.js](client/vite.config.js)).
If port `5173` is occupied, Vite may use another local port such as `5175`; the
development API accepts loopback origins on any port automatically.

### 3. Mock mode (no backend)

Set `VITE_USE_MOCK=true` in `client/.env` to use the built‑in mock API — handy for UI work.
Animation conversion requires the real backend; mock mode does not fabricate animation results.

### AI video animation

Run the backend and frontend as above, open **Convert to Animated**, choose
**AI cartoon portrait**, and upload a clip or paste its URL. The first backend
start automatically downloads an 8.6 MB pinned ONNX model and verifies its
SHA-256 checksum. Once installed, uploaded videos can be converted offline.
No Python setup, API key, paid inference service, or external worker is required.

The complete pipeline uses Face Portrait v2 (AnimeGAN2) with ONNX Runtime CPU
inference and FFmpeg/FFprobe for decoding, phone orientation, encoding and audio.
It redraws every output frame, blends according to the strength slider, and
lightly stabilizes nearly unchanged pixels. Frames are streamed with backpressure;
the entire video is never held in RAM. Portrait and landscape inputs are fitted
into the model canvas without cropping the scene; padding is removed afterward.
The original audio is re-encoded as AAC in the H.264 MP4 output. HDR inputs are
tone-mapped to SDR for the neural model.

This is neural cartoonization, not a studio-quality generative video model.
The portrait-trained model works best on visible faces; scenery, small faces,
text, fine details and fast motion can look less convincing. Temporal flicker
is reduced conservatively, not eliminated. Its fixed input is 512×512; standard output
preserves aspect ratio up to 512 pixels on the long edge, without upscaling.
Source timing is normalized to constant frame rate, capped at 30 fps. Do not
expect HD detail from this model. Start with a 5–10 second sample to judge its
appearance and processing speed on your hardware.

#### HD upload, analysis and style selection

Click **HD anime & character styles** on the animation page, upload a short
clip, analyze it, select a suggested style and render at 720p or 1080p.
Portrait dimensions are swapped and other aspect ratios fit inside the selected
size without cropping. This path uses overlapping neural tiles with whole-frame
guidance, not simply a resize of the standard output. It still uses a
portrait-trained 512-pixel model: HD output dimensions do not guarantee recovered
detail, seamless tiles, stable identity or flicker-free animation.

Analysis ranks four appearance presets using sampled brightness, saturation and
visual change. It does not recognize people or infer matching fictional characters.
**Keep original person** works; **Replace with another character** is explicitly
unavailable, not a disguised color filter. That second mode needs a separately
implemented character-conditioned video model and suitable hardware.

HD preserves source frame count and individual frame timestamps, including
variable-frame-rate phone recordings. Each render verifies video timing within
1 ms before publishing. Original AAC audio packets are copied; other audio is
re-encoded to AAC. This is not a universal promise of bit-perfect audio for all
codecs. Clips are limited to 600 frames (20 seconds at 30 fps), with a three-hour
processing timeout. Start with 2–3 seconds; CPU rendering can be very slow on a
MacBook or Windows laptop. No NVIDIA GPU is required for this implemented mode.
Analysis uploads expire after ten minutes; closing the dialog removes them.

- Inputs: MP4, MOV (including common phone HEVC), MKV, WebM, AVI, M4V, 3GP,
  MTS/M2TS, MPEG/MPG, or a supported public video URL.
- Limits: 250 MB, 120 seconds, one running job and two waiting jobs; 30-minute
  processing timeout. URL providers can still reject downloads.
- The UI reports upload and processing progress, supports cancellation and
  restores the pending job when the same tab reloads. Original and output can
  be previewed side by side. Some source codecs do not play in all browsers.
- Jobs/results live on one server instance and expire 30 minutes after finishing.
  Restarts clear jobs. Use one replica; this implementation is not a distributed
  queue and does not resume interrupted conversions.
- CPU inference is slower than playback. Provision and benchmark a server with
  at least 2 GB RAM for this pipeline; a 512 MB free instance is not a suitable
  target for reliable neural video conversion. The supplied Render configuration
  still selects its existing free plan—choose sufficient resources when deploying.

To install and run the real conversion tests:

```bash
cd server
npm ci
npm run prepare:animation
npm run test:animation
npm run test:hd
```

The integration test creates a rotated phone-style MOV with audio, converts it
with the actual model, checks the output pixels/codecs/duration, tests preview
Range requests, cancellation and invalid uploads, and converts a silent WebM
using the sketch filter. It does not mock inference.
The HD test performs real 720p tiled inference on an irregular-timestamp clip,
checks every output frame timestamp and compares original AAC packet hashes and
timestamps. It also checks analysis suggestions and retained-upload cleanup.

A self-contained CPU backend image is also provided (Linux glibc, x64/arm64):

```bash
docker build -t vidgrab-api ./server
docker run --rm --init -p 5050:5050 -e CORS_ORIGIN=http://localhost:5173 vidgrab-api
```

The image downloads dependencies/model weights during build and runs as an
unprivileged user. Configure the frontend API URL for the deployed backend.
See [model provenance and licenses](server/models/README.md).

---

## Deploy Frontend To GitHub Pages

This repo includes a GitHub Actions workflow at `.github/workflows/deploy-pages.yml`.
It builds the Vite frontend from `client/` and publishes `client/dist` to GitHub Pages.

In GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**. Then push to
`main` or `master`, or run the workflow manually from the **Actions** tab.

The deployed frontend uses the `/videodownloader/` base path for:

```text
https://shailsoft.github.io/videodownloader/
```

GitHub Pages only hosts the static React frontend. The Express backend still needs a Node hosting
service, and the frontend must be configured with `VITE_API_BASE=https://your-backend-host/api`
when you want real downloads instead of mock/local API calls.

### Production downloader dependencies

The backend uses the free, open-source [yt-dlp](https://github.com/yt-dlp/yt-dlp)
project for YouTube Shorts, Instagram Reels, TikTok, and other supported public
video pages. Video/audio merging, MP3 conversion, and the existing visual
effects use the bundled `ffmpeg-static` binary.

The included `render.yaml` installs the current official standalone yt-dlp
nightly binary during the build. That binary does not require system Python.
At runtime, yt-dlp uses the same Node executable as this server for YouTube's
JavaScript challenges. Downloads are completed to an isolated temporary folder
before being returned, and the folder is deleted after the response.

No downloader-specific environment variables are required for public videos.
`YTDLP_PATH`, `FFMPEG_PATH`, and cookies are optional overrides only. Some
providers may still require authentication for private, age-restricted, or
rate-limited content; `YTDLP_COOKIES_FILE` or `YTDLP_COOKIES_B64` can be set for
those cases. Site support can change when providers change their pages, which
is why deployments use yt-dlp's upstream-recommended nightly channel.

---

## 🧱 Architecture

```
┌─────────────────┐   axios    ┌─────────────────┐   spawn    ┌──────────┐
│  React Client   │──────────▶│  Express API    │──────────▶│  yt-dlp  │
│  (Vite + Tail.) │◀──────────│  /api/video/*   │◀──────────│  ffmpeg  │
└─────────────────┘   JSON +   └─────────────────┘   stream   └──────────┘
                      stream
```

- **Frontend** is a SPA. State is local to pages; API calls go through `services/api.js`.
- **Backend** wraps `yt-dlp` as a child process. `/info` returns metadata; `/download` streams the file directly to the response.
- No database. Animation job status lives in one server process and result files
  live in temporary storage; restart or redeployment clears those jobs.

---

## 🔌 API Reference

| Method | Path                  | Body / Query                        | Response          |
| ------ | --------------------- | ----------------------------------- | ----------------- |
| POST   | `/api/video/info`     | `{ url }`                           | Video metadata    |
| POST   | `/api/video/download` | `{ url, format, quality, audio? }`  | Streamed file     |
| GET    | `/api/health`         | —                                   | `{ ok: true }`    |
| GET    | `/api/video/stylize/styles` | — | Available styles and limits |
| POST   | `/api/video/stylize` | Multipart `video, style, strength` or JSON `{url, style, strength}` | `202` job descriptor |
| GET    | `/api/video/stylize/:id` | — | Status, stage, progress, error or result URLs |
| DELETE | `/api/video/stylize/:id` | — | Cancel queued/running job |
| GET    | `/api/video/stylize/:id/preview` | Optional Range header | MP4 preview |
| GET    | `/api/video/stylize/:id/download` | — | MP4 attachment |

---

## 📜 Scripts

### Client
- `npm run dev` — start Vite dev server
- `npm run build` — production build → `dist/`
- `npm run preview` — preview the production build

### Server
- `npm run prepare:animation` — download and verify the neural model (also runs before start/dev)
- `npm run test:animation` — real model and HTTP integration tests
- `npm run prepare:ytdlp` — pre-install the official standalone yt-dlp binary
- `npm run dev` — start with nodemon
- `npm start` — start in production

---

## 🛡️ Production Notes

- Add rate limiting (e.g., `express-rate-limit`) before deploying publicly.
- Run the server behind a reverse proxy (Nginx/Caddy) with TLS.
- Enforce a max video duration / file size in `ytdlpService.js`.
- Validate and sanitize URLs server‑side (already done via `URL` constructor).
- Consider a job queue (BullMQ + Redis) for long‑running downloads.

---

## 📄 License

MIT — for educational use. See the legal notice at the top.
