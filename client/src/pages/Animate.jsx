import { useEffect, useState } from 'react';
import FileDropzone from '../components/FileDropzone.jsx';
import StylePicker from '../components/StylePicker.jsx';
import HdAnimeDialog from '../components/HdAnimeDialog.jsx';
import ErrorAlert from '../components/ErrorAlert.jsx';
import { fetchStyles, stylizeVideo, fetchStylizeJob, cancelStylizeJob, resolveStylizedUrl } from '../services/api.js';
import { isValidUrl, formatBytes } from '../utils/validators.js';

const STORAGE_KEY = 'vidgrab-animation-job';
const isPending = (job) => job && ['queued', 'processing'].includes(job.status);
const messageOf = (error) => error?.response?.data?.message || error.message;
const STAGES = { queued: 'Waiting for the current conversion', preparing: 'Reading video and loading the model',
  downloading: 'Downloading the source clip', animating: 'Drawing animation frames',
  filtering: 'Applying the selected filter', encoding: 'Finishing the MP4',
  'animating-hd': 'Rendering HD neural tiles', synchronizing: 'Restoring and verifying original frame timing' };

export default function Animate() {
  const [styles, setStyles] = useState([]);
  const [stylesError, setStylesError] = useState(null);
  const [source, setSource] = useState('file');
  const [file, setFile] = useState(null);
  const [originalUrl, setOriginalUrl] = useState(null);
  const [url, setUrl] = useState('');
  const [style, setStyle] = useState('anime');
  const [strength, setStrength] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState(null);
  const [job, setJob] = useState(null);
  const [hdOpen, setHdOpen] = useState(false);
  const [resumeId, setResumeId] = useState(() => sessionStorage.getItem(STORAGE_KEY));
  const busy = uploading || isPending(job) || !!resumeId;

  useEffect(() => {
    const controller = new AbortController();
    fetchStyles().then((data) => { if (!controller.signal.aborted) setStyles(data.styles); })
      .catch((e) => { if (!controller.signal.aborted) setStylesError(messageOf(e)); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!file) { setOriginalUrl(null); return; }
    const localUrl = URL.createObjectURL(file);
    setOriginalUrl(localUrl);
    return () => URL.revokeObjectURL(localUrl);
  }, [file]);

  const pollId = resumeId || (isPending(job) ? job.id : null);
  useEffect(() => {
    if (!pollId) return;
    const controller = new AbortController();
    let timer, failures = 0;
    const poll = async () => {
      try {
        const updated = await fetchStylizeJob(pollId, controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        setJob(updated);
        setResumeId(null);
        setError(null);
        if (!isPending(updated)) sessionStorage.removeItem(STORAGE_KEY);
        else timer = setTimeout(poll, 3000);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e?.response?.status === 404) {
          sessionStorage.removeItem(STORAGE_KEY);
          setResumeId(null);
          setJob(null);
          setError(messageOf(e));
        } else {
          failures++;
          setError('Connection interrupted. Retrying job status; your conversion may still be running.');
          timer = setTimeout(poll, Math.min(15000, 3000 * failures));
        }
      }
    };
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [pollId]);

  const handleSubmit = async () => {
    setError(null); setJob(null); setUploadPct(0); setUploading(true);
    try {
      const created = await stylizeVideo(
        source === 'file' ? { file, style, strength } : { url, style, strength },
        { onUploadProgress: (e) => { if (e.total) setUploadPct(Math.round(e.loaded / e.total * 100)); } },
      );
      sessionStorage.setItem(STORAGE_KEY, created.id);
      setJob(created);
    } catch (e) { setError(messageOf(e)); }
    finally { setUploading(false); }
  };

  const cancel = async () => {
    try {
      setJob(await cancelStylizeJob(job?.id || resumeId));
      setResumeId(null);
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) { setError(messageOf(e)); }
  };

  const result = job?.status === 'completed' ? job : null;
  const styleAvailable = styles.find((s) => s.id === style)?.available !== false;
  const canSubmit = !busy && styles.length > 0 && styleAvailable && (source === 'file' ? !!file : isValidUrl(url));

  return (
    <section className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900">Video to animation</h1>
        <p className="mt-2 text-slate-600">Redraw your clip with AI while keeping its motion, framing, and audio.</p>
        <p className="mt-3 text-sm text-slate-500 max-w-3xl">
          Best for faces and portrait clips. Upload phone videos or use a video URL.
          Standard mode: up to 2 minutes and 250 MB, with 512-pixel output. Use HD anime for larger output and source-frame timing.
          AI can change fine details and may flicker in fast-moving scenes. Start with a short sample.
        </p>
        <button disabled={busy} onClick={() => setHdOpen(true)} className="btn-primary mt-5">HD anime & character styles</button>
      </header>
      {hdOpen && <HdAnimeDialog onClose={() => setHdOpen(false)} onCreated={(created, selectedFile) => {
        setFile(selectedFile); setSource('file'); setJob(created); setError(null); setHdOpen(false);
        sessionStorage.setItem(STORAGE_KEY, created.id);
      }} />}

      {stylesError && <ErrorAlert title="Couldn't load styles" message={stylesError} />}
      {error && <div className="mb-4"><ErrorAlert message={error} onDismiss={() => setError(null)} /></div>}
      {job?.status === 'failed' && <div className="mb-4"><ErrorAlert title="Conversion failed" message={job.message} /></div>}
      {job?.status === 'cancelled' && <p role="status" className="mb-4 text-slate-600">Conversion cancelled.</p>}

      {!result && (
        <div className="space-y-6">
          <div className="card p-5">
            <div role="tablist" className="flex gap-2 mb-4">
              {[['file', 'Upload video'], ['url', 'Video URL']].map(([id, label]) => (
                <button key={id} role="tab" aria-selected={source === id} disabled={busy}
                  onClick={() => setSource(id)} className={source === id ? 'btn-primary' : 'btn-ghost'}>{label}</button>
              ))}
            </div>
            {source === 'file' ? <FileDropzone value={file} onChange={setFile} disabled={busy} /> : (
              <label className="block text-sm text-slate-700">YouTube clip or other supported video URL
                <input type="url" value={url} disabled={busy} onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://..." className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
            )}
          </div>
          <StylePicker styles={styles} value={style} onChange={setStyle} disabled={busy} />
          {style === 'anime' && (
            <label className="card p-5 block text-sm text-slate-700">
              Animation strength: {Math.round(strength * 100)}%
              <input className="block w-full mt-3" type="range" min="0.3" max="1" step="0.05"
                value={strength} disabled={busy} onChange={(e) => setStrength(Number(e.target.value))} />
              <span className="block mt-2 text-xs text-slate-500">Lower values retain more original detail; higher values give a stronger redraw.</span>
            </label>
          )}
          <div className="card p-5">
            {busy ? (
              <div role="status" aria-live="polite">
                <p>{uploading ? `Uploading… ${uploadPct}%` : STAGES[job?.stage] || 'Restoring your conversion'}</p>
                <progress className="w-full mt-3" max="100" value={uploading ? uploadPct : job?.progress || 0} />
                <p className="text-sm text-slate-500 mt-2">
                  {uploading ? 'Keep this page open until upload finishes.' : `${job?.progress || 0}% · CPU processing can take several minutes. You can return to this tab later.`}
                </p>
                {!uploading && <button onClick={cancel} className="btn-ghost mt-3">Cancel conversion</button>}
              </div>
            ) : <button onClick={handleSubmit} disabled={!canSubmit} className="btn-primary">Convert video</button>}
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {originalUrl && source === 'file' && <div className="card p-4">
              <h2 className="font-semibold mb-3">Original</h2>
              <video src={originalUrl} controls playsInline className="w-full max-h-[32rem] bg-black rounded-lg" />
              <p className="mt-2 text-xs text-slate-500">Some phone codecs cannot preview in this browser even though conversion supports them.</p>
            </div>}
            <div className="card p-4">
              <h2 className="font-semibold mb-3">Converted video</h2>
              <video key={result.id} src={resolveStylizedUrl(result.previewUrl)} controls playsInline
                className="w-full max-h-[32rem] bg-black rounded-lg" />
              <p className="mt-3 text-sm text-slate-500">{formatBytes(result.size)} · {result.metadata?.width} × {result.metadata?.height}</p>
              {result.metadata?.synchronization && <p className="mt-2 text-xs text-slate-500">
                Timing verified: {result.metadata.synchronization.framesVerified} frames;
                maximum frame timestamp difference {result.metadata.synchronization.maxFrameDriftMs} ms.
                {' '}{result.metadata.synchronization.audio}.
              </p>}
            </div>
          </div>
          <div className="card p-5 flex flex-wrap gap-3 justify-between items-center">
            <p className="text-sm text-slate-600">Download within 30 minutes. Server restarts clear temporary results.</p>
            <a href={resolveStylizedUrl(result.downloadUrl)} className="btn-primary" download>Download MP4</a>
            <button className="btn-ghost" onClick={() => { setJob(null); setError(null); }}>Convert another</button>
          </div>
        </div>
      )}
    </section>
  );
}
