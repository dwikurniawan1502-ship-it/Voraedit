export type ProjectFormat = 'shorts' | 'long' | 'custom';

export type VoiceId = 'male-01' | 'male-02' | 'female-01' | 'female-02';

export interface VoiceProfile {
  id: VoiceId;
  name: string;
  gender: 'male' | 'female';
  prebuiltVoiceName: 'Charon' | 'Puck' | 'Kore' | 'Zephyr';
  description: string;
  bestFor: string;
  baseStylePrompt: string;
}

export interface VoiceSettings {
  voiceId: VoiceId;
  voiceSeed?: number;
  speed: number; // 0.7 - 1.4
  pitch: number; // -6 to +6 semitones
  volume: number; // 0.0 - 2.0
  pauseMs: number; // 100 - 1200 ms between sentences
  emotion: 'netral' | 'tegas' | 'energik' | 'tenang' | 'ceria' | 'misterius' | 'dramatis';
  locked: boolean;
}

export type CopyrightRiskLevel = 'GREEN' | 'YELLOW' | 'RED';

export interface CopyrightRecord {
  source: string;
  owner: string;
  permissionStatus: 'verified' | 'unclear' | 'restricted';
  licenseType: string;
  commercialUse: 'allowed' | 'unknown' | 'prohibited';
  riskLevel: CopyrightRiskLevel;
  notes: string;
}

export interface FootageAIAnalysis {
  summary: string;
  tags: string[];
  mood: string;
  subject: string;
  setting?: string;
  cameraMotion?: string;
  dominantColors?: string[];
  segments?: Array<{
    startSec: number;
    endSec: number;
    visualDescription: string;
    tags: string[];
  }>;
  watermarkSuspected: boolean;
  watermarkNotes: string;
  analyzedAt: string;
}

export interface MediaAsset {
  id: string;
  name: string;
  type: 'video' | 'image' | 'audio';
  url: string;
  serverFilename: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
  keyframes: string[];
  aiAnalysis?: FootageAIAnalysis;
  copyright: CopyrightRecord;
  createdAt: string;
}

export type ZoomType = 'none' | 'zoom-in' | 'zoom-out' | 'smooth-zoom';
export type ColorGradingPreset =
  | 'none'
  | 'cinematic'
  | 'warm-doc'
  | 'cool-sci'
  | 'horror-dark'
  | 'vibrant-shorts'
  | 'noir';

export type TransitionType =
  | 'none'
  | 'fade'
  | 'dissolve'
  | 'wipeleft'
  | 'wiperight'
  | 'slideup'
  | 'zoom';

export interface ClipEffects {
  zoomType: ZoomType;
  zoomIntensity: number; // 1.05 - 1.6
  cameraShake: number; // 0 - 1
  motionBlur: number; // 0 - 1
  speed: number; // 0.25 - 4.0
  speedRamp: 'none' | 'ease-in' | 'ease-out' | 'pulse';
  fadeInSec: number;
  fadeOutSec: number;
  flashEffect: boolean;
  glitchEffect: boolean;
  blur: number; // 0 - 20
  gaussianBlur: number; // 0 - 20
  colorGrading: ColorGradingPreset;
  brightness: number; // -0.5 to 0.5
  contrast: number; // 0.5 to 2.0
  saturation: number; // 0 to 2.0
  sharpness: number; // 0 to 2.0
  vignette: number; // 0 to 1
  chromaKeyEnabled: boolean;
  chromaKeyColor: string;
  chromaKeySimilarity: number; // 0.05 to 0.45
  reverse: boolean;
  mirrorH: boolean;
  mirrorV: boolean;
  freezeFrameAtSec: number | null;
  cropScale: number; // 1.0 to 2.5
  cropX: number; // -0.5 to 0.5
  cropY: number; // -0.5 to 0.5
  rotateDeg: number; // -180 to 180
  aspectFit: 'cover' | 'contain' | 'blur-bg';
  stabilize: boolean;
  transitionIn: TransitionType;
  transitionDurationSec: number;
}

export type TrackId = 'V1' | 'V2' | 'A1' | 'A2' | 'A3' | 'T1';

