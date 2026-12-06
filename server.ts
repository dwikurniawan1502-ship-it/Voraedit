import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import type { ChildProcess } from 'child_process';
import { createServer as createViteServer } from 'vite';
import {
  AUDIO_LIBRARY_PRESETS,
  ensureLibraryAudioFile,
} from './server/audioSynth.js';
import {
  analyzeFootageKeyframes,
  generateConsistentSpeechChunk,
  generateContentRecommendations,
  isGeminiConfigured,
  planAutoEditScenes,
  splitIndonesianScriptIntoChunks,
  transcribeAudioWithTimestamps,
  type AutoEditDirectorPlan,
  type AutoEditPlannedScene,
} from './server/gemini.js';
import {
  extractKeyframes,
  generateReversedVideo,
  generateStabilizedVideo,
  probeMedia,
  processTtsChunksToMasterAudio,
  renderProjectVideo,
  safeResolve,
} from './server/ffmpegPipeline.js';
import {
  DEFAULT_CLIP_EFFECTS,
  type AutoEditMode,
  type AutoEditScene,
  type CopyrightRecord,
  type ExportOptions,
  type MediaAsset,
  type Project,
  type RenderJobStatus,
  type SubtitleCue,
  type SubtitleWord,
  type TimelineClip,
  type VoiceSettings,
} from './src/types.js';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
const KEYFRAMES_DIR = path.join(DATA_ROOT, 'keyframes');
const TTS_DIR = path.join(DATA_ROOT, 'tts');
const AUDIO_CACHE_DIR = path.join(DATA_ROOT, 'audio_cache');
const RENDERS_DIR = path.join(DATA_ROOT, 'renders');
const RENDER_JOBS_DIR = path.join(RENDERS_DIR, 'jobs');
const PROJECTS_FILE = path.join(DATA_ROOT, 'projects.json');

