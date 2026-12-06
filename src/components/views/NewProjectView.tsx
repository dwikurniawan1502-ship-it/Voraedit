import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import type { ProjectFormat } from '../../types';

const CATEGORIES = [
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

export const NewProjectView: React.FC = () => {
  const { createAndOpenProject } = useStudio();
  const [name, setName] = useState('Proyek Video Baru');
  const [format, setFormat] = useState<ProjectFormat>('shorts');
  const [contentCategory, setContentCategory] = useState('Edukasi');
  const [customWidth, setCustomWidth] = useState(1920);
  const [customHeight, setCustomHeight] = useState(1080);
  const [customDurationMin, setCustomDurationMin] = useState(3);
  const [fps, setFps] = useState(30);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await createAndOpenProject({
      name,
      format,
      contentCategory,
      customWidth,
      customHeight,
      customDurationSec: Math.max(10, customDurationMin * 60),
      fps,
    });
  };

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-4xl mx-auto">
      <div className="border-b border-slate-800 pb-5 mb-6">
        <h1 className="text-2xl font-bold text-white">Buat Proyek Video Baru</h1>
        <p className="text-sm text-slate-400 mt-1">
          Pilih format Video Shorts vertikal, Video Panjang YouTube, atau atur spesifikasi khusus.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Nama Proyek
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg bg-[#101624] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
              placeholder="Contoh: Fakta Menarik Alam Semesta"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Kategori Konten
            </label>
            <select
              value={contentCategory}
              onChange={(e) => setContentCategory(e.target.value)}
              className="w-full rounded-lg bg-[#101624] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2.5">
          <label className="block text-xs font-medium text-slate-300">
            Pilihan Format Utama
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                id: 'shorts' as const,
                title: 'A. Video Shorts',
                specs: '1080 × 1920 · 9:16',
                detail: 'Durasi narasi 40–50 detik. Cocok untuk YouTube Shorts, TikTok, Facebook & Instagram Reels.',
              },
              {
                id: 'long' as const,
                title: 'B. Video Panjang',
                specs: '1920 × 1080 · 16:9',
                detail: 'Durasi maksimal proyek 10 menit+. Mendukung narasi panjang, multi-footage, BGM, dan subtitle.',
              },
              {
                id: 'custom' as const,
                title: 'C. Durasi & Rasio Khusus',
                specs: 'Resolusi Fleksibel',
                detail: 'Sesuaikan lebar, tinggi, durasi target, dan frame rate sesuai kebutuhan Anda.',
              },
            ].map((opt) => {
              const active = format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id)}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-950/25'
                      : 'border-slate-800 bg-[#101624] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">{opt.title}</span>
                    {active && <Check className="w-4 h-4 text-blue-400" />}
                  </div>
                  <p className="text-xs font-mono text-blue-400 mt-1 tabular-nums">{opt.specs}</p>
                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">{opt.detail}</p>
                </button>
              );
            })}
          </div>
        </div>

        {format === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl border border-slate-800 bg-[#101624]">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Lebar (px)</label>
              <input
                type="number"
                min={480}
                max={3840}
                step={2}
                value={customWidth}
                onChange={(e) => setCustomWidth(Number(e.target.value))}
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-2 text-sm text-white font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Tinggi (px)</label>
              <input
                type="number"
                min={480}
                max={3840}
                step={2}
                value={customHeight}
                onChange={(e) => setCustomHeight(Number(e.target.value))}
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-2 text-sm text-white font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Target Durasi (Menit)</label>
              <input
                type="number"
                min={1}
                max={120}
                value={customDurationMin}
                onChange={(e) => setCustomDurationMin(Number(e.target.value))}
                className="w-full rounded bg-[#0A0F1A] border border-slate-700 px-3 py-2 text-sm text-white font-mono tabular-nums"
              />
            </div>
          </div>
        )}

        <div className="w-48">
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Frame Rate</label>
          <select
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
            className="w-full rounded-lg bg-[#101624] border border-slate-700 px-3 py-2 text-sm text-white font-mono"
          >
            {[24, 25, 30, 50, 60].map((r) => (
              <option key={r} value={r}>
                {r} FPS
              </option>
            ))}
          </select>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            className="px-6 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
          >
            Buat Proyek & Lanjut ke AI Auto Edit
          </button>
        </div>
      </form>
    </div>
  );
};