export interface TimelineClip {
  id: string;
  trackId: TrackId;
  assetId?: string;
  mediaUrl?: string;
  mediaType: 'video' | 'image' | 'audio' | 'text';
  label: string;
  startTime: number;
  duration: number;
  sourceIn: number;
  sourceOut: number;
  volume: number;
  audioFadeInSec: number;
  audioFadeOutSec: number;
  loop: boolean;
  muted: boolean;
  locked: boolean;
  effects: ClipEffects;
  textContent?: string;
  textStyle?: {
    fontSize: number;
    color: string;
    bgColor: string;
    x: number; // 0..100%
    y: number; // 0..100%
  };
  sceneMatchConfidence?: 'high' | 'medium' | 'low';
  sceneNotes?: string;
}

export interface SubtitleWord {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  index: number;
  start: number;
  end: number;
  text: string;
  words: SubtitleWord[];
}

export type SubtitleTemplateId =
  | 'viral-shorts'
  | 'cinematic'
  | 'documentary'
  | 'bold-highlight'
  | 'minimalist';

export interface SubtitleSettings {
  enabled: boolean;
  template: SubtitleTemplateId;
  mode: 'word' | 'sentence';
  position: 'top' | 'middle' | 'bottom';
  fontFamily: string;
  fontSize: number;
  textColor: string;
  highlightColor: string;
  strokeColor: string;
  strokeWidth: number;
  shadowEnabled: boolean;
  bgColor: string;
  bgOpacity: number;
  animation: 'none' | 'pop' | 'fade' | 'karaoke';
  maxCharsPerLine: number;
}

export type AutoEditMode = 'fast' | 'smart' | 'cinematic';

export interface AutoEditScene {
  sceneIndex: number;
  narrationText: string;
  visualQuery: string;
  mood: string;
  suggestedTransition: TransitionType;
  suggestedZoom: ZoomType;
  suggestedSfx: string | null;
  matchedAssetId: string | null;
  matchConfidence: 'high' | 'medium' | 'low';
  matchScore?: number;
  matchedSourceInSec?: number;
  isFallback?: boolean;
  missingVisualHint?: string;
  suggestedAspectFit?: 'cover' | 'contain' | 'blur-bg';
  hookText?: string | null;
  matchReason: string;
  needsUserReview: boolean;
  ttsAudioUrl?: string;
  startTime: number;
  endTime: number;
  duration: number;
}

export interface AudioLibraryItem {
  id: string;
  title: string;
  category: string;
  kind: 'sfx' | 'bgm';
  durationSec: number;
  url: string;
  source: string;
  licenseType: string;
  attributionRequired: boolean;
  commercialUse: 'verified' | 'check-required';
  tags: string[];
  description: string;
}

export interface AIContentRecommendation {
  contentType: string;
  footageGuidance: string[];
  sceneStructure: string[];
  musicStyle: string;
  sfxSuggestions: string[];
  transitions: string[];
  subtitleStyle: SubtitleTemplateId;
  visualEffects: string[];
  pacingAdvice: string;
  narrationVisualNotes?: Array<{ segment: string; visualIdea: string }>;
}

export interface Project {
  id: string;
  name: string;
  format: ProjectFormat;
  width: number;
  height: number;
  fps: number;
  aspectRatioLabel: string;
  targetDurationSec: number;
  createdAt: string;
  updatedAt: string;
  script: string;
  contentCategory: string;
  voiceSettings: VoiceSettings;
  assets: MediaAsset[];
  clips: TimelineClip[];
  subtitles: SubtitleCue[];
  subtitleSettings: SubtitleSettings;
  autoEditScenes: AutoEditScene[];
  ttsMasterAudioUrl?: string;
  ttsMasterMp3Url?: string;
  ttsMasterDurationSec?: number;
  aiRecommendations?: AIContentRecommendation;
}

export interface ExportOptions {
  format: 'mp4' | 'mov' | 'mp3' | 'wav';
  resolution: '480p' | '720p' | '1080p' | '1440p' | '4k';
  fps: 24 | 25 | 30 | 50 | 60;
  quality: 'draft' | 'standard' | 'high' | 'ultra';
  audioBitrateKbps: 128 | 192 | 256 | 320;
  burnSubtitles: boolean;
  exportSrt: boolean;
  exportSeparateAudio: boolean;
}

