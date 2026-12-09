import { Router } from 'express';
import {
  getInfo,
  downloadStream,
  prepareDownloadRequest,
  downloadPreparedFile,
} from '../controllers/videoController.js';
import {
  uploadVideo,
  getStyles,
  createStylizeJob,
  getStylizeJob,
  cancelStylizeJob,
  analyzeVideoUpload,
  deleteVideoAnalysis,
  previewStylized,
  downloadStylized,
} from '../controllers/stylizeController.js';

const router = Router();

// Download/info
router.post('/info', getInfo);
router.post('/download/prepare', prepareDownloadRequest);
router.get('/download/file/:token', downloadPreparedFile);
router.get('/download', downloadStream);
router.post('/download', downloadStream);

// Stylize / "convert to animated video"
router.get('/stylize/styles', getStyles);
router.post('/stylize', uploadVideo, createStylizeJob);
router.post('/stylize/analyze', uploadVideo, analyzeVideoUpload);
router.delete('/stylize/analysis/:id', deleteVideoAnalysis);
router.get('/stylize/:id', getStylizeJob);
router.delete('/stylize/:id', cancelStylizeJob);
router.get('/stylize/:id/preview', previewStylized);
router.get('/stylize/:id/download', downloadStylized);

export default router;
