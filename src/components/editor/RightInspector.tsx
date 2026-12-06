import React, { useState } from 'react';
import {
  FlipHorizontal,
  FlipVertical,
  Lock,
  RotateCcw,
  RotateCw,
  Sparkles,
  Unlock,
  Wand2,
} from 'lucide-react';
import { useStudio, type InspectorTab } from '../../context/StudioContext';
import type { ColorGradingPreset, TransitionType, ZoomType } from '../../types';
import { applySubtitleTemplate, SUBTITLE_TEMPLATE_PRESETS } from '../../utils/subtitleUtils';

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'effects', label: 'Effects' },
  { id: 'transition', label: 'Transition' },
  { id: 'subtitle', label: 'Subtitle' },
  { id: 'ai-assistant', label: 'AI Guide' },
];

const CONTENT_CATEGORIES = [
  'Sepak bola',
  'Horor',
  'Komedi',
  'Edukasi',
  'Dokumenter',
  'Pengetahuan alam',
  'Sejarah',
  'Teknologi',
  'Storytelling',
  'Motivasi',
];

export const RightInspector: React.FC = () => {
  const {
    activeProject,
    selectedClip,
    inspectorTab,
    setInspectorTab,
    updateClip,
    updateClipEffects,
    updateSubtitleSettings,
    updateActiveProject,
    notify,
  } = useStudio();

  const [processingTool, setProcessingTool] = useState<'reverse' | 'stabilize' | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const handleServerClipProcess = async (mode: 'reverse' | 'stabilize') => {
    if (!selectedClip || !selectedClip.assetId) {
      notify('info', 'Pilih klip video yang berasal dari footage untuk diproses FFmpeg.');
      return;
    }
    const asset = activeProject.assets.find((a) => a.id === selectedClip.assetId);
    if (!asset || asset.type !== 'video') {
      notify('info', 'Proses ini hanya berlaku untuk klip video.');
      return;
    }

    setProcessingTool(mode);
    try {
      const res = await fetch(`/api/media/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memproses klip');

      updateActiveProject((prev) => ({
        ...prev,
        assets: [data.asset, ...prev.assets],
        clips: prev.clips.map((c) =>
          c.id === selectedClip.id
            ? {
                ...c,
                assetId: data.asset.id,
                mediaUrl: data.asset.url,
                label: data.asset.name,
                effects: {
                  ...c.effects,
                  reverse: mode === 'reverse' ? false : c.effects.reverse,
                  stabilize: mode === 'stabilize' ? true : c.effects.stabilize,
                },
              }
            : c
        ),
      }));
      notify(
        'success',
        mode === 'reverse'
          ? 'Video berhasil di-reverse oleh FFmpeg dan diterapkan ke klip.'
          : 'Video berhasil distabilkan oleh FFmpeg.'
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Proses FFmpeg gagal.');
    } finally {
      setProcessingTool(null);
    }
  };

  const handleFetchAiRecommendations = async () => {
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/content-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentType: activeProject.contentCategory,
          script: activeProject.script,
          format: activeProject.format,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat rekomendasi AI');
      updateActiveProject((prev) => ({
        ...prev,
        aiRecommendations: data.recommendation,
      }));
      notify('success', 'Rekomendasi AI Content Assistant diperbarui.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menghubungi AI Assistant.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <aside className="w-80 shrink-0 bg-[#101624] border-l border-slate-800/80 flex flex-col h-full">
      {/* Inspector Tab Bar */}
      <div className="grid grid-cols-3 gap-1 p-1.5 border-b border-slate-800/80 bg-[#0D131F]">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setInspectorTab(t.id)}
            className={`px-2 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              inspectorTab === t.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
        {/* VIDEO PROPERTIES */}
        {inspectorTab === 'video' && (
          <>
            {!selectedClip ? (
              <p className="text-slate-400">
                Pilih klip pada timeline untuk mengedit posisi, pemotongan, rotasi, kecepatan, atau proteksi kunci.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-100 truncate">{selectedClip.label}</p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                      Track {selectedClip.trackId} · {selectedClip.duration.toFixed(2)}s
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateClip(selectedClip.id, { locked: !selectedClip.locked })}
                    title="Kunci klip agar tidak tertimpa Auto Edit AI"
                    className={`px-2.5 py-1.5 rounded flex items-center gap-1 text-[11px] font-medium shrink-0 ${
                      selectedClip.locked
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {selectedClip.locked ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                    <span>{selectedClip.locked ? 'Terkunci' : 'Kunci'}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="text-slate-300 font-medium block">Posisi Track</label>
                  <select
                    value={selectedClip.trackId}
                    onChange={(e) =>
                      updateClip(selectedClip.id, {
                        trackId: e.target.value as typeof selectedClip.trackId,
                      })
                    }
                    className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2 py-1.5 text-slate-200"
                  >
                    {selectedClip.mediaType === 'text' ? (
                      <option value="T1">T1 Teks Layar</option>
                    ) : selectedClip.mediaType === 'audio' ? (
                      <>
                        <option value="A1">A1 Narasi TTS</option>
                        <option value="A2">A2 Musik Latar</option>
                        <option value="A3">A3 Efek Suara</option>
                      </>
                    ) : (
                      <>
                        <option value="V1">V1 Video Utama</option>
                        <option value="V2">V2 B-Roll / Overlay</option>
                      </>
                    )}
                  </select>
                </div>

                {selectedClip.mediaType === 'text' && (
                  <div className="space-y-2.5 pb-3 border-b border-slate-800">
                    <label className="block text-slate-300 font-medium">Teks Layar</label>
                    <textarea
                      rows={2}
                      value={selectedClip.textContent || ''}
                      onChange={(e) => updateClip(selectedClip.id, { textContent: e.target.value })}
                      className="w-full rounded bg-[#0A0F1A] border border-slate-700 p-2 text-slate-100"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-slate-400 block mb-1">Ukuran</span>
                        <input
                          type="number"
                          min={18}
                          max={140}
                          value={selectedClip.textStyle?.fontSize || 48}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              textStyle: {
                                ...(selectedClip.textStyle || {
                                  fontSize: 48,
                                  color: '#FFFFFF',
                                  bgColor: 'rgba(15,23,42,0.72)',
                                  x: 50,
                                  y: 20,
                                }),
                                fontSize: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2 py-1 text-slate-100"
                        />
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-1">Posisi Y (%)</span>
                        <input
                          type="number"
                          min={5}
                          max={95}
                          value={selectedClip.textStyle?.y || 20}
                          onChange={(e) =>
                            updateClip(selectedClip.id, {
                              textStyle: {
                                ...(selectedClip.textStyle || {
                                  fontSize: 48,
                                  color: '#FFFFFF',
                                  bgColor: 'rgba(15,23,42,0.72)',
                                  x: 50,
                                  y: 20,
                                }),
                                y: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2 py-1 text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-slate-300 font-medium block">
                    Penyesuaian Layar ({activeProject.aspectRatioLabel})
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(['cover', 'contain', 'blur-bg'] as const).map((fit) => (
                      <button
                        key={fit}
                        type="button"
                        onClick={() => updateClipEffects(selectedClip.id, { aspectFit: fit })}
                        className={`py-1.5 rounded text-[11px] font-medium ${
                          selectedClip.effects.aspectFit === fit
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {fit === 'cover' ? 'Fill / Crop' : fit === 'contain' ? 'Fit Utuh' : 'Blur BG'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Speed */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-slate-300">
                    <span>Kecepatan Video</span>
                    <span className="font-mono tabular-nums">{selectedClip.effects.speed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={selectedClip.effects.speed}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, { speed: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                  <select
                    value={selectedClip.effects.speedRamp}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, {
                        speedRamp: e.target.value as 'none' | 'ease-in' | 'ease-out' | 'pulse',
                      })
                    }
                    className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2 py-1.5 text-slate-200"
                  >
                    <option value="none">Speed Ramp: Nonaktif</option>
                    <option value="ease-in">Speed Ramp: Lambat ke Cepat</option>
                    <option value="ease-out">Speed Ramp: Cepat ke Lambat</option>
                    <option value="pulse">Speed Ramp: Pulse Dinamis</option>
                  </select>
                </div>

                {/* Crop & Rotate */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex justify-between text-slate-300">
                    <span>Crop / Skala</span>
                    <span className="font-mono tabular-nums">{selectedClip.effects.cropScale.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={2.5}
                    step={0.05}
                    value={selectedClip.effects.cropScale}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, { cropScale: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-slate-400">Geser X</span>
                      <input
                        type="range"
                        min={-0.4}
                        max={0.4}
                        step={0.02}
                        value={selectedClip.effects.cropX}
                        onChange={(e) =>
                          updateClipEffects(selectedClip.id, { cropX: Number(e.target.value) })
                        }
                        className="w-full accent-blue-500"
                      />
                    </div>
                    <div>
                      <span className="text-slate-400">Geser Y</span>
                      <input
                        type="range"
                        min={-0.4}
                        max={0.4}
                        step={0.02}
                        value={selectedClip.effects.cropY}
                        onChange={(e) =>
                          updateClipEffects(selectedClip.id, { cropY: Number(e.target.value) })
                        }
                        className="w-full accent-blue-500"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-slate-300">
                      Rotasi ({selectedClip.effects.rotateDeg}°)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateClipEffects(selectedClip.id, {
                            rotateDeg: (selectedClip.effects.rotateDeg - 90) % 360,
                          })
                        }
                        className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                        title="Putar -90°"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateClipEffects(selectedClip.id, {
                            rotateDeg: (selectedClip.effects.rotateDeg + 90) % 360,
                          })
                        }
                        className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                        title="Putar +90°"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateClipEffects(selectedClip.id, {
                            mirrorH: !selectedClip.effects.mirrorH,
                          })
                        }
                        className={`p-1.5 rounded ${
                          selectedClip.effects.mirrorH
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-800 text-slate-200'
                        }`}
                        title="Mirror Horizontal"
                      >
                        <FlipHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateClipEffects(selectedClip.id, {
                            mirrorV: !selectedClip.effects.mirrorV,
                          })
                        }
                        className={`p-1.5 rounded ${
                          selectedClip.effects.mirrorV
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-800 text-slate-200'
                        }`}
                        title="Mirror Vertikal"
                      >
                        <FlipVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Special FFmpeg Tools */}
                {selectedClip.mediaType === 'video' && (
                  <div className="space-y-2 pt-3 border-t border-slate-800">
                    <p className="font-medium text-slate-300">Pemrosesan Khusus (FFmpeg)</p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={processingTool !== null}
                        onClick={() => handleServerClipProcess('reverse')}
                        className="py-2 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium disabled:opacity-50"
                      >
                        {processingTool === 'reverse' ? 'Memproses...' : 'Reverse Video'}
                      </button>
                      <button
                        type="button"
                        disabled={processingTool !== null}
                        onClick={() => handleServerClipProcess('stabilize')}
                        className="py-2 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium disabled:opacity-50"
                      >
                        {processingTool === 'stabilize' ? 'Memproses...' : 'Stabilize Video'}
                      </button>
                    </div>
                    <label className="flex items-center gap-2 text-slate-300 pt-1">
                      <input
                        type="checkbox"
                        checked={selectedClip.effects.reverse}
                        onChange={(e) =>
                          updateClipEffects(selectedClip.id, { reverse: e.target.checked })
                        }
                        className="accent-blue-500"
                      />
                      <span>Mode Reverse Live (Preview & Render)</span>
                    </label>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* AUDIO PROPERTIES */}
        {inspectorTab === 'audio' && (
          <>
            {!selectedClip ? (
              <p className="text-slate-400">
                Pilih klip audio atau video pada timeline untuk mengatur volume, fade in/out, mute, dan looping.
              </p>
            ) : (
              <div className="space-y-4">
                <p className="font-semibold text-slate-100 truncate">{selectedClip.label}</p>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-slate-300">
                    <span>Volume</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(selectedClip.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={selectedClip.volume}
                    onChange={(e) =>
                      updateClip(selectedClip.id, { volume: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-slate-300">
                    <span>Audio Fade In</span>
                    <span className="font-mono tabular-nums">
                      {selectedClip.audioFadeInSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.1}
                    value={selectedClip.audioFadeInSec}
                    onChange={(e) =>
                      updateClip(selectedClip.id, { audioFadeInSec: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-slate-300">
                    <span>Audio Fade Out</span>
                    <span className="font-mono tabular-nums">
                      {selectedClip.audioFadeOutSec.toFixed(1)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.1}
                    value={selectedClip.audioFadeOutSec}
                    onChange={(e) =>
                      updateClip(selectedClip.id, { audioFadeOutSec: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedClip.muted}
                      onChange={(e) => updateClip(selectedClip.id, { muted: e.target.checked })}
                      className="accent-blue-500"
                    />
                    <span>Mute Klip Ini</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedClip.loop}
                      onChange={(e) => updateClip(selectedClip.id, { loop: e.target.checked })}
                      className="accent-blue-500"
                    />
                    <span>Loop Audio / Footage Otomatis</span>
                  </label>
                </div>
              </div>
            )}
          </>
        )}

        {/* VIDEO EFFECTS */}
        {inspectorTab === 'effects' && (
          <>
            {!selectedClip ? (
              <p className="text-slate-400">Pilih klip video atau gambar untuk menerapkan efek visual.</p>
            ) : (
              <div className="space-y-3.5">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Efek Zoom</label>
                  <select
                    value={selectedClip.effects.zoomType}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, { zoomType: e.target.value as ZoomType })
                    }
                    className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="none">Tanpa Zoom</option>
                    <option value="zoom-in">Zoom In</option>
                    <option value="zoom-out">Zoom Out</option>
                    <option value="smooth-zoom">Smooth Zoom</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Color Grading Preset
                  </label>
                  <select
                    value={selectedClip.effects.colorGrading}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, {
                        colorGrading: e.target.value as ColorGradingPreset,
                      })
                    }
                    className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="none">Natural / Asli</option>
                    <option value="cinematic">Cinematic Film</option>
                    <option value="warm-doc">Warm Documentary</option>
                    <option value="cool-sci">Cool Science / Tech</option>
                    <option value="horror-dark">Horror Dark Atmosphere</option>
                    <option value="vibrant-shorts">Vibrant Shorts</option>
                    <option value="noir">Monochrome Noir</option>
                  </select>
                </div>

                {[
                  { key: 'brightness', label: 'Brightness', min: -0.5, max: 0.5, step: 0.02 },
                  { key: 'contrast', label: 'Contrast', min: 0.5, max: 2, step: 0.05 },
                  { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.05 },
                  { key: 'sharpness', label: 'Sharpness', min: 0, max: 2, step: 0.1 },
                  { key: 'gaussianBlur', label: 'Gaussian Blur', min: 0, max: 20, step: 0.5 },
                  { key: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.05 },
                  { key: 'cameraShake', label: 'Camera Shake', min: 0, max: 1, step: 0.05 },
                  { key: 'motionBlur', label: 'Motion Blur', min: 0, max: 1, step: 0.05 },
                ].map((ctrl) => (
                  <div key={ctrl.key}>
                    <div className="flex justify-between text-slate-300 mb-0.5">
                      <span>{ctrl.label}</span>
                      <span className="font-mono tabular-nums">
                        {Number(
                          selectedClip.effects[ctrl.key as keyof typeof selectedClip.effects] || 0
                        ).toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={ctrl.min}
                      max={ctrl.max}
                      step={ctrl.step}
                      value={Number(
                        selectedClip.effects[ctrl.key as keyof typeof selectedClip.effects] || 0
                      )}
                      onChange={(e) =>
                        updateClipEffects(selectedClip.id, {
                          [ctrl.key]: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-500"
                    />
                  </div>
                ))}

                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedClip.effects.flashEffect}
                      onChange={(e) =>
                        updateClipEffects(selectedClip.id, { flashEffect: e.target.checked })
                      }
                      className="accent-blue-500"
                    />
                    <span>Flash Effect (Masuk Klip)</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedClip.effects.glitchEffect}
                      onChange={(e) =>
                        updateClipEffects(selectedClip.id, { glitchEffect: e.target.checked })
                      }
                      className="accent-blue-500"
                    />
                    <span>Glitch Effect</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={selectedClip.effects.chromaKeyEnabled}
                      onChange={(e) =>
                        updateClipEffects(selectedClip.id, { chromaKeyEnabled: e.target.checked })
                      }
                      className="accent-blue-500"
                    />
                    <span>Green Screen / Chroma Key</span>
                  </label>
                  {selectedClip.effects.chromaKeyEnabled && (
                    <div className="grid grid-cols-2 gap-2 pt-1.5 pl-5">
                      <div>
                        <span className="text-[11px] text-slate-400 block mb-1">Warna Key</span>
                        <input
                          type="color"
                          value={selectedClip.effects.chromaKeyColor}
                          onChange={(e) =>
                            updateClipEffects(selectedClip.id, {
                              chromaKeyColor: e.target.value,
                            })
                          }
                          className="w-full h-7 rounded bg-transparent border border-slate-700"
                        />
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block mb-1">
                          Toleransi ({selectedClip.effects.chromaKeySimilarity.toFixed(2)})
                        </span>
                        <input
                          type="range"
                          min={0.05}
                          max={0.45}
                          step={0.02}
                          value={selectedClip.effects.chromaKeySimilarity}
                          onChange={(e) =>
                            updateClipEffects(selectedClip.id, {
                              chromaKeySimilarity: Number(e.target.value),
                            })
                          }
                          className="w-full accent-blue-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* TRANSITION */}
        {inspectorTab === 'transition' && (
          <>
            {!selectedClip ? (
              <p className="text-slate-400">Pilih klip untuk mengatur transisi dan fade visual.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Transisi Masuk</label>
                  <select
                    value={selectedClip.effects.transitionIn}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, {
                        transitionIn: e.target.value as TransitionType,
                      })
                    }
                    className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="none">Cut Langsung</option>
                    <option value="fade">Fade</option>
                    <option value="dissolve">Dissolve</option>
                    <option value="wipeleft">Wipe Left</option>
                    <option value="wiperight">Wipe Right</option>
                    <option value="slideup">Slide Up</option>
                    <option value="zoom">Zoom Transition</option>
                  </select>
                </div>
                <div>
                  <div className="flex justify-between text-slate-300">
                    <span>Durasi Transisi</span>
                    <span className="font-mono tabular-nums">
                      {selectedClip.effects.transitionDurationSec.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={2}
                    step={0.05}
                    value={selectedClip.effects.transitionDurationSec}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, {
                        transitionDurationSec: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-300">
                    <span>Video Fade In</span>
                    <span className="font-mono tabular-nums">
                      {selectedClip.effects.fadeInSec.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.1}
                    value={selectedClip.effects.fadeInSec}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, { fadeInSec: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-slate-300">
                    <span>Video Fade Out</span>
                    <span className="font-mono tabular-nums">
                      {selectedClip.effects.fadeOutSec.toFixed(2)}s
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.1}
                    value={selectedClip.effects.fadeOutSec}
                    onChange={(e) =>
                      updateClipEffects(selectedClip.id, { fadeOutSec: Number(e.target.value) })
                    }
                    className="w-full accent-blue-500"
                  />
                </div>
              </div>
            )}
          </>
        )}

        {/* SUBTITLE QUICK SETTINGS */}
        {inspectorTab === 'subtitle' && (
          <div className="space-y-4">
            <label className="flex items-center justify-between text-slate-200 font-medium">
              <span>Tampilkan Subtitle</span>
              <input
                type="checkbox"
                checked={activeProject.subtitleSettings.enabled}
                onChange={(e) => updateSubtitleSettings({ enabled: e.target.checked })}
                className="accent-blue-500"
              />
            </label>
            <div>
              <label className="block text-slate-300 font-medium mb-1">Template Subtitle</label>
              <select
                value={activeProject.subtitleSettings.template}
                onChange={(e) =>
                  updateSubtitleSettings(
                    applySubtitleTemplate(
                      activeProject.subtitleSettings,
                      e.target.value as keyof typeof SUBTITLE_TEMPLATE_PRESETS
                    )
                  )
                }
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2.5 py-1.5 text-slate-100"
              >
                {Object.entries(SUBTITLE_TEMPLATE_PRESETS).map(([id, t]) => (
                  <option key={id} value={id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateSubtitleSettings({ mode: 'word' })}
                className={`py-1.5 rounded font-medium ${
                  activeProject.subtitleSettings.mode === 'word'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                Per Kata
              </button>
              <button
                type="button"
                onClick={() => updateSubtitleSettings({ mode: 'sentence' })}
                className={`py-1.5 rounded font-medium ${
                  activeProject.subtitleSettings.mode === 'sentence'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                Per Kalimat
              </button>
            </div>
            <div>
              <div className="flex justify-between text-slate-300">
                <span>Ukuran Teks</span>
                <span className="font-mono tabular-nums">
                  {activeProject.subtitleSettings.fontSize}px
                </span>
              </div>
              <input
                type="range"
                min={22}
                max={76}
                value={activeProject.subtitleSettings.fontSize}
                onChange={(e) => updateSubtitleSettings({ fontSize: Number(e.target.value) })}
                className="w-full accent-blue-500"
              />
            </div>
          </div>
        )}

        {/* AI CONTENT ASSISTANT */}
        {inspectorTab === 'ai-assistant' && (
          <div className="space-y-4">
            <div>
              <label className="block text-slate-300 font-medium mb-1">Jenis Konten</label>
              <select
                value={activeProject.contentCategory}
                onChange={(e) =>
                  updateActiveProject((prev) => ({ ...prev, contentCategory: e.target.value }))
                }
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-2.5 py-1.5 text-slate-100"
              >
                {CONTENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleFetchAiRecommendations}
              disabled={aiLoading}
              className="w-full py-2 px-3 rounded bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{aiLoading ? 'Menganalisis...' : 'Minta Rekomendasi AI'}</span>
            </button>

            {activeProject.aiRecommendations && (
              <div className="space-y-3 pt-2 border-t border-slate-800 text-slate-300">
                <div>
                  <p className="font-semibold text-white mb-1">Ritme & Musik</p>
                  <p>{activeProject.aiRecommendations.musicStyle}</p>
                  <p className="text-slate-400 mt-1">{activeProject.aiRecommendations.pacingAdvice}</p>
                </div>
                <div>
                  <p className="font-semibold text-white mb-1">Rekomendasi Footage</p>
                  <ul className="list-disc pl-4 space-y-1 text-slate-300">
                    {activeProject.aiRecommendations.footageGuidance.slice(0, 4).map((g, idx) => (
                      <li key={idx}>{g}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-white mb-1">Urutan Scene</p>
                  <ol className="list-decimal pl-4 space-y-1 text-slate-300">
                    {activeProject.aiRecommendations.sceneStructure.slice(0, 5).map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ol>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updateSubtitleSettings(
                      applySubtitleTemplate(
                        activeProject.subtitleSettings,
                        activeProject.aiRecommendations!.subtitleStyle
                      )
                    );
                    notify('success', 'Gaya subtitle dari AI diterapkan ke proyek.');
                  }}
                  className="w-full py-1.5 px-3 rounded bg-slate-800 hover:bg-slate-700 text-blue-300 font-medium flex items-center justify-center gap-1.5"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Terapkan Template Subtitle AI</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
