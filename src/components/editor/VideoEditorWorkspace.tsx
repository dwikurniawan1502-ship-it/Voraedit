import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Music,
  Plus,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { PreviewPlayer } from './PreviewPlayer';
import { TimelinePanel } from './TimelinePanel';
import { RightInspector } from './RightInspector';

export const VideoEditorWorkspace: React.FC = () => {
  const { activeProject, updateActiveProject, addAssetToTimeline, notify } = useStudio();
  const [uploading, setUploading] = useState(false);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append('files', f));
      form.append('analyzeAi', 'true');
      const res = await fetch('/api/media/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload gagal');
      updateActiveProject((prev) => ({
        ...prev,
        assets: [...data.assets, ...prev.assets],
      }));
      notify('success', `${data.assets.length} media berhasil diunggah & dianalisis.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengunggah footage.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Left Media Bin inside Editor */}
      <div className="w-64 shrink-0 bg-[#0E1420] border-r border-slate-800/80 flex flex-col h-full">
        <div className="p-3 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">Media Proyek</span>
          <label className="px-2.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer flex items-center gap-1 whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Proses...' : 'Upload'}</span>
            <input
              type="file"
              multiple
              accept="video/*,image/*,audio/*"
              className="hidden"
              onChange={(e) => handleUpload(e.target.files)}
            />
          </label>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          {activeProject.assets.length === 0 ? (
            <div className="p-4 text-center border border-dashed border-slate-800 rounded text-xs text-slate-400">
              Belum ada footage. Unggah video, gambar, atau audio lalu seret ke timeline.
            </div>
          ) : (
            activeProject.assets.map((asset) => (
              <div
                key={asset.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/voracut-asset-id', asset.id)}
                className="rounded border border-slate-800 bg-[#131B2B] hover:border-slate-600 p-2 space-y-1.5 transition-colors cursor-grab"
              >
                <div className="relative h-20 rounded bg-black overflow-hidden flex items-center justify-center">
                  {asset.keyframes[0] ? (
                    <img
                      src={asset.keyframes[0]}
                      alt={asset.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : asset.type === 'audio' ? (
                    <Music className="w-6 h-6 text-emerald-400" />
                  ) : asset.type === 'image' ? (
                    <ImageIcon className="w-6 h-6 text-blue-400" />
                  ) : (
                    <Film className="w-6 h-6 text-slate-500" />
                  )}
                  <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono tabular-nums text-slate-200">
                    {asset.durationSec.toFixed(1)}s
                  </span>
                </div>

                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-200 truncate">{asset.name}</p>
                    <p className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                      {asset.copyright.riskLevel === 'GREEN' ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                      ) : asset.copyright.riskLevel === 'RED' ? (
                        <ShieldAlert className="w-3 h-3 text-red-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                      )}
                      <span>{asset.copyright.riskLevel}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addAssetToTimeline(asset)}
                    title="Tambahkan ke Timeline"
                    className="p-1.5 rounded bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Center Preview + Timeline */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        <div className="flex-[55] min-h-0">
          <PreviewPlayer />
        </div>
        <div className="flex-[45] min-h-[260px]">
          <TimelinePanel />
        </div>
      </div>

      {/* Right Properties Inspector */}
      <RightInspector />
    </div>
  );
};
