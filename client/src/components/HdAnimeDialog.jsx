import { useEffect, useRef, useState } from 'react';
import FileDropzone from './FileDropzone.jsx';
import ErrorAlert from './ErrorAlert.jsx';
import { analyzeAnimationVideo, renderAnalyzedVideo, discardVideoAnalysis } from '../services/api.js';

export default function HdAnimeDialog({ onClose, onCreated }) {
  const dialog = useRef(null);
  const analysisRef = useRef(null);
  const [file, setFile] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('retain');
  const [resolution, setResolution] = useState('720');
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState(null);

  useEffect(() => {
    dialog.current.showModal();
    return () => {
      if (analysisRef.current) discardVideoAnalysis(analysisRef.current).catch(() => {});
    };
  }, []);

  const chooseFile = (next) => {
    if (analysisRef.current) discardVideoAnalysis(analysisRef.current).catch(() => {});
    analysisRef.current = null;
    setAnalysis(null); setSelected(null); setFile(next); setError(null);
  };
  const analyze = async () => {
    setBusy(true); setError(null); setPercent(0);
    try {
      const result = await analyzeAnimationVideo(file, (event) => {
        if (event.total) setPercent(Math.round(event.loaded / event.total * 100));
      });
      analysisRef.current = result.id;
      setAnalysis(result); setSelected(result.suggestions[0].id);
    } catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  };
  const render = async () => {
    setBusy(true); setError(null);
    try {
      const job = await renderAnalyzedVideo(analysis.id, selected, resolution, mode);
      analysisRef.current = null;
      onCreated(job, file);
    } catch (e) { setError(e.response?.data?.message || e.message); }
    finally { setBusy(false); }
  };

  return (
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="w-[min(52rem,95vw)] max-h-[90vh] rounded-xl p-6 backdrop:bg-black/50">
      <div className="flex justify-between gap-4 items-start">
        <div><h2 className="text-xl font-semibold">HD anime & character styles</h2>
          <p className="mt-2 text-sm text-slate-600">Upload, analyze the clip, then choose a suggested look.</p></div>
        <button aria-label="Close HD animation" disabled={busy} onClick={onClose} className="btn-ghost">Close</button>
      </div>
      <fieldset className="flex flex-wrap gap-4 my-5" disabled={busy}>
        <legend className="sr-only">Character mode</legend>
        <label><input type="radio" checked={mode === 'retain'} onChange={() => setMode('retain')} /> Keep original person</label>
        <label><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace with another character</label>
      </fieldset>
      {mode === 'replace' && <div role="status" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900 mb-4">
        Character replacement is not available on this server. It needs a separate character-conditioned video model
        and more capable hardware. The presets below change the original person's anime style; they do not replace identity or clothing.
      </div>}
      <FileDropzone value={file} onChange={chooseFile} disabled={busy} />
      <p className="my-3 text-xs text-slate-500">HD rendering supports up to 600 source frames (about 20 seconds at 30 fps).
        CPU rendering can take hours. Try a 2–3 second clip first.</p>
      {!analysis && <button disabled={!file || busy} onClick={analyze} className="btn-primary my-3">
        {busy ? percent < 100 ? `Uploading ${percent}%` : 'Analyzing frames…' : 'Analyze video & suggest styles'}
      </button>}
      {analysis && <div className="space-y-4 mt-5">
        <p className="text-sm text-slate-600">{analysis.metadata.sourceWidth} × {analysis.metadata.sourceHeight} ·
          {' '}{analysis.metadata.duration.toFixed(2)} seconds · {analysis.metadata.hasAudio ? 'Audio track detected' : 'Silent video'}</p>
        <p className="text-xs text-slate-500">{analysis.method}</p>
        <fieldset className="grid sm:grid-cols-2 gap-3" disabled={busy}>
          <legend className="text-sm font-semibold mb-2">Suggested character styles</legend>
          {analysis.suggestions.map((preset, index) => <label key={preset.id}
            className={`rounded-lg border-2 p-4 cursor-pointer ${selected === preset.id ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
            <input type="radio" name="character" checked={selected === preset.id} onChange={() => setSelected(preset.id)} />
            <span className="ml-2 font-semibold">{preset.name}</span>
            {index === 0 && <span className="block text-xs text-brand-700 mt-1">Suggested for this clip</span>}
            <div className="flex gap-1 my-2" aria-label="Style color palette">{preset.colors.map((color) => <span key={color} style={{ backgroundColor: color }} className="w-8 h-3 rounded" />)}</div>
            <p className="text-sm">{preset.description}</p><p className="text-xs mt-2 text-slate-500">{preset.reason}</p>
          </label>)}
        </fieldset>
        <label className="block text-sm">Output size
          <select value={resolution} onChange={(e) => setResolution(e.target.value)} disabled={busy} className="border rounded-lg p-2 ml-3">
            <option value="720">HD · fit within 1280 × 720</option>
            <option value="1080">Full HD · fit within 1920 × 1080</option>
          </select>
        </label>
        <p className="text-xs text-slate-500">Portrait dimensions are swapped. Framing is preserved without cropping.
          Low-resolution sources cannot recover missing detail. Neural tiles can introduce texture differences or flicker.</p>
        <button onClick={render} disabled={busy || mode !== 'retain' || !selected} className="btn-primary">
          {busy ? 'Starting render…' : 'Render selected style in HD'}
        </button>
      </div>}
      {error && <div className="mt-4"><ErrorAlert message={error} /></div>}
    </dialog>
  );
}
