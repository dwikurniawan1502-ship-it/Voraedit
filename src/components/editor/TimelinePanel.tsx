import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Clipboard,
  Copy,
  Film,
  Lock,
  Magnet,
  Music,
  Scissors,
  ScissorsLineDashed,
  Trash2,
  Type as TypeIcon,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { DEFAULT_CLIP_EFFECTS, type Project, type TimelineClip, type TrackId } from '../../types';

const TRACK_DEFS: Array<{ id: TrackId; label: string; color: string }> = [
  { id: 'T1', label: 'T1 Teks Layar', color: 'bg-amber-500/20 border-amber-500/50 text-amber-200' },
  { id: 'V2', label: 'V2 B-Roll / Overlay', color: 'bg-indigo-500/25 border-indigo-400/50 text-indigo-100' },
  { id: 'V1', label: 'V1 Video Utama', color: 'bg-blue-600/30 border-blue-400/60 text-blue-100' },
  { id: 'A1', label: 'A1 Narasi TTS', color: 'bg-emerald-600/25 border-emerald-400/50 text-emerald-100' },
  { id: 'A2', label: 'A2 Musik Latar', color: 'bg-teal-600/25 border-teal-400/50 text-teal-100' },
  { id: 'A3', label: 'A3 Efek Suara', color: 'bg-cyan-600/25 border-cyan-400/50 text-cyan-100' },
];

// Cached Web Audio waveform peaks
const waveformCache = new Map<string, number[]>();

