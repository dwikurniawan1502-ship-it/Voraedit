import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Music,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import type { AudioLibraryItem } from '../../types';

const CATEGORIES = [
  'Semua',
  'Horror',
  'Suspense',
  'Cinematic',
  'Documentary',
  'Science',
  'Football',
  'Funny',
  'Comedy',
  'Emotional',
  'Action',
  'News',
  'Technology',
];

export const AudioLibraryView: React.FC = () => {
  const {
    activeProject,
    addLibraryAudioToTimeline,
    addAssetToTimeline,
    updateActiveProject,
    notify,
  } = useStudio();

  const [items, setItems] = useState<AudioLibraryItem[]>([]);
  const [externalSources, setExternalSources] = useState<
    Array<{ name: string; url: string; note: string }>
  >([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Semua');
  const [kindFilter, setKindFilter] = useState<'all' | 'sfx' | 'bgm'>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [aiMusicLoading, setAiMusicLoading] = useState(false);
  const [externalLicenseSource, setExternalLicenseSource] = useState('YouTube Audio Library');
  const [externalLicenseType, setExternalLicenseType] = useState('CC-BY / Atribusi Wajib');
  const [externalCommercial, setExternalCommercial] = useState<'allowed' | 'unknown'>('unknown');
  const [uploadingExternal, setUploadingExternal] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/audio-library');
        if (res.ok) {
          const data = await res.json();
          setItems(data.items || []);
          setExternalSources(data.externalSources || []);
        }
      } catch {
        // Ignore
      }
    })();
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (category !== 'Semua' && item.category !== category) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q) &&
        !item.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, category, kindFilter]);

  const togglePreview = (item: AudioLibraryItem) => {
    if (playingId === item.id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(item.url);
    audioRef.current = audio;
    setPlayingId(item.id);
    audio.onended = () => setPlayingId(null);
    void audio.play().catch(() => {
      setPlayingId(null);
      notify('error', 'Gagal memutar preview audio.');
    });
  };

  const handleAiMusicRecommend = async () => {
    setAiMusicLoading(true);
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
      if (!res.ok) throw new Error(data.error || 'Gagal meminta rekomendasi musik');
      updateActiveProject((prev) => ({
        ...prev,
        aiRecommendations: data.recommendation,
      }));
      notify('success', 'Rekomendasi musik AI diperbarui berdasarkan jenis konten & narasi.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menghubungi AI.');
    } finally {
      setAiMusicLoading(false);
    }
  };

  const handleUploadExternalAudio = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingExternal(true);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append('files', f));
      form.append('source', externalLicenseSource);
      form.append('licenseType', externalLicenseType);
      form.append('permissionStatus', externalCommercial === 'allowed' ? 'verified' : 'unclear');
      form.append('commercialUse', externalCommercial);
      form.append('analyzeAi', 'false');

      const res = await fetch('/api/media/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengunggah audio');

      updateActiveProject((prev) => ({
        ...prev,
        assets: [...data.assets, ...prev.assets],
      }));
      if (data.assets[0]) {
        addAssetToTimeline(data.assets[0], 'A2');
      }
      notify('success', 'Audio eksternal & catatan lisensinya ditambahkan ke proyek.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Upload audio gagal.');
    } finally {
      setUploadingExternal(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white">Audio Library, SFX & Copyright-Safe Music</h1>
          <p className="text-sm text-slate-400 mt-1">
            Sound effect & musik latar original siap pakai (CC0) serta pencarian musik eksternal dengan verifikasi sumber & lisensi yang transparan.
          </p>
        </div>
        <button
          type="button"
          onClick={handleAiMusicRecommend}
          disabled={aiMusicLoading}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{aiMusicLoading ? 'Menganalisis...' : 'Rekomendasi Musik AI'}</span>
        </button>
      </div>

      {activeProject.aiRecommendations && (
        <div className="p-4 rounded-xl border border-blue-800/50 bg-[#0F172A] text-xs space-y-1.5">
          <p className="font-semibold text-white">
            Rekomendasi AI untuk Konten {activeProject.contentCategory}:
          </p>
          <p className="text-slate-200">{activeProject.aiRecommendations.musicStyle}</p>
          <p className="text-slate-400">
            SFX disarankan: {activeProject.aiRecommendations.sfxSuggestions.join(', ')}
          </p>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari SFX atau musik (whoosh, boom, horror, football, ambient)..."
            className="w-full rounded-lg bg-[#101624] border border-slate-700 pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg bg-[#101624] border border-slate-700 px-3 py-2 text-xs text-white"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              Kategori: {c}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#101624] border border-slate-800">
          {(['all', 'sfx', 'bgm'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                kindFilter === k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {k === 'all' ? 'Semua' : k === 'sfx' ? 'Sound Effect' : 'Musik Latar'}
            </button>
          ))}
        </div>
      </div>

      {/* Studio Library Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filtered.map((item) => {
          const isPlaying = playingId === item.id;
          return (
            <div
              key={item.id}
              className="p-4 rounded-xl border border-slate-800 bg-[#101624] flex items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => togglePreview(item)}
                  className={`p-2.5 rounded-lg shrink-0 transition-colors ${
                    isPlaying
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                  title={isPlaying ? 'Stop' : 'Preview Audio'}
                >
                  {isPlaying ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                    {item.kind.toUpperCase()} · {item.category} · {item.durationSec}s
                  </p>
                  <p className="text-xs text-slate-300 mt-1">{item.description}</p>
                  <p className="text-[11px] text-emerald-300 flex items-center gap-1 mt-1.5">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>
                      {item.source} · {item.licenseType} · Atribusi: Tidak Perlu
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => addLibraryAudioToTimeline(item)}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-blue-600 text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Timeline</span>
              </button>
            </div>
          );
        })}
      </div>

      {/* External Copyright-Safe Music Sources + Verification Uploader */}
      <section className="p-5 rounded-xl border border-slate-800 bg-[#101624] space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Sumber Musik Eksternal & Pencatatan Lisensi Wajib
          </h2>
          <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              Tidak semua musik di platform gratis otomatis aman untuk monetisasi. Selalu verifikasi jenis lisensi, kebutuhan atribusi, dan status komersial per lagu sebelum mengunggah.
            </span>
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {externalSources.map((src) => (
            <a
              key={src.name}
              href={src.url}
              target="_blank"
              rel="noreferrer"
              className="p-3 rounded-lg border border-slate-800 bg-[#090D16] hover:border-slate-600 transition-colors flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-white">
                <span className="truncate">{src.name}</span>
                <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">{src.note}</p>
            </a>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-3 border-t border-slate-800 items-end text-xs">
          <div>
            <label className="block text-slate-400 mb-1">Sumber Audio</label>
            <select
              value={externalLicenseSource}
              onChange={(e) => setExternalLicenseSource(e.target.value)}
              className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-2 text-white"
            >
              <option>YouTube Audio Library</option>
              <option>Pixabay Music</option>
              <option>Mixkit</option>
              <option>Freesound</option>
              <option>Wikimedia Commons</option>
              <option>Rekaman / Komposisi Sendiri</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Lisensi & Atribusi</label>
            <input
              type="text"
              value={externalLicenseType}
              onChange={(e) => setExternalLicenseType(e.target.value)}
              className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-2 text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Status Penggunaan Komersial</label>
            <select
              value={externalCommercial}
              onChange={(e) =>
                setExternalCommercial(e.target.value as 'allowed' | 'unknown')
              }
              className="w-full rounded bg-[#090D16] border border-slate-700 px-2.5 py-2 text-white"
            >
              <option value="unknown">Perlu Pemeriksaan (YELLOW)</option>
              <option value="allowed">Lisensi Komersial Terverifikasi (GREEN)</option>
            </select>
          </div>
          <label className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-blue-600 text-white font-semibold cursor-pointer flex items-center justify-center gap-2 transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploadingExternal ? 'Mengunggah...' : 'Upload Musik & Catat Lisensi'}</span>
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => handleUploadExternalAudio(e.target.files)}
            />
          </label>
        </div>
      </section>
    </div>
  );
};