for (const dir of [
  DATA_ROOT,
  UPLOADS_DIR,
  KEYFRAMES_DIR,
  TTS_DIR,
  AUDIO_CACHE_DIR,
  RENDERS_DIR,
  RENDER_JOBS_DIR,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

function readProjectsStore(): Project[] {
  try {
    if (!fs.existsSync(PROJECTS_FILE)) return [];
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeProjectsStore(projects: Project[]): void {
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2), 'utf8');
}

function computeCopyrightRisk(
  c: Partial<CopyrightRecord>,
  watermarkSuspected = false
): CopyrightRecord {
  const permissionStatus = c.permissionStatus || 'unclear';
  const commercialUse = c.commercialUse || 'unknown';
  let riskLevel: CopyrightRecord['riskLevel'] = 'YELLOW';

  if (permissionStatus === 'restricted' || commercialUse === 'prohibited' || watermarkSuspected) {
    riskLevel = 'RED';
  } else if (permissionStatus === 'verified' && commercialUse === 'allowed') {
    riskLevel = 'GREEN';
  }

  return {
    source: c.source || 'Belum dicatat',
    owner: c.owner || 'Tidak diketahui',
    permissionStatus,
    licenseType: c.licenseType || 'Belum diverifikasi',
    commercialUse,
    riskLevel,
    notes:
      c.notes ||
      (watermarkSuspected
        ? 'Terdeteksi indikasi watermark/logo pada frame. Periksa hak penggunaan sebelum publikasi.'
        : 'Pemeriksaan risiko ini bukan jaminan bebas Content ID.'),
  };
}

function buildWordsFromTextAndTiming(
  text: string,
  start: number,
  end: number
): SubtitleWord[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const totalDur = Math.max(0.2, end - start);
  const totalWeight = tokens.reduce((acc, w) => acc + Math.max(2, w.length), 0);
  let cursor = start;

  return tokens.map((word, idx) => {
    const weight = Math.max(2, word.length);
    const dur =
      idx === tokens.length - 1
        ? Math.max(0.08, end - cursor)
        : (weight / totalWeight) * totalDur;
    const wStart = Number(cursor.toFixed(3));
    cursor += dur;
    const wEnd = Number(Math.min(end, cursor).toFixed(3));
    return { word, start: wStart, end: wEnd };
  });
}

function buildSubtitlesFromSegments(
  segments: Array<{ text: string; start: number; end: number }>
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let idx = 1;
  for (const seg of segments) {
    // Break long segments into crisp readable sentences/clauses
    const parts = seg.text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length <= 1) {
      cues.push({
        id: uuidv4(),
        index: idx++,
        start: Number(seg.start.toFixed(3)),
        end: Number(seg.end.toFixed(3)),
        text: seg.text.trim(),
        words: buildWordsFromTextAndTiming(seg.text, seg.start, seg.end),
      });
    } else {
      const totalChars = parts.reduce((a, b) => a + b.length, 0) || 1;
      const totalDur = Math.max(0.3, seg.end - seg.start);
      let cursor = seg.start;
      for (let p = 0; p < parts.length; p++) {
        const frac = parts[p].length / totalChars;
        const pDur = p === parts.length - 1 ? seg.end - cursor : totalDur * frac;
        const sTime = Number(cursor.toFixed(3));
        const eTime = Number((cursor + pDur).toFixed(3));
        cursor += pDur;
        cues.push({
          id: uuidv4(),
          index: idx++,
          start: sTime,
          end: eTime,
          text: parts[p],
          words: buildWordsFromTextAndTiming(parts[p], sTime, eTime),
        });
      }
    }
  }
  return cues;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
    cb(null, `${uuidv4()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB max upload per file
});

interface RuntimeRenderJob {
  status: RenderJobStatus;
  project: Project;
  options: ExportOptions;
  process?: ChildProcess;
  lastDiskWriteMs?: number;
}

const renderJobs = new Map<string, RuntimeRenderJob>();

function getRenderJobFilePath(jobId: string): string {
  const jobDir = safeResolve(RENDER_JOBS_DIR, jobId);
  fs.mkdirSync(jobDir, { recursive: true });
  return path.join(jobDir, 'job.json');
}

function persistRenderJobToDisk(jobId: string, force = false): void {
  const job = renderJobs.get(jobId);
  if (!job) return;
  const now = Date.now();
  if (!force && job.lastDiskWriteMs && now - job.lastDiskWriteMs < 1500) {
    return;
  }
  job.lastDiskWriteMs = now;
  try {
    const jobFile = getRenderJobFilePath(jobId);
    const tmpFile = `${jobFile}.tmp`;
    fs.writeFileSync(
      tmpFile,
      JSON.stringify({
        status: job.status,
        project: job.project,
        options: job.options,
      }),
      'utf8'
    );
    fs.renameSync(tmpFile, jobFile);
  } catch {
    // Non-fatal disk persistence warning
  }
}

function hydrateRenderJobsFromDisk(): void {
  try {
    if (!fs.existsSync(RENDER_JOBS_DIR)) return;
    const entries = fs.readdirSync(RENDER_JOBS_DIR, { withFileTypes: true });
    const cutoffMs = Date.now() - 72 * 3600 * 1000;

    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const jobFile = path.join(RENDER_JOBS_DIR, ent.name, 'job.json');
      if (!fs.existsSync(jobFile)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(jobFile, 'utf8')) as {
          status: RenderJobStatus;
          project: Project;
          options: ExportOptions;
        };
        if (!parsed?.status?.jobId || !parsed.project || !parsed.options) continue;

        const updatedTime = parsed.status.updatedAt
          ? new Date(parsed.status.updatedAt).getTime()
          : fs.statSync(jobFile).mtimeMs;

        if (updatedTime < cutoffMs) {
          fs.rmSync(path.join(RENDER_JOBS_DIR, ent.name), { recursive: true, force: true });
          continue;
        }

        if (parsed.status.status === 'running' || parsed.status.status === 'queued') {
          parsed.status = {
            ...parsed.status,
            status: 'failed',
            recoverable: true,
            stage: 'Render terhenti sebelum selesai (server restart).',
            error:
              'Proses render sebelumnya terhenti di tengah jalan. Segmen yang sudah selesai tersimpan dan dapat dilanjutkan.',
            updatedAt: new Date().toISOString(),
          };
          fs.writeFileSync(jobFile, JSON.stringify(parsed), 'utf8');
        }

        renderJobs.set(parsed.status.jobId, {
          status: parsed.status,
          project: parsed.project,
          options: parsed.options,
        });
      } catch {
        // Ignore corrupted job entry
      }
    }
  } catch {
    // Ignore scan failure
  }
}

hydrateRenderJobsFromDisk();

function upsertProjectAutosave(incoming: Project): void {
  try {
    if (!incoming?.id) return;
    const projects = readProjectsStore();
    const idx = projects.findIndex((p) => p.id === incoming.id);
    const updated = { ...incoming, updatedAt: new Date().toISOString() };
    if (idx >= 0) projects[idx] = updated;
    else projects.unshift(updated);
    writeProjectsStore(projects);
  } catch {
    // Ignore autosave disk write error
  }
}

function runBackgroundRenderJob(params: {
  jobId: string;
  project: Project;
  options: ExportOptions;
  resume: boolean;
}): void {
  const { jobId, project, options, resume } = params;
  const startMs = Date.now();

  void (async () => {
    try {
      const result = await renderProjectVideo({
        project,
        options,
        dirs: {
          uploadsDir: UPLOADS_DIR,
          ttsDir: TTS_DIR,
          audioCacheDir: AUDIO_CACHE_DIR,
          rendersDir: RENDERS_DIR,
        },
        jobId,
        resume,
        isCancelled: () => renderJobs.get(jobId)?.status.status === 'cancelled',
        onProgress: (progress, stage, fps, meta) => {
          const job = renderJobs.get(jobId);
          if (!job || job.status.status === 'cancelled') return;
          const elapsedSec = Math.max(0, Math.round((Date.now() - startMs) / 1000));
          const etaSec =
            progress >= 8 && progress < 100 && elapsedSec > 0
              ? Math.max(1, Math.round((elapsedSec * (100 - progress)) / progress))
              : undefined;
          job.status = {
            ...job.status,
            status: 'running',
            progress,
            stage,
            fps,
            elapsedSec,
            etaSec,
            completedSegments: meta?.completedSegments ?? job.status.completedSegments,
            totalSegments: meta?.totalSegments ?? job.status.totalSegments,
            updatedAt: new Date().toISOString(),
          };
          persistRenderJobToDisk(jobId, false);
        },
        registerProcess: (proc) => {
          const job = renderJobs.get(jobId);
          if (job) job.process = proc;
        },
      });

      const job = renderJobs.get(jobId);
      if (job && job.status.status !== 'cancelled') {
        job.status = {
          ...job.status,
          jobId,
          projectId: project.id,
          projectName: project.name,
          status: 'completed',
          progress: 100,
          stage: 'Render selesai dan siap diunduh.',
          elapsedSec: Math.round((Date.now() - startMs) / 1000),
          etaSec: 0,
          recoverable: false,
          options,
          outputUrl: `/api/renders/${result.outputFilename}`,
          srtUrl: result.srtFilename ? `/api/renders/${result.srtFilename}` : undefined,
          audioUrl: result.audioFilename ? `/api/renders/${result.audioFilename}` : undefined,
          error: undefined,
          updatedAt: new Date().toISOString(),
        };
        persistRenderJobToDisk(jobId, true);
      }
    } catch (err) {
      const job = renderJobs.get(jobId);
      if (job && job.status.status !== 'cancelled') {
        job.status = {
          ...job.status,
          status: 'failed',
          stage: 'Render gagal — siap dipulihkan',
          recoverable: true,
          elapsedSec: Math.round((Date.now() - startMs) / 1000),
          etaSec: undefined,
          error: err instanceof Error ? err.message : 'Terjadi kesalahan saat merender video.',
          updatedAt: new Date().toISOString(),
        };
        persistRenderJobToDisk(jobId, true);
      }
    }
  })();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  // System capability status (no secrets leaked)
  app.get('/api/system/status', (_req, res) => {
    res.json({
      geminiConfigured: isGeminiConfigured(),
      ffmpegAvailable: true,
      ttsModel: 'gemini-3.8-flash-lite-tts',
      visionModel: 'gemini-4-hydrogen',
      transcribeModel: 'gemini-3.5-transcribe',
    });
  });

  // Safe static media routes
  app.get('/api/media/:filename', (req, res) => {
    try {
      const filePath = safeResolve(UPLOADS_DIR, req.params.filename);
      if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Media tidak ditemukan.' });
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ error: 'Permintaan file tidak valid.' });
    }
  });

  app.get('/api/keyframes/:filename', (req, res) => {
    try {
      const filePath = safeResolve(KEYFRAMES_DIR, req.params.filename);
      if (!fs.existsSync(filePath)) return res.status(404).end();
      res.sendFile(filePath);
    } catch {
      res.status(400).end();
    }
  });

  app.get('/api/tts/file/:filename', (req, res) => {
    try {
      const filePath = safeResolve(TTS_DIR, req.params.filename);
      if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Audio TTS tidak ditemukan.' });
      res.sendFile(filePath);
    } catch {
      res.status(400).json({ error: 'Permintaan file tidak valid.' });
    }
  });

  app.get('/api/renders/:filename', (req, res) => {
    try {
      const filePath = safeResolve(RENDERS_DIR, req.params.filename);
      if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File render tidak ditemukan.' });
      if (req.query.download === '1') {
        res.download(filePath);
      } else {
        res.sendFile(filePath);
      }
    } catch {
      res.status(400).json({ error: 'Permintaan file tidak valid.' });
    }
  });

  // Audio Library routes
  app.get('/api/audio-library', (_req, res) => {
    res.json({
      items: AUDIO_LIBRARY_PRESETS.map(({ ffmpegFilter: _f, ...rest }) => rest),
      externalSources: [
        {
          name: 'YouTube Audio Library',
          url: 'https://studio.youtube.com/',
          note: 'Periksa kolom License Type: beberapa track memerlukan atribusi Creative Commons.',
        },
        {
          name: 'Pixabay Music',
          url: 'https://pixabay.com/music/',
          note: 'Verifikasi apakah track terdaftar di Content ID pihak ketiga sebelum monetisasi.',
        },
        {
          name: 'Mixkit Free Music & SFX',
          url: 'https://mixkit.co/free-stock-music/',
          note: 'Cek Mixkit Stock Music License untuk penggunaan komersial.',
        },
        {
          name: 'Freesound',
          url: 'https://freesound.org/',
          note: 'Filter berdasarkan lisensi CC0 atau CC-BY dan catat nama kreator.',
        },
        {
          name: 'Wikimedia Commons',
          url: 'https://commons.wikimedia.org/',
          note: 'Wajib verifikasi lisensi domain publik / CC per berkas.',
        },
      ],
    });
  });

  app.get('/api/audio-library/file/:filename', async (req, res) => {
    try {
      const filePath = await ensureLibraryAudioFile(req.params.filename, AUDIO_CACHE_DIR);
      res.sendFile(filePath);
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Audio preset gagal dibuat.',
      });
    }
  });

  // Projects CRUD
  app.get('/api/projects', (_req, res) => {
    const projects = readProjectsStore();
    res.json({ projects });
  });

  app.get('/api/projects/:id', (req, res) => {
    const projects = readProjectsStore();
    const project = projects.find((p) => p.id === req.params.id);
    if (!project) return res.status(404).json({ error: 'Proyek tidak ditemukan.' });
    res.json({ project });
  });

  app.post('/api/projects', (req, res) => {
    const incoming = req.body as Project;
    if (!incoming || !incoming.id) {
      return res.status(400).json({ error: 'Data proyek tidak lengkap.' });
    }
    const projects = readProjectsStore();
    const idx = projects.findIndex((p) => p.id === incoming.id);
    const updated = { ...incoming, updatedAt: new Date().toISOString() };
    if (idx >= 0) projects[idx] = updated;
    else projects.unshift(updated);
    writeProjectsStore(projects);
    res.json({ project: updated });
  });

  app.delete('/api/projects/:id', (req, res) => {
    const projects = readProjectsStore();
    const filtered = projects.filter((p) => p.id !== req.params.id);
    writeProjectsStore(filtered);
    res.json({ deleted: true });
  });

  // Upload & Probe Footage (+ optional AI Vision Analysis)
  app.post('/api/media/upload', upload.array('files', 30), async (req, res) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Tidak ada file yang diunggah.' });
      }

      const sourceMeta = String(req.body.source || 'Rekaman / Milik Sendiri');
      const ownerMeta = String(req.body.owner || 'Kreator');
      const licenseType = String(req.body.licenseType || 'Hak Milik Sendiri');
      const permissionStatus = (req.body.permissionStatus as CopyrightRecord['permissionStatus']) || 'unclear';
      const commercialUse = (req.body.commercialUse as CopyrightRecord['commercialUse']) || 'unknown';
      const runAiVision = req.body.analyzeAi !== 'false' && isGeminiConfigured();

      const assets: MediaAsset[] = [];

      for (const file of files) {
        const assetId = uuidv4();
        const mime = file.mimetype || '';
        const type: MediaAsset['type'] = mime.startsWith('audio/')
          ? 'audio'
          : mime.startsWith('image/')
          ? 'image'
          : 'video';

        const probe = await probeMedia(file.path);
        const keyframePaths = await extractKeyframes(
          file.path,
          KEYFRAMES_DIR,
          assetId,
          type,
          probe.durationSec
        );
        const keyframeUrls = keyframePaths.map(
          (kp) => `/api/keyframes/${path.basename(kp)}`
        );

        let aiAnalysis;
        if (runAiVision && (type === 'video' || type === 'image') && keyframePaths.length > 0) {
          try {
            aiAnalysis = await analyzeFootageKeyframes(
              file.originalname,
              keyframePaths,
              type === 'image' ? 5 : probe.durationSec
            );
          } catch {
            // Continue upload even if vision call hits transient error
          }
        }

        const copyright = computeCopyrightRisk(
          {
            source: sourceMeta,
            owner: ownerMeta,
            licenseType,
            permissionStatus,
            commercialUse,
          },
          Boolean(aiAnalysis?.watermarkSuspected)
        );

        assets.push({
          id: assetId,
          name: file.originalname,
          type,
          url: `/api/media/${file.filename}`,
          serverFilename: file.filename,
          durationSec: type === 'image' ? 5 : probe.durationSec,
          width: probe.width || (type === 'image' ? 1920 : 1280),
          height: probe.height || (type === 'image' ? 1080 : 720),
          fps: probe.fps,
          hasAudio: probe.hasAudio,
          sizeBytes: file.size,
          keyframes: keyframeUrls,
          aiAnalysis,
          copyright,
          createdAt: new Date().toISOString(),
        });
      }

      res.json({ assets });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mengunggah dan memproses media.',
      });
    }
  });

  // Analyze existing asset with Gemini Vision
  app.post('/api/media/analyze', async (req, res) => {
    try {
      const { asset } = req.body as { asset: MediaAsset };
      if (!asset || !asset.keyframes) {
        return res.status(400).json({ error: 'Asset tidak valid.' });
      }
      const keyframePaths = asset.keyframes.map((url) =>
        safeResolve(KEYFRAMES_DIR, url.replace('/api/keyframes/', ''))
      );
      const aiAnalysis = await analyzeFootageKeyframes(
        asset.name,
        keyframePaths,
        asset.durationSec || 10
      );
      const copyright = computeCopyrightRisk(asset.copyright, aiAnalysis.watermarkSuspected);
      res.json({ aiAnalysis, copyright });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menganalisis footage.',
      });
    }
  });

  // Real FFmpeg Reverse Video generator
  app.post('/api/media/reverse', async (req, res) => {
    try {
      const { asset } = req.body as { asset: MediaAsset };
      if (!asset || asset.type !== 'video') {
        return res.status(400).json({ error: 'Hanya klip video yang dapat di-reverse.' });
      }
      const inPath = safeResolve(UPLOADS_DIR, asset.serverFilename);
      const outFilename = `${uuidv4()}_rev.mp4`;
      const outPath = safeResolve(UPLOADS_DIR, outFilename);
      await generateReversedVideo(inPath, outPath, asset.hasAudio);
      const probe = await probeMedia(outPath);
      const newAssetId = uuidv4();
      const kfs = await extractKeyframes(outPath, KEYFRAMES_DIR, newAssetId, 'video', probe.durationSec);
      const reversedAsset: MediaAsset = {
        ...asset,
        id: newAssetId,
        name: `${asset.name} (Reverse)`,
        url: `/api/media/${outFilename}`,
        serverFilename: outFilename,
        durationSec: probe.durationSec,
        keyframes: kfs.map((k) => `/api/keyframes/${path.basename(k)}`),
        createdAt: new Date().toISOString(),
      };
      res.json({ asset: reversedAsset });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memproses reverse video.',
      });
    }
  });

  // Real FFmpeg Video Stabilization
  app.post('/api/media/stabilize', async (req, res) => {
    try {
      const { asset } = req.body as { asset: MediaAsset };
      if (!asset || asset.type !== 'video') {
        return res.status(400).json({ error: 'Hanya klip video yang dapat distabilkan.' });
      }
      const inPath = safeResolve(UPLOADS_DIR, asset.serverFilename);
      const outFilename = `${uuidv4()}_stab.mp4`;
      const outPath = safeResolve(UPLOADS_DIR, outFilename);
      await generateStabilizedVideo(inPath, outPath);
      const probe = await probeMedia(outPath);
      const newAssetId = uuidv4();
      const kfs = await extractKeyframes(outPath, KEYFRAMES_DIR, newAssetId, 'video', probe.durationSec);
      const stabAsset: MediaAsset = {
        ...asset,
        id: newAssetId,
        name: `${asset.name} (Stabilized)`,
        url: `/api/media/${outFilename}`,
        serverFilename: outFilename,
        durationSec: probe.durationSec,
        keyframes: kfs.map((k) => `/api/keyframes/${path.basename(k)}`),
        createdAt: new Date().toISOString(),
      };
      res.json({ asset: stabAsset });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menstabilkan video.',
      });
    }
  });

  // Consistent 4-Voice TTS Preview (cached by exact voice identity, parameters, and sample text)
  app.post('/api/tts/preview', async (req, res) => {
    try {
      const { voiceSettings, sampleText } = req.body as {
        voiceSettings: VoiceSettings;
        sampleText?: string;
      };
      const text =
        (sampleText || '').trim() ||
        'Halo kreator! Ini adalah pratinjau karakter suara konsisten di Voracut AI Studio.';
      const cacheKey = crypto
        .createHash('sha1')
        .update(
          JSON.stringify({
            text,
            voiceId: voiceSettings.voiceId,
            voiceSeed: voiceSettings.voiceSeed,
            speed: voiceSettings.speed,
            pitch: voiceSettings.pitch,
            volume: voiceSettings.volume,
            emotion: voiceSettings.emotion,
          })
        )
        .digest('hex')
        .slice(0, 16);
      const baseName = `preview_${cacheKey}`;
      const cachedWavPath = safeResolve(TTS_DIR, `${baseName}.wav`);
      const cachedMp3Path = safeResolve(TTS_DIR, `${baseName}.mp3`);
      if (fs.existsSync(cachedWavPath) && fs.existsSync(cachedMp3Path)) {
        const probed = await probeMedia(cachedWavPath).catch(() => ({ durationSec: 4 }));
        return res.json({
          wavUrl: `/api/tts/file/${baseName}.wav`,
          mp3Url: `/api/tts/file/${baseName}.mp3`,
          durationSec: probed.durationSec,
          cached: true,
        });
      }

      const buf = await generateConsistentSpeechChunk(text, voiceSettings);
      const result = await processTtsChunksToMasterAudio({
        chunkBuffers: [buf],
        voiceSettings,
        outDir: TTS_DIR,
        baseName,
      });
      res.json({
        wavUrl: `/api/tts/file/${result.wavFilename}`,
        mp3Url: `/api/tts/file/${result.mp3Filename}`,
        durationSec: result.totalDurationSec,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat preview suara.';
      res.status(msg.includes('429') ? 429 : 500).json({ error: msg });
    }
  });

  // Full / Long Script Consistent TTS Generation (chunked progressively)
  app.post('/api/tts/generate', async (req, res) => {
    try {
      const { script, voiceSettings } = req.body as {
        script: string;
        voiceSettings: VoiceSettings;
      };
      if (!script || !script.trim()) {
        return res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
      }
      const chunks = splitIndonesianScriptIntoChunks(script, 360);
      const chunkBuffers: Buffer[] = [];
      for (const chunk of chunks) {
        const buf = await generateConsistentSpeechChunk(chunk, voiceSettings);
        chunkBuffers.push(buf);
      }

      const baseName = `tts_${uuidv4()}`;
      const processed = await processTtsChunksToMasterAudio({
        chunkBuffers,
        voiceSettings,
        outDir: TTS_DIR,
        baseName,
      });

      const segments = chunks.map((text, idx) => ({
        text,
        start: processed.segmentTimings[idx]?.start ?? 0,
        end: processed.segmentTimings[idx]?.end ?? processed.totalDurationSec,
      }));
      const subtitles = buildSubtitlesFromSegments(segments);

      res.json({
        wavUrl: `/api/tts/file/${processed.wavFilename}`,
        mp3Url: `/api/tts/file/${processed.mp3Filename}`,
        durationSec: processed.totalDurationSec,
        chunkCount: chunks.length,
        segments,
        subtitles,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menghasilkan audio TTS.',
      });
    }
  });

  // Progressive Chunked TTS: Plan chunks for long scripts
  app.post('/api/tts/plan', (req, res) => {
    const body = req.body as { script?: string; text?: string };
    const script = body.script || body.text || '';
    if (!script.trim()) {
      return res.status(400).json({ error: 'Teks narasi tidak boleh kosong.' });
    }
    const chunks = splitIndonesianScriptIntoChunks(script, 360);
    res.json({ chunks, chunkCount: chunks.length });
  });

  // Progressive Chunked TTS: Generate 1 consistent chunk
  app.post('/api/tts/chunk', async (req, res) => {
    try {
      const { text, voiceSettings } = req.body as {
        text: string;
        voiceSettings: VoiceSettings;
      };
      if (!text || !text.trim()) {
        return res.status(400).json({ error: 'Teks bagian narasi kosong.' });
      }
      const buf = await generateConsistentSpeechChunk(text, voiceSettings);
      const chunkFilename = `chunk_${uuidv4()}.wav`;
      const chunkPath = safeResolve(TTS_DIR, chunkFilename);
      fs.writeFileSync(chunkPath, buf);
      res.json({ chunkFilename });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghasilkan bagian audio TTS.';
      res.status(msg.includes('429') ? 429 : 500).json({ error: msg });
    }
  });

  // Progressive Chunked TTS: Assemble all completed chunks into master WAV/MP3 + synced subtitles
  app.post('/api/tts/assemble', async (req, res) => {
    try {
      const { chunkFilenames, chunkTexts, voiceSettings } = req.body as {
        chunkFilenames: string[];
        chunkTexts: string[];
        voiceSettings: VoiceSettings;
      };
      if (!Array.isArray(chunkFilenames) || chunkFilenames.length === 0) {
        return res.status(400).json({ error: 'Daftar bagian audio kosong.' });
      }

      const chunkBuffers: Buffer[] = [];
      const resolvedChunkPaths: string[] = [];
      for (const fname of chunkFilenames) {
        const p = safeResolve(TTS_DIR, fname);
        if (!fs.existsSync(p)) {
          return res.status(404).json({ error: `Bagian audio ${fname} tidak ditemukan.` });
        }
        chunkBuffers.push(fs.readFileSync(p));
        resolvedChunkPaths.push(p);
      }

      const baseName = `tts_${uuidv4()}`;
      const processed = await processTtsChunksToMasterAudio({
        chunkBuffers,
        voiceSettings,
        outDir: TTS_DIR,
        baseName,
      });

      for (const p of resolvedChunkPaths) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }

      const segments = (chunkTexts || []).map((text, idx) => ({
        text,
        start: processed.segmentTimings[idx]?.start ?? 0,
        end: processed.segmentTimings[idx]?.end ?? processed.totalDurationSec,
      }));
      const subtitles = buildSubtitlesFromSegments(segments);

      res.json({
        wavUrl: `/api/tts/file/${processed.wavFilename}`,
        mp3Url: `/api/tts/file/${processed.mp3Filename}`,
        durationSec: processed.totalDurationSec,
        chunkCount: chunkFilenames.length,
        segments,
        subtitles,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menggabungkan audio TTS.',
      });
    }
  });

  // Transcribe uploaded or TTS audio for Auto Caption
  app.post('/api/tts/transcribe', async (req, res) => {
    try {
      const { asset } = req.body as { asset: MediaAsset };
      if (!asset) return res.status(400).json({ error: 'Asset audio tidak ditemukan.' });
      let filePath = '';
      if (asset.url && asset.url.startsWith('/api/tts/file/')) {
        filePath = safeResolve(TTS_DIR, decodeURIComponent(asset.url.replace('/api/tts/file/', '')));
      } else if (asset.url && asset.url.startsWith('/api/audio-library/file/')) {
        filePath = safeResolve(
          AUDIO_CACHE_DIR,
          decodeURIComponent(asset.url.replace('/api/audio-library/file/', ''))
        );
      } else {
        const fname =
          asset.serverFilename ||
          (asset.url ? decodeURIComponent(asset.url.replace('/api/media/', '')) : '');
        if (!fname) return res.status(400).json({ error: 'Path file audio tidak valid.' });
        filePath = safeResolve(UPLOADS_DIR, fname);
      }
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'File audio tidak ditemukan di server.' });
      }
      const ext = path.extname(filePath).toLowerCase();
      const mimeType =
        ext === '.mp3' ? 'audio/mp3' : ext === '.webm' ? 'audio/webm' : 'audio/wav';
      const probed = await probeMedia(filePath).catch(() => ({ durationSec: asset.durationSec || 10 }));
      const rawSegments = await transcribeAudioWithTimestamps(
        filePath,
        mimeType,
        probed.durationSec || asset.durationSec || 10
      );
      const subtitles = buildSubtitlesFromSegments(rawSegments);
      res.json({ subtitles });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mentranskripsikan audio.',
      });
    }
  });

  // AI Content Assistant
  app.post('/api/ai/content-assistant', async (req, res) => {
    try {
      const { contentType, script, format } = req.body as {
        contentType: string;
        script: string;
        format: 'shorts' | 'long' | 'custom';
      };
      const recommendation = await generateContentRecommendations({
        contentType: contentType || 'Edukasi',
        script: script || '',
        format: format || 'shorts',
      });
      res.json({ recommendation });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mendapatkan rekomendasi AI.',
      });
    }
  });

  function scoreKeywordOverlap(scene: AutoEditPlannedScene, asset: MediaAsset): number {
    const queryTokens = `${scene.visualQuery} ${scene.narrationText} ${scene.mood}`
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length >= 3);
    if (queryTokens.length === 0) return 0;
    const assetText = [
      asset.name,
      asset.aiAnalysis?.summary || '',
      asset.aiAnalysis?.subject || '',
      asset.aiAnalysis?.setting || '',
      asset.aiAnalysis?.mood || '',
      ...(asset.aiAnalysis?.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    let hits = 0;
    for (const tok of new Set(queryTokens)) {
      if (assetText.includes(tok)) hits++;
    }
    return hits / Math.max(1, new Set(queryTokens).size);
  }

  function assembleAutoEditTimeline(params: {
    script: string;
    mode: AutoEditMode;
    format: 'shorts' | 'long' | 'custom';
    contentCategory: string;
    voiceSettings: VoiceSettings;
    enrichedAssets: MediaAsset[];
    plannedScenes: AutoEditPlannedScene[];
    directorPlan: AutoEditDirectorPlan;
    existingClips: TimelineClip[];
    ttsResult: {
      wavFilename: string;
      mp3Filename: string;
      totalDurationSec: number;
      segmentTimings: Array<{ start: number; end: number }>;
    };
    includeBgm: boolean;
    includeSfx: boolean;
    strictMatching?: boolean;
    includeHookTitles?: boolean;
    shortsAutoFit?: 'auto' | 'cover' | 'blur-bg';
  }) {
    const {
      script,
      mode,
      format,
      contentCategory,
      voiceSettings,
      enrichedAssets,
      plannedScenes,
      directorPlan,
      existingClips,
      ttsResult,
      includeBgm,
      includeSfx,
      strictMatching = true,
      includeHookTitles = true,
      shortsAutoFit = 'auto',
    } = params;

    const lockedClips = (existingClips || []).filter((c) => c.locked);
    const newClips: TimelineClip[] = [...lockedClips];

    const hasLockedA1 = lockedClips.some((c) => c.trackId === 'A1');
    if (!hasLockedA1) {
      newClips.push({
        id: uuidv4(),
        trackId: 'A1',
        mediaUrl: `/api/tts/file/${ttsResult.wavFilename}`,
        mediaType: 'audio',
        label: `AI Narasi (${voiceSettings.voiceId})`,
        startTime: 0,
        duration: ttsResult.totalDurationSec,
        sourceIn: 0,
        sourceOut: ttsResult.totalDurationSec,
        volume: 1.0,
        audioFadeInSec: 0.05,
        audioFadeOutSec: 0.15,
        loop: false,
        muted: false,
        locked: false,
        effects: { ...DEFAULT_CLIP_EFFECTS },
      });
    }

    const visualAssets = enrichedAssets.filter(
      (a) => a.type === 'video' || a.type === 'image'
    );
    const autoEditScenes: AutoEditScene[] = [];
    const segmentsForSubtitles: Array<{ text: string; start: number; end: number }> = [];

    for (let i = 0; i < plannedScenes.length; i++) {
      const scene = plannedScenes[i];
      const timing = ttsResult.segmentTimings[i] || {
        start: i * 4,
        end: (i + 1) * 4,
      };
      const nextTimingStart =
        i < plannedScenes.length - 1
          ? ttsResult.segmentTimings[i + 1]?.start ?? timing.end
          : ttsResult.totalDurationSec;
      const clipStart = timing.start;
      const clipDuration = Math.max(0.8, nextTimingStart - clipStart);

      segmentsForSubtitles.push({
        text: scene.narrationText,
        start: timing.start,
        end: timing.end,
      });

      const directMatch = scene.matchedAssetId
        ? enrichedAssets.find((a) => a.id === scene.matchedAssetId) || null
        : null;

      let chosenAsset: MediaAsset | null = directMatch;
      let isFallback = false;

      // Never pick random footage: if strictMatching is false, pick highest keyword overlap only
      if (!chosenAsset && !strictMatching && visualAssets.length > 0) {
        let bestScore = -1;
        let bestCandidate: MediaAsset | null = null;
        for (const candidate of visualAssets) {
          const s = scoreKeywordOverlap(scene, candidate);
          if (s > bestScore) {
            bestScore = s;
            bestCandidate = candidate;
          }
        }
        if (bestCandidate) {
          chosenAsset = bestCandidate;
          isFallback = true;
        }
      }

      const overlapsLockedV1 = lockedClips.some(
        (lc) =>
          lc.trackId === 'V1' &&
          clipStart < lc.startTime + lc.duration &&
          clipStart + clipDuration > lc.startTime
      );

      if (chosenAsset && !overlapsLockedV1) {
        const isCinematic = mode === 'cinematic';
        const isSmart = mode === 'smart';
        const colorPreset =
          contentCategory.toLowerCase().includes('horor')
            ? 'horror-dark'
            : directorPlan.recommendedColorGrading && directorPlan.recommendedColorGrading !== 'none'
            ? directorPlan.recommendedColorGrading
            : isCinematic
            ? 'cinematic'
            : format === 'shorts'
            ? 'vibrant-shorts'
            : 'none';

        const isWideAssetOnVertical =
          format === 'shorts' && chosenAsset.width > chosenAsset.height * 1.15;
        const resolvedAspectFit =
          format !== 'shorts'
            ? 'cover'
            : shortsAutoFit === 'blur-bg'
            ? 'blur-bg'
            : shortsAutoFit === 'cover'
            ? 'cover'
            : scene.suggestedAspectFit === 'blur-bg' || isWideAssetOnVertical
            ? scene.suggestedAspectFit
            : 'cover';

        const safeSourceIn =
          chosenAsset.type === 'video'
            ? Math.max(0, Math.min(Math.max(0, chosenAsset.durationSec - 0.5), scene.matchedSourceInSec || 0))
            : 0;
        const remainingSource = Math.max(0.5, chosenAsset.durationSec - safeSourceIn);

        newClips.push({
          id: uuidv4(),
          trackId: 'V1',
          assetId: chosenAsset.id,
          mediaUrl: chosenAsset.url,
          mediaType: chosenAsset.type === 'image' ? 'image' : 'video',
          label: `${isFallback ? '[Cadangan] ' : ''}Scene ${i + 1}: ${chosenAsset.name}`,
          startTime: Number(clipStart.toFixed(3)),
          duration: Number(clipDuration.toFixed(3)),
          sourceIn: Number(safeSourceIn.toFixed(2)),
          sourceOut: Number(Math.min(chosenAsset.durationSec, safeSourceIn + clipDuration).toFixed(2)),
          volume: 0.2,
          audioFadeInSec: 0,
          audioFadeOutSec: 0,
          loop: chosenAsset.type === 'video' && remainingSource < clipDuration,
          muted: true,
          locked: false,
          sceneMatchConfidence: isFallback ? 'low' : scene.matchConfidence,
          sceneNotes: isFallback
            ? `Placeholder cadangan (${scene.missingVisualHint || scene.matchReason})`
            : scene.matchReason,
          effects: {
            ...DEFAULT_CLIP_EFFECTS,
            aspectFit: resolvedAspectFit,
            zoomType:
              mode === 'fast'
                ? 'none'
                : scene.suggestedZoom || (isCinematic ? 'smooth-zoom' : 'zoom-in'),
            zoomIntensity: isCinematic ? 1.18 : 1.1,
            transitionIn:
              i === 0
                ? 'fade'
                : mode === 'fast'
                ? 'none'
                : scene.suggestedTransition || (isSmart ? 'dissolve' : 'fade'),
            transitionDurationSec: 0.35,
            colorGrading: colorPreset,
            vignette: isCinematic ? 0.25 : 0,
            fadeInSec: i === 0 ? 0.35 : 0,
          },
        });
      } else if (!chosenAsset && !overlapsLockedV1) {
        // Place an informative T1 missing-footage cue so creator immediately sees where footage is needed
        const overlapsLockedT1 = lockedClips.some(
          (lc) =>
            lc.trackId === 'T1' &&
            clipStart < lc.startTime + lc.duration &&
            clipStart + clipDuration > lc.startTime
        );
        if (!overlapsLockedT1) {
          newClips.push({
            id: uuidv4(),
            trackId: 'T1',
            mediaType: 'text',
            label: `Butuh Footage Scene ${i + 1}`,
            textContent: `Butuh Footage: ${scene.missingVisualHint || scene.visualQuery}`,
            textStyle: {
              fontSize: 34,
              color: '#FBBF24',
              bgColor: 'rgba(15,23,42,0.88)',
              x: 50,
              y: 45,
            },
            startTime: Number(clipStart.toFixed(3)),
            duration: Number(clipDuration.toFixed(3)),
            sourceIn: 0,
            sourceOut: Number(clipDuration.toFixed(3)),
            volume: 0,
            audioFadeInSec: 0,
            audioFadeOutSec: 0,
            loop: false,
            muted: true,
            locked: false,
            effects: { ...DEFAULT_CLIP_EFFECTS },
          });
        }
      }

      // Optional AI Director Hook / Scene Title on T1 when matched footage exists
      if (chosenAsset && includeHookTitles && scene.hookText) {
        const overlapsLockedT1 = lockedClips.some(
          (lc) =>
            lc.trackId === 'T1' &&
            clipStart < lc.startTime + lc.duration &&
            clipStart + clipDuration > lc.startTime
        );
        const alreadyOccupiedT1 = newClips.some(
          (nc) =>
            nc.trackId === 'T1' &&
            clipStart < nc.startTime + nc.duration &&
            clipStart + clipDuration > nc.startTime
        );
        if (!overlapsLockedT1 && !alreadyOccupiedT1) {
          const hookDur = Math.min(clipDuration, 3.2);
          newClips.push({
            id: uuidv4(),
            trackId: 'T1',
            mediaType: 'text',
            label: `Hook Scene ${i + 1}`,
            textContent: scene.hookText,
            textStyle: {
              fontSize: format === 'shorts' ? 46 : 42,
              color: '#FFFFFF',
              bgColor: 'rgba(15,23,42,0.78)',
              x: 50,
              y: 18,
            },
            startTime: Number(clipStart.toFixed(3)),
            duration: Number(hookDur.toFixed(3)),
            sourceIn: 0,
            sourceOut: Number(hookDur.toFixed(3)),
            volume: 0,
            audioFadeInSec: 0,
            audioFadeOutSec: 0,
            loop: false,
            muted: true,
            locked: false,
            effects: { ...DEFAULT_CLIP_EFFECTS },
          });
        }
      }

      // Optional SFX placement on A3
      if (includeSfx && scene.suggestedSfx && i > 0) {
        const sfxPreset = AUDIO_LIBRARY_PRESETS.find(
          (p) =>
            p.kind === 'sfx' &&
            (p.id.includes(scene.suggestedSfx!) || p.tags.includes(scene.suggestedSfx!))
        );
        if (sfxPreset) {
          newClips.push({
            id: uuidv4(),
            trackId: 'A3',
            mediaUrl: sfxPreset.url,
            mediaType: 'audio',
            label: sfxPreset.title,
            startTime: Number(Math.max(0, clipStart - 0.15).toFixed(3)),
            duration: sfxPreset.durationSec,
            sourceIn: 0,
            sourceOut: sfxPreset.durationSec,
            volume: 0.45,
            audioFadeInSec: 0,
            audioFadeOutSec: 0.1,
            loop: false,
            muted: false,
            locked: false,
            effects: { ...DEFAULT_CLIP_EFFECTS },
          });
        }
      }

      autoEditScenes.push({
        ...scene,
        matchedAssetId: chosenAsset ? chosenAsset.id : null,
        matchConfidence: !chosenAsset || isFallback ? 'low' : scene.matchConfidence,
        isFallback,
        needsUserReview: !chosenAsset || isFallback || scene.needsUserReview,
        startTime: Number(clipStart.toFixed(3)),
        endTime: Number((clipStart + clipDuration).toFixed(3)),
        duration: Number(clipDuration.toFixed(3)),
      });
    }

    // Optional copyright-safe BGM bed on A2 (if not locked by user)
    const hasLockedA2 = lockedClips.some((c) => c.trackId === 'A2');
    if (includeBgm && !hasLockedA2) {
      const catLower = (contentCategory + ' ' + script.slice(0, 200)).toLowerCase();
      const bgmAsset = enrichedAssets.find((a) => a.type === 'audio');
      if (bgmAsset) {
        newClips.push({
          id: uuidv4(),
          trackId: 'A2',
          assetId: bgmAsset.id,
          mediaUrl: bgmAsset.url,
          mediaType: 'audio',
          label: `BGM: ${bgmAsset.name}`,
          startTime: 0,
          duration: ttsResult.totalDurationSec,
          sourceIn: 0,
          sourceOut: Math.min(bgmAsset.durationSec, ttsResult.totalDurationSec),
          volume: 0.22,
          audioFadeInSec: 1.0,
          audioFadeOutSec: 1.5,
          loop: bgmAsset.durationSec < ttsResult.totalDurationSec,
          muted: false,
          locked: false,
          effects: { ...DEFAULT_CLIP_EFFECTS },
        });
      } else {
        const aiBgmPreset = AUDIO_LIBRARY_PRESETS.find(
          (p) => p.kind === 'bgm' && p.id === directorPlan.recommendedBgmId
        );
        const pickedPreset =
          aiBgmPreset ||
          (catLower.includes('horor') || catLower.includes('misteri')
            ? AUDIO_LIBRARY_PRESETS.find((p) => p.id === 'bgm-horror-drone')
            : catLower.includes('bola') || catLower.includes('olahraga') || catLower.includes('aksi')
            ? AUDIO_LIBRARY_PRESETS.find((p) => p.id === 'bgm-cinematic-epic')
            : catLower.includes('lucu') || catLower.includes('komedi')
            ? AUDIO_LIBRARY_PRESETS.find((p) => p.id === 'bgm-comedy-playful')
            : catLower.includes('alam') || catLower.includes('planet') || catLower.includes('sains')
            ? AUDIO_LIBRARY_PRESETS.find((p) => p.id === 'bgm-science-ambient')
            : AUDIO_LIBRARY_PRESETS.find((p) => p.id === 'bgm-emotional-doc'));

        if (pickedPreset) {
          newClips.push({
            id: uuidv4(),
            trackId: 'A2',
            mediaUrl: pickedPreset.url,
            mediaType: 'audio',
            label: `BGM: ${pickedPreset.title}`,
            startTime: 0,
            duration: ttsResult.totalDurationSec,
            sourceIn: 0,
            sourceOut: pickedPreset.durationSec,
            volume: 0.22,
            audioFadeInSec: 1.0,
            audioFadeOutSec: 1.5,
            loop: true,
            muted: false,
            locked: false,
            effects: { ...DEFAULT_CLIP_EFFECTS },
          });
        }
      }
    }

    const subtitles = buildSubtitlesFromSegments(segmentsForSubtitles);
    return {
      autoEditScenes,
      clips: newClips,
      subtitles,
    };
  }

  // Step 1 of Progressive AUTO EDIT AI: Deep Vision check + Strict Semantic Scene Plan
  app.post('/api/auto-edit/plan', async (req, res) => {
    try {
      const { script, mode, format, contentCategory, assets } = req.body as {
        script: string;
        mode: AutoEditMode;
        format: 'shorts' | 'long' | 'custom';
        contentCategory: string;
        assets: MediaAsset[];
      };

      if (!script || !script.trim()) {
        return res.status(400).json({ error: 'Masukkan naskah narasi terlebih dahulu.' });
      }

      const enrichedAssets = [...(assets || [])];
      for (let i = 0; i < enrichedAssets.length; i++) {
        const a = enrichedAssets[i];
        if ((a.type === 'video' || a.type === 'image') && !a.aiAnalysis && a.keyframes.length > 0) {
          try {
            const kfPaths = a.keyframes.map((url) =>
              safeResolve(KEYFRAMES_DIR, url.replace('/api/keyframes/', ''))
            );
            const analysis = await analyzeFootageKeyframes(a.name, kfPaths, a.durationSec || 10);
            enrichedAssets[i] = {
              ...a,
              aiAnalysis: analysis,
              copyright: computeCopyrightRisk(a.copyright, analysis.watermarkSuspected),
            };
          } catch {
            // Continue gracefully
          }
        }
      }

      const plan = await planAutoEditScenes({
        script,
        mode: mode || 'smart',
        format: format || 'shorts',
        contentCategory: contentCategory || 'Umum',
        assets: enrichedAssets,
        resolveKeyframeFilePath: (url) => {
          try {
            return safeResolve(KEYFRAMES_DIR, url.replace('/api/keyframes/', ''));
          } catch {
            return null;
          }
        },
      });

      if (plan.scenes.length === 0) {
        return res.status(500).json({ error: 'AI tidak berhasil membagi scene dari narasi.' });
      }

      res.json({
        enrichedAssets,
        plannedScenes: plan.scenes,
        directorPlan: plan.directorPlan,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menyusun rencana Auto Edit AI.',
      });
    }
  });

  // Step 3 of Progressive AUTO EDIT AI: Stitch per-scene TTS chunks & assemble timeline
  app.post('/api/auto-edit/assemble', async (req, res) => {
    try {
      const {
        script,
        mode,
        format,
        contentCategory,
        voiceSettings,
        enrichedAssets,
        plannedScenes,
        directorPlan,
        chunkFilenames,
        existingClips,
        includeBgm,
        includeSfx,
        strictMatching,
        includeHookTitles,
        shortsAutoFit,
      } = req.body as {
        script: string;
        mode: AutoEditMode;
        format: 'shorts' | 'long' | 'custom';
        contentCategory: string;
        voiceSettings: VoiceSettings;
        enrichedAssets: MediaAsset[];
        plannedScenes: AutoEditPlannedScene[];
        directorPlan: AutoEditDirectorPlan;
        chunkFilenames: string[];
        existingClips: TimelineClip[];
        includeBgm: boolean;
        includeSfx: boolean;
        strictMatching?: boolean;
        includeHookTitles?: boolean;
        shortsAutoFit?: 'auto' | 'cover' | 'blur-bg';
      };

      if (!Array.isArray(chunkFilenames) || chunkFilenames.length === 0) {
        return res.status(400).json({ error: 'Daftar audio TTS scene tidak boleh kosong.' });
      }

      const chunkBuffers: Buffer[] = [];
      const resolvedChunkPaths: string[] = [];
      for (const fname of chunkFilenames) {
        const p = safeResolve(TTS_DIR, fname);
        if (!fs.existsSync(p)) {
          return res.status(404).json({ error: `Bagian audio ${fname} tidak ditemukan.` });
        }
        chunkBuffers.push(fs.readFileSync(p));
        resolvedChunkPaths.push(p);
      }

      const masterBase = `autoedit_${uuidv4()}`;
      const ttsResult = await processTtsChunksToMasterAudio({
        chunkBuffers,
        voiceSettings,
        outDir: TTS_DIR,
        baseName: masterBase,
      });

      for (const p of resolvedChunkPaths) {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }

      const assembled = assembleAutoEditTimeline({
        script,
        mode: mode || 'smart',
        format: format || 'shorts',
        contentCategory: contentCategory || 'Umum',
        voiceSettings,
        enrichedAssets: enrichedAssets || [],
        plannedScenes: plannedScenes || [],
        directorPlan: directorPlan || {
          recommendedBgmId: 'bgm-emotional-doc',
          recommendedColorGrading: 'cinematic',
          recommendedSubtitleTemplate: 'viral-shorts',
          overallVisualNotes: '',
        },
        existingClips: existingClips || [],
        ttsResult,
        includeBgm: includeBgm !== false,
        includeSfx: includeSfx !== false,
        strictMatching: strictMatching !== false,
        includeHookTitles: includeHookTitles !== false,
        shortsAutoFit: shortsAutoFit || 'auto',
      });

      res.json({
        enrichedAssets,
        directorPlan,
        ...assembled,
        ttsMasterAudioUrl: `/api/tts/file/${ttsResult.wavFilename}`,
        ttsMasterMp3Url: `/api/tts/file/${ttsResult.mp3Filename}`,
        ttsMasterDurationSec: ttsResult.totalDurationSec,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menyusun timeline Auto Edit AI.',
      });
    }
  });

  // Single-call AUTO EDIT AI Pipeline (kept compatible & upgraded with non-random visual matching)
  app.post('/api/auto-edit', async (req, res) => {
    try {
      const {
        script,
        mode,
        format,
        contentCategory,
        voiceSettings,
        assets,
        existingClips,
        includeBgm,
        includeSfx,
        strictMatching,
        includeHookTitles,
        shortsAutoFit,
      } = req.body as {
        script: string;
        mode: AutoEditMode;
        format: 'shorts' | 'long' | 'custom';
        contentCategory: string;
        voiceSettings: VoiceSettings;
        assets: MediaAsset[];
        existingClips: TimelineClip[];
        includeBgm: boolean;
        includeSfx: boolean;
        strictMatching?: boolean;
        includeHookTitles?: boolean;
        shortsAutoFit?: 'auto' | 'cover' | 'blur-bg';
      };

      if (!script || !script.trim()) {
        return res.status(400).json({ error: 'Masukkan naskah narasi terlebih dahulu.' });
      }

      const enrichedAssets = [...(assets || [])];
      for (let i = 0; i < enrichedAssets.length; i++) {
        const a = enrichedAssets[i];
        if ((a.type === 'video' || a.type === 'image') && !a.aiAnalysis && a.keyframes.length > 0) {
          try {
            const kfPaths = a.keyframes.map((url) =>
              safeResolve(KEYFRAMES_DIR, url.replace('/api/keyframes/', ''))
            );
            const analysis = await analyzeFootageKeyframes(a.name, kfPaths, a.durationSec || 10);
            enrichedAssets[i] = {
              ...a,
              aiAnalysis: analysis,
              copyright: computeCopyrightRisk(a.copyright, analysis.watermarkSuspected),
            };
          } catch {
            // Continue gracefully
          }
        }
      }

      const plan = await planAutoEditScenes({
        script,
        mode: mode || 'smart',
        format: format || 'shorts',
        contentCategory: contentCategory || 'Umum',
        assets: enrichedAssets,
        resolveKeyframeFilePath: (url) => {
          try {
            return safeResolve(KEYFRAMES_DIR, url.replace('/api/keyframes/', ''));
          } catch {
            return null;
          }
        },
      });

      if (plan.scenes.length === 0) {
        return res.status(500).json({ error: 'AI tidak berhasil membagi scene dari narasi.' });
      }

      const sceneChunks = plan.scenes.map((s) => s.narrationText);
      const chunkBuffers: Buffer[] = [];
      for (const txt of sceneChunks) {
        const buf = await generateConsistentSpeechChunk(txt, voiceSettings);
        chunkBuffers.push(buf);
      }

      const masterBase = `autoedit_${uuidv4()}`;
      const ttsResult = await processTtsChunksToMasterAudio({
        chunkBuffers,
        voiceSettings,
        outDir: TTS_DIR,
        baseName: masterBase,
      });

      const assembled = assembleAutoEditTimeline({
        script,
        mode: mode || 'smart',
        format: format || 'shorts',
        contentCategory: contentCategory || 'Umum',
        voiceSettings,
        enrichedAssets,
        plannedScenes: plan.scenes,
        directorPlan: plan.directorPlan,
        existingClips: existingClips || [],
        ttsResult,
        includeBgm: includeBgm !== false,
        includeSfx: includeSfx !== false,
        strictMatching: strictMatching !== false,
        includeHookTitles: includeHookTitles !== false,
        shortsAutoFit: shortsAutoFit || 'auto',
      });

      res.json({
        enrichedAssets,
        directorPlan: plan.directorPlan,
        ...assembled,
        ttsMasterAudioUrl: `/api/tts/file/${ttsResult.wavFilename}`,
        ttsMasterMp3Url: `/api/tts/file/${ttsResult.mp3Filename}`,
        ttsMasterDurationSec: ttsResult.totalDurationSec,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Proses Auto Edit AI gagal.',
      });
    }
  });

  // Real FFmpeg Video Render Endpoints (Segmented, Persisted & Recoverable)
  app.post('/api/render/start', (req, res) => {
    const { project, options } = req.body as {
      project: Project;
      options: ExportOptions;
    };
    if (!project || !options) {
      return res.status(400).json({ error: 'Parameter render tidak lengkap.' });
    }

    upsertProjectAutosave(project);

    const jobId = `render_${uuidv4()}`;
    const initialStatus: RenderJobStatus = {
      jobId,
      projectId: project.id,
      projectName: project.name,
      status: 'running',
      progress: 4,
      stage: 'Memulai antrean render & autosave proyek...',
      elapsedSec: 0,
      recoverable: true,
      options,
      updatedAt: new Date().toISOString(),
    };
    renderJobs.set(jobId, { status: initialStatus, project, options });
    persistRenderJobToDisk(jobId, true);

    runBackgroundRenderJob({ jobId, project, options, resume: false });

    res.json({ jobId, status: initialStatus });
  });

  app.post('/api/render/resume/:jobId', (req, res) => {
    try {
      const jobId = path.basename(req.params.jobId);
      const job = renderJobs.get(jobId);
      if (!job) {
        return res.status(404).json({ error: 'Job render tidak ditemukan untuk dipulihkan.' });
      }
      if (job.status.status === 'running') {
        return res.status(409).json({ error: 'Proses render masih berjalan.' });
      }

      const { overrideOptions } = (req.body || {}) as {
        overrideOptions?: Partial<ExportOptions>;
      };
      const nextOptions: ExportOptions = overrideOptions
        ? { ...job.options, ...overrideOptions }
        : job.options;

      job.options = nextOptions;
      job.status = {
        ...job.status,
        status: 'running',
        stage: 'Memulihkan segmen render yang tersimpan...',
        error: undefined,
        recoverable: true,
        options: nextOptions,
        updatedAt: new Date().toISOString(),
      };
      persistRenderJobToDisk(jobId, true);

      runBackgroundRenderJob({
        jobId,
        project: job.project,
        options: nextOptions,
        resume: true,
      });

      res.json({ jobId, status: job.status });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memulihkan proses render.',
      });
    }
  });

  app.get('/api/render/jobs', (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const list = Array.from(renderJobs.values())
      .map((j) => j.status)
      .filter((s) => (!projectId ? true : s.projectId === projectId))
      .sort(
        (a, b) =>
          new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
      )
      .slice(0, 15);
    res.json({ jobs: list });
  });

  app.get('/api/render/status/:jobId', (req, res) => {
    const job = renderJobs.get(path.basename(req.params.jobId));
    if (!job) return res.status(404).json({ error: 'Job render tidak ditemukan.' });
    res.json({ status: job.status });
  });

  app.post('/api/render/cancel/:jobId', (req, res) => {
    const jobId = path.basename(req.params.jobId);
    const job = renderJobs.get(jobId);
    if (!job) return res.status(404).json({ error: 'Job render tidak ditemukan.' });
    job.status = {
      ...job.status,
      status: 'cancelled',
      recoverable: true,
      stage: 'Dibatalkan oleh pengguna (segmen tersimpan).',
      updatedAt: new Date().toISOString(),
    };
    persistRenderJobToDisk(jobId, true);
    if (job.process && !job.process.killed) {
      job.process.kill('SIGTERM');
    }
    res.json({ status: job.status });
  });

  // Vite dev middleware or static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VORACUT AI STUDIO server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
