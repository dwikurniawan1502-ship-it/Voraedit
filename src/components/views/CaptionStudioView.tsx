import React, { useState } from 'react';
import { Download, Mic, Plus, Trash2 } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import type { SubtitleCue, SubtitleTemplateId } from '../../types';
import {
  applySubtitleTemplate,
  formatSrtExport,
  recalcWordsForCue,
  SUBTITLE_TEMPLATE_PRESETS,
} from '../../utils/subtitleUtils';

export const CaptionStudioView: React.FC = () => {
  const {
    activeProject,
    updateSubtitles,
    updateSubtitleSettings,
    setPlayheadSec,
    setActiveView,
    notify,
  } = useStudio();

  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const sub = activeProject.subtitleSettings;

  const audioAssets = [
    ...(activeProject.ttsMasterAudioUrl
      ? [
          {
            id: 'tts-master',
            name: 'AI Narasi Master (TTS Proyek)',
            type: 'audio' as const,
            url: activeProject.ttsMasterAudioUrl,
            serverFilename: activeProject.ttsMasterAudioUrl.split('/').pop() || 'tts_master.wav',
            durationSec: activeProject.ttsMasterDurationSec || 10,
            hasWatermark: false,
            copyrightRisk: 'GREEN' as const,
          },
        ]
      : []),
    ...activeProject.assets.filter((a) => a.type === 'audio'),
  ];

  const handleTranscribeAudioAsset = async (assetId: string) => {
    const asset = audioAssets.find((a) => a.id === assetId);
    if (!asset) return;
    setTranscribingId(assetId);
    try {
      const res = await fetch('/api/tts/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transkripsi gagal');
      updateSubtitles(data.subtitles || []);
      notify('success', `${data.subtitles?.length || 0} segmen subtitle dihasilkan dari audio.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mentranskripsi audio.');
    } finally {
      setTranscribingId(null);
    }
  };

  const handleDownloadSrt = () => {
    if (activeProject.subtitles.length === 0) {
      notify('info', 'Belum ada subtitle untuk diunduh.');
      return;
    }
    const content = formatSrtExport(activeProject.subtitles);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.name.replace(/\s+/g, '_')}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    const updated = activeProject.subtitles.map((c) => {
      if (c.id !== id) return c;
      const merged = { ...c, ...patch };
      return { ...merged, words: recalcWordsForCue(merged) };
    });
    updateSubtitles(updated);
  };

  const addManualCue = () => {
    const lastEnd = activeProject.subtitles.reduce((m, c) => Math.max(m, c.end), 0);
    const newCue: SubtitleCue = {
      id: crypto.randomUUID(),
      index: activeProject.subtitles.length + 1,
      start: Number(lastEnd.toFixed(2)),
      end: Number((lastEnd + 3).toFixed(2)),
      text: 'Teks subtitle baru.',
      words: [],
    };
    newCue.words = recalcWordsForCue(newCue);
    updateSubtitles([...activeProject.subtitles, newCue]);
  };

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white">Caption Studio & Auto Subtitle</h1>
          <p className="text-sm text-slate-400 mt-1">
            Sinkronisasi subtitle Bahasa Indonesia dari audio TTS atau rekaman suara, lengkap dengan 5 template viral dan ekspor SRT.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadSrt}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download SRT</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('editor')}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
          >
            Lihat di Preview Video
          </button>
        </div>
      </div>

      {/* 5 Subtitle Templates */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-slate-300">Template Gaya Subtitle</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {(Object.keys(SUBTITLE_TEMPLATE_PRESETS) as SubtitleTemplateId[]).map((tid) => {
            const tpl = SUBTITLE_TEMPLATE_PRESETS[tid];
            const active = sub.template === tid;
            return (
              <button
                key={tid}
                type="button"
                onClick={() => updateSubtitleSettings(applySubtitleTemplate(sub, tid))}
                className={`text-left p-3.5 rounded-xl border transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-950/30'
                    : 'border-slate-800 bg-[#101624] hover:border-slate-700'
                }`}
              >
                <p className="text-xs font-semibold text-white">{tpl.label}</p>
                <p className="text-[11px] text-slate-400 mt-1">{tpl.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Styling Panel */}
        <div className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-white">Pengaturan Tampilan Subtitle</h2>

          <label className="flex items-center justify-between text-slate-200">
            <span>Aktifkan Subtitle di Video</span>
            <input
              type="checkbox"
              checked={sub.enabled}
              onChange={(e) => updateSubtitleSettings({ enabled: e.target.checked })}
              className="accent-blue-500"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">Mode Tampil</label>
              <select
                value={sub.mode}
                onChange={(e) =>
                  updateSubtitleSettings({ mode: e.target.value as 'word' | 'sentence' })
                }
                className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-1.5 text-white"
              >
                <option value="word">Word-by-Word</option>
                <option value="sentence">Per Kalimat</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Posisi</label>
              <select
                value={sub.position}
                onChange={(e) =>
                  updateSubtitleSettings({
                    position: e.target.value as 'top' | 'middle' | 'bottom',
                  })
                }
                className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-1.5 text-white"
              >
                <option value="top">Atas</option>
                <option value="middle">Tengah</option>
                <option value="bottom">Bawah</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">Font</label>
              <select
                value={sub.fontFamily}
                onChange={(e) => updateSubtitleSettings({ fontFamily: e.target.value })}
                className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-1.5 text-white"
              >
                <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                <option value="DM Sans">DM Sans</option>
                <option value="Arial">Sans Bold</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Animasi</label>
              <select
                value={sub.animation}
                onChange={(e) =>
                  updateSubtitleSettings({
                    animation: e.target.value as 'none' | 'pop' | 'fade' | 'karaoke',
                  })
                }
                className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-1.5 text-white"
              >
                <option value="pop">Pop Kata Aktif</option>
                <option value="karaoke">Karaoke</option>
                <option value="fade">Fade</option>
                <option value="none">Tanpa Animasi</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-slate-300 mb-1">
              <span>Ukuran Tulisan</span>
              <span className="font-mono tabular-nums">{sub.fontSize}px</span>
            </div>
            <input
              type="range"
              min={22}
              max={76}
              value={sub.fontSize}
              onChange={(e) => updateSubtitleSettings({ fontSize: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-slate-400 mb-1">Warna Teks</label>
              <input
                type="color"
                value={sub.textColor}
                onChange={(e) => updateSubtitleSettings({ textColor: e.target.value })}
                className="w-full h-8 rounded bg-transparent border border-slate-700"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Highlight</label>
              <input
                type="color"
                value={sub.highlightColor}
                onChange={(e) => updateSubtitleSettings({ highlightColor: e.target.value })}
                className="w-full h-8 rounded bg-transparent border border-slate-700"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Stroke</label>
              <input
                type="color"
                value={sub.strokeColor}
                onChange={(e) => updateSubtitleSettings({ strokeColor: e.target.value })}
                className="w-full h-8 rounded bg-transparent border border-slate-700"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-slate-300 mb-1">
              <span>Opasitas Latar Kotak</span>
              <span className="font-mono tabular-nums">{Math.round(sub.bgOpacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={sub.bgOpacity}
              onChange={(e) => updateSubtitleSettings({ bgOpacity: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          {audioAssets.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <p className="font-semibold text-white">Transkripsi Audio Unggahan</p>
              {audioAssets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  disabled={transcribingId === a.id}
                  onClick={() => handleTranscribeAudioAsset(a.id)}
                  className="w-full py-2 px-3 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 flex items-center justify-center gap-1.5"
                >
                  <Mic className="w-3.5 h-3.5 text-blue-400" />
                  <span className="truncate">
                    {transcribingId === a.id ? 'Mentranskripsi...' : `Transkrip: ${a.name}`}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Manual Subtitle Cues Editor */}
        <div className="lg:col-span-2 p-5 rounded-xl border border-slate-800 bg-[#101624] flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Daftar Subtitle ({activeProject.subtitles.length} Baris)
            </h2>
            <div className="flex items-center gap-2">
              {activeProject.subtitles.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateSubtitles([])}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-red-950/60 hover:text-red-300 text-xs font-medium text-slate-300 flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Semua</span>
                </button>
              )}
              <button
                type="button"
                onClick={addManualCue}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Baris</span>
              </button>
            </div>
          </div>

          {activeProject.subtitles.length === 0 ? (
            <div className="p-8 text-center border border-dashed border-slate-800 rounded-lg text-xs text-slate-400">
              Belum ada subtitle. Buat audio TTS atau jalankan Auto Edit AI agar subtitle tersinkron otomatis, atau tambahkan baris secara manual.
            </div>
          ) : (
            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {activeProject.subtitles.map((cue, idx) => (
                <div
                  key={cue.id}
                  className="p-3 rounded-lg border border-slate-800 bg-[#090D16] flex flex-col sm:flex-row gap-3 items-start sm:items-center"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPlayheadSec(cue.start);
                      setActiveView('editor');
                    }}
                    className="text-xs font-mono text-blue-400 hover:underline shrink-0 tabular-nums"
                    title="Lompat ke waktu ini di Editor"
                  >
                    #{idx + 1}
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs font-mono tabular-nums">
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={cue.start}
                      onChange={(e) => updateCue(cue.id, { start: Number(e.target.value) })}
                      className="w-16 rounded bg-[#101624] border border-slate-700 px-1.5 py-1 text-white"
                    />
                    <span className="text-slate-500">–</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={cue.end}
                      onChange={(e) => updateCue(cue.id, { end: Number(e.target.value) })}
                      className="w-16 rounded bg-[#101624] border border-slate-700 px-1.5 py-1 text-white"
                    />
                  </div>
                  <input
                    type="text"
                    value={cue.text}
                    onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                    className="flex-1 w-full rounded bg-[#101624] border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateSubtitles(activeProject.subtitles.filter((c) => c.id !== cue.id))
                    }
                    className="p-1.5 rounded text-slate-400 hover:text-red-400 hover:bg-slate-800 shrink-0"
                    title="Hapus baris"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
