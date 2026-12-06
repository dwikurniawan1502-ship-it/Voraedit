import React, { useEffect, useMemo, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import type { SubtitleCue, TimelineClip } from '../../types';
import { breakLinesSmart, formatTimecode } from '../../utils/subtitleUtils';

function getActiveClipForTrack(
  clips: TimelineClip[],
  trackId: string,
  t: number
): TimelineClip | null {
  return (
    clips.find(
      (c) => c.trackId === trackId && t >= c.startTime && t < c.startTime + c.duration
    ) || null
  );
}

function getActiveCue(cues: SubtitleCue[], t: number): SubtitleCue | null {
  return cues.find((c) => t >= c.start && t <= c.end) || null;
}

export const PreviewPlayer: React.FC = () => {
  const {
    activeProject,
    playheadSec,
    setPlayheadSec,
    isPlaying,
    setIsPlaying,
  } = useStudio();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chromaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoElementsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const imageElementsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const rafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);
  const playheadRef = useRef(playheadSec);
  playheadRef.current = playheadSec;

  const totalDuration = useMemo(() => {
    const maxClips = activeProject.clips.reduce(
      (m, c) => Math.max(m, c.startTime + c.duration),
      0
    );
    const maxSubs = activeProject.subtitles.reduce((m, s) => Math.max(m, s.end), 0);
    return Math.max(1, maxClips, maxSubs);
  }, [activeProject.clips, activeProject.subtitles]);

  // Preload media elements for clips
  useEffect(() => {
    const activeUrls = new Set<string>();
    for (const clip of activeProject.clips) {
      if (!clip.mediaUrl) continue;
      activeUrls.add(clip.mediaUrl);
      if (clip.mediaType === 'video' && !videoElementsRef.current.has(clip.mediaUrl)) {
        const v = document.createElement('video');
        v.src = clip.mediaUrl;
        v.preload = 'auto';
        v.playsInline = true;
        v.muted = true; // Canvas handles visual; audio clips handle audio or unmuted state
        videoElementsRef.current.set(clip.mediaUrl, v);
      } else if (clip.mediaType === 'image' && !imageElementsRef.current.has(clip.mediaUrl)) {
        const img = new Image();
        img.src = clip.mediaUrl;
        imageElementsRef.current.set(clip.mediaUrl, img);
      } else if (clip.mediaType === 'audio' && !audioElementsRef.current.has(clip.id)) {
        const a = document.createElement('audio');
        a.src = clip.mediaUrl;
        a.preload = 'auto';
        audioElementsRef.current.set(clip.id, a);
      }
    }

    // Pause audio elements no longer present
    for (const [id, el] of audioElementsRef.current.entries()) {
      if (!activeProject.clips.some((c) => c.id === id)) {
        el.pause();
        audioElementsRef.current.delete(id);
      }
    }
  }, [activeProject.clips]);

  // Stop all media on unmount
  useEffect(() => {
    return () => {
      for (const el of videoElementsRef.current.values()) el.pause();
      for (const el of audioElementsRef.current.values()) el.pause();
    };
  }, []);

  // Sync audio playback when playhead/isPlaying changes
  const syncAudioElements = (t: number, playing: boolean) => {
    for (const clip of activeProject.clips) {
      const isAudioClip = clip.mediaType === 'audio';
      if (!isAudioClip) continue;
      const el = audioElementsRef.current.get(clip.id);
      if (!el) continue;

      const inRange = t >= clip.startTime && t < clip.startTime + clip.duration;
      if (inRange && playing && !clip.muted) {
        const localTime = t - clip.startTime;
        const srcDur = Math.max(0.5, el.duration || clip.sourceOut || clip.duration);
        const targetPos = clip.loop
          ? (clip.sourceIn + localTime) % srcDur
          : Math.min(srcDur, clip.sourceIn + localTime);

        if (Math.abs(el.currentTime - targetPos) > 0.28) {
          el.currentTime = targetPos;
        }
        let vol = Math.max(0, Math.min(1, clip.volume));
        if (clip.audioFadeInSec > 0 && localTime < clip.audioFadeInSec) {
          vol *= localTime / clip.audioFadeInSec;
        }
        if (clip.audioFadeOutSec > 0 && clip.duration - localTime < clip.audioFadeOutSec) {
          vol *= Math.max(0, (clip.duration - localTime) / clip.audioFadeOutSec);
        }
        el.volume = Math.max(0, Math.min(1, vol));
        if (el.paused) {
          void el.play().catch(() => {});
        }
      } else {
        if (!el.paused) el.pause();
      }
    }
  };

  // Render a single frame onto Canvas
  const drawFrame = (t: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070A10';
    ctx.fillRect(0, 0, W, H);

    const drawVisualClip = (clip: TimelineClip, isOverlay: boolean) => {
      if (!clip.mediaUrl) return;
      const fx = clip.effects;
      const localT = Math.max(0, t - clip.startTime);
      const progress = Math.min(1, localT / Math.max(0.1, clip.duration));

      let source: HTMLVideoElement | HTMLImageElement | undefined;
      let sw = 0;
      let sh = 0;

      if (clip.mediaType === 'video') {
        const v = videoElementsRef.current.get(clip.mediaUrl);
        if (!v) return;
        const vDur = v.duration && Number.isFinite(v.duration) ? v.duration : clip.duration;
        const baseSpeed = fx.speed || 1;
        let rampedSpeed = baseSpeed;
        if (fx.speedRamp === 'ease-in') rampedSpeed = baseSpeed * (0.5 + progress * 1.1);
        else if (fx.speedRamp === 'ease-out') rampedSpeed = baseSpeed * (1.6 - progress * 1.0);
        else if (fx.speedRamp === 'pulse') rampedSpeed = baseSpeed * (1 + 0.45 * Math.sin(progress * Math.PI * 2));

        let rampedOffset = localT * baseSpeed;
        if (fx.speedRamp === 'ease-in') {
          rampedOffset = localT * baseSpeed * (0.5 + 0.55 * progress);
        } else if (fx.speedRamp === 'ease-out') {
          rampedOffset = localT * baseSpeed * (1.6 - 0.5 * progress);
        } else if (fx.speedRamp === 'pulse') {
          const phase = progress * Math.PI * 2;
          rampedOffset = localT * baseSpeed * (1 + (phase > 0.05 ? (0.45 * (1 - Math.cos(phase))) / phase : 0));
        }

        let targetSrcTime = clip.sourceIn + rampedOffset;
        if (fx.freezeFrameAtSec !== null) {
          targetSrcTime = Math.min(vDur, fx.freezeFrameAtSec);
        } else if (fx.reverse) {
          targetSrcTime = Math.max(0, (clip.sourceOut || vDur) - rampedOffset);
        } else if (clip.loop && vDur > 0) {
          targetSrcTime = targetSrcTime % vDur;
        } else {
          targetSrcTime = Math.min(vDur - 0.03, targetSrcTime);
        }

        v.muted = clip.muted || !isPlaying || clip.volume <= 0.01;
        v.volume = Math.max(0, Math.min(1, clip.volume));

        if (isPlaying && !fx.reverse && fx.freezeFrameAtSec === null) {
          v.playbackRate = Math.max(0.25, Math.min(4, rampedSpeed));
          if (Math.abs(v.currentTime - targetSrcTime) > 0.25) {
            v.currentTime = Math.max(0, targetSrcTime);
          }
          if (v.paused) void v.play().catch(() => {});
        } else {
          if (!v.paused) v.pause();
          if (Math.abs(v.currentTime - targetSrcTime) > 0.04 && v.readyState >= 1) {
            v.currentTime = Math.max(0, targetSrcTime);
          }
        }
        source = v;
        sw = v.videoWidth || 1280;
        sh = v.videoHeight || 720;
        if (v.readyState < 2) return;
      } else if (clip.mediaType === 'image') {
        const img = imageElementsRef.current.get(clip.mediaUrl);
        if (!img || !img.complete) return;
        source = img;
        sw = img.naturalWidth || 1280;
        sh = img.naturalHeight || 720;
      }

      if (!source || sw === 0 || sh === 0) return;

      ctx.save();

      // Fade in / fade out / transition opacity
      let alpha = 1;
      if (fx.fadeInSec > 0 && localT < fx.fadeInSec) {
        alpha *= localT / fx.fadeInSec;
      }
      if (fx.fadeOutSec > 0 && clip.duration - localT < fx.fadeOutSec) {
        alpha *= Math.max(0, (clip.duration - localT) / fx.fadeOutSec);
      }
      if (fx.transitionIn === 'fade' || fx.transitionIn === 'dissolve') {
        const td = Math.max(0.1, fx.transitionDurationSec || 0.4);
        if (localT < td) alpha *= localT / td;
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

      // Filter string (color grading + brightness/contrast/sat + blur)
      let bright = 1 + (fx.brightness || 0);
      let contrast = fx.contrast || 1;
      let sat = fx.saturation ?? 1;
      let sepia = 0;
      let hueRotate = 0;

      if (fx.colorGrading === 'cinematic') {
        contrast *= 1.12;
        sat *= 1.1;
      } else if (fx.colorGrading === 'horror-dark') {
        bright *= 0.82;
        contrast *= 1.22;
        sat *= 0.6;
      } else if (fx.colorGrading === 'noir') {
        sat = 0;
        contrast *= 1.28;
      } else if (fx.colorGrading === 'vibrant-shorts') {
        sat *= 1.3;
        contrast *= 1.08;
      } else if (fx.colorGrading === 'warm-doc') {
        sepia = 0.22;
      } else if (fx.colorGrading === 'cool-sci') {
        hueRotate = 12;
        sat *= 1.05;
      }

      const blurPx = Math.max(fx.blur || 0, fx.gaussianBlur || 0);
      ctx.filter = `brightness(${bright.toFixed(2)}) contrast(${contrast.toFixed(
        2
      )}) saturate(${sat.toFixed(2)}) sepia(${sepia}) hue-rotate(${hueRotate}deg) blur(${blurPx}px)`;

      // Zoom calculation
      let zoomFactor = fx.cropScale || 1;
      if (fx.zoomType === 'zoom-in') {
        zoomFactor *= 1 + (fx.zoomIntensity - 1) * progress;
      } else if (fx.zoomType === 'zoom-out') {
        zoomFactor *= fx.zoomIntensity - (fx.zoomIntensity - 1) * progress;
      } else if (fx.zoomType === 'smooth-zoom') {
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
        zoomFactor *= 1 + (fx.zoomIntensity - 1) * eased;
      }

      // Blur background mode for vertical Shorts
      if (!isOverlay && fx.aspectFit === 'blur-bg') {
        ctx.save();
        ctx.filter = 'blur(22px) brightness(0.55)';
        const bgScale = Math.max(W / sw, H / sh);
        const bw = sw * bgScale;
        const bh = sh * bgScale;
        ctx.drawImage(source, (W - bw) / 2, (H - bh) / 2, bw, bh);
        ctx.restore();
      }

      // Transform (center, mirror, rotate, camera shake, wipe transition)
      const shakeX = fx.cameraShake > 0 ? Math.sin(t * 43) * fx.cameraShake * 16 : 0;
      const shakeY = fx.cameraShake > 0 ? Math.cos(t * 37) * fx.cameraShake * 14 : 0;
      const glitchOffset =
        fx.glitchEffect && Math.floor(t * 18) % 5 === 0 ? (Math.sin(t * 99) * 18) : 0;

      ctx.translate(
        W / 2 + (fx.cropX || 0) * W + shakeX + glitchOffset,
        H / 2 + (fx.cropY || 0) * H + shakeY
      );
      if (fx.rotateDeg) ctx.rotate((fx.rotateDeg * Math.PI) / 180);
      ctx.scale(fx.mirrorH ? -1 : 1, fx.mirrorV ? -1 : 1);

      const fitScale =
        fx.aspectFit === 'contain' || fx.aspectFit === 'blur-bg'
          ? Math.min(W / sw, H / sh)
          : Math.max(W / sw, H / sh);

      const drawW = sw * fitScale * zoomFactor;
      const drawH = sh * fitScale * zoomFactor;

      // Transition slide / wipe / zoom
      let txOffsetX = 0;
      let txOffsetY = 0;
      let txScale = 1;
      const td = Math.max(0.1, fx.transitionDurationSec || 0.4);
      if (localT < td) {
        const p = localT / td;
        if (fx.transitionIn === 'wipeleft') txOffsetX = (1 - p) * W;
        else if (fx.transitionIn === 'wiperight') txOffsetX = (p - 1) * W;
        else if (fx.transitionIn === 'slideup') txOffsetY = (1 - p) * H;
        else if (fx.transitionIn === 'zoom') txScale = 0.8 + 0.2 * p;
      }

      const finalW = drawW * txScale;
      const finalH = drawH * txScale;

      if (fx.chromaKeyEnabled) {
        if (!chromaCanvasRef.current) {
          chromaCanvasRef.current = document.createElement('canvas');
        }
        const ckCanvas = chromaCanvasRef.current;
        const ckW = Math.min(480, Math.max(120, Math.round(W * 0.5)));
        const ckH = Math.round((ckW * sh) / Math.max(1, sw));
        if (ckCanvas.width !== ckW || ckCanvas.height !== ckH) {
          ckCanvas.width = ckW;
          ckCanvas.height = ckH;
        }
        const ckCtx = ckCanvas.getContext('2d', { willReadFrequently: true });
        if (ckCtx) {
          ckCtx.drawImage(source, 0, 0, ckW, ckH);
          const frame = ckCtx.getImageData(0, 0, ckW, ckH);
          const d = frame.data;
          const hex = (fx.chromaKeyColor || '#00ff00').replace('#', '');
          const kr = parseInt(hex.slice(0, 2) || '00', 16);
          const kg = parseInt(hex.slice(2, 4) || 'ff', 16);
          const kb = parseInt(hex.slice(4, 6) || '00', 16);
          const thresh = Math.max(25, Math.min(220, (fx.chromaKeySimilarity || 0.2) * 440));
          for (let i = 0; i < d.length; i += 4) {
            const dist = Math.hypot(d[i] - kr, d[i + 1] - kg, d[i + 2] - kb);
            if (dist < thresh) {
              d[i + 3] = 0;
            } else if (dist < thresh + 25) {
              d[i + 3] = Math.round(((dist - thresh) / 25) * 255);
            }
          }
          ckCtx.putImageData(frame, 0, 0);
          ctx.drawImage(ckCanvas, -finalW / 2 + txOffsetX, -finalH / 2 + txOffsetY, finalW, finalH);
        }
      } else {
        ctx.drawImage(source, -finalW / 2 + txOffsetX, -finalH / 2 + txOffsetY, finalW, finalH);
      }

      // Flash effect on clip entry
      if (fx.flashEffect && localT < 0.22) {
        ctx.fillStyle = `rgba(255,255,255,${(1 - localT / 0.22) * 0.75})`;
        ctx.fillRect(-W, -H, W * 2, H * 2);
      }

      ctx.restore();

      // Vignette overlay
      if (!isOverlay && fx.vignette > 0.05) {
        const grad = ctx.createRadialGradient(W / 2, H / 2, W * 0.25, W / 2, H / 2, Math.max(W, H) * 0.75);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, fx.vignette)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }
    };

    const activeV1 = getActiveClipForTrack(activeProject.clips, 'V1', t);
    const activeV2 = getActiveClipForTrack(activeProject.clips, 'V2', t);

    // Pause inactive videos
    for (const [url, v] of videoElementsRef.current.entries()) {
      const usedNow = activeV1?.mediaUrl === url || activeV2?.mediaUrl === url;
      if (!usedNow && !v.paused) v.pause();
    }

    if (activeV1) drawVisualClip(activeV1, false);
    if (activeV2) drawVisualClip(activeV2, true);

    // Draw Text Overlay Track (T1)
    const activeT1 = getActiveClipForTrack(activeProject.clips, 'T1', t);
    if (activeT1 && activeT1.textContent) {
      const style = activeT1.textStyle || {
        fontSize: 48,
        color: '#FFFFFF',
        bgColor: 'rgba(15,23,42,0.7)',
        x: 50,
        y: 22,
      };
      ctx.save();
      const fontPx = Math.round((style.fontSize / 1080) * Math.min(W, H));
      ctx.font = `700 ${fontPx}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const xPos = (style.x / 100) * W;
      const yPos = (style.y / 100) * H;
      const metrics = ctx.measureText(activeT1.textContent);
      const padX = fontPx * 0.6;
      const padY = fontPx * 0.4;
      ctx.fillStyle = style.bgColor;
      ctx.fillRect(
        xPos - metrics.width / 2 - padX,
        yPos - fontPx / 2 - padY,
        metrics.width + padX * 2,
        fontPx + padY * 2
      );
      ctx.fillStyle = style.color;
      ctx.fillText(activeT1.textContent, xPos, yPos);
      ctx.restore();
    }

    // Draw Subtitles
    const subSet = activeProject.subtitleSettings;
    if (subSet.enabled) {
      const cue = getActiveCue(activeProject.subtitles, t);
      if (cue) {
        ctx.save();
        const scaleBase = Math.min(W, H) / 1080;
        const fontPx = Math.max(18, Math.round(subSet.fontSize * scaleBase * 1.15));
        ctx.font = `800 ${fontPx}px "${subSet.fontFamily || 'Plus Jakarta Sans'}", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const yAnchor =
          subSet.position === 'top'
            ? H * 0.14
            : subSet.position === 'middle'
            ? H * 0.52
            : H * 0.85;

        if (subSet.mode === 'word' && cue.words.length > 0) {
          // Group into 3-word chunks around current active word
          const activeIdx = Math.max(
            0,
            cue.words.findIndex((w) => t >= w.start && t <= w.end)
          );
          const groupIdx = Math.floor(activeIdx / 3);
          const group = cue.words.slice(groupIdx * 3, groupIdx * 3 + 3);
          const lineText = group.map((g) => g.word).join(' ');
          const totalWidth = ctx.measureText(lineText).width;

          if (subSet.bgOpacity > 0.05) {
            ctx.fillStyle = subSet.bgColor;
            ctx.globalAlpha = subSet.bgOpacity;
            ctx.fillRect(
              W / 2 - totalWidth / 2 - fontPx * 0.5,
              yAnchor - fontPx * 0.75,
              totalWidth + fontPx,
              fontPx * 1.5
            );
            ctx.globalAlpha = 1;
          }

          let xCursor = W / 2 - totalWidth / 2;
          ctx.textAlign = 'left';
          for (const w of group) {
            const isSpoken = t >= w.start && t <= w.end;
            const wordStr = w.word + ' ';
            const ww = ctx.measureText(wordStr).width;
            const scaleBoost = isSpoken && subSet.animation === 'pop' ? 1.08 : 1;

            ctx.save();
            ctx.translate(xCursor + ww / 2, yAnchor);
            ctx.scale(scaleBoost, scaleBoost);
            if (subSet.shadowEnabled) {
              ctx.shadowColor = 'rgba(0,0,0,0.85)';
              ctx.shadowBlur = 8;
              ctx.shadowOffsetY = 3;
            }
            if (subSet.strokeWidth > 0) {
              ctx.lineWidth = subSet.strokeWidth * scaleBase * 1.8;
              ctx.strokeStyle = subSet.strokeColor;
              ctx.strokeText(w.word, -ww / 2, 0);
            }
            ctx.fillStyle = isSpoken ? subSet.highlightColor : subSet.textColor;
            ctx.fillText(w.word, -ww / 2, 0);
            ctx.restore();

            xCursor += ww;
          }
        } else {
          const lines = breakLinesSmart(cue.text, subSet.maxCharsPerLine || 32);
          const lineHeight = fontPx * 1.28;
          const blockH = lines.length * lineHeight;
          const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 40);

          if (subSet.bgOpacity > 0.05) {
            ctx.fillStyle = subSet.bgColor;
            ctx.globalAlpha = subSet.bgOpacity;
            ctx.fillRect(
              W / 2 - maxLineW / 2 - fontPx * 0.5,
              yAnchor - blockH / 2 - fontPx * 0.35,
              maxLineW + fontPx,
              blockH + fontPx * 0.7
            );
            ctx.globalAlpha = 1;
          }

          lines.forEach((line, idx) => {
            const ly = yAnchor - blockH / 2 + lineHeight * (idx + 0.5);
            if (subSet.shadowEnabled) {
              ctx.shadowColor = 'rgba(0,0,0,0.85)';
              ctx.shadowBlur = 8;
              ctx.shadowOffsetY = 3;
            }
            if (subSet.strokeWidth > 0) {
              ctx.lineWidth = subSet.strokeWidth * scaleBase * 1.8;
              ctx.strokeStyle = subSet.strokeColor;
              ctx.strokeText(line, W / 2, ly);
            }
            ctx.fillStyle = subSet.textColor;
            ctx.fillText(line, W / 2, ly);
          });
        }
        ctx.restore();
      }
    }
  };

  // Animation loop during playback & redraw on seek/clip changes
  useEffect(() => {
    if (!isPlaying) {
      syncAudioElements(playheadSec, false);
      drawFrame(playheadSec);
      return;
    }

    lastFrameTsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;
      const nextTime = playheadRef.current + dt;
      if (nextTime >= totalDuration) {
        setPlayheadSec(0);
        setIsPlaying(false);
        syncAudioElements(0, false);
        drawFrame(0);
        return;
      }
      setPlayheadSec(nextTime);
      syncAudioElements(nextTime, true);
      drawFrame(nextTime);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, totalDuration, activeProject.clips, activeProject.subtitles, activeProject.subtitleSettings]);

  // Redraw when scrubbing while paused
  useEffect(() => {
    if (!isPlaying) {
      drawFrame(playheadSec);
    }
  }, [playheadSec, activeProject, isPlaying]);

  // Preview canvas scaled resolution (maintain exact aspect ratio, cap internal height/width for smooth 60fps UI)
  const canvasDims = useMemo(() => {
    const aspect = activeProject.width / Math.max(1, activeProject.height);
    if (aspect < 1) {
      return { w: 540, h: Math.round(540 / aspect) };
    }
    return { w: 960, h: Math.round(960 / aspect) };
  }, [activeProject.width, activeProject.height]);

  const stepFrame = (dir: -1 | 1) => {
    setIsPlaying(false);
    const frameStep = 1 / Math.max(1, activeProject.fps || 30);
    setPlayheadSec((prev) =>
      Math.max(0, Math.min(totalDuration, Number((prev + dir * frameStep).toFixed(4))))
    );
  };

  return (
    <div className="flex flex-col h-full bg-[#090D14] border-b border-slate-800/80">
      {/* Canvas Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden relative">
        <div
          className="relative shadow-2xl border border-slate-800 bg-black flex items-center justify-center overflow-hidden rounded"
          style={{
            aspectRatio: `${activeProject.width} / ${activeProject.height}`,
            maxHeight: '100%',
            maxWidth: '100%',
            height: activeProject.height > activeProject.width ? '100%' : 'auto',
            width: activeProject.width >= activeProject.height ? 'min(100%, 720px)' : 'auto',
          }}
        >
          <canvas
            ref={canvasRef}
            width={canvasDims.w}
            height={canvasDims.h}
            className="w-full h-full object-contain block"
          />
          {activeProject.clips.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 pointer-events-none">
              <p className="text-sm font-medium text-slate-300">Preview Video Kosong</p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                Seret footage ke timeline atau jalankan Auto Edit AI untuk mulai menyusun video.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Transport Bar */}
      <div className="h-12 px-4 border-t border-slate-800/80 bg-[#0E1420] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 text-xs text-slate-400 font-mono tabular-nums">
          <span className="text-blue-400 font-semibold">{formatTimecode(playheadSec)}</span>
          <span aria-hidden="true">/</span>
          <span>{formatTimecode(totalDuration)}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPlayheadSec(0);
            }}
            title="Ke Awal"
            className="p-2 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => stepFrame(-1)}
            title="Mundur 1 Frame"
            className="p-2 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsPlaying(!isPlaying)}
            title={isPlaying ? 'Pause' : 'Play'}
            className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => stepFrame(1)}
            title="Maju 1 Frame"
            className="p-2 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPlayheadSec(totalDuration);
            }}
            title="Ke Akhir"
            className="p-2 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
          <span>
            {activeProject.width}×{activeProject.height}
          </span>
          <span aria-hidden="true">·</span>
          <span>{activeProject.aspectRatioLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{activeProject.fps} FPS</span>
        </div>
      </div>
    </div>
  );
};
