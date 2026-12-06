import React from 'react';
import {
  ArrowRight,
  Captions,
  Clock,
  Film,
  FolderOpen,
  Mic,
  Plus,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';

export const DashboardView: React.FC = () => {
  const {
    projects,
    activeProject,
    setActiveView,
    createAndOpenProject,
    selectProject,
  } = useStudio();

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 space-y-8 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800/80 pb-6">
        <div>
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
            Studio Produksi Video AI
          </h1>
          <p className="text-sm text-slate-400 mt-1.5 max-w-2xl">
            Buat video YouTube Shorts, TikTok, Reels, maupun video panjang YouTube 10+ menit dari narasi, footage asli Anda, suara AI konsisten, dan timeline editor profesional.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveView('new-project')}
          className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Proyek Baru</span>
        </button>
      </div>

      {/* Quick Start Format Templates */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-300">Pilih Format Proyek Cepat</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() =>
              createAndOpenProject({
                name: `Shorts ${new Date().toLocaleDateString('id-ID')}`,
                format: 'shorts',
                contentCategory: 'Edukasi',
              })
            }
            className="text-left p-5 rounded-xl border border-slate-800 bg-[#111726] hover:border-blue-500/60 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <span className="text-base font-semibold text-white">Video Shorts (9:16)</span>
              <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-blue-400 transition-colors" />
            </div>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Format vertikal 1080×1920 untuk YouTube Shorts, TikTok, dan Reels. Target narasi 40–50 detik dengan penyesuaian footage otomatis.
            </p>
            <div className="mt-4 text-xs font-mono text-slate-400 tabular-nums">
              1080×1920 · 30 FPS · 40–50s
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              createAndOpenProject({
                name: `Video Panjang ${new Date().toLocaleDateString('id-ID')}`,
                format: 'long',
                contentCategory: 'Dokumenter',
              })
            }
            className="text-left p-5 rounded-xl border border-slate-800 bg-[#111726] hover:border-blue-500/60 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <span className="text-base font-semibold text-white">Video Panjang (16:9)</span>
              <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-blue-400 transition-colors" />
            </div>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Format horizontal 1920×1080 untuk YouTube berdurasi panjang minimal 10 menit+, multi-scene tanpa batas, musik latar, dan subtitle penuh.
            </p>
            <div className="mt-4 text-xs font-mono text-slate-400 tabular-nums">
              1920×1080 · 30 FPS · 10+ Menit
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('new-project')}
            className="text-left p-5 rounded-xl border border-slate-800 bg-[#111726] hover:border-blue-500/60 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <span className="text-base font-semibold text-white">Durasi & Rasio Khusus</span>
              <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-blue-400 transition-colors" />
            </div>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Atur resolusi, frame rate, rasio (1:1, 4:5, 16:9, 9:16), dan target durasi proyek secara manual sesuai kebutuhan produksi.
            </p>
            <div className="mt-4 text-xs font-mono text-slate-400 tabular-nums">
              Custom Resolusi · 24–60 FPS
            </div>
          </button>
        </div>
      </section>

      {/* Core Workflow Modules */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-300">
          Alur Kerja Utama · Proyek Aktif: <span className="text-white">{activeProject.name}</span>
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              title: 'AI Auto Edit',
              desc: 'Analisis narasi, pahami visual footage, susun timeline otomatis.',
              icon: Sparkles,
              view: 'auto-edit' as const,
            },
            {
              title: 'Text to Speech',
              desc: '4 karakter suara konsisten dengan kontrol kecepatan, jeda, dan pitch.',
              icon: Mic,
              view: 'tts' as const,
            },
            {
              title: 'Video Editor',
              desc: 'Timeline multi-track, split, trim, efek visual, reverse, dan stabilize.',
              icon: Scissors,
              view: 'editor' as const,
            },
            {
              title: 'Caption Studio',
              desc: 'Auto caption sinkron suara, 5 template viral, dan ekspor file SRT.',
              icon: Captions,
              view: 'caption-studio' as const,
            },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.view}
                type="button"
                onClick={() => setActiveView(tool.view)}
                className="text-left p-4 rounded-xl border border-slate-800/90 bg-[#101623] hover:bg-[#151D2F] transition-colors"
              >
                <Icon className="w-5 h-5 text-blue-400 mb-3" />
                <p className="text-sm font-semibold text-white">{tool.title}</p>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">{tool.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Projects */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-300">Proyek Tersimpan</h2>
          <button
            type="button"
            onClick={() => setActiveView('projects')}
            className="text-xs text-blue-400 hover:text-blue-300 font-medium"
          >
            Kelola Semua Proyek
          </button>
        </div>
        <div className="border border-slate-800 rounded-xl overflow-hidden bg-[#101623] divide-y divide-slate-800/70">
          {projects.slice(0, 6).map((p) => (
            <div
              key={p.id}
              className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#151D2F] transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Film className="w-4 h-4 text-slate-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">{p.name}</p>
                  <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                    <span>{p.aspectRatioLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {p.width}×{p.height}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{p.clips.length} klip</span>
                    <span aria-hidden="true">·</span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(p.updatedAt).toLocaleDateString('id-ID')}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  selectProject(p.id);
                  setActiveView('editor');
                }}
                className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-blue-600 text-xs font-medium text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Buka Editor</span>
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
