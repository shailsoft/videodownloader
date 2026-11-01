import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_ADJUSTMENTS = {
  brightness: 100, contrast: 100, saturation: 100, warmth: 0,
  hue: 0, blur: 0, grayscale: 0, sepia: 0,
};

const PRESETS = [
  { name: 'Original', values: DEFAULT_ADJUSTMENTS, swatch: 'from-slate-100 to-slate-300' },
  { name: 'Vivid', values: { ...DEFAULT_ADJUSTMENTS, contrast: 112, saturation: 138 }, swatch: 'from-fuchsia-300 to-orange-300' },
  { name: 'Golden', values: { ...DEFAULT_ADJUSTMENTS, brightness: 104, contrast: 106, saturation: 112, warmth: 28, sepia: 12 }, swatch: 'from-amber-200 to-orange-400' },
  { name: 'Cool', values: { ...DEFAULT_ADJUSTMENTS, contrast: 108, saturation: 108, warmth: -25, hue: 6 }, swatch: 'from-cyan-200 to-blue-500' },
  { name: 'Mono', values: { ...DEFAULT_ADJUSTMENTS, contrast: 118, grayscale: 100 }, swatch: 'from-slate-100 to-slate-700' },
  { name: 'Fade', values: { ...DEFAULT_ADJUSTMENTS, brightness: 108, contrast: 86, saturation: 78, sepia: 14 }, swatch: 'from-stone-100 to-rose-300' },
];

const SLIDERS = [
  ['brightness', 'Brightness', 20, 180, '%'], ['contrast', 'Contrast', 20, 180, '%'],
  ['saturation', 'Saturation', 0, 200, '%'], ['warmth', 'Warmth', -100, 100, ''],
  ['hue', 'Hue', -180, 180, '°'], ['blur', 'Blur', 0, 12, 'px'],
  ['grayscale', 'Grayscale', 0, 100, '%'], ['sepia', 'Sepia', 0, 100, '%'],
];

