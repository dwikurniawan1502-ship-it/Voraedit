import {
  DEFAULT_SUBTITLE_SETTINGS,
  type Project,
  type ProjectFormat,
} from '../types';

export function createNewProject(params: {
  name: string;
  format: ProjectFormat;
  customWidth?: number;
  customHeight?: number;
  customDurationSec?: number;
  fps?: number;
  contentCategory?: string;
}): Project {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let width = 1080;
  let height = 1920;
  let aspectRatioLabel = '9:16';
  let targetDurationSec = 45;

  if (params.format === 'long') {
    width = 1920;
    height = 1080;
    aspectRatioLabel = '16:9';
    targetDurationSec = 600; // 10 minutes default
  } else if (params.format === 'custom') {
    width = params.customWidth || 1920;
    height = params.customHeight || 1080;
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(width, height);
    aspectRatioLabel = `${width / g}:${height / g}`;
    targetDurationSec = params.customDurationSec || 120;
  }

  return {
    id,
    name: params.name.trim() || (params.format === 'shorts' ? 'Shorts Baru' : 'Video Panjang Baru'),
    format: params.format,
    width,
    height,
    fps: params.fps || 30,
    aspectRatioLabel,
    targetDurationSec,
    createdAt: now,
    updatedAt: now,
    script: '',
    contentCategory: params.contentCategory || 'Edukasi',
    voiceSettings: {
      voiceId: 'male-01',
      voiceSeed: 41001,
      speed: 1.0,
      pitch: 0,
      volume: 1.0,
      pauseMs: 320,
      emotion: 'netral',
      locked: true,
    },
    assets: [],
    clips: [],
    subtitles: [],
    subtitleSettings: {
      ...DEFAULT_SUBTITLE_SETTINGS,
      template: params.format === 'shorts' ? 'viral-shorts' : 'cinematic',
      mode: params.format === 'shorts' ? 'word' : 'sentence',
      position: params.format === 'shorts' ? 'middle' : 'bottom',
      fontSize: params.format === 'shorts' ? 48 : 34,
    },
    autoEditScenes: [],
  };
}