function WaveformStrip({ url, widthPx }: { url?: string; widthPx: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(() =>
    url && waveformCache.has(url) ? waveformCache.get(url)! : null
  );

  useEffect(() => {
    if (!url) return;
    if (waveformCache.has(url)) {
      setPeaks(waveformCache.get(url)!);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(url);
        const buf = await res.arrayBuffer();
        const audioCtx = new AudioContext();
        const decoded = await audioCtx.decodeAudioData(buf);
        const channel = decoded.getChannelData(0);
        const sampleCount = 120;
        const step = Math.max(1, Math.floor(channel.length / sampleCount));
        const extracted: number[] = [];
        for (let i = 0; i < sampleCount; i++) {
          let peak = 0;
          const offset = i * step;
          for (let j = 0; j < step && offset + j < channel.length; j += 8) {
            const abs = Math.abs(channel[offset + j]);
            if (abs > peak) peak = abs;
          }
          extracted.push(peak);
        }
        await audioCtx.close();
        waveformCache.set(url, extracted);
        if (!cancelled) setPeaks(extracted);
      } catch {
        // Fallback flat quiet line if decode not supported
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    const barW = Math.max(1.5, W / peaks.length);
    peaks.forEach((p, idx) => {
      const h = Math.max(2, p * H * 0.9);
      ctx.fillRect(idx * barW, (H - h) / 2, Math.max(1, barW - 1), h);
    });
  }, [peaks, widthPx]);

  if (!peaks) return null;
  return (
    <canvas
      ref={canvasRef}
      width={Math.max(40, Math.min(800, Math.round(widthPx)))}
      height={26}
      className="absolute inset-x-1 bottom-1 h-6 w-[calc(100%-8px)] pointer-events-none opacity-80"
    />
  );
}

export const TimelinePanel: React.FC = () => {
  const {
    activeProject,
    selectedClipId,
    setSelectedClipId,
    selectedClip,
    playheadSec,
    setPlayheadSec,
    setIsPlaying,
    timelineZoomPxPerSec,
    setTimelineZoomPxPerSec,
    magneticSnap,
    setMagneticSnap,
    clipboardClip,
    splitSelectedClipAtPlayhead,
    cutSelectedClip,
    pasteClipAtPlayhead,
    duplicateSelectedClip,
    deleteSelectedClip,
    undo,
    redo,
    pushUndoSnapshot,
    updateClip,
    updateActiveProject,
    setInspectorTab,
    addAssetToTimeline,
    notify,
  } = useStudio();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    type: 'move' | 'trim-left' | 'trim-right';
    clip: TimelineClip;
    startX: number;
    snapshot: Project;
    moved: boolean;
  } | null>(null);

  const totalTimelineSec = useMemo(() => {
    const maxClips = activeProject.clips.reduce(
      (m, c) => Math.max(m, c.startTime + c.duration),
      0
    );
    const maxSubs = activeProject.subtitles.reduce((m, s) => Math.max(m, s.end), 0);
    return Math.max(60, activeProject.targetDurationSec, maxClips + 15, maxSubs + 10);
  }, [activeProject.clips, activeProject.subtitles, activeProject.targetDurationSec]);

  const timelineWidthPx = Math.max(900, Math.round(totalTimelineSec * timelineZoomPxPerSec));

  // Mouse drag handlers for moving & trimming clips
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const dxSec = (e.clientX - ds.startX) / timelineZoomPxPerSec;
      const orig = ds.clip;

      if (Math.abs(e.clientX - ds.startX) > 2) ds.moved = true;

      if (ds.type === 'move') {
        let newStart = Math.max(0, orig.startTime + dxSec);
        if (magneticSnap) {
          const snapTargets = [
            0,
            playheadSec,
            ...activeProject.clips
              .filter((c) => c.id !== orig.id)
              .flatMap((c) => [c.startTime, c.startTime + c.duration]),
          ];
          const threshold = 10 / timelineZoomPxPerSec;
          for (const target of snapTargets) {
            if (Math.abs(newStart - target) < threshold) {
              newStart = target;
              break;
            }
            if (Math.abs(newStart + orig.duration - target) < threshold) {
              newStart = Math.max(0, target - orig.duration);
              break;
            }
          }
        }
        updateClip(orig.id, { startTime: Number(newStart.toFixed(3)) }, false);
      } else if (ds.type === 'trim-right') {
        const newDur = Math.max(0.3, orig.duration + dxSec);
        updateClip(
          orig.id,
          {
            duration: Number(newDur.toFixed(3)),
            sourceOut: Number((orig.sourceIn + newDur).toFixed(3)),
          },
          false
        );
      } else if (ds.type === 'trim-left') {
        const clampedDelta = Math.min(orig.duration - 0.3, Math.max(-orig.startTime, dxSec));
        const newStart = Math.max(0, orig.startTime + clampedDelta);
        const newDur = Math.max(0.3, orig.duration - clampedDelta);
        const newSourceIn = Math.max(0, orig.sourceIn + clampedDelta);
        updateClip(
          orig.id,
          {
            startTime: Number(newStart.toFixed(3)),
            duration: Number(newDur.toFixed(3)),
            sourceIn: Number(newSourceIn.toFixed(3)),
          },
          false
        );
      }
    };

    const onUp = () => {
      if (dragStateRef.current?.moved) {
        pushUndoSnapshot(dragStateRef.current.snapshot);
      }
      dragStateRef.current = null;
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [timelineZoomPxPerSec, magneticSnap, playheadSec, activeProject.clips, updateClip, pushUndoSnapshot]);

  // Editor keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        cutSelectedClip();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        pasteClipAtPlayhead();
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        splitSelectedClipAtPlayhead();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedClip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    setIsPlaying,
    undo,
    redo,
    cutSelectedClip,
    pasteClipAtPlayhead,
    splitSelectedClipAtPlayhead,
    deleteSelectedClip,
  ]);

  const handleRulerSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const sec = Number((x / timelineZoomPxPerSec).toFixed(3));
    setIsPlaying(false);
    setPlayheadSec(Math.min(totalTimelineSec, sec));
  };

  const handleAddTextOverlay = () => {
    updateActiveProject((prev) => {
      const clip: TimelineClip = {
        id: crypto.randomUUID(),
        trackId: 'T1',
        mediaType: 'text',
        label: 'Teks Judul',
        textContent: 'TEKS JUDUL VIDEO',
        textStyle: {
          fontSize: 48,
          color: '#FFFFFF',
          bgColor: 'rgba(15,23,42,0.72)',
          x: 50,
          y: 20,
        },
        startTime: Number(playheadSec.toFixed(2)),
        duration: 4,
        sourceIn: 0,
        sourceOut: 4,
        volume: 1,
        audioFadeInSec: 0,
        audioFadeOutSec: 0,
        loop: false,
        muted: true,
        locked: false,
        effects: { ...DEFAULT_CLIP_EFFECTS },
      };
      setSelectedClipId(clip.id);
      return { ...prev, clips: [...prev.clips, clip] };
    });
    setInspectorTab('video');
  };

  const handleFreezeFrame = () => {
    const activeV1 = activeProject.clips.find(
      (c) =>
        c.trackId === 'V1' &&
        c.mediaType === 'video' &&
        playheadSec >= c.startTime &&
        playheadSec <= c.startTime + c.duration
    );
    if (!activeV1) {
      notify('info', 'Posisikan playhead di atas klip video V1 untuk Freeze Frame.');
      return;
    }
    const freezeAt = activeV1.sourceIn + (playheadSec - activeV1.startTime);
    updateActiveProject((prev) => {
      const frozenClip: TimelineClip = {
        ...JSON.parse(JSON.stringify(activeV1)),
        id: crypto.randomUUID(),
        label: `${activeV1.label} (Freeze)`,
        startTime: Number(playheadSec.toFixed(2)),
        duration: 2.5,
        effects: {
          ...activeV1.effects,
          freezeFrameAtSec: Number(freezeAt.toFixed(3)),
        },
      };
      setSelectedClipId(frozenClip.id);
      return { ...prev, clips: [...prev.clips, frozenClip] };
    });
    notify('success', 'Freeze Frame 2.5 detik ditambahkan di posisi playhead.');
  };

  // Generate ruler tick marks
  const tickStepSec =
    timelineZoomPxPerSec >= 40 ? 2 : timelineZoomPxPerSec >= 18 ? 5 : 15;
  const ticks: number[] = [];
  for (let s = 0; s <= totalTimelineSec; s += tickStepSec) ticks.push(s);

  return (
    <div className="flex flex-col h-full bg-[#0C111B] select-none">
      {/* Timeline Action Bar */}
      <div className="h-11 px-3 border-b border-slate-800/80 bg-[#101624] flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={splitSelectedClipAtPlayhead}
            disabled={!selectedClip}
            title="Split Klip di Playhead (S)"
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={cutSelectedClip}
            disabled={!selectedClip}
            title="Cut Klip (Ctrl+X)"
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ScissorsLineDashed className="w-3.5 h-3.5" />
            <span>Cut</span>
          </button>
          <button
            type="button"
            onClick={pasteClipAtPlayhead}
            disabled={!clipboardClip}
            title="Paste Klip di Playhead (Ctrl+V)"
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Clipboard className="w-3.5 h-3.5" />
            <span>Paste</span>
          </button>
          <button
            type="button"
            onClick={duplicateSelectedClip}
            disabled={!selectedClip}
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate</span>
          </button>
          <button
            type="button"
            onClick={deleteSelectedClip}
            disabled={!selectedClip}
            title="Hapus Klip (Del)"
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-red-900/60 disabled:opacity-40 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Hapus</span>
          </button>
          <button
            type="button"
            onClick={handleFreezeFrame}
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Freeze Frame</span>
          </button>
          <button
            type="button"
            onClick={handleAddTextOverlay}
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <TypeIcon className="w-3.5 h-3.5" />
            <span>Tambah Teks</span>
          </button>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMagneticSnap(!magneticSnap)}
            className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              magneticSnap
                ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                : 'bg-slate-800 text-slate-400 border border-transparent'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>Snap</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTimelineZoomPxPerSec(Math.max(8, timelineZoomPxPerSec - 6))}
              className="p-1 text-slate-400 hover:text-white"
              title="Zoom Out Timeline"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={8}
              max={80}
              value={timelineZoomPxPerSec}
              onChange={(e) => setTimelineZoomPxPerSec(Number(e.target.value))}
              className="w-24 accent-blue-500"
              aria-label="Zoom Timeline"
            />
            <button
              type="button"
              onClick={() => setTimelineZoomPxPerSec(Math.min(80, timelineZoomPxPerSec + 6))}
              className="p-1 text-slate-400 hover:text-white"
              title="Zoom In Timeline"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Track Scrollable Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Track Headers */}
        <div className="w-40 shrink-0 bg-[#0F1522] border-r border-slate-800/80 flex flex-col">
          <div className="h-7 border-b border-slate-800/80 px-3 flex items-center text-[11px] font-mono text-slate-500">
            TRACKS
          </div>
          {TRACK_DEFS.map((tr) => (
            <div
              key={tr.id}
              className="h-12 px-3 border-b border-slate-800/60 flex items-center gap-2 text-xs text-slate-300 font-medium"
            >
              {tr.id.startsWith('V') ? (
                <Film className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              ) : tr.id === 'T1' ? (
                <TypeIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="truncate">{tr.label}</span>
            </div>
          ))}
          <div className="h-10 px-3 border-b border-slate-800/60 flex items-center gap-2 text-xs text-slate-300 font-medium">
            <span className="text-purple-400 font-mono text-[11px]">CC</span>
            <span className="truncate">S1 Subtitle</span>
          </div>
        </div>

        {/* Scrollable Clips Canvas */}
        <div ref={scrollRef} className="flex-1 overflow-auto relative">
          <div style={{ width: timelineWidthPx }} className="relative min-h-full">
            {/* Time Ruler */}
            <div
              onClick={handleRulerSeek}
              className="h-7 border-b border-slate-800/80 bg-[#101725] relative cursor-pointer"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: sec * timelineZoomPxPerSec }}
                  className="absolute top-0 bottom-0 border-l border-slate-700/70 pl-1 text-[10px] font-mono tabular-nums text-slate-400 flex items-center"
                >
                  {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, '0')}
                </div>
              ))}
            </div>

            {/* Track Rows */}
            {TRACK_DEFS.map((tr) => {
              const clipsOnTrack = activeProject.clips.filter((c) => c.trackId === tr.id);
              return (
                <div
                  key={tr.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const assetId = e.dataTransfer.getData('text/voracut-asset-id');
                    const asset = activeProject.assets.find((a) => a.id === assetId);
                    if (!asset) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const dropSec = Math.max(0, (e.clientX - rect.left) / timelineZoomPxPerSec);
                    addAssetToTimeline(asset, tr.id, Number(dropSec.toFixed(2)));
                  }}
                  className="h-12 border-b border-slate-800/50 relative bg-[#0B1019]/70"
                >
                  {clipsOnTrack.map((clip) => {
                    const leftPx = clip.startTime * timelineZoomPxPerSec;
                    const widthPx = Math.max(24, clip.duration * timelineZoomPxPerSec);
                    const isSelected = clip.id === selectedClipId;
                    return (
                      <div
                        key={clip.id}
                        style={{ left: leftPx, width: widthPx }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          setSelectedClipId(clip.id);
                          setInspectorTab(
                            tr.id.startsWith('A') ? 'audio' : 'video'
                          );
                          dragStateRef.current = {
                            type: 'move',
                            clip,
                            startX: e.clientX,
                            snapshot: activeProject,
                            moved: false,
                          };
                        }}
                        className={`absolute top-1 bottom-1 rounded border overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                          tr.color
                        } ${
                          isSelected
                            ? 'ring-2 ring-blue-400 shadow-lg z-10'
                            : 'hover:brightness-110'
                        }`}
                      >
                        {/* Left Trim Handle */}
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            dragStateRef.current = {
                              type: 'trim-left',
                              clip,
                              startX: e.clientX,
                              snapshot: activeProject,
                              moved: false,
                            };
                          }}
                          className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/10 hover:bg-blue-400/70 z-20"
                        />

                        {/* Clip Label */}
                        <div className="px-2.5 pt-1 flex items-center justify-between gap-1 text-[11px] font-medium truncate">
                          <span className="truncate">{clip.label}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {clip.locked && <Lock className="w-3 h-3 text-amber-300" />}
                            {clip.muted ? (
                              <VolumeX className="w-3 h-3 opacity-60" />
                            ) : tr.id.startsWith('A') ? (
                              <Volume2 className="w-3 h-3 opacity-70" />
                            ) : null}
                          </div>
                        </div>

                        {/* Audio Waveform */}
                        {clip.mediaType === 'audio' && (
                          <WaveformStrip url={clip.mediaUrl} widthPx={widthPx} />
                        )}

                        {/* Right Trim Handle */}
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            dragStateRef.current = {
                              type: 'trim-right',
                              clip,
                              startX: e.clientX,
                              snapshot: activeProject,
                              moved: false,
                            };
                          }}
                          className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/10 hover:bg-blue-400/70 z-20"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Subtitle Track S1 */}
            <div className="h-10 border-b border-slate-800/50 relative bg-[#0B1019]/70">
              {activeProject.subtitles.map((cue) => {
                const leftPx = cue.start * timelineZoomPxPerSec;
                const widthPx = Math.max(18, (cue.end - cue.start) * timelineZoomPxPerSec);
                return (
                  <div
                    key={cue.id}
                    style={{ left: leftPx, width: widthPx }}
                    onClick={() => {
                      setIsPlaying(false);
                      setPlayheadSec(cue.start);
                      setInspectorTab('subtitle');
                    }}
                    title={cue.text}
                    className="absolute top-1.5 bottom-1.5 rounded bg-purple-600/30 border border-purple-400/50 px-1.5 text-[10px] text-purple-100 truncate flex items-center cursor-pointer hover:bg-purple-600/45"
                  >
                    {cue.text}
                  </div>
                );
              })}
            </div>

            {/* Playhead Needle */}
            <div
              style={{ left: playheadSec * timelineZoomPxPerSec }}
              className="absolute top-0 bottom-0 w-0.5 bg-blue-400 pointer-events-none z-30"
            >
              <div className="w-3 h-3 -ml-[5px] bg-blue-400 rounded-b-sm shadow" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
