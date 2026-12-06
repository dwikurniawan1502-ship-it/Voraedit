import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import fs from 'fs';
import {
  VOICE_PROFILES,
  type VoiceSettings,
  type AIContentRecommendation,
  type AutoEditMode,
  type MediaAsset,
  type FootageAIAnalysis,
} from '../src/types.js';

function getApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi di Secrets. Buka panel Settings > Secrets untuk menambahkan GEMINI_API_KEY.'
    );
  }
  return key;
}

let _ai: GoogleGenAI | null = null;
let _ttsAi: GoogleGenAI | null = null;

export function getAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!_ai) {
    _ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _ai;
}

export function getTtsAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!_ttsAi) {
    _ttsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return _ttsAi;
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.trim().length > 10);
}

const EMOTION_DESCRIPTORS: Record<VoiceSettings['emotion'], string> = {
  netral: 'balanced, natural, clear intonation',
  tegas: 'firm, confident, emphatic news and documentary tone',
  energik: 'upbeat, dynamic, lively rhythm',
  tenang: 'calm, gentle, soothing documentary cadence',
  ceria: 'bright, cheerful, warm smiling tone',
  misterius: 'suspenseful, lower intensity, intriguing horror storytelling tone',
  dramatis: 'cinematic, impactful, dramatic emphasis on key phrases',
};

export function splitIndonesianScriptIntoChunks(script: string, maxChars = 360): string[] {
  const normalized = script.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split by sentences while keeping punctuation
  const sentences = normalized
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      // Split overly long sentence on commas/clauses
      const parts = sentence.split(/(?<=[,;:])\s+/);
      let sub = '';
      for (const p of parts) {
        if ((sub + ' ' + p).trim().length > maxChars && sub) {
          chunks.push(sub.trim());
          sub = p;
        } else {
          sub = (sub + ' ' + p).trim();
        }
      }
      if (sub) chunks.push(sub.trim());
    } else if ((current + ' ' + sentence).trim().length > maxChars && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = (current + ' ' + sentence).trim();
    }
  }
  if (current) chunks.push(current.trim());
  return chunks;
}

const VOICE_IDENTITY_SEEDS: Record<VoiceSettings['voiceId'], number> = {
  'male-01': 41001,
  'male-02': 42002,
  'female-01': 43003,
  'female-02': 44004,
};

export async function generateConsistentSpeechChunk(
  text: string,
  voiceSettings: VoiceSettings
): Promise<Buffer> {
  const ttsAi = getTtsAiClient();
  const profile =
    VOICE_PROFILES.find((v) => v.id === voiceSettings.voiceId) ?? VOICE_PROFILES[0];

  const emotionCue = EMOTION_DESCRIPTORS[voiceSettings.emotion] || EMOTION_DESCRIPTORS.netral;
  const resolvedSeed =
    typeof voiceSettings.voiceSeed === 'number' && Number.isFinite(voiceSettings.voiceSeed)
      ? Math.abs(Math.round(voiceSettings.voiceSeed))
      : VOICE_IDENTITY_SEEDS[profile.id];

  const styleInstruction = [
    `Fixed Voice Identity: ${profile.name} (${profile.prebuiltVoiceName}).`,
    profile.baseStylePrompt,
    'Language & Accent: Standard natural Bahasa Indonesia with consistent Indonesian pronunciation and natural punctuation pauses.',
    `Emotion & Delivery: ${emotionCue}.`,
    'Consistency Lock: Keep pitch register, vocal timbre, microphone proximity, accent, and gender strictly identical across every segment. Never change speaker identity mid-sentence or between segments.',
  ].join(' ');

  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style: styleInstruction,
                },
              },
            ],
          },
        ],
        config: {
          seed: resolvedSeed,
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: profile.prebuiltVoiceName,
              },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error('Model TTS tidak mengembalikan data audio.');
      }
      return Buffer.from(base64Audio, 'base64');
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          continue;
        }
        throw new Error(
          'Rate limit atau kuota Gemini TTS tercapai (429 RESOURCE_EXHAUSTED). Tunggu sebentar atau lanjutkan pemrosesan bertahap.'
        );
      }
      if (msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        throw new Error(
          'API key Gemini tidak valid atau ditolak. Periksa GEMINI_API_KEY di panel Settings > Secrets.'
        );
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Gagal menghasilkan suara TTS.');
}

