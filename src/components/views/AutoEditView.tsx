import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  PlayCircle,
  ShieldAlert,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import {
  DEFAULT_CLIP_EFFECTS,
  VOICE_PROFILES,
  type AutoEditMode,
  type CopyrightRecord,
  type MediaAsset,
  type SubtitleTemplateId,
  type TimelineClip,
} from '../../types';
import { applySubtitleTemplate } from '../../utils/subtitleUtils';

interface DirectorSummary {
  recommendedBgmId?: string;
  recommendedColorGrading?: string;
  recommendedSubtitleTemplate?: SubtitleTemplateId;
  overallVisualNotes?: string;
}

export const AutoEditView: React.FC = () => {
  const { activeProject, updateActiveProject, setActiveView, setPlayheadSec, notify } = useStudio();
  const [mode, setMode] = useState<AutoEditMode>('smart');
  const [includeBgm, setIncludeBgm] = useState(true);
  const [includeSfx, setIncludeSfx] = useState(true);
  const [strictMatching, setStrictMatching] = useState(true);
  const [includeHookTitles, setIncludeHookTitles] = useState(true);
  const [shortsAutoFit, setShortsAutoFit] = useState<'auto' | 'cover' | 'blur-bg'>('auto');
  const [uploading, setUploading] = useState(false);
  const [uploadingSceneIdx, setUploadingSceneIdx] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [stageText, setStageText] = useState('');
  const [directorSummary, setDirectorSummary] = useState<DirectorSummary | null>(null);
  const [editingCopyrightId, setEditingCopyrightId] = useState<string | null>(null);

  const handleUploadFootage = async (files: FileList | null): Promise<MediaAsset[]> => {
    if (!files || files.length === 0) return [];
    setUploading(true);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append('files', f));
      form.append('analyzeAi', 'true');
      const res = await fetch('/api/media/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengunggah footage');
      updateActiveProject((prev) => ({
        ...prev,
        assets: [...data.assets, ...prev.assets],
      }));
      notify('success', `${data.assets.length} footage diunggah & dianalisis oleh AI Vision.`);
      return data.assets as MediaAsset[];
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Upload gagal.');
      return [];
    } finally {
      setUploading(false);
    }
  };

  const handleUploadForScene = async (sceneIndex: number, files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingSceneIdx(sceneIndex);
    try {
      const uploaded = await handleUploadFootage(files);
      if (uploaded.length > 0) {
        swapSceneAsset(sceneIndex, uploaded[0]);
      }
    } finally {
      setUploadingSceneIdx(null);
    }
  };

  const updateAssetCopyright = (assetId: string, patch: Partial<CopyrightRecord>) => {
    updateActiveProject((prev) => ({
      ...prev,
      assets: prev.assets.map((a) => {
        if (a.id !== assetId) return a;
        const merged = { ...a.copyright, ...patch };
        let riskLevel: CopyrightRecord['riskLevel'] = 'YELLOW';
        if (
          merged.permissionStatus === 'restricted' ||
          merged.commercialUse === 'prohibited' ||
          a.aiAnalysis?.watermarkSuspected
        ) {
          riskLevel = 'RED';
        } else if (merged.permissionStatus === 'verified' && merged.commercialUse === 'allowed') {
          riskLevel = 'GREEN';
        }
        return { ...a, copyright: { ...merged, riskLevel } };
      }),
    }));
  };

  const handleRunAutoEdit = async () => {
    if (!activeProject.script.trim()) {
      notify('info', 'Masukkan naskah narasi pada bagian 01 terlebih dahulu.');
      return;
    }
    if (activeProject.assets.filter((a) => a.type === 'video' || a.type === 'image').length === 0) {
      notify('info', 'Unggah minimal satu video atau gambar footage pada bagian 03.');
      return;
    }

    setRunning(true);
    setProgressPct(8);
    setStageText('Tahap 1/3: Menganalisis isi visual footage & mencocokkan konteks kalimat narasi...');

    try {
      // Stage 1: Plan scenes + semantic visual matching via Gemini Vision
      const planRes = await fetch('/api/auto-edit/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: activeProject.script,
          mode,
          format: activeProject.format,
          contentCategory: activeProject.contentCategory,
          assets: activeProject.assets,
        }),
      });
      const planData = await planRes.json();
      if (!planRes.ok) throw new Error(planData.error || 'Gagal menganalisis scene narasi.');

      const enrichedAssets: MediaAsset[] = planData.enrichedAssets || activeProject.assets;
      const plannedScenes = planData.plannedScenes || [];
      const directorPlan: DirectorSummary = planData.directorPlan || {};
      setDirectorSummary(directorPlan);

      // Stage 2: Generate consistent TTS audio per scene sequentially with locked voice identity
      const chunkFilenames: string[] = [];
      for (let i = 0; i < plannedScenes.length; i++) {
        const pct = Math.round(18 + ((i + 1) / Math.max(1, plannedScenes.length)) * 58);
        setProgressPct(pct);
        setStageText(
          `Tahap 2/3: Membuat suara TTS konsisten untuk Scene ${i + 1} dari ${plannedScenes.length}...`
        );
        const chunkRes = await fetch('/api/tts/chunk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: plannedScenes[i].narrationText,
            voiceSettings: activeProject.voiceSettings,
          }),
        });
        const chunkData = await chunkRes.json();
        if (!chunkRes.ok) {
          throw new Error(chunkData.error || `Gagal menghasilkan suara TTS pada Scene ${i + 1}.`);
        }
        chunkFilenames.push(chunkData.chunkFilename);
      }

      // Stage 3: Assemble timeline tracks (V1, T1, A1, A2, A3), subtitles, & sync
      setProgressPct(86);
      setStageText('Tahap 3/3: Menyinkronkan klip V1, musik A2, SFX A3, dan subtitle ke timeline...');

      const assembleRes = await fetch('/api/auto-edit/assemble', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: activeProject.script,
          mode,
          format: activeProject.format,
          contentCategory: activeProject.contentCategory,
          voiceSettings: activeProject.voiceSettings,
          enrichedAssets,
          plannedScenes,
          directorPlan,
          chunkFilenames,
          existingClips: activeProject.clips,
          includeBgm,
          includeSfx,
          strictMatching,
          includeHookTitles,
          shortsAutoFit,
        }),
      });
      const data = await assembleRes.json();
      if (!assembleRes.ok) throw new Error(data.error || 'Gagal menyusun timeline Auto Edit AI.');

      setProgressPct(100);
      updateActiveProject((prev) => ({
        ...prev,
        assets: data.enrichedAssets || prev.assets,
        autoEditScenes: data.autoEditScenes || [],
        clips: data.clips || [],
        subtitles: data.subtitles || [],
        subtitleSettings: directorPlan.recommendedSubtitleTemplate
          ? applySubtitleTemplate(prev.subtitleSettings, directorPlan.recommendedSubtitleTemplate)
          : prev.subtitleSettings,
        ttsMasterAudioUrl: data.ttsMasterAudioUrl,
        ttsMasterMp3Url: data.ttsMasterMp3Url,
        ttsMasterDurationSec: data.ttsMasterDurationSec,
      }));

      const matchedCount = (data.autoEditScenes || []).filter(
        (s: { matchedAssetId: string | null }) => Boolean(s.matchedAssetId)
      ).length;
      const missingCount = (data.autoEditScenes || []).length - matchedCount;
      notify(
        'success',
        missingCount > 0
          ? `Auto Edit selesai! ${matchedCount} scene cocok visual, ${missingCount} scene menunggu footage Anda.`
          : `Auto Edit AI selesai! Semua ${matchedCount} scene tersinkron ke timeline.`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Auto Edit AI gagal.');
    } finally {
      setRunning(false);
      setStageText('');
      setProgressPct(0);
    }
  };

  const swapSceneAsset = (sceneIndex: number, newAsset: MediaAsset) => {
    updateActiveProject((prev) => {
      const targetScene = prev.autoEditScenes.find((s) => s.sceneIndex === sceneIndex);
      if (!targetScene) return prev;

      const hasExistingV1 = prev.clips.some(
        (c) => c.trackId === 'V1' && Math.abs(c.startTime - targetScene.startTime) < 0.08
      );

      let updatedClips: TimelineClip[];
      if (hasExistingV1) {
        updatedClips = prev.clips.map((c) =>
          c.trackId === 'V1' && Math.abs(c.startTime - targetScene.startTime) < 0.08
            ? {
                ...c,
                assetId: newAsset.id,
                mediaUrl: newAsset.url,
                mediaType: newAsset.type === 'image' ? 'image' : 'video',
                label: `Scene ${sceneIndex}: ${newAsset.name}`,
                sourceIn: 0,
                sourceOut: Math.min(newAsset.durationSec, targetScene.duration),
                loop: newAsset.type === 'video' && newAsset.durationSec < targetScene.duration,
                sceneMatchConfidence: 'high',
                sceneNotes: 'Dipilih manual oleh kreator',
              }
            : c
        );
      } else {
        const newV1Clip: TimelineClip = {
          id: crypto.randomUUID(),
          trackId: 'V1',
          assetId: newAsset.id,
          mediaUrl: newAsset.url,
          mediaType: newAsset.type === 'image' ? 'image' : 'video',
          label: `Scene ${sceneIndex}: ${newAsset.name}`,
          startTime: targetScene.startTime,
          duration: targetScene.duration,
          sourceIn: 0,
          sourceOut: Math.min(newAsset.durationSec, targetScene.duration),
          volume: 0.2,
          audioFadeInSec: 0,
          audioFadeOutSec: 0,
          loop: newAsset.type === 'video' && newAsset.durationSec < targetScene.duration,
          muted: true,
          locked: false,
          sceneMatchConfidence: 'high',
          sceneNotes: 'Ditambahkan manual untuk scene yang belum terisi',
          effects: {
            ...DEFAULT_CLIP_EFFECTS,
            aspectFit:
              prev.format === 'shorts' && newAsset.width > newAsset.height * 1.15
                ? 'blur-bg'
                : 'cover',
            zoomType: targetScene.suggestedZoom || 'zoom-in',
            transitionIn: targetScene.suggestedTransition || 'dissolve',
          },
        };
        // Remove any missing-footage guide marker on T1 for this scene
        updatedClips = [
          ...prev.clips.filter(
            (c) =>
              !(
                c.trackId === 'T1' &&
                c.label === `Butuh Footage Scene ${sceneIndex}` &&
                Math.abs(c.startTime - targetScene.startTime) < 0.08
              )
          ),
          newV1Clip,
        ];
      }

      return {
        ...prev,
        autoEditScenes: prev.autoEditScenes.map((s) =>
          s.sceneIndex === sceneIndex
            ? {
                ...s,
                matchedAssetId: newAsset.id,
                matchConfidence: 'high',
                matchScore: 100,
                matchedSourceInSec: 0,
                isFallback: false,
                matchReason: 'Dipilih manual oleh kreator',
                needsUserReview: false,
              }
            : s
        ),
        clips: updatedClips,
      };
    });
    notify('success', `Footage Scene ${sceneIndex} diperbarui dan masuk ke Timeline.`);
  };

  const visualAssets = activeProject.assets.filter(
    (a) => a.type === 'video' || a.type === 'image'
  );

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white">AUTO EDIT AI</h1>
          <p className="text-sm text-slate-400 mt-1">
            AI membaca narasi, memindai isi visual setiap frame footage, mencocokkan kalimat dengan klip paling relevan tanpa acak, lalu menyusun TTS, musik, SFX, dan subtitle ke Timeline.
          </p>
        </div>
        {activeProject.clips.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveView('editor')}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            Buka Hasil di Timeline Editor
          </button>
        )}
      </div>

      {/* Step 1 + Step 2 Config */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">01. Narasi / Script Video</h2>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              Format: {activeProject.aspectRatioLabel} · Target {activeProject.targetDurationSec}s
            </span>
          </div>
          <textarea
            rows={9}
            value={activeProject.script}
            onChange={(e) =>
              updateActiveProject((prev) => ({ ...prev, script: e.target.value }))
            }
            placeholder="Tempel narasi lengkap Anda di sini. AI akan membagi scene secara kontekstual (misal: topik sepak bola, planet/alam semesta, horor, atau komedi) dan mencocokkannya dengan isi visual footage yang Anda unggah..."
            className="w-full rounded-lg bg-[#090D16] border border-slate-700 p-3.5 text-sm text-slate-100 leading-relaxed focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-3.5">
          <h2 className="text-sm font-semibold text-white">02. Suara, Mode & Pengaturan Cerdas</h2>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Karakter Suara TTS {activeProject.voiceSettings.locked ? '(Terkunci)' : ''}
            </label>
            <select
              value={activeProject.voiceSettings.voiceId}
              disabled={activeProject.voiceSettings.locked}
              onChange={(e) => {
                const vid = e.target.value as typeof activeProject.voiceSettings.voiceId;
                const seedMap = {
                  'male-01': 41001,
                  'male-02': 42002,
                  'female-01': 43003,
                  'female-02': 44004,
                };
                updateActiveProject((prev) => ({
                  ...prev,
                  voiceSettings: {
                    ...prev.voiceSettings,
                    voiceId: vid,
                    voiceSeed: seedMap[vid],
                  },
                }));
              }}
              className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-2 text-xs text-white disabled:opacity-65"
            >
              {VOICE_PROFILES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.gender === 'male' ? 'Laki-Laki' : 'Perempuan'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1.5">Mode Auto Edit</label>
            <div className="space-y-1.5">
              {[
                { id: 'fast' as const, name: 'Fast Edit', desc: 'Potongan cepat & bersih' },
                { id: 'smart' as const, name: 'Smart Edit', desc: 'Pencocokan kontekstual + transisi & musik' },
                { id: 'cinematic' as const, name: 'Cinematic Edit', desc: 'Zoom dinamis, color grading, hook T1 & sound design' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                    mode === m.id
                      ? 'border-blue-500 bg-blue-950/30 text-white'
                      : 'border-slate-800 bg-[#0A0F1A] text-slate-300'
                  }`}
                >
                  <span className="font-semibold block">{m.name}</span>
                  <span className="text-[11px] text-slate-400">{m.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {activeProject.format === 'shorts' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">Auto Framing Vertikal (9:16)</label>
              <select
                value={shortsAutoFit}
                onChange={(e) => setShortsAutoFit(e.target.value as 'auto' | 'cover' | 'blur-bg')}
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-1.5 text-xs text-white"
              >
                <option value="auto">Otomatis per Klip (AI Framing)</option>
                <option value="cover">Crop Penuh Layar Vertikal</option>
                <option value="blur-bg">Blur Background (Landscape Utuh)</option>
              </select>
            </div>
          )}

          <div className="space-y-1.5 pt-1 text-xs text-slate-200">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={strictMatching}
                onChange={(e) => setStrictMatching(e.target.checked)}
                className="accent-blue-500"
              />
              <span>Anti-Acak Ketat (Tolak Footage Tidak Relevan)</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeHookTitles}
                onChange={(e) => setIncludeHookTitles(e.target.checked)}
                className="accent-blue-500"
              />
              <span>Hook Judul Otomatis di Track T1</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeBgm}
                onChange={(e) => setIncludeBgm(e.target.checked)}
                className="accent-blue-500"
              />
              <span>Musik Latar Otomatis Sesuai Suasana</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeSfx}
                onChange={(e) => setIncludeSfx(e.target.checked)}
                className="accent-blue-500"
              />
              <span>Sound Effect Transisi Otomatis</span>
            </label>
          </div>
        </div>
      </div>

      {/* Step 3: Upload Footage + Copyright Safety Assistant */}
      <section className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              03. Footage Anda & Copyright Safety Assistant
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              AI membaca beberapa frame visual & segmen waktu setiap video agar pencocokan dengan kalimat narasi presisi dan mendeteksi watermark.
            </p>
          </div>
          <label className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0">
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Menganalisis Footage...' : 'Upload Footage Video / Gambar'}</span>
            <input
              type="file"
              multiple
              accept="video/*,image/*,audio/*"
              className="hidden"
              onChange={(e) => void handleUploadFootage(e.target.files)}
            />
          </label>
        </div>

        {activeProject.assets.length === 0 ? (
          <div className="p-8 border border-dashed border-slate-800 rounded-xl text-center text-xs text-slate-400">
            Belum ada footage yang diunggah. Unggah beberapa klip video agar AI dapat mencocokkannya dengan isi kalimat narasi Anda.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeProject.assets.map((asset) => (
              <div
                key={asset.id}
                className="rounded-lg border border-slate-800 bg-[#0B101B] p-3 space-y-2.5"
              >
                <div className="flex gap-3">
                  <div className="w-24 h-16 rounded bg-black overflow-hidden shrink-0 flex items-center justify-center">
                    {asset.keyframes[0] ? (
                      <img
                        src={asset.keyframes[0]}
                        alt={asset.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Film className="w-5 h-5 text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">{asset.name}</p>
                    <p className="text-[11px] font-mono text-slate-400 tabular-nums mt-0.5">
                      {asset.width}×{asset.height} · {asset.durationSec.toFixed(1)}s
                    </p>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                      {asset.copyright.riskLevel === 'GREEN' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : asset.copyright.riskLevel === 'RED' ? (
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      <span
                        className={
                          asset.copyright.riskLevel === 'GREEN'
                            ? 'text-emerald-300'
                            : asset.copyright.riskLevel === 'RED'
                            ? 'text-red-300'
                            : 'text-amber-300'
                        }
                      >
                        {asset.copyright.riskLevel} · {asset.copyright.licenseType}
                      </span>
                    </div>
                  </div>
                </div>

                {asset.aiAnalysis && (
                  <div className="text-[11px] text-slate-300 space-y-1 border-t border-slate-800/80 pt-2">
                    <p className="line-clamp-2">{asset.aiAnalysis.summary}</p>
                    <p className="text-slate-400">
                      Tag: {asset.aiAnalysis.tags.slice(0, 6).join(', ')}
                    </p>
                    {asset.aiAnalysis.segments && asset.aiAnalysis.segments.length > 0 && (
                      <p className="text-[10px] font-mono text-slate-500">
                        {asset.aiAnalysis.segments.length} segmen waktu terdeteksi
                      </p>
                    )}
                    {asset.aiAnalysis.watermarkSuspected && (
                      <p className="text-red-300 font-medium">
                        Peringatan: {asset.aiAnalysis.watermarkNotes}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setEditingCopyrightId(editingCopyrightId === asset.id ? null : asset.id)
                  }
                  className="text-[11px] text-blue-400 hover:text-blue-300 font-medium"
                >
                  {editingCopyrightId === asset.id
                    ? 'Tutup Catatan Lisensi'
                    : 'Catat Sumber & Lisensi'}
                </button>

                {editingCopyrightId === asset.id && (
                  <div className="space-y-2 pt-2 border-t border-slate-800 text-[11px]">
                    <input
                      type="text"
                      value={asset.copyright.source}
                      onChange={(e) =>
                        updateAssetCopyright(asset.id, { source: e.target.value })
                      }
                      placeholder="Sumber footage"
                      className="w-full rounded bg-[#090D16] border border-slate-700 px-2 py-1 text-white"
                    />
                    <input
                      type="text"
                      value={asset.copyright.owner}
                      onChange={(e) =>
                        updateAssetCopyright(asset.id, { owner: e.target.value })
                      }
                      placeholder="Pemilik hak cipta"
                      className="w-full rounded bg-[#090D16] border border-slate-700 px-2 py-1 text-white"
                    />
                    <input
                      type="text"
                      value={asset.copyright.licenseType}
                      onChange={(e) =>
                        updateAssetCopyright(asset.id, { licenseType: e.target.value })
                      }
                      placeholder="Jenis lisensi (CC0, Milik Sendiri, Stock)"
                      className="w-full rounded bg-[#090D16] border border-slate-700 px-2 py-1 text-white"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={asset.copyright.permissionStatus}
                        onChange={(e) =>
                          updateAssetCopyright(asset.id, {
                            permissionStatus: e.target.value as CopyrightRecord['permissionStatus'],
                          })
                        }
                        className="rounded bg-[#090D16] border border-slate-700 px-2 py-1 text-white"
                      >
                        <option value="verified">Izin Terverifikasi</option>
                        <option value="unclear">Izin Belum Jelas</option>
                        <option value="restricted">Tidak Diizinkan</option>
                      </select>
                      <select
                        value={asset.copyright.commercialUse}
                        onChange={(e) =>
                          updateAssetCopyright(asset.id, {
                            commercialUse: e.target.value as CopyrightRecord['commercialUse'],
                          })
                        }
                        className="rounded bg-[#090D16] border border-slate-700 px-2 py-1 text-white"
                      >
                        <option value="allowed">Komersial OK</option>
                        <option value="unknown">Komersial Belum Jelas</option>
                        <option value="prohibited">Dilarang Komersial</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Run Auto Edit CTA + Live Progress */}
      <div className="p-5 rounded-xl border border-blue-800/50 bg-[#0F172A] space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-white">Siap Menyusun Video Otomatis?</p>
            <p className="text-xs text-slate-300 mt-0.5">
              {running
                ? stageText
                : 'Klip yang sudah Anda kunci di timeline tetap dipertahankan dan tidak akan ditimpa.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunAutoEdit}
            disabled={running}
            className="px-6 py-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            <span>{running ? 'AI Sedang Mengedit...' : 'Jalankan AUTO EDIT AI'}</span>
          </button>
        </div>

        {running && (
          <div className="space-y-1.5 pt-1">
            <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <p className="text-[11px] font-mono text-blue-300 tabular-nums text-right">
              {progressPct}%
            </p>
          </div>
        )}
      </div>

      {/* Scene Breakdown Result */}
      {activeProject.autoEditScenes.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Hasil Analisis & Pencocokan Scene ({activeProject.autoEditScenes.length} Scene)
              </h2>
              {directorSummary?.overallVisualNotes && (
                <p className="text-xs text-slate-400 mt-0.5">
                  Arahan AI Director: {directorSummary.overallVisualNotes}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActiveView('editor')}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Review & Edit di Timeline</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {activeProject.autoEditScenes.map((scene) => {
              const matched = activeProject.assets.find((a) => a.id === scene.matchedAssetId);
              return (
                <div
                  key={scene.sceneIndex}
                  className={`p-4 rounded-xl border bg-[#101624] flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                    !matched ? 'border-amber-700/60' : 'border-slate-800'
                  }`}
                >
                  {/* Scene thumbnail */}
                  <div className="w-full sm:w-32 h-20 rounded-lg bg-[#090D16] border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                    {matched?.keyframes[0] ? (
                      <img
                        src={matched.keyframes[0]}
                        alt={matched.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center px-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 mx-auto" />
                        <span className="text-[10px] text-amber-300 block mt-1">Butuh Footage</span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400 tabular-nums">
                      <span className="text-blue-400 font-semibold">Scene {scene.sceneIndex}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {scene.startTime.toFixed(1)}s – {scene.endTime.toFixed(1)}s ({scene.duration.toFixed(1)}s)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Kecocokan:{' '}
                        <strong
                          className={
                            scene.matchConfidence === 'high'
                              ? 'text-emerald-400'
                              : scene.matchConfidence === 'medium'
                              ? 'text-amber-400'
                              : 'text-red-400'
                          }
                        >
                          {scene.matchConfidence.toUpperCase()}
                          {typeof scene.matchScore === 'number' ? ` (${scene.matchScore}%)` : ''}
                        </strong>
                      </span>
                      {matched && typeof scene.matchedSourceInSec === 'number' && scene.matchedSourceInSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-300">
                            Mulai klip: {scene.matchedSourceInSec.toFixed(1)}s
                          </span>
                        </>
                      )}
                    </div>

                    <p className="text-sm text-white">{scene.narrationText}</p>
                    <p className="text-xs text-slate-400">
                      Alasan AI: {scene.matchReason} · Transisi: {scene.suggestedTransition} · Zoom:{' '}
                      {scene.suggestedZoom}
                      {scene.suggestedSfx ? ` · SFX: ${scene.suggestedSfx}` : ''}
                    </p>

                    {(!matched || scene.needsUserReview) && (
                      <p className="text-xs text-amber-300 font-medium">
                        {!matched
                          ? `Tidak ada footage relevan (Anti-Acak aktif): ${scene.missingVisualHint || scene.visualQuery}`
                          : scene.isFallback
                          ? `Menggunakan placeholder cadangan terdekat: ${scene.missingVisualHint || scene.visualQuery}`
                          : 'Disarankan review visual atau pilih footage yang lebih spesifik.'}
                      </p>
                    )}
                  </div>

                  <div className="w-full lg:w-64 shrink-0 space-y-2">
                    <label className="text-[11px] text-slate-400 block truncate">
                      Footage: {matched ? matched.name : 'Kosong (Menunggu Footage)'}
                    </label>
                    <select
                      value={scene.matchedAssetId || ''}
                      onChange={(e) => {
                        const found = visualAssets.find((a) => a.id === e.target.value);
                        if (found) swapSceneAsset(scene.sceneIndex, found);
                      }}
                      className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="">-- Pilih Footage Pengganti --</option>
                      {visualAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.durationSec.toFixed(1)}s)
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      <label className="flex-1 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 cursor-pointer flex items-center justify-center gap-1.5">
                        <Upload className="w-3 h-3 text-blue-400" />
                        <span>
                          {uploadingSceneIdx === scene.sceneIndex ? 'Mengunggah...' : 'Upload Khusus Scene'}
                        </span>
                        <input
                          type="file"
                          accept="video/*,image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadForScene(scene.sceneIndex, e.target.files)}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setPlayheadSec(scene.startTime);
                          setActiveView('editor');
                        }}
                        className="px-2.5 py-1.5 rounded bg-blue-600/20 border border-blue-500/40 hover:bg-blue-600/30 text-[11px] font-medium text-blue-300 flex items-center gap-1"
                        title="Buka di Timeline Editor pada waktu scene ini"
                      >
                        <PlayCircle className="w-3 h-3" />
                        <span>Timeline</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