export interface RenderJobStatus {
  jobId: string;
  projectId?: string;
  projectName?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number; // 0..100
  stage: string;
  fps?: number;
  elapsedSec?: number;
  etaSec?: number;
  completedSegments?: number;
  totalSegments?: number;
  recoverable?: boolean;
  options?: ExportOptions;
  outputUrl?: string;
  srtUrl?: string;
  audioUrl?: string;
  error?: string;
  updatedAt?: string;
}

export const VOICE_PROFILES: VoiceProfile[] = [
  {
    id: 'male-01',
    name: 'Male Voice 01',
    gender: 'male',
    prebuiltVoiceName: 'Charon',
    description: 'Suara laki-laki dewasa, tegas, natural, artikulasi jelas.',
    bestFor: 'Dokumenter, berita, sepak bola, dan pengetahuan.',
    baseStylePrompt:
      'Adult Indonesian male narrator, firm, authoritative, articulate, clear studio microphone delivery, steady pacing, consistent baritone timbre.',
  },
  {
    id: 'male-02',
    name: 'Male Voice 02',
    gender: 'male',
    prebuiltVoiceName: 'Puck',
    description: 'Suara laki-laki muda, santai, energik, natural.',
    bestFor: 'Konten hiburan, komedi, dan storytelling.',
    baseStylePrompt:
      'Young adult Indonesian male narrator, relaxed yet energetic, engaging conversational storytelling delivery, consistent warm tenor timbre.',
  },
  {
    id: 'female-01',
    name: 'Female Voice 01',
    gender: 'female',
    prebuiltVoiceName: 'Kore',
    description: 'Suara perempuan dewasa, lembut, profesional, tenang.',
    bestFor: 'Dokumenter, edukasi, dan narasi faktual.',
    baseStylePrompt:
      'Adult Indonesian female narrator, calm, warm, soft yet clear professional documentary voice, poised pacing, consistent alto timbre.',
  },
  {
    id: 'female-02',
    name: 'Female Voice 02',
    gender: 'female',
    prebuiltVoiceName: 'Zephyr',
    description: 'Suara perempuan muda, ceria, ekspresif, natural.',
    bestFor: 'Konten hiburan, lifestyle, dan storytelling.',
    baseStylePrompt:
      'Young adult Indonesian female narrator, bright, expressive, natural cheerful storytelling delivery, consistent clear soprano timbre.',
  },
];

export const DEFAULT_CLIP_EFFECTS: ClipEffects = {
  zoomType: 'none',
  zoomIntensity: 1.15,
  cameraShake: 0,
  motionBlur: 0,
  speed: 1.0,
  speedRamp: 'none',
  fadeInSec: 0,
  fadeOutSec: 0,
  flashEffect: false,
  glitchEffect: false,
  blur: 0,
  gaussianBlur: 0,
  colorGrading: 'none',
  brightness: 0,
  contrast: 1,
  saturation: 1,
  sharpness: 0,
  vignette: 0,
  chromaKeyEnabled: false,
  chromaKeyColor: '#00ff00',
  chromaKeySimilarity: 0.2,
  reverse: false,
  mirrorH: false,
  mirrorV: false,
  freezeFrameAtSec: null,
  cropScale: 1,
  cropX: 0,
  cropY: 0,
  rotateDeg: 0,
  aspectFit: 'cover',
  stabilize: false,
  transitionIn: 'none',
  transitionDurationSec: 0.4,
};

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
  enabled: true,
  template: 'viral-shorts',
  mode: 'word',
  position: 'bottom',
  fontFamily: 'Plus Jakarta Sans',
  fontSize: 42,
  textColor: '#FFFFFF',
  highlightColor: '#3B82F6',
  strokeColor: '#000000',
  strokeWidth: 4,
  shadowEnabled: true,
  bgColor: '#000000',
  bgOpacity: 0.45,
  animation: 'pop',
  maxCharsPerLine: 26,
};