export async function analyzeFootageKeyframes(
  assetName: string,
  keyframePaths: string[],
  durationSec = 10
): Promise<FootageAIAnalysis> {
  const ai = getAiClient();
  const validPaths = keyframePaths.slice(0, 4).filter((p) => fs.existsSync(p));
  const fractions = durationSec > 6 ? [0.1, 0.35, 0.65, 0.85] : [0.15, 0.5, 0.85];

  if (validPaths.length === 0) {
    return {
      summary: `Media ${assetName} (tanpa frame visual yang dapat diekstrak)`,
      tags: [assetName.replace(/\.[^.]+$/, '')],
      mood: 'netral',
      subject: 'umum',
      setting: 'tidak diketahui',
      cameraMotion: 'statis',
      dominantColors: [],
      segments: [],
      watermarkSuspected: false,
      watermarkNotes: 'Tidak ada frame visual untuk diperiksa.',
      analyzedAt: new Date().toISOString(),
    };
  }

  const contentParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  validPaths.forEach((p, idx) => {
    const ts = Number((durationSec * (fractions[idx] ?? idx / Math.max(1, validPaths.length))).toFixed(1));
    contentParts.push({ text: `Frame #${idx + 1} pada detik ${ts}s (durasi total ${durationSec.toFixed(1)}s):` });
    contentParts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: fs.readFileSync(p).toString('base64'),
      },
    });
  });

  contentParts.push({
    text: `Analisis secara mendalam frame-frame video dari file "${assetName}" (durasi ${durationSec.toFixed(1)} detik).
1. Identifikasi objek utama, aksi yang terjadi, lokasi/setting, pergerakan kamera, warna dominan, serta suasana/mood.
2. Buat 8-12 kata kunci visual spesifik dalam Bahasa Indonesia dan Bahasa Inggris (contoh: sepak bola, football, stadion, gol, luar angkasa, planet, galaksi, horor, gelap, komedi, kota, alam).
3. Bagi isi video ke segmen-segmen visual berdasarkan waktu frame (startSec..endSec) agar sistem Auto Edit dapat memilih momen klip yang paling tepat.
4. Periksa apakah terdapat watermark stock, logo stasiun TV, atau teks hak cipta yang mencolok.`,
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: contentParts },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING, description: 'Ringkasan visual menyeluruh 1-2 kalimat dalam Bahasa Indonesia.' },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '8-12 kata kunci visual spesifik dalam ID & EN.',
          },
          mood: { type: Type.STRING, description: 'Suasana visual: energik, gelap, misterius, tenang, dramatis, lucu, ilmiah, dll.' },
          subject: { type: Type.STRING, description: 'Subjek/aksi utama footage.' },
          setting: { type: Type.STRING, description: 'Lokasi atau latar visual (misal: stadion malam, luar angkasa, ruang gelap, hutan).' },
          cameraMotion: { type: Type.STRING, description: 'Gaya kamera (misal: statis, panning lambat, handheld cepat, aerial).' },
          dominantColors: { type: Type.ARRAY, items: { type: Type.STRING } },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                startSec: { type: Type.NUMBER },
                endSec: { type: Type.NUMBER },
                visualDescription: { type: Type.STRING },
                tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['startSec', 'endSec', 'visualDescription', 'tags'],
            },
          },
          watermarkSuspected: { type: Type.BOOLEAN, description: 'True jika terlihat watermark stock, logo broadcast, atau merek.' },
          watermarkNotes: { type: Type.STRING, description: 'Catatan detail jika ada watermark atau indikasi materi berhak cipta.' },
        },
        required: ['summary', 'tags', 'mood', 'subject', 'watermarkSuspected', 'watermarkNotes'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}');
  return {
    summary: parsed.summary || assetName,
    tags: Array.isArray(parsed.tags) ? parsed.tags : [],
    mood: parsed.mood || 'netral',
    subject: parsed.subject || 'umum',
    setting: parsed.setting || undefined,
    cameraMotion: parsed.cameraMotion || undefined,
    dominantColors: Array.isArray(parsed.dominantColors) ? parsed.dominantColors : undefined,
    segments: Array.isArray(parsed.segments) ? parsed.segments : undefined,
    watermarkSuspected: Boolean(parsed.watermarkSuspected),
    watermarkNotes: parsed.watermarkNotes || 'Tidak ditemukan watermark yang mencolok pada frame sampel.',
    analyzedAt: new Date().toISOString(),
  };
}

