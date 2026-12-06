import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import type { AudioLibraryItem } from '../src/types.js';

export interface LibraryPreset extends AudioLibraryItem {
  ffmpegFilter: string;
}

export const AUDIO_LIBRARY_PRESETS: LibraryPreset[] = [
  // SFX
  {
    id: 'sfx-whoosh',
    title: 'Cinema Whoosh Transition',
    category: 'Action',
    kind: 'sfx',
    durationSec: 1.2,
    url: '/api/audio-library/file/sfx-whoosh.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['whoosh', 'transition', 'fast', 'shorts'],
    description: 'Sapuan udara transisi cepat untuk pergantian scene atau zoom.',
    ffmpegFilter:
      'anoisesrc=d=1.2:c=pink:r=44100:a=0.45,bandpass=f=700:width_type=h:width=600,afade=t=in:st=0:d=0.35,afade=t=out:st=0.45:d=0.75',
  },
  {
    id: 'sfx-boom',
    title: 'Deep Cinematic Boom',
    category: 'Cinematic',
    kind: 'sfx',
    durationSec: 2.2,
    url: '/api/audio-library/file/sfx-boom.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['boom', 'impact', 'dramatic', 'trailer'],
    description: 'Dentuman sub-bass dramatis untuk pembuka atau momen penting.',
    ffmpegFilter:
      'aevalsrc=0.75*sin(2*PI*(95*exp(-1.8*t)+32)*t)*exp(-2.1*t):d=2.2:s=44100',
  },
  {
    id: 'sfx-impact',
    title: 'Punchy Action Impact',
    category: 'Football',
    kind: 'sfx',
    durationSec: 1.0,
    url: '/api/audio-library/file/sfx-impact.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['impact', 'hit', 'football', 'action'],
    description: 'Efek benturan tajam untuk highlight gol, teks besar, dan aksi.',
    ffmpegFilter:
      'aevalsrc=(0.7*sin(2*PI*110*t*exp(-5*t))+0.25*(random(0)-0.5)*exp(-14*t))*exp(-4*t):d=1.0:s=44100',
  },
  {
    id: 'sfx-pop',
    title: 'Clean Bubble Pop',
    category: 'Comedy',
    kind: 'sfx',
    durationSec: 0.45,
    url: '/api/audio-library/file/sfx-pop.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['pop', 'caption', 'comedy', 'funny', 'ui'],
    description: 'Suara pop ringan original untuk kemunculan teks atau momen komedi.',
    ffmpegFilter:
      'aevalsrc=0.7*sin(2*PI*(320+900*t)*t)*exp(-14*t):d=0.45:s=44100',
  },
  {
    id: 'sfx-glitch',
    title: 'Digital Glitch Burst',
    category: 'Technology',
    kind: 'sfx',
    durationSec: 0.8,
    url: '/api/audio-library/file/sfx-glitch.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['glitch', 'tech', 'digital', 'distortion'],
    description: 'Efek gangguan sinyal digital untuk transisi teknologi atau horor.',
    ffmpegFilter:
      'aevalsrc=0.55*sin(2*PI*(220+600*floor(mod(t*28,4)))*t)*sin(2*PI*42*t)*exp(-2.5*t):d=0.8:s=44100',
  },
  {
    id: 'sfx-suspense-hit',
    title: 'Dark Suspense Hit',
    category: 'Horror',
    kind: 'sfx',
    durationSec: 2.8,
    url: '/api/audio-library/file/sfx-suspense-hit.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['suspense', 'horror', 'mystery', 'thriller'],
    description: 'Akord disonan mencekam untuk plot twist misteri dan horor.',
    ffmpegFilter:
      'aevalsrc=(0.35*sin(2*PI*73.4*t)+0.3*sin(2*PI*77.8*t)+0.2*sin(2*PI*220*t))*exp(-1.1*t):d=2.8:s=44100',
  },
  {
    id: 'sfx-heartbeat',
    title: 'Tense Heartbeat Pulse',
    category: 'Suspense',
    kind: 'sfx',
    durationSec: 3.0,
    url: '/api/audio-library/file/sfx-heartbeat.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['heartbeat', 'suspense', 'horror', 'tension'],
    description: 'Detak jantung berulang untuk membangun ketegangan narasi.',
    ffmpegFilter:
      'aevalsrc=0.75*sin(2*PI*58*t)*(exp(-18*mod(t,0.85))+0.65*exp(-22*mod(max(0,t-0.22),0.85))):d=3.0:s=44100',
  },
  {
    id: 'sfx-cartoon-boing',
    title: 'Playful Boing Accent',
    category: 'Funny',
    kind: 'sfx',
    durationSec: 0.9,
    url: '/api/audio-library/file/sfx-cartoon-boing.wav',
    source: 'VORACUT Original DSP Synth',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['cartoon', 'funny', 'meme-style', 'comedy'],
    description: 'Alternatif original bergaya komedi/meme aman lisensi untuk momen lucu.',
    ffmpegFilter:
      'aevalsrc=0.6*sin(2*PI*(260+110*sin(2*PI*9*t))*t)*exp(-3.2*t):d=0.9:s=44100',
  },
  // BGM Beds (Original Royalty-Free Studio Synth Beds, loopable)
  {
    id: 'bgm-horror-drone',
    title: 'Abyssal Dark Tension (Loop)',
    category: 'Horror',
    kind: 'bgm',
    durationSec: 16,
    url: '/api/audio-library/file/bgm-horror-drone.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['horror', 'dark', 'ambient', 'suspense'],
    description: 'Atmosfer gelap bertekstur rendah untuk kisah misteri dan horor.',
    ffmpegFilter:
      'aevalsrc=(0.24*sin(2*PI*55*t)+0.18*sin(2*PI*56.5*t)+0.12*sin(2*PI*110.8*t)+0.06*(random(0)-0.5))*0.7:d=16:s=44100,lowpass=f=480,afade=t=in:st=0:d=1.5,afade=t=out:st=14.5:d=1.5',
  },
  {
    id: 'bgm-science-ambient',
    title: 'Cosmic Horizon Ambient (Loop)',
    category: 'Science',
    kind: 'bgm',
    durationSec: 16,
    url: '/api/audio-library/file/bgm-science-ambient.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['science', 'documentary', 'space', 'ambient', 'alam'],
    description: 'Pad ruang angkasa hangat dan tenang untuk dokumenter & pengetahuan alam.',
    ffmpegFilter:
      'aevalsrc=(0.22*sin(2*PI*130.81*t)+0.18*sin(2*PI*196.0*t)+0.15*sin(2*PI*246.94*t)+0.1*sin(2*PI*329.63*t))*(0.75+0.25*sin(2*PI*0.25*t)):d=16:s=44100,lowpass=f=1200,afade=t=in:st=0:d=1.5,afade=t=out:st=14.5:d=1.5',
  },
  {
    id: 'bgm-cinematic-epic',
    title: 'Stadium & Epic Pulse (Loop)',
    category: 'Football',
    kind: 'bgm',
    durationSec: 16,
    url: '/api/audio-library/file/bgm-cinematic-epic.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['football', 'epic', 'cinematic', 'action', 'dramatic'],
    description: 'Ritme energik berdenyut untuk ulasan sepak bola, motivasi, dan aksi.',
    ffmpegFilter:
      'aevalsrc=(0.28*sin(2*PI*82.41*t)+0.22*sin(2*PI*164.81*t)*exp(-5*mod(t,0.5))+0.15*sin(2*PI*246.94*t)*exp(-3*mod(t,1.0))):d=16:s=44100,lowpass=f=1600,afade=t=in:st=0:d=1.0,afade=t=out:st=15.0:d=1.0',
  },
  {
    id: 'bgm-comedy-playful',
    title: 'Lighthearted Pluck Groove (Loop)',
    category: 'Comedy',
    kind: 'bgm',
    durationSec: 12,
    url: '/api/audio-library/file/bgm-comedy-playful.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['comedy', 'funny', 'playful', 'shorts'],
    description: 'Iringan ceria berstakato ringan untuk video lucu dan cerita santai.',
    ffmpegFilter:
      'aevalsrc=(0.28*sin(2*PI*(261.63+65.4*floor(mod(t*4,4)))*t)*exp(-6*mod(t,0.25))):d=12:s=44100,afade=t=in:st=0:d=0.6,afade=t=out:st=11.4:d=0.6',
  },
  {
    id: 'bgm-emotional-doc',
    title: 'Warm Reflective Pad (Loop)',
    category: 'Emotional',
    kind: 'bgm',
    durationSec: 16,
    url: '/api/audio-library/file/bgm-emotional-doc.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['emotional', 'sad', 'documentary', 'storytelling', 'motivasi'],
    description: 'Harmoni lembut untuk kisah inspiratif, sedih, dan biografi.',
    ffmpegFilter:
      'aevalsrc=(0.22*sin(2*PI*174.61*t)+0.18*sin(2*PI*220.0*t)+0.15*sin(2*PI*261.63*t))*(0.8+0.2*sin(2*PI*0.18*t)):d=16:s=44100,lowpass=f=900,afade=t=in:st=0:d=1.5,afade=t=out:st=14.5:d=1.5',
  },
  {
    id: 'bgm-news-pulse',
    title: 'Broadcast News Bed (Loop)',
    category: 'News',
    kind: 'bgm',
    durationSec: 12,
    url: '/api/audio-library/file/bgm-news-pulse.wav',
    source: 'VORACUT Original Studio Bed',
    licenseType: 'CC0 / Royalty-Free Original',
    attributionRequired: false,
    commercialUse: 'verified',
    tags: ['news', 'technology', 'documentary', 'berita'],
    description: 'Latar ritmis profesional untuk berita terkini dan analisis teknologi.',
    ffmpegFilter:
      'aevalsrc=(0.24*sin(2*PI*146.83*t)*exp(-4*mod(t,0.25))+0.18*sin(2*PI*220*t)):d=12:s=44100,lowpass=f=1400,afade=t=in:st=0:d=0.6,afade=t=out:st=11.4:d=0.6',
  },
];

export function runFfmpegCommand(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited (${code}): ${stderr.slice(-400)}`));
    });
  });
}

export async function ensureLibraryAudioFile(
  presetId: string,
  cacheDir: string
): Promise<string> {
  const cleanId = presetId.replace(/\.wav$/i, '');
  const preset = AUDIO_LIBRARY_PRESETS.find((p) => p.id === cleanId);
  if (!preset) {
    throw new Error('Preset audio tidak ditemukan.');
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const outPath = path.resolve(cacheDir, `${preset.id}.wav`);
  if (!outPath.startsWith(path.resolve(cacheDir) + path.sep)) {
    throw new Error('Invalid path');
  }

  if (!fs.existsSync(outPath)) {
    await runFfmpegCommand([
      '-y',
      '-f',
      'lavfi',
      '-i',
      preset.ffmpegFilter,
      '-ac',
      '2',
      '-ar',
      '44100',
      outPath,
    ]);
  }
  return outPath;
}