function Icon({ name, className = 'h-5 w-5' }) {
  const paths = {
    upload: <><path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"/></>,
    camera: <><path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="4"/></>,
    undo: <><path d="M9 7l-5 5 5 5"/><path d="M4 12h9a7 7 0 017 7"/></>,
    redo: <><path d="M15 7l5 5-5 5"/><path d="M20 12h-9a7 7 0 00-7 7"/></>,
    reset: <><path d="M4 4v6h6"/><path d="M5.5 15a8 8 0 101.2-8.4L4 10"/></>,
    download: <><path d="M12 4v12m0 0l-5-5m5 5 5-5"/><path d="M4 20h16"/></>,
    rotate: <><path d="M20 7v5h-5"/><path d="M18.4 16a8 8 0 10-1-10L20 12"/></>,
    flip: <><path d="M12 3v18"/><path d="M4 7l6-4v18l-6-4zM20 7l-6-4v18l6-4z"/></>,
    brush: <><path d="M14 4l6 6-9 9H5v-6z"/><path d="M14 4l2-2 6 6-2 2"/></>,
    close: <path d="M6 6l12 12M18 6L6 18"/>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M3 17l5-5 4 4 3-3 6 6"/></>,
  };
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function filterString(a) {
  const warmSepia = Math.max(0, a.warmth) * 0.22;
  const warmHue = a.warmth * -0.12;
  return `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%) hue-rotate(${a.hue + warmHue}deg) blur(${a.blur}px) grayscale(${a.grayscale}%) sepia(${Math.min(100, a.sepia + warmSepia)}%)`;
}

function fitDimensions(width, height, max = 1800) {
  const scale = Math.min(1, max / Math.max(width, height));
  return [Math.round(width * scale), Math.round(height * scale)];
}

function detectEdgeBackground(image, width, height, tolerance) {
  const cornerPoints = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  const references = cornerPoints.map(([x, y]) => {
    const p = (y * width + x) * 4;
    return [image.data[p], image.data[p + 1], image.data[p + 2]];
  });
  const background = new Uint8Array(width * height);
  const queued = new Uint8Array(background.length);
  const queue = [];
  const threshold = tolerance * 3.4;
  const consider = (i) => {
    if (queued[i]) return;
    queued[i] = 1;
    const p = i * 4;
    let nearestSquared = Number.POSITIVE_INFINITY;
    for (const [r, g, b] of references) {
      const distanceSquared = (image.data[p] - r) ** 2 + (image.data[p + 1] - g) ** 2 + (image.data[p + 2] - b) ** 2;
      if (distanceSquared < nearestSquared) nearestSquared = distanceSquared;
    }
    if (nearestSquared <= threshold ** 2) { background[i] = 1; queue.push(i); }
  };
  for (let x = 0; x < width; x += 1) { consider(x); consider((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { consider(y * width); consider(y * width + width - 1); }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++]; const x = i % width; const y = Math.floor(i / width);
    if (x > 0) consider(i - 1); if (x + 1 < width) consider(i + 1);
    if (y > 0) consider(i - width); if (y + 1 < height) consider(i + width);
  }
  return background;
}

export default function LiveCam() {
  const canvasRef = useRef(null);
  const sourceRef = useRef(document.createElement('canvas'));
  const fileRef = useRef(null);
  const backgroundFileRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const historyRef = useRef([]);
  const futureRef = useRef([]);
  const maskRef = useRef(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef(null);
  const originalRef = useRef('');

  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState('adjust');
  const [adjustments, setAdjustments] = useState(DEFAULT_ADJUSTMENTS);
  const [selectedPreset, setSelectedPreset] = useState('Original');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [historyState, setHistoryState] = useState({ undo: 0, redo: 0 });
  const [status, setStatus] = useState('Upload a photo or use your camera to begin.');
  const [brushSize, setBrushSize] = useState(44);
  const [selectionMode, setSelectionMode] = useState('paint');
  const [magicTolerance, setMagicTolerance] = useState(34);
  const [recolor, setRecolor] = useState('#7c3aed');
  const [recolorStrength, setRecolorStrength] = useState(72);
  const [backgroundType, setBackgroundType] = useState('color');
  const [backgroundColor, setBackgroundColor] = useState('#e0f2fe');
  const [backgroundImage, setBackgroundImage] = useState(null);
  const [backgroundTolerance, setBackgroundTolerance] = useState(38);
  const [backgroundDetectionMode, setBackgroundDetectionMode] = useState('auto');

  const updateHistoryState = () => setHistoryState({ undo: historyRef.current.length, redo: futureRef.current.length });

  const drawPreview = useCallback(() => {
    const source = sourceRef.current;
    const canvas = canvasRef.current;
    if (!canvas || !source.width || !source.height) return;
    if (canvas.width !== source.width || canvas.height !== source.height) {
      canvas.width = source.width;
      canvas.height = source.height;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.filter = filterString(adjustments);
    ctx.drawImage(source, 0, 0);
    ctx.restore();
    const mask = maskRef.current;
    if (mask?.some(Boolean)) {
      const overlay = ctx.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < mask.length; i += 1) {
        if (!mask[i]) continue;
        const p = i * 4;
        overlay.data[p] = 124; overlay.data[p + 1] = 58; overlay.data[p + 2] = 237; overlay.data[p + 3] = 105;
      }
      ctx.putImageData(overlay, 0, 0);
    }
  }, [adjustments]);

  useEffect(() => { drawPreview(); }, [drawPreview]);
  useEffect(() => () => { streamRef.current?.getTracks().forEach((track) => track.stop()); }, []);

  const clearSelection = useCallback(() => {
    const source = sourceRef.current;
    maskRef.current = source.width ? new Uint8Array(source.width * source.height) : null;
    drawPreview();
  }, [drawPreview]);

  const loadDataUrl = useCallback((dataUrl, { resetHistory = false } = {}) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const source = sourceRef.current;
      const [width, height] = fitDimensions(image.naturalWidth, image.naturalHeight);
      source.width = width; source.height = height;
      source.getContext('2d').drawImage(image, 0, 0, width, height);
      maskRef.current = new Uint8Array(width * height);
      setReady(true); setAdjustments(DEFAULT_ADJUSTMENTS); setSelectedPreset('Original');
      if (resetHistory) { historyRef.current = []; futureRef.current = []; updateHistoryState(); }
      requestAnimationFrame(drawPreview);
      resolve();
    };
    image.onerror = reject;
    image.src = dataUrl;
  }), [drawPreview]);

  const openImageFile = (file) => {
    if (!file || !file.type.startsWith('image/')) { setStatus('Please choose a JPG, PNG, WebP, or another image file.'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await loadDataUrl(reader.result, { resetHistory: true });
        originalRef.current = sourceRef.current.toDataURL('image/png');
        setStatus(`${file.name} is ready to edit.`);
      } catch { setStatus('That image could not be opened. Try another file.'); }
    };
    reader.readAsDataURL(file);
  };

  const pushHistory = () => {
    historyRef.current.push(sourceRef.current.toDataURL('image/png'));
    if (historyRef.current.length > 12) historyRef.current.shift();
    futureRef.current = [];
    updateHistoryState();
  };

  const undo = async () => {
    if (!historyRef.current.length) return;
    futureRef.current.push(sourceRef.current.toDataURL('image/png'));
    const previous = historyRef.current.pop();
    await loadDataUrl(previous); updateHistoryState(); setStatus('Last change undone.');
  };

  const redo = async () => {
    if (!futureRef.current.length) return;
    historyRef.current.push(sourceRef.current.toDataURL('image/png'));
    const next = futureRef.current.pop();
    await loadDataUrl(next); updateHistoryState(); setStatus('Change restored.');
  };

  const resetAll = async () => {
    if (!originalRef.current) return;
    await loadDataUrl(originalRef.current, { resetHistory: true });
    setStatus('All edits reset to the original photo.');
  };

  const flattenAdjustments = () => {
    const source = sourceRef.current;
    pushHistory();
    const temp = document.createElement('canvas');
    temp.width = source.width; temp.height = source.height;
    const ctx = temp.getContext('2d');
    ctx.filter = filterString(adjustments); ctx.drawImage(source, 0, 0);
    source.getContext('2d').drawImage(temp, 0, 0);
    setAdjustments(DEFAULT_ADJUSTMENTS); setSelectedPreset('Original'); setStatus('Filter adjustments applied.');
    requestAnimationFrame(drawPreview);
  };

  const transform = (kind) => {
    const source = sourceRef.current;
    pushHistory();
    const temp = document.createElement('canvas');
    if (kind === 'rotate') {
      temp.width = source.height; temp.height = source.width;
      const ctx = temp.getContext('2d'); ctx.translate(temp.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(source, 0, 0);
    } else {
      temp.width = source.width; temp.height = source.height;
      const ctx = temp.getContext('2d'); ctx.translate(temp.width, 0); ctx.scale(-1, 1); ctx.drawImage(source, 0, 0);
    }
    source.width = temp.width; source.height = temp.height; source.getContext('2d').drawImage(temp, 0, 0);
    maskRef.current = new Uint8Array(source.width * source.height);
    setStatus(kind === 'rotate' ? 'Photo rotated.' : 'Photo flipped horizontally.'); requestAnimationFrame(drawPreview);
  };

  const startCamera = async () => {
    setCameraError(''); setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1920 } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
    } catch { setCameraError('Camera access was blocked or no camera was found. Allow camera permission and try again.'); }
  };

  const closeCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop()); streamRef.current = null; setCameraOpen(false);
  };

  const capturePhoto = async () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const capture = document.createElement('canvas');
    const [width, height] = fitDimensions(video.videoWidth, video.videoHeight);
    capture.width = width; capture.height = height; capture.getContext('2d').drawImage(video, 0, 0, width, height);
    const dataUrl = capture.toDataURL('image/jpeg', 0.94);
    await loadDataUrl(dataUrl, { resetHistory: true }); originalRef.current = dataUrl;
    setStatus('Camera photo captured and ready to edit.'); closeCamera();
  };

  const pointFromEvent = (event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: Math.max(0, Math.min(canvasRef.current.width - 1, (event.clientX - rect.left) * canvasRef.current.width / rect.width)), y: Math.max(0, Math.min(canvasRef.current.height - 1, (event.clientY - rect.top) * canvasRef.current.height / rect.height)) };
  };

  const paintMask = (from, to) => {
    const source = sourceRef.current; const mask = maskRef.current;
    if (!mask) return;
    const radius = Math.max(2, brushSize * source.width / Math.max(320, canvasRef.current.getBoundingClientRect().width) / 2);
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)));
    for (let step = 0; step <= steps; step += 1) {
      const cx = from.x + (to.x - from.x) * step / steps; const cy = from.y + (to.y - from.y) * step / steps;
      const minX = Math.max(0, Math.floor(cx - radius)); const maxX = Math.min(source.width - 1, Math.ceil(cx + radius));
      const minY = Math.max(0, Math.floor(cy - radius)); const maxY = Math.min(source.height - 1, Math.ceil(cy + radius));
      for (let y = minY; y <= maxY; y += 1) for (let x = minX; x <= maxX; x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) mask[y * source.width + x] = selectionMode === 'erase' ? 0 : 1;
      }
    }
    drawPreview();
  };

  const pointerDown = (event) => {
    if (!ready || activeTab !== 'retouch') return;
    const point = pointFromEvent(event);
    if (selectionMode === 'magic') {
      selectConnectedArea(point);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId); drawingRef.current = true;
    lastPointRef.current = point; paintMask(point, point);
  };
  const pointerMove = (event) => { if (!drawingRef.current) return; const point = pointFromEvent(event); paintMask(lastPointRef.current, point); lastPointRef.current = point; };
  const pointerUp = () => { drawingRef.current = false; lastPointRef.current = null; };
  const hasSelection = () => Boolean(maskRef.current?.some(Boolean));

  const selectConnectedArea = (point) => {
    const source = sourceRef.current; const ctx = source.getContext('2d');
    const image = ctx.getImageData(0, 0, source.width, source.height);
    const x = Math.round(point.x); const y = Math.round(point.y); const seed = y * source.width + x; const p = seed * 4;
    const reference = [image.data[p], image.data[p + 1], image.data[p + 2]];
    const selected = new Uint8Array(source.width * source.height); const visited = new Uint8Array(selected.length); const queue = [seed]; visited[seed] = 1;
    const threshold = magicTolerance * 3.2; let head = 0;
    while (head < queue.length) {
      const i = queue[head++]; const pixel = i * 4;
      const distance = Math.sqrt((image.data[pixel] - reference[0]) ** 2 + (image.data[pixel + 1] - reference[1]) ** 2 + (image.data[pixel + 2] - reference[2]) ** 2);
      if (distance > threshold) continue;
      selected[i] = 1;
      const px = i % source.width; const py = Math.floor(i / source.width);
      const neighbours = [px > 0 ? i - 1 : -1, px + 1 < source.width ? i + 1 : -1, py > 0 ? i - source.width : -1, py + 1 < source.height ? i + source.width : -1];
      neighbours.forEach((next) => { if (next >= 0 && !visited[next]) { visited[next] = 1; queue.push(next); } });
    }
    maskRef.current = selected; drawPreview(); setStatus('Connected area analyzed and selected. Refine it with the brush or erase mask tool.');
  };

  const analyzeMainSubject = () => {
    const source = sourceRef.current; const image = source.getContext('2d').getImageData(0, 0, source.width, source.height);
    const background = detectEdgeBackground(image, source.width, source.height, backgroundTolerance);
    const subject = new Uint8Array(background.length);
    for (let i = 0; i < background.length; i += 1) subject[i] = background[i] ? 0 : 1;
    maskRef.current = subject; drawPreview(); setSelectionMode('paint');
    setStatus('Main subject analyzed and selected. Paint or erase the purple mask to refine it before removal.');
  };

  const recolorSelection = () => {
    if (!hasSelection()) { setStatus('Brush over an object first, then apply a color.'); return; }
    pushHistory();
    const source = sourceRef.current; const ctx = source.getContext('2d'); const image = ctx.getImageData(0, 0, source.width, source.height);
    const rgb = [1, 3, 5].map((start) => parseInt(recolor.slice(start, start + 2), 16)); const strength = recolorStrength / 100;
    for (let i = 0; i < maskRef.current.length; i += 1) {
      if (!maskRef.current[i]) continue;
      const p = i * 4; const luminance = (image.data[p] * 0.2126 + image.data[p + 1] * 0.7152 + image.data[p + 2] * 0.0722) / 128;
      for (let channel = 0; channel < 3; channel += 1) image.data[p + channel] = image.data[p + channel] * (1 - strength) + Math.min(255, rgb[channel] * luminance) * strength;
    }
    ctx.putImageData(image, 0, 0); clearSelection(); setStatus('Selected object recolored while preserving its shading.');
  };

  const removeSelection = () => {
    if (!hasSelection()) { setStatus('Brush over the area you want to remove first.'); return; }
    pushHistory();
    const source = sourceRef.current; const ctx = source.getContext('2d'); const image = ctx.getImageData(0, 0, source.width, source.height);
    const mask = maskRef.current; const known = new Uint8Array(mask.length); const queue = [];
    for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
      const i = y * source.width + x;
      if (!mask[i]) { known[i] = 1; continue; }
      if ((x > 0 && !mask[i - 1]) || (x + 1 < source.width && !mask[i + 1]) || (y > 0 && !mask[i - source.width]) || (y + 1 < source.height && !mask[i + source.width])) queue.push(i);
    }
    let head = 0;
    while (head < queue.length) {
      const i = queue[head++]; if (known[i]) continue;
      const x = i % source.width; const y = Math.floor(i / source.width);
      let r = 0; let g = 0; let b = 0; let a = 0; let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= source.width || ny >= source.height || (!dx && !dy)) continue;
        const ni = ny * source.width + nx;
        if (known[ni]) { const p = ni * 4; r += image.data[p]; g += image.data[p + 1]; b += image.data[p + 2]; a += image.data[p + 3]; count += 1; }
      }
      if (!count) { queue.push(i); continue; }
      const p = i * 4; image.data[p] = r / count; image.data[p + 1] = g / count; image.data[p + 2] = b / count; image.data[p + 3] = a / count; known[i] = 1;
      if (x > 0 && mask[i - 1] && !known[i - 1]) queue.push(i - 1); if (x + 1 < source.width && mask[i + 1] && !known[i + 1]) queue.push(i + 1);
      if (y > 0 && mask[i - source.width] && !known[i - source.width]) queue.push(i - source.width); if (y + 1 < source.height && mask[i + source.width] && !known[i + source.width]) queue.push(i + source.width);
    }
    ctx.putImageData(image, 0, 0); clearSelection(); setStatus('Selected area removed and filled from its surrounding pixels.');
  };

  const loadBackground = (file) => {
    if (!file?.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => { const image = new Image(); image.onload = () => { setBackgroundImage(image); setBackgroundType('image'); setStatus('Custom background loaded. Adjust detection and apply when ready.'); }; image.src = reader.result; };
    reader.readAsDataURL(file);
  };

  const replaceBackground = () => {
    const source = sourceRef.current; if (!source.width) return;
    const ctx = source.getContext('2d'); const foreground = ctx.getImageData(0, 0, source.width, source.height);
    const bgCanvas = document.createElement('canvas'); bgCanvas.width = source.width; bgCanvas.height = source.height; const bgCtx = bgCanvas.getContext('2d');
    if (backgroundType === 'image' && backgroundImage) {
      const scale = Math.max(source.width / backgroundImage.width, source.height / backgroundImage.height); const w = backgroundImage.width * scale; const h = backgroundImage.height * scale;
      bgCtx.drawImage(backgroundImage, (source.width - w) / 2, (source.height - h) / 2, w, h);
    } else { bgCtx.fillStyle = backgroundColor; bgCtx.fillRect(0, 0, source.width, source.height); }
    const bg = bgCtx.getImageData(0, 0, source.width, source.height);
    let remove;
    if (backgroundDetectionMode === 'selection') {
      if (!hasSelection()) {
        setStatus('No painted background area found. Choose Paint background, mark the area, then return here.');
        return;
      }
      remove = maskRef.current.slice();
    } else {
      remove = detectEdgeBackground(foreground, source.width, source.height, backgroundTolerance);
    }
    pushHistory();
    let replacedPixels = 0;
    for (let i = 0; i < remove.length; i += 1) if (remove[i]) {
      const p = i * 4; foreground.data[p] = bg.data[p]; foreground.data[p + 1] = bg.data[p + 1]; foreground.data[p + 2] = bg.data[p + 2]; foreground.data[p + 3] = 255; replacedPixels += 1;
    }
    if (!replacedPixels) {
      historyRef.current.pop(); updateHistoryState();
      setStatus('No background was detected. Increase Background detection and try again.');
      return;
    }
    ctx.putImageData(foreground, 0, 0); clearSelection(); setStatus('Background color replaced successfully. Undo and adjust detection if the subject edges need refinement.'); requestAnimationFrame(drawPreview);
  };

  const download = () => {
    if (!ready) return;
    const exportCanvas = document.createElement('canvas'); exportCanvas.width = sourceRef.current.width; exportCanvas.height = sourceRef.current.height;
    const ctx = exportCanvas.getContext('2d'); ctx.filter = filterString(adjustments); ctx.drawImage(sourceRef.current, 0, 0);
    const link = document.createElement('a'); link.href = exportCanvas.toDataURL('image/png'); link.download = `vidgrab-photo-${Date.now()}.png`; link.click(); setStatus('Final image downloaded as PNG.');
  };

  const tabs = [['adjust', 'Adjust'], ['filters', 'Filters'], ['background', 'Background'], ['retouch', 'Retouch']];

  return (
    <section className="min-h-[calc(100vh-4rem)] bg-slate-950 text-white">
      <div className="mx-auto max-w-[1500px] px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div><div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-violet-300"><span className="h-2 w-2 rounded-full bg-violet-400 shadow-[0_0_16px_#a78bfa]"/>Live studio</div><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Photo Lab</h1><p className="mt-1 max-w-2xl text-sm text-slate-400">Capture, refine, retouch, and export—your photos stay on this device.</p></div>
          <div className="flex flex-wrap gap-2"><button className="editor-btn" onClick={() => fileRef.current?.click()}><Icon name="upload"/> Upload photo</button><button className="editor-btn" onClick={startCamera}><Icon name="camera"/> Open camera</button><input ref={fileRef} className="hidden" type="file" accept="image/*" onChange={(e) => openImageFile(e.target.files?.[0])}/></div>
        </div>

        <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-900 shadow-2xl shadow-black/30">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-3 py-3 sm:px-5">
            <div className="flex items-center gap-1"><button className="editor-icon-btn" onClick={undo} disabled={!historyState.undo} title="Undo"><Icon name="undo"/><span className="hidden sm:inline">Undo</span></button><button className="editor-icon-btn" onClick={redo} disabled={!historyState.redo} title="Redo"><Icon name="redo"/><span className="hidden sm:inline">Redo</span></button><button className="editor-icon-btn" onClick={resetAll} disabled={!ready} title="Reset"><Icon name="reset"/><span className="hidden sm:inline">Reset</span></button></div>
            <div className="hidden text-xs text-slate-500 lg:block">{ready ? `${sourceRef.current.width} × ${sourceRef.current.height}px` : 'No image loaded'}</div>
            <button className="editor-btn editor-btn-primary" onClick={download} disabled={!ready}><Icon name="download"/> Download PNG</button>
          </div>

          <div className="grid min-h-[520px] xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="relative flex min-h-[330px] items-center justify-center overflow-hidden bg-[#0b1020] p-3 sm:min-h-[460px] sm:p-8" style={{ backgroundImage: 'radial-gradient(circle at 50% 40%, rgba(124,58,237,.13), transparent 40%), linear-gradient(45deg, rgba(255,255,255,.025) 25%, transparent 25%, transparent 75%, rgba(255,255,255,.025) 75%), linear-gradient(45deg, rgba(255,255,255,.025) 25%, transparent 25%, transparent 75%, rgba(255,255,255,.025) 75%)', backgroundSize: 'auto, 24px 24px, 24px 24px', backgroundPosition: '0 0, 0 0, 12px 12px' }}>
              {!ready && <div className="max-w-md text-center"><div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-violet-400/20 bg-violet-500/10 text-violet-300"><Icon name="image" className="h-9 w-9"/></div><h2 className="text-xl font-semibold">Bring a photo into the studio</h2><p className="mt-2 text-sm leading-6 text-slate-400">Upload from your device or capture a fresh shot. JPG, PNG, WebP and most browser-supported images work.</p><div className="mt-5 flex justify-center gap-2"><button className="editor-btn editor-btn-primary" onClick={() => fileRef.current?.click()}>Choose photo</button><button className="editor-btn" onClick={startCamera}>Use camera</button></div></div>}
              <canvas ref={canvasRef} className={`max-h-[56vh] max-w-full rounded-lg object-contain shadow-2xl touch-none sm:max-h-[68vh] ${ready ? 'block' : 'hidden'} ${activeTab === 'retouch' ? 'cursor-crosshair' : ''}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}/>
              {ready && activeTab === 'retouch' && <div className="pointer-events-none absolute bottom-3 left-1/2 w-max max-w-[90%] -translate-x-1/2 rounded-full border border-white/10 bg-slate-950/80 px-3 py-2 text-center text-[11px] text-slate-300 backdrop-blur sm:bottom-5 sm:px-4 sm:text-xs">{selectionMode === 'magic' ? 'Tap an object or area to analyze it' : 'Brush over the object or area you want to edit'}</div>}
            </div>

            <aside className="border-t border-white/10 bg-slate-900 xl:border-l xl:border-t-0">
              <div className="sticky top-16 z-10 grid grid-cols-4 border-b border-white/10 bg-slate-900 px-1 pt-2 sm:px-2">{tabs.map(([id, label]) => <button key={id} onClick={() => setActiveTab(id)} className={`border-b-2 px-0.5 py-3 text-[11px] font-semibold transition sm:px-1 sm:text-sm ${activeTab === id ? 'border-violet-400 text-white' : 'border-transparent text-slate-500 hover:text-slate-300'}`}>{label}</button>)}</div>
              <div className="overflow-y-auto p-4 sm:p-5 xl:max-h-[690px]">
                {!ready && <p className="rounded-xl border border-white/10 bg-white/[.03] p-4 text-sm leading-6 text-slate-400">Editor controls will activate after you add a photo.</p>}
                {ready && activeTab === 'adjust' && <div className="space-y-6"><div><h3 className="editor-section-title">Transform</h3><div className="grid grid-cols-2 gap-2"><button className="editor-btn" onClick={() => transform('rotate')}><Icon name="rotate"/> Rotate 90°</button><button className="editor-btn" onClick={() => transform('flip')}><Icon name="flip"/> Flip</button></div></div><div className="space-y-4"><h3 className="editor-section-title">Light & color</h3>{SLIDERS.slice(0, 5).map(([key, label, min, max, suffix]) => <Slider key={key} label={label} value={adjustments[key]} min={min} max={max} suffix={suffix} onChange={(value) => { setAdjustments((current) => ({ ...current, [key]: value })); setSelectedPreset('Custom'); }}/>)}</div><button className="editor-btn editor-btn-primary w-full" onClick={flattenAdjustments}>Apply adjustments</button></div>}
                {ready && activeTab === 'filters' && <div className="space-y-6"><div><h3 className="editor-section-title">Looks</h3><div className="grid grid-cols-3 gap-2">{PRESETS.map((preset) => <button key={preset.name} onClick={() => { setAdjustments(preset.values); setSelectedPreset(preset.name); }} className={`rounded-xl border p-2 text-left transition ${selectedPreset === preset.name ? 'border-violet-400 bg-violet-500/10' : 'border-white/10 bg-white/[.025] hover:border-white/20'}`}><span className={`mb-2 block h-14 rounded-lg bg-gradient-to-br ${preset.swatch}`}/><span className="text-xs font-medium">{preset.name}</span></button>)}</div></div><div className="space-y-4"><h3 className="editor-section-title">Fine tune</h3>{SLIDERS.slice(5).map(([key, label, min, max, suffix]) => <Slider key={key} label={label} value={adjustments[key]} min={min} max={max} suffix={suffix} onChange={(value) => { setAdjustments((current) => ({ ...current, [key]: value })); setSelectedPreset('Custom'); }}/>)}</div><button className="editor-btn editor-btn-primary w-full" onClick={flattenAdjustments}>Apply filter</button></div>}
                {ready && activeTab === 'background' && (
                  <div className="space-y-6">
                    <div>
                      <h3 className="editor-section-title">New background</h3>
                      <div className="grid grid-cols-2 gap-2">
                        <button onClick={() => setBackgroundType('color')} className={`editor-choice ${backgroundType === 'color' ? 'editor-choice-active' : ''}`}><span className="h-8 w-8 rounded-lg border border-white/20" style={{ backgroundColor }}/><span>Solid color</span></button>
                        <button onClick={() => backgroundFileRef.current?.click()} className={`editor-choice ${backgroundType === 'image' ? 'editor-choice-active' : ''}`}><Icon name="image"/><span>Custom image</span></button>
                      </div>
                      <input ref={backgroundFileRef} className="hidden" type="file" accept="image/*" onChange={(e) => loadBackground(e.target.files?.[0])}/>
                    </div>
                    {backgroundType === 'color' && (
                      <div>
                        <span className="mb-2 block text-xs font-medium text-slate-400">Choose background color</span>
                        <div className="mb-3 grid grid-cols-6 gap-2">
                          {['#ffffff', '#e0f2fe', '#dcfce7', '#fef3c7', '#fce7f3', '#111827'].map((color) => <button key={color} aria-label={`Use ${color}`} onClick={() => setBackgroundColor(color)} className={`aspect-square rounded-lg border-2 transition ${backgroundColor === color ? 'border-violet-400 ring-2 ring-violet-400/20' : 'border-white/10'}`} style={{ backgroundColor: color }}/>) }
                        </div>
                        <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[.025] p-3">
                          <input aria-label="Background color picker" type="color" value={backgroundColor} onChange={(e) => setBackgroundColor(e.target.value)} className="h-10 w-12 shrink-0 cursor-pointer rounded border-0 bg-transparent"/>
                          <input aria-label="Background hex color" value={backgroundColor} maxLength={7} onChange={(e) => { if (/^#[0-9a-f]{0,6}$/i.test(e.target.value)) setBackgroundColor(e.target.value); }} onBlur={() => { if (!/^#[0-9a-f]{6}$/i.test(backgroundColor)) setBackgroundColor('#e0f2fe'); }} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-3 py-2 font-mono text-sm uppercase text-slate-200 outline-none focus:border-violet-400"/>
                        </div>
                      </div>
                    )}
                    {backgroundType === 'image' && <div className="rounded-xl border border-dashed border-white/15 p-4 text-center text-sm text-slate-400">{backgroundImage ? 'Custom background ready' : 'Choose an image to use behind your subject'}<button className="mt-3 block w-full text-violet-300 hover:text-violet-200" onClick={() => backgroundFileRef.current?.click()}>Choose background</button></div>}
                    <div>
                      <h3 className="editor-section-title">Area to replace</h3>
                      <div className="grid grid-cols-2 gap-2">
                        <button className={`editor-btn ${backgroundDetectionMode === 'auto' ? 'ring-1 ring-violet-400 bg-violet-500/10 text-violet-200' : ''}`} onClick={() => setBackgroundDetectionMode('auto')}>Auto detect</button>
                        <button className={`editor-btn ${backgroundDetectionMode === 'selection' ? 'ring-1 ring-violet-400 bg-violet-500/10 text-violet-200' : ''}`} onClick={() => setBackgroundDetectionMode('selection')}>Painted area</button>
                      </div>
                    </div>
                    {backgroundDetectionMode === 'auto' ? <><Slider label="Background detection" value={backgroundTolerance} min={8} max={75} suffix="" onChange={setBackgroundTolerance}/><p className="text-xs leading-5 text-slate-500">The improved detector analyzes each corner separately, which works better with camera photos and uneven lighting.</p></> : <div className="rounded-xl border border-white/10 bg-white/[.025] p-4 text-xs leading-5 text-slate-400"><p>For difficult photos, manually paint only the background you want to replace.</p><button className="mt-3 font-semibold text-violet-300 hover:text-violet-200" onClick={() => { setActiveTab('retouch'); setSelectionMode('paint'); setStatus('Paint the background area in purple, then return to Background and apply it.'); }}>Paint background area →</button></div>}
                    <button className="editor-btn editor-btn-primary w-full" disabled={backgroundType === 'image' && !backgroundImage} onClick={replaceBackground}>Apply new background</button>
                  </div>
                )}
                {ready && activeTab === 'retouch' && (
                  <div className="space-y-6">
                    <div className="rounded-2xl border border-violet-400/20 bg-violet-500/[.07] p-4">
                      <div className="mb-2 flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-500 text-xs font-bold">1</span><h3 className="text-sm font-semibold">Analyze or select an object</h3></div>
                      <p className="mb-4 text-xs leading-5 text-slate-400">Start with automatic subject analysis, tap a similarly colored area, or paint the selection yourself.</p>
                      <button className="editor-btn editor-btn-primary mb-2 w-full" onClick={analyzeMainSubject}>Analyze main subject</button>
                      <div className="grid grid-cols-3 gap-2">
                        <button className={`editor-btn px-2 ${selectionMode === 'magic' ? 'ring-1 ring-violet-400 bg-violet-500/10 text-violet-200' : ''}`} onClick={() => { setSelectionMode('magic'); setStatus('Tap the object or area on the photo to analyze and select it.'); }}>Smart tap</button>
                        <button className={`editor-btn px-2 ${selectionMode === 'paint' ? 'ring-1 ring-violet-400 bg-violet-500/10 text-violet-200' : ''}`} onClick={() => setSelectionMode('paint')}><Icon name="brush" className="h-4 w-4"/> Brush</button>
                        <button className={`editor-btn px-2 ${selectionMode === 'erase' ? 'ring-1 ring-violet-400 bg-violet-500/10 text-violet-200' : ''}`} onClick={() => setSelectionMode('erase')}>Refine</button>
                      </div>
                    </div>
                    {selectionMode === 'magic' ? <Slider label="Smart selection range" value={magicTolerance} min={5} max={70} suffix="" onChange={setMagicTolerance}/> : <Slider label="Brush size" value={brushSize} min={8} max={120} suffix="px" onChange={setBrushSize}/>}
                    <button className="w-full text-center text-xs font-medium text-slate-400 hover:text-white" onClick={clearSelection}>Clear selection</button>
                    <div className="border-t border-white/10 pt-5">
                      <div className="mb-3 flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-700 text-xs font-bold">2</span><h3 className="text-sm font-semibold">Apply an action</h3></div>
                      <h3 className="editor-section-title">Recolor selected object</h3>
                      <div className="mb-4 flex items-center gap-3"><input type="color" value={recolor} onChange={(e) => setRecolor(e.target.value)} className="h-11 w-16 cursor-pointer rounded border-0 bg-transparent"/><span className="font-mono text-sm uppercase text-slate-300">{recolor}</span></div>
                      <Slider label="Color strength" value={recolorStrength} min={10} max={100} suffix="%" onChange={setRecolorStrength}/>
                      <button className="editor-btn mt-4 w-full" onClick={recolorSelection}>Apply color to selection</button>
                    </div>
                    <div className="border-t border-white/10 pt-5">
                      <h3 className="editor-section-title">Remove selected object or area</h3>
                      <p className="mb-4 text-xs leading-5 text-slate-500">After analysis, refine the purple mask if needed. Removal fills the selected region using colors and texture from nearby pixels.</p>
                      <button className="editor-btn w-full border-rose-400/30 text-rose-200 hover:bg-rose-500/10" onClick={removeSelection}>Remove selected object</button>
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>
          <div className="flex items-center gap-2 border-t border-white/10 px-5 py-3 text-xs text-slate-400"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"/><span className="truncate">{status}</span></div>
        </div>
      </div>

      {cameraOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Camera capture"><div className="w-full max-w-3xl overflow-hidden rounded-3xl border border-white/10 bg-slate-900 shadow-2xl"><div className="flex items-center justify-between border-b border-white/10 px-5 py-4"><div><h2 className="font-semibold">Camera capture</h2><p className="text-xs text-slate-400">Frame your photo, then press Capture.</p></div><button className="editor-icon-btn" onClick={closeCamera} aria-label="Close camera"><Icon name="close"/></button></div><div className="relative aspect-video bg-black"><video ref={videoRef} autoPlay muted playsInline className="h-full w-full object-contain"/>{cameraError && <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-rose-200">{cameraError}</div>}</div><div className="flex justify-end gap-2 p-4"><button className="editor-btn" onClick={closeCamera}>Cancel</button><button className="editor-btn editor-btn-primary" onClick={capturePhoto} disabled={Boolean(cameraError)}><Icon name="camera"/> Capture photo</button></div></div></div>}
    </section>
  );
}

function Slider({ label, value, min, max, suffix, onChange }) {
  return <label className="block"><span className="mb-2 flex items-center justify-between text-xs"><span className="font-medium text-slate-300">{label}</span><span className="font-mono text-slate-500">{value}{suffix}</span></span><input className="editor-range" type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))}/></label>;
}