export interface AutoEditPlannedScene {
  sceneIndex: number;
  narrationText: string;
  visualQuery: string;
  mood: string;
  suggestedTransition: 'none' | 'fade' | 'dissolve' | 'wipeleft' | 'wiperight' | 'slideup' | 'zoom';
  suggestedZoom: 'none' | 'zoom-in' | 'zoom-out' | 'smooth-zoom';
  suggestedSfx: string | null;
  matchedAssetId: string | null;
  matchConfidence: 'high' | 'medium' | 'low';
  matchScore: number;
  matchedSourceInSec: number;
  missingVisualHint: string;
  suggestedAspectFit: 'cover' | 'contain' | 'blur-bg';
  hookText: string | null;
  matchReason: string;
  needsUserReview: boolean;
}

export interface AutoEditDirectorPlan {
  recommendedBgmId: string;
  recommendedColorGrading: 'none' | 'cinematic' | 'warm-doc' | 'cool-sci' | 'horror-dark' | 'vibrant-shorts' | 'noir';
  recommendedSubtitleTemplate: 'viral-shorts' | 'cinematic' | 'documentary' | 'bold-highlight' | 'minimalist';
  overallVisualNotes: string;
}

export async function planAutoEditScenes(params: {
  script: string;
  mode: AutoEditMode;
  format: 'shorts' | 'long' | 'custom';
  contentCategory: string;
  assets: MediaAsset[];
  resolveKeyframeFilePath?: (url: string) => string | null;
}): Promise<{
  scenes: AutoEditPlannedScene[];
  directorPlan: AutoEditDirectorPlan;
}> {
  const ai = getAiClient();
  const visualAssets = params.assets.filter((a) => a.type === 'video' || a.type === 'image');

  const assetCatalog = visualAssets.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    durationSec: a.durationSec,
    width: a.width,
    height: a.height,
    summary: a.aiAnalysis?.summary || a.name,
    tags: a.aiAnalysis?.tags || [],
    mood: a.aiAnalysis?.mood || 'netral',
    subject: a.aiAnalysis?.subject || 'umum',
    setting: a.aiAnalysis?.setting || '',
    segments: a.aiAnalysis?.segments || [],
  }));

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  // Attach representative keyframe thumbnails for up to 12 assets so Gemini sees the actual visuals
  if (params.resolveKeyframeFilePath) {
    let attached = 0;
    for (const asset of visualAssets) {
      if (attached >= 12) break;
      const firstKf = asset.keyframes[0];
      if (!firstKf) continue;
      const resolved = params.resolveKeyframeFilePath(firstKf);
      if (resolved && fs.existsSync(resolved)) {
        parts.push({ text: `Thumbnail visual untuk ASSET_ID="${asset.id}" (${asset.name}):` });
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: fs.readFileSync(resolved).toString('base64'),
          },
        });
        attached++;
      }
    }
  }

  parts.push({
    text: `Anda adalah Sutradara & AI Auto-Edit Director profesional untuk VORACUT AI STUDIO.

TUGAS UTAMA:
1. Segmentasi Narasi: Pecah naskah narasi lengkap menjadi scene-scene logis berdasarkan perubahan topik, aksi, atau emosi kalimat. JANGAN mengubah, meringkas, atau menghilangkan kata dari narasi asli — gabungan semua "narrationText" harus persis mencakup seluruh naskah.
2. Pencocokan Visual Ketat (ANTI-ACAK):
   - Cocokkan setiap scene dengan footage yang PALING RELEVAN secara visual dari katalog + thumbnail di atas.
   - Berikan "matchScore" (0-100):
     * 75-100 (high): Subjek/setting/suasana footage cocok langsung dengan kalimat narasi.
     * 45-74 (medium): Terkait secara tematik atau mood mendukung, set needsUserReview=false jika masih wajar atau true jika agak jauh.
     * < 45 (low): TIDAK ADA footage yang relevan! WAJIB set matchedAssetId=null, matchConfidence="low", needsUserReview=true, dan isi "missingVisualHint" dengan deskripsi footage spesifik yang harus diunggah kreator (misal: "Unggah video pertandingan sepak bola di lapangan").
   - DILARANG memilih footage secara acak hanya demi mengisi slot! Lebih baik matchedAssetId=null daripada memasang footage bertema bertolak belakang (misal narasi horor dipasangi video komedi/warna-warni cerah).
   - Jika suatu video memiliki segmen waktu ("segments") dan durasi > 4 detik, pilih "matchedSourceInSec" yang paling tepat dengan scene tersebut (0 jika mulai dari awal).
   - Variasikan footage atau "matchedSourceInSec" antar-scene jika ada beberapa klip relevan agar video tidak monoton.
3. Gaya Mode Editing "${params.mode}":
   - fast: transisi cut bersih ("none" atau "fade"), zoom minimal ("none" atau "zoom-in").
   - smart: transisi kontekstual ("fade", "dissolve", "zoom", "wipeleft"), zoom halus pada poin penting, SFX relevan.
   - cinematic: variasi zoom dinamis ("smooth-zoom", "zoom-in", "zoom-out"), transisi sinematik, SFX whoosh/impact/boom/suspense-hit yang presisi, serta hookText singkat (2-5 kata) pada scene pembuka atau puncak.
4. Auto Framing & Soundtrack:
   - Untuk format "shorts" (9:16), jika footage berasio horizontal lebar (width > height) dan subjek penting tidak boleh terpotong, sarankan suggestedAspectFit="blur-bg", atau "cover" jika subjek di tengah aman di-crop.
   - Pilih recommendedBgmId dari daftar preset resmi: "bgm-cinematic-epic", "bgm-horror-drone", "bgm-comedy-playful", "bgm-emotional-doc", "bgm-science-ambient", "bgm-lofi-story", "bgm-corporate-clean".

KATALOG FOOTAGE TERSEDIA:
${JSON.stringify(assetCatalog, null, 2)}

PROYEK: Format=${params.format}, Kategori=${params.contentCategory}

NARASI LENGKAP:
${params.script}`,
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          directorPlan: {
            type: Type.OBJECT,
            properties: {
              recommendedBgmId: {
                type: Type.STRING,
                enum: [
                  'bgm-cinematic-epic',
                  'bgm-horror-drone',
                  'bgm-comedy-playful',
                  'bgm-emotional-doc',
                  'bgm-science-ambient',
                  'bgm-lofi-story',
                  'bgm-corporate-clean',
                ],
              },
              recommendedColorGrading: {
                type: Type.STRING,
                enum: ['none', 'cinematic', 'warm-doc', 'cool-sci', 'horror-dark', 'vibrant-shorts', 'noir'],
              },
              recommendedSubtitleTemplate: {
                type: Type.STRING,
                enum: ['viral-shorts', 'cinematic', 'documentary', 'bold-highlight', 'minimalist'],
              },
              overallVisualNotes: { type: Type.STRING },
            },
            required: [
              'recommendedBgmId',
              'recommendedColorGrading',
              'recommendedSubtitleTemplate',
              'overallVisualNotes',
            ],
          },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sceneIndex: { type: Type.INTEGER },
                narrationText: { type: Type.STRING },
                visualQuery: { type: Type.STRING },
                mood: { type: Type.STRING },
                suggestedTransition: {
                  type: Type.STRING,
                  enum: ['none', 'fade', 'dissolve', 'wipeleft', 'wiperight', 'slideup', 'zoom'],
                },
                suggestedZoom: {
                  type: Type.STRING,
                  enum: ['none', 'zoom-in', 'zoom-out', 'smooth-zoom'],
                },
                suggestedSfx: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'Salah satu dari: whoosh, impact, boom, suspense-hit, pop, glitch, heartbeat, atau null',
                },
                matchedAssetId: { type: Type.STRING, nullable: true },
                matchConfidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                matchScore: { type: Type.INTEGER },
                matchedSourceInSec: { type: Type.NUMBER },
                missingVisualHint: { type: Type.STRING },
                suggestedAspectFit: { type: Type.STRING, enum: ['cover', 'contain', 'blur-bg'] },
                hookText: { type: Type.STRING, nullable: true },
                matchReason: { type: Type.STRING },
                needsUserReview: { type: Type.BOOLEAN },
              },
              required: [
                'sceneIndex',
                'narrationText',
                'visualQuery',
                'mood',
                'suggestedTransition',
                'suggestedZoom',
                'matchedAssetId',
                'matchConfidence',
                'matchScore',
                'matchedSourceInSec',
                'missingVisualHint',
                'suggestedAspectFit',
                'matchReason',
                'needsUserReview',
              ],
            },
          },
        },
        required: ['directorPlan', 'scenes'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as {
    directorPlan?: Partial<AutoEditDirectorPlan>;
    scenes?: Array<Record<string, unknown>>;
  };
  const validAssetsMap = new Map(visualAssets.map((a) => [a.id, a]));
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];

  const scenes: AutoEditPlannedScene[] = rawScenes.map((s, idx) => {
    const rawId = typeof s.matchedAssetId === 'string' ? s.matchedAssetId : null;
    const matchedAsset = rawId ? validAssetsMap.get(rawId) || null : null;
    const rawScore = typeof s.matchScore === 'number' ? Math.max(0, Math.min(100, Math.round(s.matchScore))) : matchedAsset ? 65 : 15;
    // Enforce anti-random threshold: if score < 40, never keep a weak random asset
    const acceptedAsset = matchedAsset && rawScore >= 40 ? matchedAsset : null;
    const maxSrcStart = acceptedAsset ? Math.max(0, acceptedAsset.durationSec - 0.5) : 0;
    const sourceInSec =
      typeof s.matchedSourceInSec === 'number' && Number.isFinite(s.matchedSourceInSec)
        ? Math.max(0, Math.min(maxSrcStart, Number(s.matchedSourceInSec.toFixed(2))))
        : 0;

    return {
      sceneIndex: idx + 1,
      narrationText: String(s.narrationText || '').trim(),
      visualQuery: String(s.visualQuery || ''),
      mood: String(s.mood || 'netral'),
      suggestedTransition: (s.suggestedTransition as AutoEditPlannedScene['suggestedTransition']) || 'none',
      suggestedZoom: (s.suggestedZoom as AutoEditPlannedScene['suggestedZoom']) || 'none',
      suggestedSfx: typeof s.suggestedSfx === 'string' ? s.suggestedSfx : null,
      matchedAssetId: acceptedAsset ? acceptedAsset.id : null,
      matchConfidence: !acceptedAsset
        ? 'low'
        : rawScore >= 75
        ? 'high'
        : rawScore >= 45
        ? 'medium'
        : 'low',
      matchScore: acceptedAsset ? rawScore : Math.min(35, rawScore),
      matchedSourceInSec: sourceInSec,
      missingVisualHint: String(
        s.missingVisualHint ||
          (!acceptedAsset ? `Unggah footage bertema: ${String(s.visualQuery || s.narrationText || 'sesuai narasi').slice(0, 60)}` : '')
      ),
      suggestedAspectFit: (s.suggestedAspectFit as AutoEditPlannedScene['suggestedAspectFit']) || 'cover',
      hookText: typeof s.hookText === 'string' && s.hookText.trim() ? s.hookText.trim() : null,
      matchReason: String(s.matchReason || 'Analisis kontekstual scene'),
      needsUserReview: Boolean(s.needsUserReview || !acceptedAsset || rawScore < 60),
    };
  });

  const directorPlan: AutoEditDirectorPlan = {
    recommendedBgmId: parsed.directorPlan?.recommendedBgmId || 'bgm-emotional-doc',
    recommendedColorGrading: parsed.directorPlan?.recommendedColorGrading || 'cinematic',
    recommendedSubtitleTemplate:
      parsed.directorPlan?.recommendedSubtitleTemplate ||
      (params.format === 'shorts' ? 'viral-shorts' : 'documentary'),
    overallVisualNotes:
      parsed.directorPlan?.overallVisualNotes || 'Susunan scene dan tempo disesuaikan dengan ritme narasi.',
  };

  return { scenes, directorPlan };
}

