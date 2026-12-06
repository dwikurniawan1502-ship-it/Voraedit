import React, { useState } from 'react';
import {
  Captions,
  Download,
  Film,
  FolderKanban,
  LayoutDashboard,
  Menu,
  Mic,
  Music,
  PlusSquare,
  Redo2,
  Save,
  Settings,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { StudioProvider, useStudio, type StudioView } from './context/StudioContext';
import { DashboardView } from './components/views/DashboardView';
import { NewProjectView } from './components/views/NewProjectView';
import { AutoEditView } from './components/views/AutoEditView';
import { TextToSpeechView } from './components/views/TextToSpeechView';
import { VideoEditorWorkspace } from './components/editor/VideoEditorWorkspace';
import { AudioLibraryView } from './components/views/AudioLibraryView';
import { CaptionStudioView } from './components/views/CaptionStudioView';
import {
  ExportView,
  MyProjectsView,
  SettingsView,
} from './components/views/ExportProjectsSettingsViews';

const NAV_ITEMS: Array<{ id: StudioView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-project', label: 'New Project', icon: PlusSquare },
  { id: 'auto-edit', label: 'AI Auto Edit', icon: Sparkles },
  { id: 'tts', label: 'Text to Speech', icon: Mic },
  { id: 'editor', label: 'Video Editor', icon: Film },
  { id: 'audio-library', label: 'Audio Library', icon: Music },
  { id: 'caption-studio', label: 'Caption Studio', icon: Captions },
  { id: 'projects', label: 'My Projects', icon: FolderKanban },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function StudioShell() {
  const {
    activeProject,
    activeView,
    setActiveView,
    updateActiveProject,
    saveNow,
    savingState,
    canUndo,
    canRedo,
    undo,
    redo,
    toast,
  } = useStudio();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0F17] text-slate-100 overflow-hidden">
      {/* Top Studio Bar */}
      <header className="h-14 px-4 border-b border-slate-800/90 bg-[#0E1420] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-2 rounded text-slate-300 hover:bg-slate-800"
            aria-label="Menu Navigasi"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveView('dashboard')}
            className="font-display font-extrabold text-base tracking-tight text-white whitespace-nowrap shrink-0"
          >
            VORACUT AI STUDIO
          </button>

          <span className="hidden sm:inline text-slate-600" aria-hidden="true">
            /
          </span>

          <input
            type="text"
            value={activeProject.name}
            onChange={(e) =>
              updateActiveProject((prev) => ({ ...prev, name: e.target.value }), false)
            }
            aria-label="Nama Proyek"
            className="hidden sm:block bg-transparent border border-transparent hover:border-slate-700 focus:border-blue-500 focus:bg-[#0A0F1A] rounded px-2 py-1 text-sm font-medium text-slate-200 focus:outline-none truncate max-w-[220px]"
          />

          <span className="hidden md:inline text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
            {activeProject.aspectRatioLabel} · {activeProject.width}×{activeProject.height}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden md:inline text-[11px] text-slate-400 mr-1">
            {savingState === 'saving'
              ? 'Menyimpan...'
              : savingState === 'unsaved'
              ? 'Belum tersimpan'
              : 'Tersimpan'}
          </span>

          <button
            type="button"
            onClick={undo}
            disabled={!canUndo}
            title="Undo"
            className="p-2 rounded-md bg-slate-800/80 hover:bg-slate-700 disabled:opacity-35 text-slate-200 transition-colors"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={!canRedo}
            title="Redo"
            className="p-2 rounded-md bg-slate-800/80 hover:bg-slate-700 disabled:opacity-35 text-slate-200 transition-colors"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={saveNow}
            className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('export')}
            className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="flex-1 min-h-0 flex relative">
        {/* Left Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? 'fixed inset-y-14 left-0 z-40 flex' : 'hidden lg:flex'
          } w-52 shrink-0 bg-[#0E1420] border-r border-slate-800/90 flex-col justify-between p-2.5`}
        >
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveView(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-slate-800/80 px-2 text-[11px] text-slate-400 space-y-1">
            <p className="font-medium text-slate-300 truncate">{activeProject.contentCategory}</p>
            <p className="font-mono tabular-nums">
              {activeProject.clips.length} klip · {activeProject.subtitles.length} subtitle
            </p>
          </div>
        </aside>

        {/* Active Viewport */}
        <main className="flex-1 min-w-0 min-h-0 bg-[#0B0F17] overflow-hidden">
          {activeView === 'dashboard' && <DashboardView />}
          {activeView === 'new-project' && <NewProjectView />}
          {activeView === 'auto-edit' && <AutoEditView />}
          {activeView === 'tts' && <TextToSpeechView />}
          {activeView === 'editor' && <VideoEditorWorkspace />}
          {activeView === 'audio-library' && <AudioLibraryView />}
          {activeView === 'caption-studio' && <CaptionStudioView />}
          {activeView === 'projects' && <MyProjectsView />}
          {activeView === 'export' && <ExportView />}
          {activeView === 'settings' && <SettingsView />}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-lg border text-xs font-medium shadow-xl ${
            toast.type === 'error'
              ? 'bg-red-950/95 border-red-700 text-red-100'
              : toast.type === 'success'
              ? 'bg-emerald-950/95 border-emerald-700 text-emerald-100'
              : 'bg-slate-900/95 border-slate-700 text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <StudioProvider>
      <StudioShell />
    </StudioProvider>
  );
}
