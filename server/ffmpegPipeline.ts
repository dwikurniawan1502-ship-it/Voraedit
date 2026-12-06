import fs from 'fs';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import type {
  ExportOptions,
  Project,
  SubtitleCue,
  SubtitleSettings,
  TimelineClip,
  VoiceSettings,
} from '../src/types.js';
import { ensureLibraryAudioFile } from './audioSynth.js';

export interface MediaProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export function safeResolve(baseDir: string, filename: string): string {
  const cleanName = path.basename(filename);
  const resolved = path.resolve(baseDir, cleanName);
  const baseResolved = path.resolve(baseDir);
  if (!resolved.startsWith(baseResolved + path.sep)) {
    throw new Error('Path tidak valid.');
  }
  return resolved;
}

export function runProcess(
  cmd: string,
  args: string[]
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { shell: false });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} gagal (kode ${code}): ${stderr.slice(-500)}`));
    });
  });
}

export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await runProcess('ffprobe', [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout || '{}');
  const streams: Array<Record<string, unknown>> = Array.isArray(info.streams)
    ? info.streams
    : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  let fps = 30;
  if (videoStream && typeof videoStream.r_frame_rate === 'string') {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (num && den) fps = Math.round((num / den) * 100) / 100;
  }

  const rawDur = Number(info.format?.duration || videoStream?.duration || audioStream?.duration || 0);
  const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 5;

  return {
    durationSec,
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    fps: fps > 0 && fps <= 120 ? fps : 30,
    hasAudio: Boolean(audioStream),
  };
}

export async function extractKeyframes(
  filePath: string,
  outDir: string,
  assetId: string,
  type: 'video' | 'image' | 'audio',
  durationSec: number
): Promise<string[]> {
  fs.mkdirSync(outDir, { recursive: true });
  if (type === 'audio') return [];

  if (type === 'image') {
    const outPath = path.join(outDir, `${assetId}_0.jpg`);
    await runProcess('ffmpeg', [
      '-y',
      '-i',
      filePath,
      '-vf',
      'scale=480:-2',
      '-q:v',
      '4',
      outPath,
    ]);
    return [outPath];
  }

  const fractions = durationSec > 6 ? [0.1, 0.35, 0.65, 0.85] : [0.15, 0.5, 0.85];
  const created: string[] = [];
  for (let i = 0; i < fractions.length; i++) {
    const ts = Math.max(0, Math.min(durationSec - 0.1, durationSec * fractions[i]));
    const outPath = path.join(outDir, `${assetId}_${i}.jpg`);
    try {
      await runProcess('ffmpeg', [
        '-y',
        '-ss',
        ts.toFixed(2),
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=480:-2',
        '-q:v',
        '4',
        outPath,
      ]);
      if (fs.existsSync(outPath)) created.push(outPath);
    } catch {
      // Ignore single frame seek edge failures
    }
  }
  return created;
}

function getWavDurationSec(wavBuffer: Buffer): number {
  if (wavBuffer.length < 44) return 0;
  const sampleRate = wavBuffer.readUInt32LE(24) || 24000;
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const dataBytes = Math.max(0, wavBuffer.length - 44);
  return byteRate > 0 ? dataBytes / byteRate : 0;
}

export async function processTtsChunksToMasterAudio(params: {
  chunkBuffers: Buffer[];
  voiceSettings: VoiceSettings;
  outDir: string;
  baseName: string;
}): Promise<{
  wavFilename: string;
  mp3Filename: string;
  totalDurationSec: number;
  segmentTimings: Array<{ start: number; end: number }>;
}> {
  const { chunkBuffers, voiceSettings, outDir, baseName } = params;
  fs.mkdirSync(outDir, { recursive: true });

  const processedChunkPaths: string[] = [];
  const segmentTimings: Array<{ start: number; end: number }> = [];
  let cursor = 0;

  const pauseSec = Math.max(0, Math.min(2, (voiceSettings.pauseMs || 300) / 1000));
  const speed = Math.max(0.65, Math.min(1.5, voiceSettings.speed || 1));
  const semitones = Math.max(-6, Math.min(6, voiceSettings.pitch || 0));
  const pitchFactor = Math.pow(2, semitones / 12);
  const volume = Math.max(0.1, Math.min(2.0, voiceSettings.volume ?? 1));

  // Build atempo chain (FFmpeg atempo supports 0.5..2.0)
  const effectiveTempo = speed / pitchFactor;
  const atempoFilters: string[] = [];
  let rem = effectiveTempo;
  while (rem > 2.0) {
    atempoFilters.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5) {
    atempoFilters.push('atempo=0.5');
    rem /= 0.5;
  }
  atempoFilters.push(`atempo=${rem.toFixed(4)}`);

  for (let i = 0; i < chunkBuffers.length; i++) {
    const rawPath = path.join(outDir, `${baseName}_raw_${i}.wav`);
    const procPath = path.join(outDir, `${baseName}_proc_${i}.wav`);
    fs.writeFileSync(rawPath, chunkBuffers[i]);

    const filters: string[] = [
      // Trim arbitrary trailing/leading silence so pauseMs controls spacing consistently
      'silenceremove=start_periods=1:start_duration=0.02:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_duration=0.03:start_threshold=-45dB,areverse',
      // Keep vocal loudness uniform across all chunks, then restore 24kHz mono layout
      'loudnorm=I=-16:TP=-1.5:LRA=11',
      'aresample=24000',
      'aformat=channel_layouts=mono',
    ];
    if (Math.abs(semitones) > 0.05) {
      filters.push(
        `asetrate=24000*${pitchFactor.toFixed(5)}`,
        'aresample=24000',
        'aformat=channel_layouts=mono'
      );
    }
    if (Math.abs(effectiveTempo - 1.0) > 0.01) {
      filters.push(...atempoFilters);
    }
    if (Math.abs(volume - 1.0) > 0.01) {
      filters.push(`volume=${volume.toFixed(3)}`);
    }
    // Smooth 8ms entry fade to prevent digital clicks at stitch boundaries
    filters.push('afade=t=in:st=0:d=0.008');
    // Add exact inter-sentence pause at end except last chunk
    if (i < chunkBuffers.length - 1 && pauseSec > 0.02) {
      filters.push(`apad=pad_dur=${pauseSec.toFixed(3)}`);
    }

    const args = ['-y', '-i', rawPath, '-af', filters.join(','), '-ar', '24000', '-ac', '1', procPath];

    await runProcess('ffmpeg', args);
    const procBuf = fs.readFileSync(procPath);
    const fullChunkDur = getWavDurationSec(procBuf);
    const speechDur =
      i < chunkBuffers.length - 1 ? Math.max(0.1, fullChunkDur - pauseSec) : fullChunkDur;

    segmentTimings.push({
      start: Number(cursor.toFixed(3)),
      end: Number((cursor + speechDur).toFixed(3)),
    });
    cursor += fullChunkDur;
    processedChunkPaths.push(procPath);

    fs.unlinkSync(rawPath);
  }

  const concatListPath = path.join(outDir, `${baseName}_concat.txt`);
  fs.writeFileSync(
    concatListPath,
    processedChunkPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n')
  );

  const wavFilename = `${baseName}.wav`;
  const mp3Filename = `${baseName}.mp3`;
  const wavPath = path.join(outDir, wavFilename);
  const mp3Path = path.join(outDir, mp3Filename);

  await runProcess('ffmpeg', [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatListPath,
    '-c:a',
    'pcm_s16le',
    '-ar',
    '44100',
    '-ac',
    '2',
    wavPath,
  ]);

  await runProcess('ffmpeg', [
    '-y',
    '-i',
    wavPath,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '192k',
    mp3Path,
  ]);

  // Clean temp chunk files
  for (const p of processedChunkPaths) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  if (fs.existsSync(concatListPath)) fs.unlinkSync(concatListPath);

  return {
    wavFilename,
    mp3Filename,
    totalDurationSec: Number(cursor.toFixed(3)),
    segmentTimings,
  };
}

export async function generateReversedVideo(
  inputPath: string,
  outPath: string,
  hasAudio: boolean
): Promise<void> {
  const args = ['-y', '-i', inputPath, '-vf', 'reverse'];
  if (hasAudio) {
    args.push('-af', 'areverse');
  } else {
    args.push('-an');
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', outPath);
  await runProcess('ffmpeg', args);
}

export async function generateStabilizedVideo(
  inputPath: string,
  outPath: string
): Promise<void> {
  try {
    const trfPath = `${outPath}.trf`;
    await runProcess('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-vf',
      `vidstabdetect=shakiness=5:accuracy=9:result=${trfPath}`,
      '-f',
      'null',
      '-',
    ]);
    await runProcess('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-vf',
      `vidstabtransform=smoothing=12:input=${trfPath},unsharp=5:5:0.6:3:3:0.3`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-c:a',
      'copy',
      outPath,
    ]);
    if (fs.existsSync(trfPath)) fs.unlinkSync(trfPath);
  } catch {
    // Fallback to built-in deshake filter if vidstab fails on specific pixel formats
    await runProcess('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-vf',
      'deshake',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-c:a',
      'copy',
      outPath,
    ]);
  }
}

export function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms % 1000, 3)}`;
}