export async function generateContentRecommendations(params: {
  contentType: string;
  script: string;
  format: 'shorts' | 'long' | 'custom';
}): Promise<AIContentRecommendation> {
  const ai = getAiClient();
  const prompt = `Berikan panduan produksi dan editing video profesional dalam Bahasa Indonesia untuk konten bertema "${params.contentType}" dengan format "${params.format}".
${params.script.trim() ? `Analisis juga narasi berikut dan berikan rekomendasi visual spesifik per segmen:\n${params.script}` : 'Berikan struktur rekomendasi umum yang aplikatif.'}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          contentType: { type: Type.STRING },
          footageGuidance: { type: Type.ARRAY, items: { type: Type.STRING } },
          sceneStructure: { type: Type.ARRAY, items: { type: Type.STRING } },
          musicStyle: { type: Type.STRING },
          sfxSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          transitions: { type: Type.ARRAY, items: { type: Type.STRING } },
          subtitleStyle: {
            type: Type.STRING,
            enum: ['viral-shorts', 'cinematic', 'documentary', 'bold-highlight', 'minimalist'],
          },
          visualEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
          pacingAdvice: { type: Type.STRING },
          narrationVisualNotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                segment: { type: Type.STRING },
                visualIdea: { type: Type.STRING },
              },
              required: ['segment', 'visualIdea'],
            },
          },
        },
        required: [
          'contentType',
          'footageGuidance',
          'sceneStructure',
          'musicStyle',
          'sfxSuggestions',
          'transitions',
          'subtitleStyle',
          'visualEffects',
          'pacingAdvice',
        ],
      },
    },
  });

  return JSON.parse(response.text || '{}') as AIContentRecommendation;
}

export async function transcribeAudioWithTimestamps(
  audioPath: string,
  mimeType: string,
  audioDurationSec = 10
): Promise<Array<{ start: number; end: number; text: string }>> {
  const betaAi = getTtsAiClient();
  const base64Audio = fs.readFileSync(audioPath).toString('base64');

  const response = await betaAi.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Audio,
          },
        },
        {
          text: 'Transkripsikan audio ini dalam Bahasa Indonesia secara akurat dengan tanda baca yang rapi.',
        },
      ],
    },
  });

  const parts = response.candidates?.[0]?.content?.parts || [];
  const transcriptionPartText = parts
    .map((p) => {
      const partObj = p as { text?: string; audioTranscription?: { text?: string } };
      return partObj.audioTranscription?.text || partObj.text || '';
    })
    .filter(Boolean)
    .join(' ')
    .trim();

  const fullText = (transcriptionPartText || response.text || '').trim();
  if (!fullText) return [];

  // Split into sentence/clause segments distributed proportionally by word count across audioDurationSec
  const sentences = splitIndonesianScriptIntoChunks(fullText, 95);
  const totalWords = Math.max(
    1,
    sentences.reduce((sum, s) => sum + s.split(/\s+/).filter(Boolean).length, 0)
  );
  const totalDur = Math.max(1, audioDurationSec);

  const result: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;
  for (const s of sentences) {
    const wordsCount = Math.max(1, s.split(/\s+/).filter(Boolean).length);
    const segDur = Math.max(0.6, (wordsCount / totalWords) * totalDur);
    const start = Number(cursor.toFixed(2));
    const end = Number(Math.min(totalDur, cursor + segDur).toFixed(2));
    result.push({ start, end: Math.max(start + 0.4, end), text: s });
    cursor = end;
  }
  if (result.length > 0) {
    result[result.length - 1].end = Number(Math.max(result[result.length - 1].start + 0.5, totalDur).toFixed(2));
  }
  return result;
}
