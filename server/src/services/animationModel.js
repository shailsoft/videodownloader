import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export const MODEL_PATH = fileURLToPath(new URL('../../models/face-paint-v2.onnx', import.meta.url));
export const MODEL_SHA256 = '1381b17ed988e14a1f3cf8954d88073c0884ff4b70128ebe599f0d6021bca63e';
export const MODEL_URL = 'https://huggingface.co/akhaliq/AnimeGANv2-ONNX/resolve/980ee341c8a3b45ae59bb10072a4f0383d96811a/face_paint_512_v2_0.onnx';

async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyAnimationModel() {
  if (!existsSync(MODEL_PATH) || await checksum(MODEL_PATH) !== MODEL_SHA256) {
    throw new Error('Animation model missing or damaged. Run npm run prepare:animation in server/.');
  }
  return MODEL_PATH;
}

export async function installAnimationModel() {
  if (existsSync(MODEL_PATH) && await checksum(MODEL_PATH) === MODEL_SHA256) return MODEL_PATH;
  await mkdir(fileURLToPath(new URL('../../models/', import.meta.url)), { recursive: true });
  const partial = `${MODEL_PATH}.${process.pid}.part`;
  try {
    const response = await fetch(MODEL_URL, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body) throw new Error(`Model download failed: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { flags: 'wx' }));
    if (await checksum(partial) !== MODEL_SHA256) throw new Error('Animation model checksum mismatch');
    await rename(partial, MODEL_PATH);
    return MODEL_PATH;
  } finally {
    await rm(partial, { force: true });
  }
}