export function buildSrtContent(cues: SubtitleCue[]): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text}\n`
    )
    .join('\n');
}

function hexToAssBgr(hex: string, alpha01 = 1): string {
  const clean = hex.replace('#', '');
  const r = clean.slice(0, 2) || 'FF';
  const g = clean.slice(2, 4) || 'FF';
  const b = clean.slice(4, 6) || 'FF';
  const a = Math.round((1 - Math.max(0, Math.min(1, alpha01))) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${hrs}:${pad(mins)}:${pad(secs)}.${pad(cs)}`;
}

function wrapSubtitleLines(text: string, maxChars: number): string {
  const clean = text.replace(/[{}]/g, '').replace(/\r?\n/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.join('\\N');
}

export function buildAssContent(
  cues: SubtitleCue[],
  settings: SubtitleSettings,
  width: number,
  height: number
): string {
  const alignment =
    settings.position === 'top' ? 8 : settings.position === 'middle' ? 5 : 2;
  const marginV = settings.position === 'middle' ? 0 : Math.round(height * 0.08);
  const scaledFontSize = Math.round((settings.fontSize / 1080) * Math.min(width, height) * 1.15);
  const primary = hexToAssBgr(settings.textColor, 1);
  const secondary = hexToAssBgr(settings.highlightColor, 1);
  const outline = hexToAssBgr(settings.strokeColor, 1);
  const back = hexToAssBgr(settings.bgColor, settings.bgOpacity);
  const borderStyle = settings.bgOpacity > 0.1 ? 3 : 1;
  const maxChars = Math.max(16, settings.maxCharsPerLine || (width < height ? 24 : 42));

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${settings.fontFamily || 'Sans'},${Math.max(20, scaledFontSize)},${primary},${secondary},${outline},${back},1,0,0,0,100,100,0,0,${borderStyle},${settings.strokeWidth},${settings.shadowEnabled ? 2 : 0},${alignment},40,40,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  for (const cue of cues) {
    if (settings.mode === 'word' && cue.words && cue.words.length > 0) {
      for (let i = 0; i < cue.words.length; i += 3) {
        const group = cue.words.slice(i, i + 3);
        const start = group[0].start;
        const end = Math.max(start + 0.08, group[group.length - 1].end);
        const karaokeText = group
          .map((w) => {
            const cs = Math.max(5, Math.round((w.end - w.start) * 100));
            return `{\\kf${cs}}${w.word.replace(/[{}]/g, '')}`;
          })
          .join(' ');
        lines.push(
          `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,${karaokeText}`
        );
      }
    } else {
      const wrapped = wrapSubtitleLines(cue.text, maxChars);
      if (!wrapped) continue;
      lines.push(
        `Dialogue: 0,${formatAssTime(cue.start)},${formatAssTime(cue.end)},Default,,0,0,0,,${wrapped}`
      );
    }
  }
  return header + lines.join('\n') + '\n';
}

function getTargetDimensions(
  project: Project,
  resolution: ExportOptions['resolution']
): { width: number; height: number } {
  const shortSideMap: Record<ExportOptions['resolution'], number> = {
    '480p': 480,
    '720p': 720,
    '1080p': 1080,
    '1440p': 1440,
    '4k': 2160,
  };
  const shortTarget = shortSideMap[resolution] || 1080;
  const ratio = project.width / Math.max(1, project.height);
  if (ratio >= 1) {
    const h = shortTarget;
    const w = Math.round((h * ratio) / 2) * 2;
    return { width: w, height: h };
  } else {
    const w = shortTarget;
    const h = Math.round((w / ratio) / 2) * 2;
    return { width: w, height: h };
  }
}

async function resolveMediaFilePath(
  mediaUrl: string | undefined,
  dirs: { uploadsDir: string; ttsDir: string; audioCacheDir: string }
): Promise<string | null> {
  if (!mediaUrl) return null;
  if (mediaUrl.startsWith('/api/media/')) {
    return safeResolve(dirs.uploadsDir, decodeURIComponent(mediaUrl.replace('/api/media/', '')));
  }
  if (mediaUrl.startsWith('/api/tts/file/')) {
    return safeResolve(dirs.ttsDir, decodeURIComponent(mediaUrl.replace('/api/tts/file/', '')));
  }
  if (mediaUrl.startsWith('/api/audio-library/file/')) {
    const id = decodeURIComponent(
      mediaUrl.replace('/api/audio-library/file/', '').replace(/\.wav$/i, '')
    );
    return ensureLibraryAudioFile(id, dirs.audioCacheDir);
  }
  return null;
}

function buildAtempoFilterChain(speed: number): string[] {
  const filters: string[] = [];
  let rem = Math.max(0.25, Math.min(4.0, speed));
  while (rem > 2.0) {
    filters.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5) {
    filters.push('atempo=0.5');
    rem /= 0.5;
  }
  filters.push(`atempo=${rem.toFixed(4)}`);
  return filters;
}

function buildVideoClipFilterChain(
  clip: TimelineClip,
  width: number,
  height: number,
  fps: number,
  inputIdx: number,
  outLabel: string,
  options?: {
    isOverlay?: boolean;
    clipDurationOverride?: number;
    sourceInOverride?: number;
    preSeekedInput?: boolean;
  }
): string {
  const isOverlay = options?.isOverlay ?? false;
  const effectiveDuration = Math.max(0.1, options?.clipDurationOverride ?? clip.duration);
  const effectiveSourceIn = options?.preSeekedInput
    ? 0
    : Math.max(0, options?.sourceInOverride ?? clip.sourceIn);

  const fx = clip.effects;
  const preFilters: string[] = [];

  if (clip.mediaType === 'video') {
    const dur = Math.max(0.1, effectiveDuration * Math.max(0.25, fx.speed));
    preFilters.push(
      `trim=start=${effectiveSourceIn.toFixed(3)}:duration=${dur.toFixed(3)}`,
      'setpts=PTS-STARTPTS'
    );
    if (fx.reverse) {
      preFilters.push('reverse');
    }
    if (fx.freezeFrameAtSec !== null) {
      preFilters.push(`tpad=stop_mode=clone:stop_duration=${effectiveDuration.toFixed(3)}`);
    }
    if (Math.abs(fx.speed - 1) > 0.02) {
      preFilters.push(`setpts=PTS/${fx.speed.toFixed(3)}`);
    }
    preFilters.push(`fps=${fps}`);
  }

  if (fx.mirrorH) preFilters.push('hflip');
  if (fx.mirrorV) preFilters.push('vflip');
  if (Math.abs(fx.rotateDeg) > 0.5) {
    const rad = ((fx.rotateDeg * Math.PI) / 180).toFixed(4);
    preFilters.push(`rotate=${rad}:fillcolor=black`);
  }

  const parts: string[] = [];
  const fitSourceLabel = `vfit_${inputIdx}`;

  // Aspect ratio fit (cover, contain, blur-bg) with crisp lanczos resampling
  if (!isOverlay && fx.aspectFit === 'blur-bg') {
    const bgLabel = `vbg_${inputIdx}`;
    const fgLabel = `vfg_${inputIdx}`;
    const prefix = preFilters.length > 0 ? `${preFilters.join(',')},` : '';
    parts.push(`[${inputIdx}:v]${prefix}split[${bgLabel}][${fgLabel}]`);
    parts.push(
      `[${bgLabel}]scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bilinear,crop=${width}:${height},gblur=sigma=22,eq=brightness=-0.12[${bgLabel}b]`
    );
    parts.push(
      `[${fgLabel}]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos[${fgLabel}s]`
    );
    parts.push(`[${bgLabel}b][${fgLabel}s]overlay=(W-w)/2:(H-h)/2[${fitSourceLabel}]`);
  } else if (fx.aspectFit === 'contain') {
    preFilters.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`
    );
    parts.push(`[${inputIdx}:v]${preFilters.join(',')}[${fitSourceLabel}]`);
  } else {
    const scaleMult = Math.max(1, fx.cropScale || 1);
    const sw = Math.round((width * scaleMult) / 2) * 2;
    const sh = Math.round((height * scaleMult) / 2) * 2;
    const panX = Math.round((fx.cropX || 0) * width);
    const panY = Math.round((fx.cropY || 0) * height);
    preFilters.push(
      `scale=${sw}:${sh}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${width}:${height}:'max(0,min(iw-ow,(iw-ow)/2+${panX}))':'max(0,min(ih-oh,(ih-oh)/2+${panY}))'`
    );
    parts.push(`[${inputIdx}:v]${preFilters.join(',')}[${fitSourceLabel}]`);
  }

  const postFilters: string[] = [];

  // Static color/blur/sharpen/vignette run once for single-frame images before looping
  let bright = fx.brightness || 0;
  let contrast = fx.contrast || 1;
  let sat = fx.saturation ?? 1;
  if (fx.colorGrading === 'cinematic') {
    contrast *= 1.12;
    sat *= 1.1;
  } else if (fx.colorGrading === 'horror-dark') {
    bright -= 0.08;
    contrast *= 1.2;
    sat *= 0.65;
  } else if (fx.colorGrading === 'noir') {
    sat = 0;
    contrast *= 1.25;
  } else if (fx.colorGrading === 'vibrant-shorts') {
    sat *= 1.28;
    contrast *= 1.08;
  } else if (fx.colorGrading === 'warm-doc') {
    sat *= 1.08;
    postFilters.push('colorbalance=rs=0.06:gs=0.02:bs=-0.05');
  } else if (fx.colorGrading === 'cool-sci') {
    postFilters.push('colorbalance=rs=-0.05:gs=0.01:bs=0.08');
  }

  if (Math.abs(bright) > 0.01 || Math.abs(contrast - 1) > 0.01 || Math.abs(sat - 1) > 0.01) {
    postFilters.push(
      `eq=brightness=${bright.toFixed(2)}:contrast=${contrast.toFixed(2)}:saturation=${sat.toFixed(2)}`
    );
  }

  const blurAmt = Math.max(fx.blur || 0, fx.gaussianBlur || 0);
  if (blurAmt > 0.5) {
    postFilters.push(`gblur=sigma=${Math.min(20, blurAmt).toFixed(1)}`);
  }

  if (fx.sharpness > 0.1) {
    const amt = Math.min(2.0, fx.sharpness).toFixed(2);
    postFilters.push(`unsharp=5:5:${amt}:5:5:0.0`);
  }

  if (fx.vignette > 0.05) {
    postFilters.push(`vignette=PI/${(4 - fx.vignette * 2).toFixed(2)}:eval=init`);
  }

  // Expand single processed image frame to full FPS stream here (avoids per-frame Lanczos/blur!)
  if (clip.mediaType === 'image') {
    const frameCount = Math.max(2, Math.ceil(effectiveDuration * fps));
    postFilters.push(
      `loop=loop=${frameCount - 1}:size=1:start=0`,
      `setpts=N/(${fps}*TB)`
    );
  } else if (fx.motionBlur > 0.15) {
    postFilters.push('tblend=all_mode=average');
  }

  if (fx.zoomType === 'zoom-in' || fx.zoomType === 'smooth-zoom') {
    const totalFrames = Math.max(2, Math.round(effectiveDuration * fps));
    const maxZ = Math.min(1.5, Math.max(1.05, fx.zoomIntensity || 1.15));
    const step = ((maxZ - 1) / totalFrames).toFixed(5);
    postFilters.push(
      `zoompan=z='min(zoom+${step},${maxZ})':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps}`
    );
  } else if (fx.zoomType === 'zoom-out') {
    const totalFrames = Math.max(2, Math.round(effectiveDuration * fps));
    const maxZ = Math.min(1.5, Math.max(1.05, fx.zoomIntensity || 1.15));
    const step = ((maxZ - 1) / totalFrames).toFixed(5);
    postFilters.push(
      `zoompan=z='if(eq(on,1),${maxZ},max(1.0,zoom-${step}))':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps}`
    );
  }

  if (fx.flashEffect) {
    postFilters.push('fade=t=in:st=0:d=0.22:color=white');
  }

  if (fx.fadeInSec > 0.05) {
    postFilters.push(`fade=t=in:st=0:d=${fx.fadeInSec.toFixed(2)}`);
  }
  if (fx.fadeOutSec > 0.05 && effectiveDuration > fx.fadeOutSec) {
    postFilters.push(
      `fade=t=out:st=${(effectiveDuration - fx.fadeOutSec).toFixed(2)}:d=${fx.fadeOutSec.toFixed(2)}`
    );
  }

  postFilters.push(
    `trim=duration=${effectiveDuration.toFixed(3)}`,
    'setpts=PTS-STARTPTS',
    'setsar=1'
  );

  if (isOverlay && fx.chromaKeyEnabled) {
    const keyHex = '0x' + (fx.chromaKeyColor || '#00ff00').replace('#', '');
    const sim = Math.max(0.05, Math.min(0.45, fx.chromaKeySimilarity || 0.2)).toFixed(2);
    postFilters.push('format=yuva420p', `chromakey=${keyHex}:${sim}:0.08`);
  } else {
    postFilters.push('format=yuv420p');
  }

  parts.push(`[${fitSourceLabel}]${postFilters.join(',')}[${outLabel}]`);
  return parts.join(';');
}

export interface RenderProgressMeta {
  completedSegments?: number;
  totalSegments?: number;
}

function spawnFfmpegWithProgress(params: {
  args: string[];
  expectedDurationSec: number;
  defaultFps: number;
  registerProcess: (proc: ChildProcess) => void;
  onTick: (fraction: number, fps?: number) => void;
}): Promise<void> {
  const { args, expectedDurationSec, defaultFps, registerProcess, onTick } = params;
  return new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    registerProcess(proc);

    let stderrLog = '';
    const totalUs = Math.max(200_000, expectedDurationSec * 1_000_000);
    let lastFps = defaultFps;

    proc.stdout.on('data', (chunk) => {
      const lines = chunk.toString().split('\n');
      for (const line of lines) {
        const [k, v] = line.split('=');
        if (k === 'fps' && Number(v) > 0) {
          lastFps = Math.round(Number(v));
        }
        if (k === 'out_time_us' && Number(v) > 0) {
          const frac = Math.min(0.99, Math.max(0, Number(v) / totalUs));
          onTick(frac, lastFps);
        }
      }
    });

    proc.stderr.on('data', (d) => {
      stderrLog += d.toString();
      if (stderrLog.length > 16384) {
        stderrLog = stderrLog.slice(-12000);
      }
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code, signal) => {
      if (signal === 'SIGTERM' || signal === 'SIGKILL') {
        reject(new Error('Render dibatalkan oleh pengguna.'));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg render gagal (${code}): ${stderrLog.slice(-600)}`));
      }
    });
  });
}

