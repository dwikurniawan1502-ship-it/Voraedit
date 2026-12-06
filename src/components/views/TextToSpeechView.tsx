import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Lock,
  Mic,
  Play,
  Plus,
  RotateCcw,
  Square,
  Unlock,
  Volume2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import {
  DEFAULT_CLIP_EFFECTS,
  VOICE_PROFILES,
  type SubtitleCue,
  type TimelineClip,
  type VoiceId,
  type VoiceSettings,
} from '../../types';

const VOICE_SEEDS: Record<VoiceId, number> = {
  'male-01': 41001,
  'male-02': 42002,
  'female-01': 43003,
  'female-02': 44004,
};

export const TextToSpeechView: React.FC = () => {
  const { activeProject, updateActiveProject, setActiveView, playheadSec, notify } = useStudio();
  const vs = activeProject.voiceSettings;

  const [previewSampleText, setPreviewSampleText] = useState(
    'Halo kreator! Ini adalah pratinjau karakter suara konsisten di Voracut AI Studio.'
  );
  const [previewLoadingId, setPreviewLoadingId] = useState<VoiceId | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<VoiceId | null>(null);
  const [generating, setGenerating] = useState(false);
  const [chunkProgress, setChunkProgress] = useState<{
    current: number;
    total: number;
    chunks: string[];
    completedFilenames: string[];
    failedAtIndex: number | null;
  } | null>(null);
  const [generatedResult, setGeneratedResult] = useState<{
    wavUrl: string;
    mp3Url: string;
    durationSec: number;
    chunkCount: number;
    subtitles: SubtitleCue[];
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const updateVoice = (patch: Partial<VoiceSettings>) => {
    updateActiveProject((prev) => ({
      ...prev,
      voiceSettings: { ...prev.voiceSettings, ...patch },
    }));
  };

  const handleSelectVoice = (voiceId: VoiceId) => {
    if (vs.voiceId === voiceId) return;
    if (vs.locked) {
      const current = VOICE_PROFILES.find((v) => v.id === vs.voiceId);
      notify(
        'info',
        `Identitas suara sedang terkunci pada ${current?.name || vs.voiceId}. Buka kunci di kanan atas jika ingin mengganti karakter suara.`
      );
      return;
    }
    updateVoice({ voiceId, voiceSeed: VOICE_SEEDS[voiceId] });
  };

  const wordCount = useMemo(
    () => activeProject.script.trim().split(/\s+/).filter(Boolean).length,
    [activeProject.script]
  );
  const estimatedSec = Math.round(wordCount / 2.35 / Math.max(0.7, vs.speed));

  const handlePreviewVoice = async (voiceId: VoiceId) => {
    if (playingVoiceId === voiceId && audioRef.current) {
      audioRef.current.pause();
      setPlayingVoiceId(null);
      return;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      setPlayingVoiceId(null);
    }

    setErrorMsg(null);
    setPreviewLoadingId(voiceId);
    try {
      const firstScriptSentence = activeProject.script
        .trim()
        .split(/(?<=[.!?])\s+|\n+/)[0]
        ?.slice(0, 180);
      const sampleText = previewSampleText.trim() || firstScriptSentence || undefined;

      const res = await fetch('/api/tts/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sampleText,
          voiceSettings: {
            ...vs,
            voiceId,
            voiceSeed: VOICE_SEEDS[voiceId],
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal membuat preview suara.');

      const audio = new Audio(data.wavUrl);
      audioRef.current = audio;
      setPlayingVoiceId(voiceId);
      audio.onended = () => setPlayingVoiceId(null);
      audio.onerror = () => setPlayingVoiceId(null);
      await audio.play();
    } catch (err) {
      setPlayingVoiceId(null);
      const msg = err instanceof Error ? err.message : 'Preview suara gagal.';
      setErrorMsg(msg);
      notify('error', msg);
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const runChunkedTts = async (resume = false) => {
    if (!activeProject.script.trim()) {
      notify('info', 'Masukkan teks narasi terlebih dahulu.');
      return;
    }
    setErrorMsg(null);
    setGenerating(true);

    // Freeze exact voice identity snapshot across the entire chunked run
    const lockedVoiceSettings: VoiceSettings = {
      ...vs,
      voiceSeed: vs.voiceSeed || VOICE_SEEDS[vs.voiceId],
    };

    let chunks = resume && chunkProgress ? chunkProgress.chunks : [];
    const completedFilenames =
      resume && chunkProgress ? [...chunkProgress.completedFilenames] : [];
    const startIndex = resume && chunkProgress ? completedFilenames.length : 0;

    try {
      if (!resume || chunks.length === 0) {
        const planRes = await fetch('/api/tts/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ script: activeProject.script }),
        });
        const planData = await planRes.json();
        if (!planRes.ok) throw new Error(planData.error || 'Gagal memecah naskah.');
        chunks = planData.chunks || [];
      }

      setChunkProgress({
        current: startIndex,
        total: chunks.length,
        chunks,
        completedFilenames,
        failedAtIndex: null,
      });

      for (let i = startIndex; i < chunks.length; i++) {
        const chunkRes = await fetch('/api/tts/chunk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: chunks[i],
            voiceSettings: lockedVoiceSettings,
          }),
        });
        const chunkData = await chunkRes.json();
        if (!chunkRes.ok) {
          setChunkProgress({
            current: i,
            total: chunks.length,
            chunks,
            completedFilenames,
            failedAtIndex: i,
          });
          throw new Error(chunkData.error || `Gagal di bagian ${i + 1} dari ${chunks.length}.`);
        }
        completedFilenames.push(chunkData.chunkFilename);
        setChunkProgress({
          current: i + 1,
          total: chunks.length,
          chunks,
          completedFilenames: [...completedFilenames],
          failedAtIndex: null,
        });
      }

      const assembleRes = await fetch('/api/tts/assemble', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chunkFilenames: completedFilenames,
          chunkTexts: chunks,
          voiceSettings: lockedVoiceSettings,
        }),
      });
      const data = await assembleRes.json();
      if (!assembleRes.ok) throw new Error(data.error || 'Gagal menggabungkan audio.');

      setGeneratedResult({
        wavUrl: data.wavUrl,
        mp3Url: data.mp3Url,
        durationSec: data.durationSec,
        chunkCount: data.chunkCount,
        subtitles: data.subtitles || [],
      });
      setChunkProgress(null);

      updateActiveProject((prev) => ({
        ...prev,
        voiceSettings: { ...lockedVoiceSettings, locked: true },
        ttsMasterAudioUrl: data.wavUrl,
        ttsMasterMp3Url: data.mp3Url,
        ttsMasterDurationSec: data.durationSec,
        subtitles:
          Array.isArray(data.subtitles) && data.subtitles.length > 0
            ? data.subtitles
            : prev.subtitles,
      }));
      notify(
        'success',
        `Audio TTS selesai (${data.durationSec.toFixed(1)} detik, ${data.chunkCount} bagian dengan identitas suara konsisten).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Proses TTS gagal.';
      setErrorMsg(msg);
      notify('error', msg);
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateFullTts = () => void runChunkedTts(false);

  const handleInsertIntoTimeline = (atPlayhead = false) => {
    const wavUrl = generatedResult?.wavUrl || activeProject.ttsMasterAudioUrl;
    const durationSec = generatedResult?.durationSec || activeProject.ttsMasterDurationSec;
    if (!wavUrl || !durationSec) return;

    const insertTime = atPlayhead ? Number(Math.max(0, playheadSec).toFixed(3)) : 0;

    updateActiveProject((prev) => {
      const existingLockedA1 = prev.clips.some((c) => c.trackId === 'A1' && c.locked);
      const baseClips = atPlayhead
        ? prev.clips
        : prev.clips.filter((c) => !(c.trackId === 'A1' && !c.locked && c.label.startsWith('AI Narasi')));

      const profile = VOICE_PROFILES.find((v) => v.id === vs.voiceId);
      const ttsClip: TimelineClip = {
        id: crypto.randomUUID(),
        trackId: existingLockedA1 && !atPlayhead ? 'A2' : 'A1',
        mediaUrl: wavUrl,
        mediaType: 'audio',
        label: `AI Narasi (${profile?.name || vs.voiceId})`,
        startTime: insertTime,
        duration: durationSec,
        sourceIn: 0,
        sourceOut: durationSec,
        volume: 1.0,
        audioFadeInSec: 0.05,
        audioFadeOutSec: 0.15,
        loop: false,
        muted: false,
        locked: false,
        effects: { ...DEFAULT_CLIP_EFFECTS },
      };

      const nextSubtitles =
        generatedResult?.subtitles && generatedResult.subtitles.length > 0
          ? generatedResult.subtitles.map((cue) => ({
              ...cue,
              start: Number((cue.start + insertTime).toFixed(2)),
              end: Number((cue.end + insertTime).toFixed(2)),
              words: cue.words.map((w) => ({
                ...w,
                start: Number((w.start + insertTime).toFixed(2)),
                end: Number((w.end + insertTime).toFixed(2)),
              })),
            }))
          : prev.subtitles;

      return {
        ...prev,
        clips: [...baseClips, ttsClip],
        subtitles: nextSubtitles,
      };
    });
    notify(
      'success',
      atPlayhead
        ? `Audio TTS disisipkan di ${insertTime.toFixed(1)}s pada Timeline.`
        : 'Audio TTS & subtitle sinkron dimasukkan ke Timeline.'
    );
    setActiveView('editor');
  };

  const activeWavUrl = generatedResult?.wavUrl || activeProject.ttsMasterAudioUrl;
  const activeMp3Url = generatedResult?.mp3Url || activeProject.ttsMasterMp3Url;

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white">AI Text to Speech (4 Suara Konsisten)</h1>
          <p className="text-sm text-slate-400 mt-1">
            Empat karakter suara utama dengan penguncian voice identity, seed tetap, normalisasi kekerasan suara, dan jeda presisi untuk narasi pendek maupun panjang 10+ menit.
          </p>
        </div>
        <button
          type="button"
          onClick={() => updateVoice({ locked: !vs.locked })}
          className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
            vs.locked
              ? 'bg-emerald-950/50 border border-emerald-700/60 text-emerald-300'
              : 'bg-slate-800 border border-slate-700 text-slate-300'
          }`}
        >
          {vs.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          <span>{vs.locked ? 'Identitas Suara Terkunci' : 'Kunci Identitas Suara'}</span>
        </button>
      </div>

      {/* Strictly 4 Voice Profiles */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-300">
            Pilih Salah Satu dari 4 Suara Utama (2 Laki-Laki · 2 Perempuan)
          </h2>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            Seed Identitas Aktif: #{vs.voiceSeed || VOICE_SEEDS[vs.voiceId]}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {VOICE_PROFILES.map((voice) => {
            const selected = vs.voiceId === voice.id;
            const isPlayingThis = playingVoiceId === voice.id;
            return (
              <div
                key={voice.id}
                onClick={() => handleSelectVoice(voice.id)}
                className={`p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                  selected
                    ? 'border-blue-500 bg-blue-950/25'
                    : vs.locked
                    ? 'border-slate-800/80 bg-[#101624]/70 opacity-85 cursor-not-allowed'
                    : 'border-slate-800 bg-[#101624] hover:border-slate-700 cursor-pointer'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{voice.name}</span>
                    {selected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {voice.gender === 'male' ? 'Suara Laki-Laki' : 'Suara Perempuan'} · {voice.prebuiltVoiceName}
                  </p>
                  <p className="text-xs text-slate-300 mt-2 leading-relaxed">{voice.description}</p>
                  <p className="text-[11px] text-slate-400 mt-1.5">Cocok: {voice.bestFor}</p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handlePreviewVoice(voice.id);
                  }}
                  disabled={previewLoadingId === voice.id}
                  className="w-full py-1.5 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 flex items-center justify-center gap-1.5 transition-colors"
                >
                  {previewLoadingId === voice.id ? (
                    <span>Memuat suara...</span>
                  ) : isPlayingThis ? (
                    <>
                      <Square className="w-3 h-3" />
                      <span>Stop Preview</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3" />
                      <span>Preview Suara</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-3 p-3 rounded-lg border border-slate-800 bg-[#0D1320]">
          <span className="text-xs text-slate-400 shrink-0">Kalimat Uji Preview:</span>
          <input
            type="text"
            value={previewSampleText}
            onChange={(e) => setPreviewSampleText(e.target.value)}
            placeholder="Ketik kalimat Bahasa Indonesia untuk mencoba karakter suara..."
            className="flex-1 bg-transparent text-xs text-slate-100 focus:outline-none"
          />
        </div>
      </section>

      {/* Voice Parameters + Script */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Controls */}
        <div className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Pengaturan Karakter Suara</h2>
            <button
              type="button"
              onClick={() =>
                updateVoice({
                  speed: 1.0,
                  pitch: 0,
                  volume: 1.0,
                  pauseMs: 320,
                  emotion: 'netral',
                })
              }
              className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1"
              title="Kembalikan pengaturan suara ke default"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Gaya Bicara / Emosi</label>
            <select
              value={vs.emotion}
              onChange={(e) =>
                updateVoice({ emotion: e.target.value as VoiceSettings['emotion'] })
              }
              className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-2 text-xs text-white"
            >
              <option value="netral">Netral (Natural & Stabil)</option>
              <option value="tegas">Tegas (Berita / Dokumenter / Bola)</option>
              <option value="energik">Energik (Hiburan / Shorts)</option>
              <option value="tenang">Tenang (Edukasi / Pengetahuan)</option>
              <option value="ceria">Ceria (Komedi / Storytelling)</option>
              <option value="misterius">Misterius (Horor / Suspense)</option>
              <option value="dramatis">Dramatis (Sinematik / Motivasi)</option>
            </select>
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Kecepatan Bicara</span>
              <span className="font-mono tabular-nums">{vs.speed.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.7}
              max={1.4}
              step={0.05}
              value={vs.speed}
              onChange={(e) => updateVoice({ speed: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Pitch (Nada)</span>
              <span className="font-mono tabular-nums">
                {vs.pitch > 0 ? `+${vs.pitch}` : vs.pitch} st
              </span>
            </div>
            <input
              type="range"
              min={-4}
              max={4}
              step={0.5}
              value={vs.pitch}
              onChange={(e) => updateVoice({ pitch: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Volume Narasi</span>
              <span className="font-mono tabular-nums">{Math.round(vs.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={2}
              step={0.05}
              value={vs.volume}
              onChange={(e) => updateVoice({ volume: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Jeda Antarkalimat</span>
              <span className="font-mono tabular-nums">{vs.pauseMs} ms</span>
            </div>
            <input
              type="range"
              min={100}
              max={1200}
              step={40}
              value={vs.pauseMs}
              onChange={(e) => updateVoice({ pauseMs: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed pt-2 border-t border-slate-800">
            Seluruh bagian narasi panjang diproses dengan voice identity, seed, timbre, dan normalisasi level audio seragam oleh FFmpeg. Jika batas kuota atau rate limit provider tercapai, progres tetap tersimpan agar dapat dilanjutkan dari bagian terakhir.
          </p>
        </div>

        {/* Script Input & Result */}
        <div className="lg:col-span-2 flex flex-col gap-4">
          <div className="p-5 rounded-xl border border-slate-800 bg-[#101624] flex-1 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-semibold text-white">
                Naskah Narasi Bahasa Indonesia
              </label>
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                {wordCount} kata · Estimasi ~{estimatedSec}s
              </div>
            </div>
            <textarea
              rows={10}
              value={activeProject.script}
              onChange={(e) =>
                updateActiveProject((prev) => ({ ...prev, script: e.target.value }))
              }
              placeholder="Tulis atau tempel naskah narasi lengkap di sini. Mendukung tanda baca (koma, titik, tanda seru, tanda tanya) untuk intonasi alami dan jeda antarkalimat..."
              className="w-full flex-1 rounded-lg bg-[#090D16] border border-slate-700 p-3.5 text-sm text-slate-100 leading-relaxed focus:outline-none focus:border-blue-500"
            />

            {chunkProgress && (
              <div className="p-3 rounded-lg border border-blue-900/60 bg-blue-950/25 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-200">
                  <span>
                    Memproses bagian {chunkProgress.current} dari {chunkProgress.total} (identitas suara terkunci)
                  </span>
                  <span className="font-mono tabular-nums text-blue-400">
                    {Math.round((chunkProgress.current / Math.max(1, chunkProgress.total)) * 100)}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    style={{
                      width: `${Math.round(
                        (chunkProgress.current / Math.max(1, chunkProgress.total)) * 100
                      )}%`,
                    }}
                    className="h-full bg-blue-500 transition-all"
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg border border-red-800/60 bg-red-950/30 text-xs text-red-200 flex items-center justify-between gap-3">
                <span>{errorMsg}</span>
                {chunkProgress?.failedAtIndex !== null && chunkProgress && (
                  <button
                    type="button"
                    onClick={() => void runChunkedTts(true)}
                    disabled={generating}
                    className="px-3 py-1.5 rounded bg-red-800 hover:bg-red-700 text-white font-semibold shrink-0"
                  >
                    Lanjutkan Bagian {chunkProgress.failedAtIndex + 1}
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={handleGenerateFullTts}
                disabled={generating}
                className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2 transition-colors"
              >
                <Mic className="w-4 h-4" />
                <span>{generating ? 'Memproses Audio Bertahap...' : 'Generate Audio TTS'}</span>
              </button>

              {activeWavUrl && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleInsertIntoTimeline(true)}
                    className="px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Sisipkan di Playhead ({playheadSec.toFixed(1)}s)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInsertIntoTimeline(false)}
                    className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center gap-2 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Masukkan ke Timeline & Subtitle</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {activeWavUrl && (
            <div className="p-4 rounded-xl border border-slate-800 bg-[#101624] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <Volume2 className="w-5 h-5 text-blue-400 shrink-0" />
                <audio controls src={activeWavUrl} className="w-full h-9" />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={activeWavUrl}
                  download="narasi_voracut.wav"
                  className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>WAV</span>
                </a>
                {activeMp3Url && (
                  <a
                    href={activeMp3Url}
                    download="narasi_voracut.mp3"
                    className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>MP3</span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
