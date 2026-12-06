import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CLIP_EFFECTS,
  type ClipEffects,
  type MediaAsset,
  type Project,
  type SubtitleCue,
  type SubtitleSettings,
  type TimelineClip,
  type TrackId,
} from '../types';
import { createNewProject } from '../utils/projectFactory';
import {
  deleteProjectEverywhere,
  loadAllProjectsMerged,
  persistProjectEverywhere,
} from '../utils/storage';

export type StudioView =
  | 'dashboard'
  | 'new-project'
  | 'auto-edit'
  | 'tts'
  | 'editor'
  | 'audio-library'
  | 'caption-studio'
  | 'projects'
  | 'export'
  | 'settings';

export type InspectorTab =
  | 'video'
  | 'audio'
  | 'effects'
  | 'transition'
  | 'subtitle'
  | 'ai-assistant';

interface StudioContextValue {
  projects: Project[];
  activeProject: Project;
  activeView: StudioView;
  setActiveView: (v: StudioView) => void;
  inspectorTab: InspectorTab;
  setInspectorTab: (t: InspectorTab) => void;
  selectedClipId: string | null;
  setSelectedClipId: (id: string | null) => void;
  selectedClip: TimelineClip | null;
  playheadSec: number;
  setPlayheadSec: (sec: number | ((prev: number) => number)) => void;
  isPlaying: boolean;
  setIsPlaying: (p: boolean | ((prev: number) => boolean)) => void;
  timelineZoomPxPerSec: number;
  setTimelineZoomPxPerSec: (z: number) => void;
  magneticSnap: boolean;
  setMagneticSnap: (s: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  pushUndoSnapshot: (snapshot: Project) => void;
  updateActiveProject: (updater: (prev: Project) => Project, recordHistory?: boolean) => void;
  saveNow: () => Promise<void>;
  savingState: 'saved' | 'saving' | 'unsaved';
  selectProject: (id: string) => void;
  createAndOpenProject: (params: Parameters<typeof createNewProject>[0]) => Promise<void>;
  duplicateProject: (id: string) => Promise<void>;
  renameProject: (id: string, newName: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  addAssetToTimeline: (asset: MediaAsset, trackId?: TrackId, startAt?: number) => void;
  addLibraryAudioToTimeline: (
    item: { title: string; url: string; durationSec: number; kind: 'sfx' | 'bgm' },
    startAt?: number
  ) => void;
  clipboardClip: TimelineClip | null;
  splitSelectedClipAtPlayhead: () => void;
  cutSelectedClip: () => void;
  pasteClipAtPlayhead: () => void;
  duplicateSelectedClip: () => void;
  deleteSelectedClip: () => void;
  updateClip: (clipId: string, patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  updateClipEffects: (clipId: string, patch: Partial<ClipEffects>) => void;
  updateSubtitleSettings: (patch: Partial<SubtitleSettings>) => void;
  updateSubtitles: (cues: SubtitleCue[]) => void;
  toast: { type: 'info' | 'success' | 'error'; message: string } | null;
  notify: (type: 'info' | 'success' | 'error', message: string) => void;
  systemStatus: { geminiConfigured: boolean; ffmpegAvailable: boolean };
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<Project>(() =>
    createNewProject({ name: 'Proyek Shorts Pertama', format: 'shorts', contentCategory: 'Edukasi' })
  );
  const [activeView, setActiveView] = useState<StudioView>('dashboard');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('video');
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isPlaying, setIsPlayingState] = useState(false);
  const [timelineZoomPxPerSec, setTimelineZoomPxPerSec] = useState(28);
  const [magneticSnap, setMagneticSnap] = useState(true);
  const [savingState, setSavingState] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [toast, setToast] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(
    null
  );
  const [systemStatus, setSystemStatus] = useState({
    geminiConfigured: true,
    ffmpegAvailable: true,
  });
  const [clipboardClip, setClipboardClip] = useState<TimelineClip | null>(null);

  const undoStack = useRef<Project[]>([]);
  const redoStack = useRef<Project[]>([]);
  const autosaveTimer = useRef<number | null>(null);
  const autosaveMaxWaitTimer = useRef<number | null>(null);
  const savingStateRef = useRef<'saved' | 'saving' | 'unsaved'>('saved');
  savingStateRef.current = savingState;
  const activeProjectRef = useRef<Project>(activeProject);
  activeProjectRef.current = activeProject;

  const notify = useCallback((type: 'info' | 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Initial load of persisted projects & system status
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/system/status');
        if (res.ok) {
          const st = await res.json();
          setSystemStatus({
            geminiConfigured: Boolean(st.geminiConfigured),
            ffmpegAvailable: Boolean(st.ffmpegAvailable),
          });
        }
      } catch {
        // Ignore
      }
      const loaded = await loadAllProjectsMerged();
      if (loaded.length > 0) {
        setProjects(loaded);
        setActiveProject(loaded[0]);
      } else {
        const initial = activeProjectRef.current;
        const saved = await persistProjectEverywhere(initial);
        setProjects([saved]);
        setActiveProject(saved);
      }
    })();
  }, []);

  const flushAutosave = useCallback(async () => {
    if (autosaveTimer.current) {
      window.clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    if (autosaveMaxWaitTimer.current) {
      window.clearTimeout(autosaveMaxWaitTimer.current);
      autosaveMaxWaitTimer.current = null;
    }
    setSavingState('saving');
    const saved = await persistProjectEverywhere(activeProjectRef.current);
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === saved.id);
      return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
    });
    setSavingState('saved');
    return saved;
  }, []);

  const scheduleAutosave = useCallback(
    (_projectToSave: Project) => {
      setSavingState('unsaved');
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
      autosaveTimer.current = window.setTimeout(() => {
        void flushAutosave();
      }, 1000);
      // Guarantee periodic save even during continuous timeline drags or long sessions
      if (!autosaveMaxWaitTimer.current) {
        autosaveMaxWaitTimer.current = window.setTimeout(() => {
          void flushAutosave();
        }, 6000);
      }
    },
    [flushAutosave]
  );

  // Flush unsaved edits cleanly if user closes or refreshes tab
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (savingStateRef.current === 'unsaved') {
        const latest = { ...activeProjectRef.current, updatedAt: new Date().toISOString() };
        try {
          const blob = new Blob([JSON.stringify(latest)], { type: 'application/json' });
          navigator.sendBeacon?.('/api/projects', blob);
        } catch {
          // Ignore beacon errors
        }
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
      if (autosaveMaxWaitTimer.current) window.clearTimeout(autosaveMaxWaitTimer.current);
    };
  }, []);

  const saveNow = useCallback(async () => {
    const saved = await flushAutosave();
    setActiveProject(saved);
    notify('success', 'Proyek berhasil disimpan.');
  }, [flushAutosave, notify]);

  const updateActiveProject = useCallback(
    (updater: (prev: Project) => Project, recordHistory = true) => {
      setActiveProject((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          undoStack.current = [...undoStack.current.slice(-39), prev];
          redoStack.current = [];
        }
        const stamped = { ...next, updatedAt: new Date().toISOString() };
        setProjects((list) => {
          const exists = list.some((p) => p.id === stamped.id);
          return exists ? list.map((p) => (p.id === stamped.id ? stamped : p)) : [stamped, ...list];
        });
        scheduleAutosave(stamped);
        return stamped;
      });
    },
    [scheduleAutosave]
  );

  const undo = useCallback(() => {
    if (undoStack.current.length === 0) return;
    const previous = undoStack.current[undoStack.current.length - 1];
    undoStack.current = undoStack.current.slice(0, -1);
    redoStack.current = [...redoStack.current, activeProjectRef.current];
    setActiveProject(previous);
    scheduleAutosave(previous);
  }, [scheduleAutosave]);

  const redo = useCallback(() => {
    if (redoStack.current.length === 0) return;
    const next = redoStack.current[redoStack.current.length - 1];
    redoStack.current = redoStack.current.slice(0, -1);
    undoStack.current = [...undoStack.current, activeProjectRef.current];
    setActiveProject(next);
    scheduleAutosave(next);
  }, [scheduleAutosave]);

  const pushUndoSnapshot = useCallback((snapshot: Project) => {
    undoStack.current = [...undoStack.current.slice(-39), snapshot];
    redoStack.current = [];
  }, []);

  const selectProject = useCallback(
    (id: string) => {
      const found = projects.find((p) => p.id === id);
      if (found) {
        undoStack.current = [];
        redoStack.current = [];
        setActiveProject(found);
        setSelectedClipId(null);
        setPlayheadSec(0);
        setIsPlayingState(false);
      }
    },
    [projects]
  );

  const createAndOpenProject = useCallback(
    async (params: Parameters<typeof createNewProject>[0]) => {
      const created = createNewProject(params);
      const saved = await persistProjectEverywhere(created);
      undoStack.current = [];
      redoStack.current = [];
      setProjects((prev) => [saved, ...prev]);
      setActiveProject(saved);
      setSelectedClipId(null);
      setPlayheadSec(0);
      setIsPlayingState(false);
      setActiveView('auto-edit');
      notify('success', `Proyek "${saved.name}" dibuat.`);
    },
    [notify]
  );

  const duplicateProject = useCallback(
    async (id: string) => {
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      const copy: Project = {
        ...JSON.parse(JSON.stringify(target)),
        id: crypto.randomUUID(),
        name: `${target.name} (Salinan)`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const saved = await persistProjectEverywhere(copy);
      setProjects((prev) => [saved, ...prev]);
      notify('success', `Proyek "${copy.name}" diduplikasi.`);
    },
    [projects, notify]
  );

  const renameProject = useCallback(
    async (id: string, newName: string) => {
      const clean = newName.trim();
      if (!clean) return;
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      const updated = await persistProjectEverywhere({ ...target, name: clean });
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      if (activeProjectRef.current.id === id) {
        setActiveProject(updated);
      }
      notify('success', 'Nama proyek diperbarui.');
    },
    [projects, notify]
  );

  const deleteProject = useCallback(
    async (id: string) => {
      await deleteProjectEverywhere(id);
      setProjects((prev) => {
        const remaining = prev.filter((p) => p.id !== id);
        if (activeProjectRef.current.id === id) {
          if (remaining.length > 0) {
            setActiveProject(remaining[0]);
          } else {
            const fresh = createNewProject({ name: 'Proyek Baru', format: 'shorts' });
            void persistProjectEverywhere(fresh);
            setActiveProject(fresh);
            return [fresh];
          }
        }
        return remaining;
      });
      notify('info', 'Proyek dihapus.');
    },
    [notify]
  );

  const addAssetToTimeline = useCallback(
    (asset: MediaAsset, preferredTrack?: TrackId, startAt?: number) => {
      const trackId: TrackId =
        preferredTrack || (asset.type === 'audio' ? 'A2' : 'V1');
      updateActiveProject((prev) => {
        const trackClips = prev.clips.filter((c) => c.trackId === trackId);
        const endOfTrack = trackClips.reduce(
          (m, c) => Math.max(m, c.startTime + c.duration),
          0
        );
        const startTime = startAt !== undefined ? startAt : endOfTrack;
        const duration = asset.type === 'image' ? 5 : Math.max(1, asset.durationSec);
        const clip: TimelineClip = {
          id: crypto.randomUUID(),
          trackId,
          assetId: asset.id,
          mediaUrl: asset.url,
          mediaType: asset.type,
          label: asset.name,
          startTime: Number(startTime.toFixed(3)),
          duration: Number(duration.toFixed(3)),
          sourceIn: 0,
          sourceOut: Number(duration.toFixed(3)),
          volume: asset.type === 'audio' ? 0.85 : 1.0,
          audioFadeInSec: 0,
          audioFadeOutSec: 0,
          loop: false,
          muted: false,
          locked: false,
          effects: { ...DEFAULT_CLIP_EFFECTS },
        };
        setSelectedClipId(clip.id);
        return { ...prev, clips: [...prev.clips, clip] };
      });
      notify('success', `"${asset.name}" ditambahkan ke track ${trackId}.`);
    },
    [updateActiveProject, notify]
  );

  const addLibraryAudioToTimeline = useCallback(
    (
      item: { title: string; url: string; durationSec: number; kind: 'sfx' | 'bgm' },
      startAt?: number
    ) => {
      const trackId: TrackId = item.kind === 'sfx' ? 'A3' : 'A2';
      updateActiveProject((prev) => {
        const startTime =
          startAt !== undefined
            ? startAt
            : item.kind === 'sfx'
            ? playheadSec
            : 0;
        const clip: TimelineClip = {
          id: crypto.randomUUID(),
          trackId,
          mediaUrl: item.url,
          mediaType: 'audio',
          label: item.title,
          startTime: Number(startTime.toFixed(3)),
          duration: item.kind === 'bgm' ? Math.max(item.durationSec, 30) : item.durationSec,
          sourceIn: 0,
          sourceOut: item.durationSec,
          volume: item.kind === 'bgm' ? 0.25 : 0.75,
          audioFadeInSec: item.kind === 'bgm' ? 1.0 : 0,
          audioFadeOutSec: item.kind === 'bgm' ? 1.2 : 0.05,
          loop: item.kind === 'bgm',
          muted: false,
          locked: false,
          effects: { ...DEFAULT_CLIP_EFFECTS },
        };
        setSelectedClipId(clip.id);
        return { ...prev, clips: [...prev.clips, clip] };
      });
      notify('success', `"${item.title}" ditambahkan ke trek ${trackId}.`);
    },
    [updateActiveProject, playheadSec, notify]
  );

  const splitSelectedClipAtPlayhead = useCallback(() => {
    if (!selectedClipId) return;
    updateActiveProject((prev) => {
      const target = prev.clips.find((c) => c.id === selectedClipId);
      if (!target) return prev;
      if (playheadSec <= target.startTime + 0.1 || playheadSec >= target.startTime + target.duration - 0.1) {
        notify('info', 'Posisikan playhead di dalam durasi klip untuk memotong (Split).');
        return prev;
      }
      const leftDur = Number((playheadSec - target.startTime).toFixed(3));
      const rightDur = Number((target.duration - leftDur).toFixed(3));
      const leftClip: TimelineClip = {
        ...target,
        duration: leftDur,
        sourceOut: Number((target.sourceIn + leftDur * target.effects.speed).toFixed(3)),
      };
      const rightClip: TimelineClip = {
        ...JSON.parse(JSON.stringify(target)),
        id: crypto.randomUUID(),
        label: `${target.label} (Part 2)`,
        startTime: Number(playheadSec.toFixed(3)),
        duration: rightDur,
        sourceIn: Number((target.sourceIn + leftDur * target.effects.speed).toFixed(3)),
        sourceOut: target.sourceOut,
      };
      setSelectedClipId(rightClip.id);
      return {
        ...prev,
        clips: prev.clips.flatMap((c) => (c.id === target.id ? [leftClip, rightClip] : [c])),
      };
    });
  }, [selectedClipId, playheadSec, updateActiveProject, notify]);

  const duplicateSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    updateActiveProject((prev) => {
      const target = prev.clips.find((c) => c.id === selectedClipId);
      if (!target) return prev;
      const copy: TimelineClip = {
        ...JSON.parse(JSON.stringify(target)),
        id: crypto.randomUUID(),
        label: `${target.label} (Copy)`,
        startTime: Number((target.startTime + target.duration).toFixed(3)),
      };
      setSelectedClipId(copy.id);
      return { ...prev, clips: [...prev.clips, copy] };
    });
  }, [selectedClipId, updateActiveProject]);

  const cutSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    const target = activeProjectRef.current.clips.find((c) => c.id === selectedClipId);
    if (!target) return;
    setClipboardClip(JSON.parse(JSON.stringify(target)));
    updateActiveProject((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== selectedClipId),
    }));
    setSelectedClipId(null);
    notify('info', `"${target.label}" dipotong ke clipboard.`);
  }, [selectedClipId, updateActiveProject, notify]);

  const pasteClipAtPlayhead = useCallback(() => {
    if (!clipboardClip) return;
    updateActiveProject((prev) => {
      const pasted: TimelineClip = {
        ...JSON.parse(JSON.stringify(clipboardClip)),
        id: crypto.randomUUID(),
        startTime: Number(playheadSec.toFixed(3)),
      };
      setSelectedClipId(pasted.id);
      return { ...prev, clips: [...prev.clips, pasted] };
    });
    notify('success', 'Klip ditempelkan di posisi playhead.');
  }, [clipboardClip, playheadSec, updateActiveProject, notify]);

  const deleteSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    updateActiveProject((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== selectedClipId),
    }));
    setSelectedClipId(null);
  }, [selectedClipId, updateActiveProject]);

  const updateClip = useCallback(
    (clipId: string, patch: Partial<TimelineClip>, recordHistory = true) => {
      updateActiveProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
        }),
        recordHistory
      );
    },
    [updateActiveProject]
  );

  const updateClipEffects = useCallback(
    (clipId: string, patch: Partial<ClipEffects>) => {
      updateActiveProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId ? { ...c, effects: { ...c.effects, ...patch } } : c
        ),
      }));
    },
    [updateActiveProject]
  );

  const updateSubtitleSettings = useCallback(
    (patch: Partial<SubtitleSettings>) => {
      updateActiveProject((prev) => ({
        ...prev,
        subtitleSettings: { ...prev.subtitleSettings, ...patch },
      }));
    },
    [updateActiveProject]
  );

  const updateSubtitles = useCallback(
    (cues: SubtitleCue[]) => {
      updateActiveProject((prev) => ({ ...prev, subtitles: cues }));
    },
    [updateActiveProject]
  );

  const setIsPlaying = useCallback(
    (p: boolean | ((prev: number) => boolean)) => {
      if (typeof p === 'function') {
        setIsPlayingState((curr) => p(curr ? 1 : 0));
      } else {
        setIsPlayingState(p);
      }
    },
    []
  );

  const selectedClip =
    activeProject.clips.find((c) => c.id === selectedClipId) || null;

  return (
    <StudioContext.Provider
      value={{
        projects,
        activeProject,
        activeView,
        setActiveView,
        inspectorTab,
        setInspectorTab,
        selectedClipId,
        setSelectedClipId,
        selectedClip,
        playheadSec,
        setPlayheadSec,
        isPlaying,
        setIsPlaying,
        timelineZoomPxPerSec,
        setTimelineZoomPxPerSec,
        magneticSnap,
        setMagneticSnap,
        canUndo: undoStack.current.length > 0,
        canRedo: redoStack.current.length > 0,
        undo,
        redo,
        pushUndoSnapshot,
        updateActiveProject,
        saveNow,
        savingState,
        selectProject,
        createAndOpenProject,
        duplicateProject,
        renameProject,
        deleteProject,
        addAssetToTimeline,
        addLibraryAudioToTimeline,
        clipboardClip,
        splitSelectedClipAtPlayhead,
        cutSelectedClip,
        pasteClipAtPlayhead,
        duplicateSelectedClip,
        deleteSelectedClip,
        updateClip,
        updateClipEffects,
        updateSubtitleSettings,
        updateSubtitles,
        toast,
        notify,
        systemStatus,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