async function renderAudioInputsBatch(params: {
  audioInputs: Array<{ filePath: string; clip: TimelineClip }>;
  totalDuration: number;
  targetFile: string;
  format: 'wav' | 'mp3';
  audioBitrateKbps: number;
  workDir: string;
  registerProcess: (proc: ChildProcess) => void;
}): Promise<void> {
  const { audioInputs, totalDuration, targetFile, format, audioBitrateKbps, workDir, registerProcess } =
    params;

  const mixSingleGroup = async (
    group: Array<{ filePath: string; clip: TimelineClip; isPreMixedMaster?: boolean }>,
    outPath: string,
    outFmt: 'wav' | 'mp3'
  ) => {
    const args: string[] = ['-y', '-threads', '2'];
    const filterParts: string[] = [];

    if (group.length === 0) {
      args.push('-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo:d=${totalDuration.toFixed(3)}`);
      if (outFmt === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-b:a', `${audioBitrateKbps}k`);
      } else {
        args.push('-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2');
      }
      args.push(outPath);
      await spawnFfmpegWithProgress({
        args,
        expectedDurationSec: totalDuration,
        defaultFps: 30,
        registerProcess,
        onTick: () => {},
      });
      return;
    }

    group.forEach((item, idx) => {
      if (item.isPreMixedMaster) {
        args.push('-i', item.filePath);
        filterParts.push(`[${idx}:a]aformat=sample_rates=44100:channel_layouts=stereo[a${idx}]`);
        return;
      }

      if (item.clip.loop) {
        args.push('-stream_loop', '-1');
      }
      const start = Math.max(0, item.clip.sourceIn);
      if (!item.clip.loop && !item.clip.effects?.reverse && start > 0.25) {
        args.push('-ss', start.toFixed(3));
      }
      args.push('-i', item.filePath);

      const speed = Math.max(0.25, Math.min(4.0, item.clip.effects?.speed ?? 1));
      const srcTrimStart = !item.clip.loop && !item.clip.effects?.reverse && start > 0.25 ? 0 : start;
      const srcDur = Math.max(0.1, item.clip.duration * speed);

      const chain: string[] = [
        `atrim=start=${srcTrimStart.toFixed(3)}:duration=${srcDur.toFixed(3)}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (item.clip.effects?.reverse) {
        chain.push('areverse');
      }
      if (Math.abs(speed - 1) > 0.02) {
        chain.push(...buildAtempoFilterChain(speed));
      }
      chain.push('aformat=sample_rates=44100:channel_layouts=stereo');

      if (Math.abs(item.clip.volume - 1) > 0.01) {
        chain.push(`volume=${item.clip.volume.toFixed(2)}`);
      }
      if (item.clip.audioFadeInSec > 0.05) {
        chain.push(`afade=t=in:st=0:d=${item.clip.audioFadeInSec.toFixed(2)}`);
      }
      if (item.clip.audioFadeOutSec > 0.05 && item.clip.duration > item.clip.audioFadeOutSec + 0.05) {
        chain.push(
          `afade=t=out:st=${(item.clip.duration - item.clip.audioFadeOutSec).toFixed(2)}:d=${item.clip.audioFadeOutSec.toFixed(2)}`
        );
      }
      const delayMs = Math.round(Math.max(0, item.clip.startTime) * 1000);
      if (delayMs > 0) {
        chain.push(`adelay=${delayMs}|${delayMs}`);
      }
      filterParts.push(`[${idx}:a]${chain.join(',')}[a${idx}]`);
    });

    const mixInputs = group.map((_, i) => `[a${i}]`).join('');
    filterParts.push(
      `${mixInputs}amix=inputs=${group.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${totalDuration.toFixed(3)},atrim=duration=${totalDuration.toFixed(3)}[aout]`
    );

    args.push('-filter_complex', filterParts.join(';'), '-map', '[aout]');
    if (outFmt === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', `${audioBitrateKbps}k`);
    } else {
      args.push('-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2');
    }
    args.push(outPath);
    await spawnFfmpegWithProgress({
      args,
      expectedDurationSec: totalDuration,
      defaultFps: 30,
      registerProcess,
      onTick: () => {},
    });
  };

  const BATCH_SIZE = 12;
  if (audioInputs.length <= BATCH_SIZE) {
    await mixSingleGroup(audioInputs, targetFile, format);
    return;
  }

  // Hierarchical audio mixing keeps memory bounded even with 50+ SFX/audio clips
  const partialFiles: Array<{ filePath: string; clip: TimelineClip; isPreMixedMaster: boolean }> = [];
  for (let i = 0; i < audioInputs.length; i += BATCH_SIZE) {
    const slice = audioInputs.slice(i, i + BATCH_SIZE);
    const partialPath = path.join(workDir, `audio_batch_${Math.floor(i / BATCH_SIZE)}.wav`);
    await mixSingleGroup(slice, partialPath, 'wav');
    partialFiles.push({
      filePath: partialPath,
      clip: slice[0].clip,
      isPreMixedMaster: true,
    });
  }
  await mixSingleGroup(partialFiles, targetFile, format);
  for (const p of partialFiles) {
    if (fs.existsSync(p.filePath)) fs.unlinkSync(p.filePath);
  }
}

interface V1SegmentTask {
  index: number;
  kind: 'gap' | 'clip';
  duration: number;
  startTime: number;
  clip?: TimelineClip;
  filePath?: string;
  sourceInOverride?: number;
}

export async function renderProjectVideo(params: {
  project: Project;
  options: ExportOptions;
  dirs: {
    uploadsDir: string;
    ttsDir: string;
    audioCacheDir: string;
    rendersDir: string;
  };
  jobId: string;
  resume?: boolean;
  isCancelled?: () => boolean;
  onProgress: (progress: number, stage: string, fps?: number, meta?: RenderProgressMeta) => void;
  registerProcess: (proc: ChildProcess) => void;
}): Promise<{
  outputFilename: string;
  srtFilename?: string;
  audioFilename?: string;
}> {
  const {
    project,
    options,
    dirs,
    jobId,
    resume = false,
    isCancelled,
    onProgress,
    registerProcess,
  } = params;

  fs.mkdirSync(dirs.rendersDir, { recursive: true });
  const jobWorkDir = path.join(dirs.rendersDir, 'jobs', jobId);
  fs.mkdirSync(jobWorkDir, { recursive: true });

  const checkCancelled = () => {
    if (isCancelled?.()) {
      throw new Error('Render dibatalkan oleh pengguna.');
    }
  };

  const allClips = project.clips || [];
  const maxEndFromClips = allClips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);
  const maxEndFromSubs = (project.subtitles || []).reduce((m, s) => Math.max(m, s.end), 0);
  const totalDuration = Math.max(1, maxEndFromClips, maxEndFromSubs);
  const audioBitrateKbps = options.audioBitrateKbps || 192;

  let srtFilename: string | undefined;
  let assPath: string | undefined;

  if (options.exportSrt && project.subtitles.length > 0) {
    srtFilename = `${jobId}.srt`;
    fs.writeFileSync(
      path.join(dirs.rendersDir, srtFilename),
      buildSrtContent(project.subtitles),
      'utf8'
    );
  }

  const dims = getTargetDimensions(project, options.resolution);

  if (options.burnSubtitles && project.subtitleSettings.enabled && project.subtitles.length > 0) {
    assPath = path.join(jobWorkDir, `${jobId}.ass`);
    fs.writeFileSync(
      assPath,
      buildAssContent(project.subtitles, project.subtitleSettings, dims.width, dims.height),
      'utf8'
    );
  }

  checkCancelled();

  // Gather audio sources (A1/A2/A3 + unmuted V1/V2 video clips with audio)
  onProgress(6, 'Menyiapkan trek audio & sinkronisasi...');
  const audioInputs: Array<{ filePath: string; clip: TimelineClip }> = [];
  for (const clip of allClips) {
    if (clip.muted || clip.volume <= 0.01) continue;
    const isAudioTrack = clip.trackId === 'A1' || clip.trackId === 'A2' || clip.trackId === 'A3';
    const isVideoWithAudio =
      (clip.trackId === 'V1' || clip.trackId === 'V2') &&
      clip.mediaType === 'video' &&
      project.assets.find((a) => a.id === clip.assetId)?.hasAudio;

    if (isAudioTrack || isVideoWithAudio) {
      const resolved = await resolveMediaFilePath(clip.mediaUrl, dirs);
      if (resolved && fs.existsSync(resolved)) {
        audioInputs.push({ filePath: resolved, clip });
      }
    }
  }

  // Audio-only export path
  if (options.format === 'mp3' || options.format === 'wav') {
    onProgress(20, `Merender audio ${options.format.toUpperCase()}...`);
    const outName = `${jobId}.${options.format}`;
    const outTmp = path.join(dirs.rendersDir, `${jobId}.tmp.${options.format}`);
    const outFinal = path.join(dirs.rendersDir, outName);
    await renderAudioInputsBatch({
      audioInputs,
      totalDuration,
      targetFile: outTmp,
      format: options.format,
      audioBitrateKbps,
      workDir: jobWorkDir,
      registerProcess,
    });
    fs.renameSync(outTmp, outFinal);
    onProgress(100, 'Render audio selesai.');
    return { outputFilename: outName, srtFilename };
  }

  // Step 1: Pre-render normalized master audio WAV (checkpointed for resume)
  const masterAudioPath = path.join(jobWorkDir, 'master_audio.wav');
  const masterAudioTmpPath = path.join(jobWorkDir, 'master_audio.tmp.wav');
  let reuseMasterAudio = false;
  if (resume && fs.existsSync(masterAudioPath) && fs.statSync(masterAudioPath).size > 1024) {
    try {
      const probedAudio = await probeMedia(masterAudioPath);
      if (Math.abs(probedAudio.durationSec - totalDuration) < 0.4) {
        reuseMasterAudio = true;
      }
    } catch {
      reuseMasterAudio = false;
    }
  }

  if (!reuseMasterAudio) {
    onProgress(8, 'Merender master audio (A1/A2/A3)...');
    await renderAudioInputsBatch({
      audioInputs,
      totalDuration,
      targetFile: masterAudioTmpPath,
      format: 'wav',
      audioBitrateKbps,
      workDir: jobWorkDir,
      registerProcess,
    });
    fs.renameSync(masterAudioTmpPath, masterAudioPath);
  }

  let separateAudioFilename: string | undefined;
  if (options.exportSeparateAudio) {
    onProgress(11, 'Mengekstrak trek audio terpisah (.MP3)...');
    separateAudioFilename = `${jobId}_audio.mp3`;
    const sepPath = path.join(dirs.rendersDir, separateAudioFilename);
    await spawnFfmpegWithProgress({
      args: [
        '-y',
        '-i',
        masterAudioPath,
        '-c:a',
        'libmp3lame',
        '-b:a',
        `${audioBitrateKbps}k`,
        sepPath,
      ],
      expectedDurationSec: totalDuration,
      defaultFps: 30,
      registerProcess,
      onTick: () => {},
    });
  }

  checkCancelled();

  // Step 2: Plan sequential V1 segments (memory-bounded per-clip encoding + checkpoints)
  const v1Clips = allClips
    .filter((c) => c.trackId === 'V1' && (c.mediaType === 'video' || c.mediaType === 'image'))
    .sort((a, b) => a.startTime - b.startTime);

  const v2Clips = allClips
    .filter((c) => c.trackId === 'V2' && (c.mediaType === 'video' || c.mediaType === 'image'))
    .sort((a, b) => a.startTime - b.startTime);
  const resolvedV2: Array<{ clip: TimelineClip; filePath: string }> = [];
  for (const c of v2Clips) {
    const fp = await resolveMediaFilePath(c.mediaUrl, dirs);
    if (fp && fs.existsSync(fp)) resolvedV2.push({ clip: c, filePath: fp });
  }

  const t1Clips = allClips.filter((c) => c.trackId === 'T1' && c.textContent?.trim());
  const needsVideoPass =
    resolvedV2.length > 0 || t1Clips.length > 0 || Boolean(assPath && fs.existsSync(assPath));

  const tasks: V1SegmentTask[] = [];
  let cursor = 0;

  for (const clip of v1Clips) {
    const filePath = await resolveMediaFilePath(clip.mediaUrl, dirs);
    if (!filePath || !fs.existsSync(filePath)) continue;

    if (clip.startTime > cursor + 0.04) {
      const gapDur = Number((clip.startTime - cursor).toFixed(3));
      tasks.push({
        index: tasks.length,
        kind: 'gap',
        duration: gapDur,
        startTime: cursor,
      });
      cursor += gapDur;
    }

    const overlapSec = Math.max(0, cursor - clip.startTime);
    const effectiveDur = Number((clip.duration - overlapSec).toFixed(3));
    if (effectiveDur <= 0.05) continue;

    const effectiveSourceIn = Number(
      (clip.sourceIn + overlapSec * Math.max(0.25, clip.effects.speed)).toFixed(3)
    );
    tasks.push({
      index: tasks.length,
      kind: 'clip',
      duration: effectiveDur,
      startTime: cursor,
      clip,
      filePath,
      sourceInOverride: effectiveSourceIn,
    });
    cursor += effectiveDur;
  }

  if (tasks.length === 0) {
    tasks.push({
      index: 0,
      kind: 'gap',
      duration: Number(totalDuration.toFixed(3)),
      startTime: 0,
    });
  } else if (totalDuration > cursor + 0.04) {
    tasks.push({
      index: tasks.length,
      kind: 'gap',
      duration: Number((totalDuration - cursor).toFixed(3)),
      startTime: cursor,
    });
  }

  const crfMap: Record<ExportOptions['quality'], string> = {
    draft: '28',
    standard: '23',
    high: '18',
    ultra: '14',
  };
  const presetMap: Record<ExportOptions['quality'], string> = {
    draft: 'ultrafast',
    standard: 'veryfast',
    high: 'medium',
    ultra: 'slow',
  };

  // If compositing overlays/subtitles later, encode clean intermediate segments rapidly to avoid double loss
  const segPreset = needsVideoPass
    ? options.quality === 'draft'
      ? 'ultrafast'
      : 'veryfast'
    : presetMap[options.quality] || 'veryfast';
  const segCrf = needsVideoPass
    ? options.quality === 'draft'
      ? '20'
      : '15'
    : crfMap[options.quality] || '23';

  const segSignature = `${dims.width}x${dims.height}_${options.fps}_${segPreset}_${segCrf}`;
  const sigFile = path.join(jobWorkDir, '.seg_sig');
  const prevSig = fs.existsSync(sigFile) ? fs.readFileSync(sigFile, 'utf8').trim() : '';
  const canReuseSegments = resume && prevSig === segSignature;
  if (!canReuseSegments) {
    for (const f of fs.readdirSync(jobWorkDir)) {
      if (f.startsWith('seg_') && f.endsWith('.mp4')) {
        fs.unlinkSync(path.join(jobWorkDir, f));
      }
    }
    fs.writeFileSync(sigFile, segSignature, 'utf8');
  }

  const segBandStart = 12;
  const segBandEnd = needsVideoPass ? 72 : 93;
  const segBandSpan = segBandEnd - segBandStart;
  const totalTaskDuration = Math.max(0.5, tasks.reduce((s, t) => s + t.duration, 0));
  let completedDurAcc = 0;

  const segmentPaths: string[] = [];
  const totalSegments = tasks.length;

  for (let i = 0; i < tasks.length; i++) {
    checkCancelled();
    const task = tasks[i];
    const segName = `seg_${String(i).padStart(4, '0')}.mp4`;
    const segPath = path.join(jobWorkDir, segName);
    const segTmpPath = path.join(jobWorkDir, `seg_${String(i).padStart(4, '0')}.tmp.mp4`);
    if (fs.existsSync(segTmpPath)) fs.unlinkSync(segTmpPath);

    let reused = false;
    if (canReuseSegments && fs.existsSync(segPath) && fs.statSync(segPath).size > 512) {
      try {
        const probedSeg = await probeMedia(segPath);
        if (
          probedSeg.width === dims.width &&
          probedSeg.height === dims.height &&
          Math.abs(probedSeg.durationSec - task.duration) < 0.35
        ) {
          reused = true;
        }
      } catch {
        reused = false;
      }
    }

    const basePct = Math.round(segBandStart + (completedDurAcc / totalTaskDuration) * segBandSpan);
    const segPctWeight = (task.duration / totalTaskDuration) * segBandSpan;

    if (reused) {
      onProgress(
        Math.min(segBandEnd, Math.round(basePct + segPctWeight)),
        `Memulihkan segmen ${i + 1}/${totalSegments}...`,
        options.fps,
        { completedSegments: i + 1, totalSegments }
      );
      completedDurAcc += task.duration;
      segmentPaths.push(segPath);
      continue;
    }

    onProgress(
      basePct,
      `Merender segmen ${i + 1}/${totalSegments} (${dims.width}×${dims.height})...`,
      options.fps,
      { completedSegments: i, totalSegments }
    );

    const segArgs: string[] = ['-y', '-progress', 'pipe:1', '-nostats', '-threads', '4'];

    if (task.kind === 'gap') {
      const bgHex = tasks.length === 1 ? '0x0B0F17' : 'black';
      segArgs.push(
        '-f',
        'lavfi',
        '-i',
        `color=c=${bgHex}:s=${dims.width}x${dims.height}:r=${options.fps}:d=${task.duration.toFixed(3)}`,
        '-vf',
        'setsar=1,format=yuv420p'
      );
    } else if (task.clip && task.filePath) {
      const clip = task.clip;
      const fx = clip.effects;
      const srcIn = task.sourceInOverride ?? clip.sourceIn;
      const canFastSeek =
        clip.mediaType === 'video' && !clip.loop && !fx.reverse && srcIn > 0.25;

      if (clip.mediaType === 'image') {
        segArgs.push('-i', task.filePath);
      } else {
        if (clip.loop) segArgs.push('-stream_loop', '-1');
        if (canFastSeek) {
          const readDur = task.duration * Math.max(0.25, fx.speed) + 1.5;
          segArgs.push('-ss', srcIn.toFixed(3), '-t', readDur.toFixed(3));
        }
        segArgs.push('-i', task.filePath);
      }

      const chain = buildVideoClipFilterChain(clip, dims.width, dims.height, options.fps, 0, 'vseg', {
        clipDurationOverride: task.duration,
        sourceInOverride: srcIn,
        preSeekedInput: canFastSeek,
      });
      segArgs.push('-filter_complex', chain, '-map', '[vseg]');
    }

    segArgs.push(
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      segPreset,
      '-crf',
      segCrf,
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(options.fps),
      '-vsync',
      'cfr',
      '-g',
      String(Math.max(15, options.fps * 2)),
      '-video_track_timescale',
      '90000',
      '-max_muxing_queue_size',
      '2048',
      '-t',
      task.duration.toFixed(3),
      segTmpPath
    );

    await spawnFfmpegWithProgress({
      args: segArgs,
      expectedDurationSec: task.duration,
      defaultFps: options.fps,
      registerProcess,
      onTick: (frac, liveFps) => {
        const pct = Math.min(segBandEnd, Math.round(basePct + frac * segPctWeight));
        onProgress(
          pct,
          `Merender segmen ${i + 1}/${totalSegments} (${dims.width}×${dims.height})...`,
          liveFps,
          { completedSegments: i, totalSegments }
        );
      },
    });

    fs.renameSync(segTmpPath, segPath);
    completedDurAcc += task.duration;
    segmentPaths.push(segPath);

    onProgress(
      Math.min(segBandEnd, Math.round(segBandStart + (completedDurAcc / totalTaskDuration) * segBandSpan)),
      `Segmen ${i + 1}/${totalSegments} selesai.`,
      options.fps,
      { completedSegments: i + 1, totalSegments }
    );
  }

  checkCancelled();

  // Step 3: Concatenate V1 segments and mux master audio (+ V2/T1/Subtitles if needed)
  const concatListPath = path.join(jobWorkDir, 'v1_concat.txt');
  fs.writeFileSync(
    concatListPath,
    segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
    'utf8'
  );

  const outFilename = `${jobId}.${options.format}`;
  const outPath = path.join(dirs.rendersDir, outFilename);
  const outTmpPath = path.join(dirs.rendersDir, `${jobId}.tmp.${options.format}`);
  if (fs.existsSync(outTmpPath)) fs.unlinkSync(outTmpPath);

  const finalArgs: string[] = [
    '-y',
    '-progress',
    'pipe:1',
    '-nostats',
    '-threads',
    '4',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    concatListPath,
  ];

  if (!needsVideoPass) {
    finalArgs.push(
      '-i',
      masterAudioPath,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      `${audioBitrateKbps}k`,
      '-movflags',
      '+faststart',
      '-max_muxing_queue_size',
      '2048',
      '-shortest',
      '-t',
      totalDuration.toFixed(3),
      outTmpPath
    );

    onProgress(94, 'Menggabungkan segmen & sinkronisasi audio MP4...', options.fps, {
      completedSegments: totalSegments,
      totalSegments,
    });

    await spawnFfmpegWithProgress({
      args: finalArgs,
      expectedDurationSec: totalDuration,
      defaultFps: options.fps,
      registerProcess,
      onTick: (frac, liveFps) => {
        const pct = Math.min(99, Math.round(94 + frac * 5));
        onProgress(pct, 'Menggabungkan segmen & sinkronisasi audio MP4...', liveFps, {
          completedSegments: totalSegments,
          totalSegments,
        });
      },
    });
  } else {
    const finalGraph: string[] = [];
    let inputCounter = 1; // 0 is v1_concat
    let currentVideoLabel = '0:v';

    for (let i = 0; i < resolvedV2.length; i++) {
      const { clip, filePath } = resolvedV2[i];
      const fx = clip.effects;
      const canFastSeek =
        clip.mediaType === 'video' && !clip.loop && !fx.reverse && clip.sourceIn > 0.25;

      if (clip.mediaType === 'image') {
        finalArgs.push('-i', filePath);
      } else {
        if (clip.loop) finalArgs.push('-stream_loop', '-1');
        if (canFastSeek) {
          const readDur = clip.duration * Math.max(0.25, fx.speed) + 1.5;
          finalArgs.push('-ss', clip.sourceIn.toFixed(3), '-t', readDur.toFixed(3));
        }
        finalArgs.push('-i', filePath);
      }

      const rawOverlay = `v2raw_${i}`;
      const shiftedOverlay = `v2pos_${i}`;
      const nextComp = `v2comp_${i}`;
      finalGraph.push(
        buildVideoClipFilterChain(clip, dims.width, dims.height, options.fps, inputCounter, rawOverlay, {
          isOverlay: true,
          preSeekedInput: canFastSeek,
        })
      );
      finalGraph.push(
        `[${rawOverlay}]setpts=PTS-STARTPTS+${clip.startTime.toFixed(3)}/TB[${shiftedOverlay}]`
      );
      finalGraph.push(
        `[${currentVideoLabel}][${shiftedOverlay}]overlay=0:0:enable='between(t,${clip.startTime.toFixed(
          3
        )},${(clip.startTime + clip.duration).toFixed(3)})':eof_action=pass[${nextComp}]`
      );
      currentVideoLabel = nextComp;
      inputCounter++;
    }

    for (let i = 0; i < t1Clips.length; i++) {
      const clip = t1Clips[i];
      const style = clip.textStyle || {
        fontSize: 48,
        color: '#FFFFFF',
        bgColor: 'rgba(15,23,42,0.72)',
        x: 50,
        y: 20,
      };
      const fontPx = Math.max(
        18,
        Math.round((style.fontSize / 1080) * Math.min(dims.width, dims.height))
      );
      const safeText = (clip.textContent || '')
        .replace(/\\/g, '\\\\')
        .replace(/:/g, '\\:')
        .replace(/'/g, "\\'");
      const nextTextLabel = `vt1_${i}`;
      finalGraph.push(
        `[${currentVideoLabel}]drawtext=text='${safeText}':expansion=none:fontsize=${fontPx}:fontcolor=${
          style.color || 'white'
        }:box=1:boxcolor=black@0.65:boxborderw=14:x=(w-text_w)*${(
          style.x / 100
        ).toFixed(2)}:y=(h-text_h)*${(style.y / 100).toFixed(2)}:enable='between(t,${clip.startTime.toFixed(
          3
        )},${(clip.startTime + clip.duration).toFixed(3)})'[${nextTextLabel}]`
      );
      currentVideoLabel = nextTextLabel;
    }

    if (assPath && fs.existsSync(assPath)) {
      const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      finalGraph.push(`[${currentVideoLabel}]ass='${escapedAss}'[vsub]`);
      currentVideoLabel = 'vsub';
    }

    const masterAudioIdx = inputCounter;
    finalArgs.push('-i', masterAudioPath);

    finalArgs.push(
      '-filter_complex',
      finalGraph.join(';'),
      '-map',
      `[${currentVideoLabel}]`,
      '-map',
      `${masterAudioIdx}:a:0`,
      '-c:v',
      'libx264',
      '-preset',
      presetMap[options.quality] || 'veryfast',
      '-crf',
      crfMap[options.quality] || '23',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(options.fps),
      '-g',
      String(Math.max(15, options.fps * 2)),
      '-c:a',
      'aac',
      '-b:a',
      `${audioBitrateKbps}k`,
      '-movflags',
      '+faststart',
      '-max_muxing_queue_size',
      '2048',
      '-shortest',
      '-t',
      totalDuration.toFixed(3),
      outTmpPath
    );

    onProgress(73, 'Mengomposisi overlay, teks, subtitle & final encode...', options.fps, {
      completedSegments: totalSegments,
      totalSegments,
    });

    await spawnFfmpegWithProgress({
      args: finalArgs,
      expectedDurationSec: totalDuration,
      defaultFps: options.fps,
      registerProcess,
      onTick: (frac, liveFps) => {
        const pct = Math.min(99, Math.round(73 + frac * 26));
        onProgress(pct, 'Mengomposisi overlay, teks, subtitle & final encode...', liveFps, {
          completedSegments: totalSegments,
          totalSegments,
        });
      },
    });
  }

  fs.renameSync(outTmpPath, outPath);

  // Clean heavy intermediate chunk files on success (keep job.json only)
  for (const f of fs.readdirSync(jobWorkDir)) {
    if (f !== 'job.json') {
      const p = path.join(jobWorkDir, f);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        fs.unlinkSync(p);
      }
    }
  }

  onProgress(100, 'Render selesai dan siap diunduh.', options.fps, {
    completedSegments: totalSegments,
    totalSegments,
  });

  return {
    outputFilename: outFilename,
    srtFilename,
    audioFilename: separateAudioFilename,
  };
}
