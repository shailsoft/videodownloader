import { installAnimationModel } from '../src/services/animationModel.js';

try {
  console.log(`Animation model ready: ${await installAnimationModel()}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
