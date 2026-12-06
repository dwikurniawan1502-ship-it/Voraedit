import {
  DEFAULT_SUBTITLE_SETTINGS,
  type SubtitleCue,
  type SubtitleSettings,
  type SubtitleTemplateId,
  type SubtitleWord,
} from '../types';

export const SUBTITLE_TEMPLATE_PRESETS: Record<
  SubtitleTemplateId,
  { label: string; description: string; patch: Partial<SubtitleSettings> }
> = {
  'viral-shorts': {
    label: 'Viral Shorts Caption',
    description: 'Teks tebal dinamis per kata dengan highlight biru elektrik.',
    patch: {
      template: 'viral-shorts',
      mode: 'word',
      position: 'middle',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 48,
      textColor: '#FFFFFF',
      highlightColor: '#3B82F6',
      strokeColor: '#000000',
      strokeWidth: 5,
      shadowEnabled: true,
      bgColor: '#000000',
      bgOpacity: 0.25,
      animation: 'pop',
      maxCharsPerLine: 20,
    },
  },
  cinematic: {
    label: 'Cinematic Subtitle',
    description: 'Gaya film layar lebar elegan tanpa kotak latar belakang.',
    patch: {
      template: 'cinematic',
      mode: 'sentence',
      position: 'bottom',
      fontFamily: 'DM Sans',
      fontSize: 34,
      textColor: '#F8FAFC',
      highlightColor: '#FACC15',
      strokeColor: '#000000',
      strokeWidth: 2,
      shadowEnabled: true,
      bgColor: '#000000',
      bgOpacity: 0,
      animation: 'fade',
      maxCharsPerLine: 38,
    },
  },
  documentary: {
    label: 'Documentary Subtitle',
    description: 'Jelas dan terstruktur dengan kotak gelap semi-transparan.',
    patch: {
      template: 'documentary',
      mode: 'sentence',
      position: 'bottom',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 36,
      textColor: '#FFFFFF',
      highlightColor: '#60A5FA',
      strokeColor: '#0F172A',
      strokeWidth: 2,
      shadowEnabled: false,
      bgColor: '#0B0F17',
      bgOpacity: 0.72,
      animation: 'none',
      maxCharsPerLine: 36,
    },
  },
  'bold-highlight': {
    label: 'Bold Highlight Caption',
    description: 'Sorotan warna kontras tinggi pada kata yang sedang diucapkan.',
    patch: {
      template: 'bold-highlight',
      mode: 'word',
      position: 'bottom',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 46,
      textColor: '#E2E8F0',
      highlightColor: '#F59E0B',
      strokeColor: '#090D16',
      strokeWidth: 5,
      shadowEnabled: true,
      bgColor: '#000000',
      bgOpacity: 0.5,
      animation: 'karaoke',
      maxCharsPerLine: 22,
    },
  },
  minimalist: {
    label: 'Minimalist Caption',
    description: 'Bersih, ringkas, cocok untuk edukasi dan tutorial modern.',
    patch: {
      template: 'minimalist',
      mode: 'sentence',
      position: 'bottom',
      fontFamily: 'DM Sans',
      fontSize: 32,
      textColor: '#F1F5F9',
      highlightColor: '#38BDF8',
      strokeColor: '#000000',
      strokeWidth: 2,
      shadowEnabled: true,
      bgColor: '#0F172A',
      bgOpacity: 0.35,
      animation: 'fade',
      maxCharsPerLine: 34,
    },
  },
};

export function applySubtitleTemplate(
  current: SubtitleSettings,
  templateId: SubtitleTemplateId
): SubtitleSettings {
  return {
    ...DEFAULT_SUBTITLE_SETTINGS,
    ...current,
    ...SUBTITLE_TEMPLATE_PRESETS[templateId].patch,
  };
}

export function recalcWordsForCue(cue: SubtitleCue): SubtitleWord[] {
  const tokens = cue.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalDur = Math.max(0.2, cue.end - cue.start);
  const weightSum = tokens.reduce((s, w) => s + Math.max(2, w.length), 0);
  let cursor = cue.start;
  return tokens.map((word, idx) => {
    const w = Math.max(2, word.length);
    const dur =
      idx === tokens.length - 1 ? Math.max(0.08, cue.end - cursor) : (w / weightSum) * totalDur;
    const start = Number(cursor.toFixed(3));
    cursor += dur;
    const end = Number(Math.min(cue.end, cursor).toFixed(3));
    return { word, start, end };
  });
}

export function breakLinesSmart(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > maxChars && current) {
      lines.push(current.trim());
      current = word;
    } else {
      current = (current + ' ' + word).trim();
    }
  }
  if (current) lines.push(current.trim());
  return lines;
}

export function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const frames = Math.floor((s - Math.floor(s)) * 30);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
  return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatSrtExport(cues: SubtitleCue[]): string {
  const fmt = (sec: number) => {
    const s = Math.max(0, sec);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = Math.floor(s % 60);
    const ms = Math.round((s - Math.floor(s)) * 1000);
    const pad = (n: number, l = 2) => String(n).padStart(l, '0');
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms % 1000, 3)}`;
  };
  return cues
    .map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}\n`)
    .join('\n');
}
