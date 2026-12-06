import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Film,
  FolderOpen,
  Pencil,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import type { ExportOptions, RenderJobStatus } from '../../types';

function formatClockSec(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const ExportView: React.FC = () => {
  const { activeProject, saveNow, notify } = useStudio();
  const [options, setOptions] = useState<ExportOptions>({
    format: 'mp4',
    resolution: '1080p',
    fps: 30,
    quality: 'standard',
    audioBitrateKbps: 192,
    burnSubtitles: true,
    exportSrt: true,
    exportSeparateAudio: false,
  });

  const [job, setJob] = useState<RenderJobStatus | null>(null);
  const [recentJobs, setRecentJobs] = useState<RenderJobStatus[]>([]);
  const [isStartingOrResuming, setIsStartingOrResuming] = useState(false);

  const timelineSummary = useMemo(() => {
    const maxClipEnd = activeProject.clips.reduce(
      (m, c) => Math.max(m, c.startTime + c.duration),
      0
    );
    const maxSubEnd = activeProject.subtitles.reduce((m, s) => Math.max(m, s.end), 0);
    return {
      durationSec: Math.max(1, maxClipEnd, maxSubEnd),
      clipCount: activeProject.clips.length,
      subtitleCount: activeProject.subtitles.length,
    };
  }, [activeProject]);

  const loadProjectRenderJobs = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/render/jobs?projectId=${encodeURIComponent(activeProject.id)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: RenderJobStatus[] };
      const list = data.jobs || [];
      setRecentJobs(list);
      if (list.length > 0) {
        const running = list.find((j) => j.status === 'running');
        const chosen = running || list[0];
        setJob(chosen);
        if (chosen.options) {
          setOptions(chosen.options);
        }
      } else {
        setJob(null);
      }
    } catch {
      // Ignore network errors on mount
    }
  }, [activeProject.id]);

  useEffect(() => {
    void loadProjectRenderJobs();
  }, [loadProjectRenderJobs]);

  useEffect(() => {
    if (!job || job.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/render/status/${encodeURIComponent(job.jobId)}`);
        if (res.ok) {
          const data = await res.json();
          setJob(data.status);
          if (data.status.status === 'completed') {
            notify('success', 'Render selesai dan file siap diunduh!');
            void loadProjectRenderJobs();
          } else if (data.status.status === 'failed') {
            notify('error', data.status.error || 'Render gagal. Anda dapat memulihkan segmen.');
            void loadProjectRenderJobs();
          }
        }
      } catch {
        // Keep polling even during transient hiccup
      }
    }, 850);
    return () => window.clearInterval(timer);
  }, [job, notify, loadProjectRenderJobs]);

  const handleStartRender = async () => {
    if (activeProject.clips.length === 0 && activeProject.subtitles.length === 0) {
      notify('info', 'Timeline kosong. Tambahkan footage atau audio terlebih dahulu.');
      return;
    }
    setIsStartingOrResuming(true);
    try {
      await saveNow();
      const res = await fetch('/api/render/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: activeProject, options }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulai render');
      setJob(data.status);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal memulai render.');
    } finally {
      setIsStartingOrResuming(false);
    }
  };

  const handleResumeRender = async (safeMode = false) => {
    if (!job) return;
    setIsStartingOrResuming(true);
    try {
      const overrideOptions: Partial<ExportOptions> | undefined = safeMode
        ? { resolution: '720p', fps: 30, quality: 'draft' }
        : undefined;
      if (overrideOptions) {
        setOptions((prev) => ({ ...prev, ...overrideOptions }));
      }
      const res = await fetch(`/api/render/resume/${encodeURIComponent(job.jobId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideOptions }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memulihkan render');
      setJob(data.status);
      notify(
        'info',
        safeMode
          ? 'Memulai ulang render dengan Mode Aman (720p Cepat).'
          : 'Melanjutkan render dari segmen terakhir yang tersimpan.'
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal memulihkan render.');
    } finally {
      setIsStartingOrResuming(false);
    }
  };

  const handleCancelRender = async () => {
    if (!job) return;
    try {
      const res = await fetch(`/api/render/cancel/${encodeURIComponent(job.jobId)}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) setJob(data.status);
      notify('info', 'Proses render dibatalkan. Segmen yang sudah selesai tetap disimpan untuk pemulihan.');
    } catch {
      // Ignore
    }
  };

  const activeDownloadExt = (job?.options?.format || options.format).toUpperCase();

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-4xl mx-auto space-y-6">
      <div className="border-b border-slate-800 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Export & Render Video (FFmpeg)</h1>
          <p className="text-sm text-slate-400 mt-1">
            Pipeline render bersegmen hemat memori untuk Shorts 40–50 detik maupun video panjang 10+ menit dengan checkpoint pemulihan otomatis.
          </p>
        </div>
        <button
          type="button"
          onClick={saveNow}
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Save className="w-3.5 h-3.5" />
          <span>SAVE PROJECT</span>
        </button>
      </div>

      {/* Project Output Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl border border-slate-800 bg-[#101624]">
          <p className="text-slate-400">Format Kanvas</p>
          <p className="font-mono font-semibold text-white mt-0.5 tabular-nums">
            {activeProject.aspectRatioLabel} ({activeProject.width}×{activeProject.height})
          </p>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-800 bg-[#101624]">
          <p className="text-slate-400">Durasi Timeline</p>
          <p className="font-mono font-semibold text-white mt-0.5 tabular-nums">
            {formatClockSec(timelineSummary.durationSec)} ({Math.round(timelineSummary.durationSec)}s)
          </p>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-800 bg-[#101624]">
          <p className="text-slate-400">Total Klip & Audio</p>
          <p className="font-mono font-semibold text-white mt-0.5 tabular-nums">
            {timelineSummary.clipCount} klip
          </p>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-800 bg-[#101624]">
          <p className="text-slate-400">Subtitle</p>
          <p className="font-mono font-semibold text-white mt-0.5 tabular-nums">
            {timelineSummary.subtitleCount} baris
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5 rounded-xl border border-slate-800 bg-[#101624] text-xs">
        <div>
          <label className="block text-slate-300 font-medium mb-1">Format Output</label>
          <select
            value={options.format}
            disabled={job?.status === 'running'}
            onChange={(e) =>
              setOptions({ ...options, format: e.target.value as ExportOptions['format'] })
            }
            className="w-full rounded bg-[#090D16] border border-slate-700 px-3 py-2 text-white disabled:opacity-50"
          >
            <option value="mp4">MP4 (H.264 + AAC Video)</option>
            <option value="mov">MOV (QuickTime H.264)</option>
            <option value="mp3">MP3 (Audio Saja)</option>
            <option value="wav">WAV (Audio Lossless Saja)</option>
          </select>
        </div>

        <div>
          <label className="block text-slate-300 font-medium mb-1">
            Resolusi ({activeProject.aspectRatioLabel})
          </label>
          <select
            value={options.resolution}
            disabled={options.format === 'mp3' || options.format === 'wav' || job?.status === 'running'}
            onChange={(e) =>
              setOptions({
                ...options,
                resolution: e.target.value as ExportOptions['resolution'],
              })
            }
            className="w-full rounded bg-[#090D16] border border-slate-700 px-3 py-2 text-white disabled:opacity-40"
          >
            <option value="480p">480p (SD)</option>
            <option value="720p">720p (HD)</option>
            <option value="1080p">1080p (Full HD)</option>
            <option value="1440p">1440p (2K QHD)</option>
            <option value="4k">4K (Ultra HD 2160p)</option>
          </select>
        </div>

        <div>
          <label className="block text-slate-300 font-medium mb-1">Frame Rate</label>
          <select
            value={options.fps}
            disabled={options.format === 'mp3' || options.format === 'wav' || job?.status === 'running'}
            onChange={(e) =>
              setOptions({ ...options, fps: Number(e.target.value) as ExportOptions['fps'] })
            }
            className="w-full rounded bg-[#090D16] border border-slate-700 px-3 py-2 text-white font-mono disabled:opacity-40"
          >
            {[24, 25, 30, 50, 60].map((f) => (
              <option key={f} value={f}>
                {f} FPS
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-slate-300 font-medium mb-1">Kualitas & Bitrate</label>
          <select
            value={options.quality}
            disabled={job?.status === 'running'}
            onChange={(e) =>
              setOptions({ ...options, quality: e.target.value as ExportOptions['quality'] })
            }
            className="w-full rounded bg-[#090D16] border border-slate-700 px-3 py-2 text-white disabled:opacity-50"
          >
            <option value="draft">Draft (Cepat)</option>
            <option value="standard">Standard (Seimbang)</option>
            <option value="high">High Quality (Tajam)</option>
            <option value="ultra">Ultra Bitrate (Master)</option>
          </select>
        </div>

        <div>
          <label className="block text-slate-300 font-medium mb-1">Kualitas Audio</label>
          <select
            value={options.audioBitrateKbps}
            disabled={job?.status === 'running'}
            onChange={(e) =>
              setOptions({
                ...options,
                audioBitrateKbps: Number(e.target.value) as ExportOptions['audioBitrateKbps'],
              })
            }
            className="w-full rounded bg-[#090D16] border border-slate-700 px-3 py-2 text-white font-mono disabled:opacity-50"
          >
            {[128, 192, 256, 320].map((kb) => (
              <option key={kb} value={kb}>
                {kb} kbps
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2 pt-2">
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={options.burnSubtitles}
              disabled={job?.status === 'running'}
              onChange={(e) => setOptions({ ...options, burnSubtitles: e.target.checked })}
              className="accent-blue-500"
            />
            <span>Render Subtitle Permanen (Burn-in)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={options.exportSrt}
              disabled={job?.status === 'running'}
              onChange={(e) => setOptions({ ...options, exportSrt: e.target.checked })}
              className="accent-blue-500"
            />
            <span>Ekspor File Subtitle (.SRT)</span>
          </label>
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={options.exportSeparateAudio}
              disabled={job?.status === 'running'}
              onChange={(e) =>
                setOptions({ ...options, exportSeparateAudio: e.target.checked })
              }
              className="accent-blue-500"
            />
            <span>Ekspor Trek Audio Terpisah (.MP3)</span>
          </label>
        </div>
      </div>

      {/* Render Controls, Progress & Failure Recovery */}
      <div className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleStartRender}
            disabled={job?.status === 'running' || isStartingOrResuming}
            className="px-6 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            RENDER VIDEO
          </button>

          {job?.status === 'running' && (
            <button
              type="button"
              onClick={handleCancelRender}
              className="px-4 py-2.5 rounded-lg bg-red-900/60 hover:bg-red-800 text-red-100 text-sm font-semibold flex items-center gap-1.5"
            >
              <XCircle className="w-4 h-4" />
              <span>CANCEL RENDER</span>
            </button>
          )}
        </div>

        {job && (
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
              <span className="text-slate-200 font-medium">{job.stage}</span>
              <span className="font-mono tabular-nums text-blue-400">
                {job.progress}%
                {job.totalSegments
                  ? ` · Segmen ${job.completedSegments ?? 0}/${job.totalSegments}`
                  : ''}
                {job.fps ? ` · ${job.fps} fps` : ''}
                {job.elapsedSec !== undefined ? ` · Waktu ${formatClockSec(job.elapsedSec)}` : ''}
                {job.status === 'running' && job.etaSec !== undefined
                  ? ` · Sisa ~${formatClockSec(job.etaSec)}`
                  : ''}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
              <div
                style={{ width: `${job.progress}%` }}
                className={`h-full transition-all duration-300 ${
                  job.status === 'failed' || job.status === 'cancelled'
                    ? 'bg-amber-500'
                    : job.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-blue-500'
                }`}
              />
            </div>

            {(job.status === 'failed' || job.status === 'cancelled') && (
              <div className="p-3.5 rounded-lg border border-amber-700/50 bg-amber-950/30 space-y-3">
                <div className="flex items-start gap-2 text-xs text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <div>
                    <p className="font-semibold">
                      {job.status === 'failed'
                        ? 'Proses render terhenti sebelum selesai'
                        : 'Proses render dijeda / dibatalkan'}
                    </p>
                    {job.error && <p className="text-amber-300/90 mt-1">{job.error}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isStartingOrResuming}
                    onClick={() => handleResumeRender(false)}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Pulihkan & Lanjutkan Render</span>
                  </button>
                  <button
                    type="button"
                    disabled={isStartingOrResuming}
                    onClick={() => handleResumeRender(true)}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Render Mode Aman (720p Cepat)</span>
                  </button>
                </div>
              </div>
            )}

            {job.status === 'completed' && job.outputUrl && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={`${job.outputUrl}?download=1`}
                  className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>DOWNLOAD VIDEO ({activeDownloadExt})</span>
                </a>
                {job.srtUrl && (
                  <a
                    href={`${job.srtUrl}?download=1`}
                    className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download SRT</span>
                  </a>
                )}
                {job.audioUrl && (
                  <a
                    href={`${job.audioUrl}?download=1`}
                    className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Audio MP3</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {recentJobs.length > 1 && (
        <div className="p-4 rounded-xl border border-slate-800 bg-[#101624] space-y-2.5">
          <p className="text-xs font-semibold text-slate-300">Riwayat Render Proyek Ini</p>
          <div className="space-y-1.5">
            {recentJobs.slice(0, 5).map((item) => (
              <div
                key={item.jobId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#090D16] border border-slate-800/80 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      item.status === 'completed'
                        ? 'bg-emerald-400'
                        : item.status === 'running'
                        ? 'bg-blue-400'
                        : 'bg-amber-400'
                    }`}
                  />
                  <span className="text-slate-200 truncate">{item.stage}</span>
                  <span className="font-mono text-slate-400 tabular-nums shrink-0">
                    {item.options?.resolution || '1080p'} · {item.progress}%
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.status === 'completed' && item.outputUrl && (
                    <a
                      href={`${item.outputUrl}?download=1`}
                      className="text-emerald-400 hover:text-emerald-300 font-medium"
                    >
                      Unduh
                    </a>
                  )}
                  {(item.status === 'failed' || item.status === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => setJob(item)}
                      className="text-amber-400 hover:text-amber-300 font-medium"
                    >
                      Pulihkan
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const MyProjectsView: React.FC = () => {
  const {
    projects,
    activeProject,
    selectProject,
    setActiveView,
    duplicateProject,
    renameProject,
    deleteProject,
  } = useStudio();

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
    p.contentCategory.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white">Proyek Saya ({projects.length})</h1>
          <p className="text-sm text-slate-400 mt-1">
            Semua timeline, posisi klip, efek, suara TTS, dan subtitle tersimpan otomatis di browser dan server lokal.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveView('new-project')}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white shrink-0"
        >
          Proyek Baru
        </button>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Cari nama proyek atau kategori..."
          className="w-full rounded-lg bg-[#101624] border border-slate-700 pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
        />
      </div>

      <div className="space-y-2.5">
        {filteredProjects.map((p) => {
          const isActive = p.id === activeProject.id;
          return (
            <div
              key={p.id}
              className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                isActive
                  ? 'border-blue-500/60 bg-blue-950/15'
                  : 'border-slate-800 bg-[#101624]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Film className="w-5 h-5 text-blue-400 shrink-0" />
                <div className="min-w-0">
                  {renamingId === p.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={renameVal}
                        onChange={(e) => setRenameVal(e.target.value)}
                        className="rounded bg-[#090D16] border border-slate-600 px-2.5 py-1 text-sm text-white"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          void renameProject(p.id, renameVal);
                          setRenamingId(null);
                        }}
                        className="px-2.5 py-1 rounded bg-blue-600 text-xs text-white"
                      >
                        Simpan
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-white truncate">{p.name}</p>
                  )}
                  <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                    {p.aspectRatioLabel} · {p.width}×{p.height} · {p.clips.length} klip ·{' '}
                    {p.subtitles.length} subtitle · Diubah{' '}
                    {new Date(p.updatedAt).toLocaleString('id-ID')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    selectProject(p.id);
                    setActiveView('editor');
                  }}
                  className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    selectProject(p.id);
                    setActiveView('export');
                  }}
                  className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-emerald-700 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1"
                  title="Ekspor Proyek Ini"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenamingId(p.id);
                    setRenameVal(p.name);
                  }}
                  className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="Ganti Nama"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => duplicateProject(p.id)}
                  className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="Duplikasi Proyek"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteProject(p.id)}
                  className="p-2 rounded bg-slate-800 hover:bg-red-900/70 text-slate-200"
                  title="Hapus Proyek"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const SettingsView: React.FC = () => {
  const { systemStatus } = useStudio();

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-4xl mx-auto space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <h1 className="text-2xl font-bold text-white">Pengaturan & Status Integrasi Sistem</h1>
        <p className="text-sm text-slate-400 mt-1">
          Transparansi kesiapan mesin pemrosesan AI, FFmpeg rendering, dan kebijakan hak cipta aset.
        </p>
      </div>

      <div className="space-y-3">
        <div className="p-4 rounded-xl border border-slate-800 bg-[#101624] flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-white">Google Gemini API (Server-Side)</p>
            <p className="text-xs text-slate-400 mt-1">
              Digunakan untuk analisis visual footage (gemini-4-hydrogen), Auto Edit AI, Content Assistant, Transkripsi Audio (gemini-3.5-transcribe), dan TTS 4 suara konsisten (gemini-3.8-flash-lite-tts).
            </p>
            {!systemStatus.geminiConfigured && (
              <p className="text-xs text-amber-300 mt-2">
                Tambahkan secret <span className="font-mono">GEMINI_API_KEY</span> melalui panel Settings &gt; Secrets pada platform AI Studio.
              </p>
            )}
          </div>
          <span
            className={`px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 shrink-0 ${
              systemStatus.geminiConfigured
                ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/50'
                : 'bg-amber-950/60 text-amber-300 border border-amber-800/50'
            }`}
          >
            {systemStatus.geminiConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Terhubung</span>
              </>
            ) : (
              <>
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Belum Dikonfigurasi</span>
              </>
            )}
          </span>
        </div>

        <div className="p-4 rounded-xl border border-slate-800 bg-[#101624] flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-white">FFmpeg Video & Audio Pipeline</p>
            <p className="text-xs text-slate-400 mt-1">
              Menangani probe resolusi, ekstraksi keyframe, reverse video, stabilisasi video, penggabungan TTS WAV/MP3, burn-in subtitle ASS/SRT, dan rendering MP4/MOV hingga 4K.
            </p>
          </div>
          <span className="px-3 py-1 rounded text-xs font-medium bg-emerald-950/60 text-emerald-300 border border-emerald-800/50 flex items-center gap-1.5 shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Aktif</span>
          </span>
        </div>

        <div className="p-4 rounded-xl border border-slate-800 bg-[#101624] space-y-2">
          <p className="text-sm font-semibold text-white">Kebijakan Hak Cipta & Kuota Layanan</p>
          <ul className="list-disc pl-5 text-xs text-slate-300 space-y-1.5 leading-relaxed">
            <li>
              Pemeriksaan Copyright Safety Assistant (GREEN/YELLOW/RED) adalah alat pencatatan risiko dan tidak menjamin video bebas klaim Content ID atau pasti dimonetisasi.
            </li>
            <li>
              Memotong, membalik (reverse), mem-mirror, memberi filter warna, atau menambahkan subtitle tidak menghilangkan hak cipta footage pihak ketiga.
            </li>
            <li>
              Pembuatan suara TTS memproses naskah panjang secara bertahap per kalimat dengan identitas suara tetap; batasan kecepatan/kuota mengikuti ketentuan API key Gemini Anda.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
