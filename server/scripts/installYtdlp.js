import { installYtdlp } from '../src/services/ytdlpBootstrap.js';

try {
  // Deployment builds always refresh this generated, git-ignored binary so
  // provider extractor fixes are picked up even when the build cache persists.
  await installYtdlp({ force: true });
} catch (err) {
  console.error(`[bootstrap] ${err.message}`);
  process.exitCode = 1;
}
