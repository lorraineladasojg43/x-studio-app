import React, { useEffect, useRef, useState } from 'react';
import { KaraokeCue, KaraokeTimelineSegment } from '../types/appTypes';
import {
  formatSecToMmSsMs,
  formatSecondsToAssTime,
  formatSecondsToSrtTimestamp,
  GatewayHtmlError,
  hexToAssBgrColor,
  parseApiJsonResponse,
  parseSrtBlocks,
  realignSrtTextWithAudioFile,
  sanitizeSubtitleText,
  warmUpApiGateway,
} from '../utils/apiClient';

interface KaraokeStudioProps {
  visible: boolean;
  videoFile: File | null;
  videoMeta: { name: string; durationSec: number; width: number; height: number } | null;
  videoPreviewRef: React.RefObject<HTMLVideoElement | null>;
  srtText: string;
  onSrtTextChange: (nextSrt: string) => void;
  onSendToTts?: (text: string) => void;
  resetSignal?: number;
  embedded?: boolean;
  panelOpen?: boolean;
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

type HighlightEffectMode =
  | 'pill_bg'
  | 'glow_text'
  | 'both'
  | 'underline_bar'
  | 'progressive_fill'
  | 'static_clean';

type TransparentOverlayFormat =
  | 'mov_alpha'
  | 'webm_alpha'
  | 'mp4_chroma_green'
  | 'mp4_chroma_blue';

const canvasToPngBase64 = (canvas: HTMLCanvasElement): Promise<string> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('خطا در تولید فریم زیرنویس'));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const commaIdx = dataUrl.indexOf(',');
          resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
        };
        reader.onerror = () => reject(new Error('خطا در خواندن فریم تصویر'));
        reader.readAsDataURL(blob);
      },
      'image/png',
      1
    );
  });

export const KaraokeStudio: React.FC<KaraokeStudioProps> = ({
  visible,
  videoFile,
  videoMeta,
  videoPreviewRef,
  srtText,
  onSrtTextChange,
  onSendToTts,
  resetSignal = 0,
  embedded = false,
  panelOpen = true,
  sidebarHidden = false,
  onToggleSidebar,
  onClose,
  onNotify,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const cueRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  const [cues, setCues] = useState<KaraokeCue[]>([]);
  const [segments, setSegments] = useState<KaraokeTimelineSegment[]>([]);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(1);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [trimStartVal, setTrimStartVal] = useState<number>(0);
  const [trimEndVal, setTrimEndVal] = useState<number>(1);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);
  const [isDraggingTimeline, setIsDraggingTimeline] = useState<boolean>(false);
  const [editorExpanded, setEditorExpanded] = useState<boolean>(true);
  const [activeCueId, setActiveCueId] = useState<string | null>(null);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);

  // Karaoke styling state
  const [highlightColor, setHighlightColor] = useState<string>('#facc15');
  const [highlightMode, setHighlightMode] = useState<HighlightEffectMode>('pill_bg');
  const [activeWordTextColor, setActiveWordTextColor] = useState<string>('#090d16');
  const [baseTextColor, setBaseTextColor] = useState<string>('#ffffff');
  const [pillRadius, setPillRadius] = useState<number>(10);
  const [bgBoxMode, setBgBoxMode] = useState<'dark_pill' | 'solid_black' | 'outline_only'>('dark_pill');
  const [fontFamily, setFontFamily] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [fontSize, setFontSize] = useState<number>(36);
  const [bottomMarginPct, setBottomMarginPct] = useState<number>(10);
  const [direction, setDirection] = useState<'rtl' | 'ltr'>('rtl');
  const [exportBgMode, setExportBgMode] = useState<'video' | 'transparent'>('video');
  const [transparentFormat, setTransparentFormat] = useState<TransparentOverlayFormat>('mp4_chroma_green');
  const [standaloneSize, setStandaloneSize] = useState<'1920x1080' | '1080x1920' | '1280x720'>('1920x1080');

  // Render progress state
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState<boolean>(false);
  const [renderPct, setRenderPct] = useState<number>(0);
  const [renderStatus, setRenderStatus] = useState<string>('');
  const [directDownload, setDirectDownload] = useState<{ url: string; fileName: string } | null>(null);

  const initTimeline = (dur: number) => {
    const safeDur = Math.max(0.5, dur || 1);
    setVideoDurationSec(safeDur);
    setPlayheadSec(0);
    setTrimStartVal(0);
    setTrimEndVal(safeDur);
    setSegments([{ id: `seg_${Date.now()}`, start: 0, end: safeDur, kept: true }]);
  };

  const isAudioOnly = Boolean(
    videoFile &&
      (videoFile.type.startsWith('audio/') ||
        /\.(mp3|wav|m4a|ogg|aac|flac|opus|wma)$/i.test(videoFile.name))
  );

  useEffect(() => {
    const vid = videoPreviewRef.current;
    if (!vid) return;
    const handleMeta = () => {
      const dur = vid.duration || 1;
      initTimeline(dur);
      if (canvasRef.current) {
        const [sw, sh] = standaloneSize.split('x').map(Number);
        canvasRef.current.width = !isAudioOnly && vid.videoWidth > 0 ? vid.videoWidth : sw || 1920;
        canvasRef.current.height = !isAudioOnly && vid.videoHeight > 0 ? vid.videoHeight : sh || 1080;
      }
      renderFrame(0);
    };
    if (vid.readyState >= 1) {
      handleMeta();
    } else {
      vid.addEventListener('loadedmetadata', handleMeta);
      return () => vid.removeEventListener('loadedmetadata', handleMeta);
    }
  }, [videoFile, visible, panelOpen, isAudioOnly, standaloneSize]);

  // Full Reset handler from parent "ریست خروجی‌ها"
  useEffect(() => {
    if (resetSignal > 0) {
      stopPreview();
      setDirectDownload((prev) => {
        if (prev?.url?.startsWith('blob:')) URL.revokeObjectURL(prev.url);
        return null;
      });
      setCues([]);
      setSegments([]);
      setVideoDurationSec(1);
      setPlayheadSec(0);
      setTrimStartVal(0);
      setTrimEndVal(1);
      setActiveCueId(null);
      setSelectedCueId(null);
      setRenderPct(0);
      setRenderStatus('');
      setHighlightColor('#facc15');
      setHighlightMode('pill_bg');
      setActiveWordTextColor('#090d16');
      setBaseTextColor('#ffffff');
      setPillRadius(10);
      setBgBoxMode('dark_pill');
      setFontFamily("'Vazirmatn', Tahoma, sans-serif");
      setFontSize(36);
      setBottomMarginPct(10);
      setDirection('rtl');
      setExportBgMode('video');
      setTransparentFormat('mp4_chroma_green');
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  }, [resetSignal]);

  // Sync cues automatically when srtText changes
  useEffect(() => {
    if (!srtText.trim()) {
      setCues([]);
      setActiveCueId(null);
      setSelectedCueId(null);
      return;
    }
    const blocks = parseSrtBlocks(srtText);
    const nextCues: KaraokeCue[] = blocks
      .map((b, idx) => ({
        id: `kcue_${Date.now()}_${idx}`,
        startMs: Math.round(b.startSec * 1000),
        endMs: Math.round(b.endSec * 1000),
        text: sanitizeSubtitleText(b.text),
      }))
      .filter((c) => c.text.length > 0);
    setCues(nextCues);
  }, [srtText]);

  // Auto-scroll ONLY the inner table container so active/selected cue row stays visible during live preview
  useEffect(() => {
    const focusCueId = activeCueId || selectedCueId;
    if (!focusCueId || !editorExpanded) return;
    const wrap = tableWrapRef.current;
    const row = cueRowRefs.current[focusCueId];
    if (!wrap || !row) return;
    const rowTop = row.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    const viewTop = wrap.scrollTop;
    const viewBottom = viewTop + wrap.clientHeight;
    if (rowTop < viewTop + 26 || rowBottom > viewBottom - 8) {
      const targetScrollTop = Math.max(0, rowTop - wrap.clientHeight / 2 + row.offsetHeight / 2);
      wrap.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
    }
  }, [activeCueId, selectedCueId, editorExpanded]);

  const getKeptIntervals = (segList: KaraokeTimelineSegment[] = segments) => {
    if (!segList.length) {
      return videoDurationSec > 0 ? [{ start: 0, end: videoDurationSec }] : [];
    }
    const kept = segList
      .filter((s) => s.kept && s.end - s.start > 0.05)
      .map((s) => ({ start: s.start, end: s.end }))
      .sort((a, b) => a.start - b.start);
    if (!kept.length) return [];
    const merged = [kept[0]];
    for (let i = 1; i < kept.length; i++) {
      const last = merged[merged.length - 1];
      if (kept[i].start <= last.end + 0.02) {
        last.end = Math.max(last.end, kept[i].end);
      } else {
        merged.push(kept[i]);
      }
    }
    return merged;
  };

  const getWordIntervalsForCue = (cue: KaraokeCue) => {
    const clean = sanitizeSubtitleText(cue.text);
    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const durationMs = Math.max(80, cue.endMs - cue.startMs);
    const weights = words.map((w) => {
      const hasPausePunct = /[،.؟!؛:]$/.test(w);
      return Math.max(2, w.length + 1 + (hasPausePunct ? 2.5 : 0));
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let cursorMs = cue.startMs;
    return words.map((word, idx) => {
      const share = weights[idx] / totalWeight;
      const startMs = cursorMs;
      const endMs = idx === words.length - 1 ? cue.endMs : Math.min(cue.endMs, Math.round(cursorMs + durationMs * share));
      cursorMs = Math.max(startMs + 35, endMs);
      return { word, idx, startMs, endMs };
    });
  };

  const getActiveCueAndWordIndex = (currentTimeMs: number, cueList: KaraokeCue[] = cues) => {
    const cue = cueList.find((c) => currentTimeMs >= c.startMs && currentTimeMs <= c.endMs);
    if (!cue) return null;
    const clean = sanitizeSubtitleText(cue.text);
    const words = clean.split(/\s+/).filter(Boolean);
    if (!words.length) return null;

    const wordIntervals = getWordIntervalsForCue(cue);
    let activeWordIdx = words.length - 1;
    for (let i = 0; i < wordIntervals.length; i++) {
      if (currentTimeMs <= wordIntervals[i].endMs) {
        activeWordIdx = i;
        break;
      }
    }
    return { cue, words, activeWordIdx };
  };

  const drawKaraokeFrame = (
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    currentTimeMs: number,
    drawVideoBg: boolean,
    videoEl: HTMLVideoElement | null,
    syncActiveUi = true,
    overrideWordIdx?: number | null
  ) => {
    ctx.clearRect(0, 0, canvasW, canvasH);
    if (drawVideoBg) {
      if (videoEl && videoEl.videoWidth > 0 && videoEl.readyState >= 2) {
        ctx.drawImage(videoEl, 0, 0, canvasW, canvasH);
      } else if (isAudioOnly) {
        const grad = ctx.createLinearGradient(0, 0, 0, canvasH);
        grad.addColorStop(0, '#0b1120');
        grad.addColorStop(1, '#111c33');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvasW, canvasH);
        const label = `🎧 پیش‌نمایش صوت: ${videoMeta?.name || videoFile?.name || ''}`;
        const badgeSize = Math.max(12, Math.round(Math.min(canvasW, canvasH) * 0.024));
        ctx.save();
        ctx.font = `600 ${badgeSize}px ${fontFamily}`;
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(label, canvasW / 2, Math.round(canvasH * 0.05));
        ctx.restore();
      }
    }

    const activeData = getActiveCueAndWordIndex(currentTimeMs);
    if (syncActiveUi) {
      setActiveCueId(activeData?.cue?.id || null);
    }
    if (!activeData) return;

    const effectiveWordIdx =
      typeof overrideWordIdx === 'number' ? overrideWordIdx : activeData.activeWordIdx;

    const scale = Math.min(canvasW, canvasH) / 680;
    const fSize = Math.max(18, Math.round(fontSize * scale));
    const lineHeight = Math.round(fSize * 1.46);
    const wordGap = Math.round(fSize * 0.34);
    const maxLineWidth = canvasW * 0.86;

    ctx.save();
    ctx.font = `900 ${fSize}px ${fontFamily}`;
    ctx.direction = direction;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';

    const wordEntries = activeData.words.map((w, idx) => {
      const m = ctx.measureText(w);
      return {
        word: w,
        idx,
        width: m.width,
        ascent: m.actualBoundingBoxAscent || fSize * 0.72,
        descent: m.actualBoundingBoxDescent || fSize * 0.24,
      };
    });

    const lines: Array<{ items: typeof wordEntries; totalWidth: number; maxAscent: number; maxDescent: number }> = [];
    let currentLine: typeof wordEntries = [];
    let currentLineWidth = 0;

    for (const item of wordEntries) {
      const addedWidth = currentLine.length === 0 ? item.width : wordGap + item.width;
      if (currentLine.length > 0 && currentLineWidth + addedWidth > maxLineWidth) {
        lines.push({
          items: currentLine,
          totalWidth: currentLineWidth,
          maxAscent: Math.max(...currentLine.map((x) => x.ascent)),
          maxDescent: Math.max(...currentLine.map((x) => x.descent)),
        });
        currentLine = [item];
        currentLineWidth = item.width;
      } else {
        currentLine.push(item);
        currentLineWidth += addedWidth;
      }
    }
    if (currentLine.length > 0) {
      lines.push({
        items: currentLine,
        totalWidth: currentLineWidth,
        maxAscent: Math.max(...currentLine.map((x) => x.ascent)),
        maxDescent: Math.max(...currentLine.map((x) => x.descent)),
      });
    }

    const totalBlockHeight = lines.length * lineHeight;
    const bottomY = canvasH - canvasH * (bottomMarginPct / 100);
    const firstLineCenterY = bottomY - totalBlockHeight + lineHeight / 2;

    const hasContainerBox = bgBoxMode !== 'outline_only' && lines.length > 0;
    const boxPadX = Math.round(fSize * 0.65);
    const boxPadY = Math.round(fSize * 0.42);
    const widestLine = lines.length ? Math.max(...lines.map((l) => l.totalWidth)) : 0;
    const boxW = Math.min(canvasW * 0.94, widestLine + boxPadX * 2);
    const boxH = totalBlockHeight + boxPadY * 2;
    const boxX = (canvasW - boxW) / 2;
    const boxY = firstLineCenterY - lineHeight / 2 - boxPadY;
    const boxRadius = Math.round(14 * scale);

    if (hasContainerBox) {
      ctx.save();
      ctx.fillStyle = bgBoxMode === 'solid_black' ? 'rgba(5, 8, 15, 0.94)' : 'rgba(9, 13, 22, 0.72)';
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, boxRadius);
      ctx.fill();
      ctx.restore();

      // Strictly clip all highlights/pills inside the outer box so highlighter never leaks underneath the box
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, boxRadius);
      ctx.clip();
    }

    lines.forEach((lineObj, lineIdx) => {
      const lineCenterY = firstLineCenterY + lineIdx * lineHeight;
      // Align alphabetic baseline so visible glyph ink sits dead-center inside lineCenterY
      const inkHalfDiff = (lineObj.maxAscent - lineObj.maxDescent) / 2;
      const baselineY = lineCenterY + inkHalfDiff;
      const glyphTop = baselineY - lineObj.maxAscent;
      const glyphBottom = baselineY + lineObj.maxDescent;
      const glyphHeight = Math.max(fSize * 0.65, glyphBottom - glyphTop);

      let cursorX =
        direction === 'rtl'
          ? canvasW / 2 + lineObj.totalWidth / 2
          : canvasW / 2 - lineObj.totalWidth / 2;

      lineObj.items.forEach((item) => {
        const wordCenterX =
          direction === 'rtl' ? cursorX - item.width / 2 : cursorX + item.width / 2;
        const isActive = item.idx === effectiveWordIdx;
        const isPassed = item.idx <= effectiveWordIdx;

        // 1. Tight word highlighter pill (never droops below text or outside container)
        if (
          isActive &&
          (highlightMode === 'pill_bg' || highlightMode === 'both')
        ) {
          const padX = Math.round(fSize * 0.22);
          const padTop = Math.round(fSize * 0.14);
          const padBottom = Math.round(fSize * 0.12);
          const pillW = item.width + padX * 2;
          const pillH = glyphHeight + padTop + padBottom;
          const pillX = wordCenterX - pillW / 2;
          const pillY = glyphTop - padTop;

          ctx.save();
          ctx.fillStyle = highlightColor;
          if (highlightMode === 'both') {
            ctx.shadowColor = highlightColor;
            ctx.shadowBlur = Math.round(8 * scale);
          }
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, Math.round(pillRadius * scale));
          ctx.fill();
          ctx.restore();
        }

        // 2. Underline neon bar effect under active word
        if (isActive && highlightMode === 'underline_bar') {
          const barW = item.width + Math.round(fSize * 0.16);
          const barH = Math.max(4, Math.round(fSize * 0.13));
          const barX = wordCenterX - barW / 2;
          const barY = glyphBottom + Math.round(fSize * 0.08);
          ctx.save();
          ctx.fillStyle = highlightColor;
          ctx.shadowColor = highlightColor;
          ctx.shadowBlur = Math.round(6 * scale);
          ctx.beginPath();
          ctx.roundRect(barX, barY, barW, barH, Math.round(barH / 2));
          ctx.fill();
          ctx.restore();
        }

        // 3. Word text rendering
        ctx.save();
        ctx.direction = direction;
        if (highlightMode === 'static_clean') {
          ctx.fillStyle = baseTextColor;
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
          ctx.lineWidth = Math.max(2, Math.round(fSize * 0.12));
          ctx.lineJoin = 'round';
          ctx.strokeText(item.word, wordCenterX, baselineY);
        } else if (highlightMode === 'progressive_fill') {
          ctx.fillStyle = isPassed ? highlightColor : baseTextColor;
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
          ctx.lineWidth = Math.max(2, Math.round(fSize * 0.12));
          ctx.lineJoin = 'round';
          ctx.strokeText(item.word, wordCenterX, baselineY);
          if (isActive) {
            ctx.shadowColor = highlightColor;
            ctx.shadowBlur = Math.round(8 * scale);
          }
        } else if (isActive) {
          if (highlightMode === 'glow_text' || highlightMode === 'underline_bar') {
            ctx.fillStyle = highlightColor;
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
            ctx.lineWidth = Math.max(2, Math.round(fSize * 0.1));
            ctx.lineJoin = 'round';
            ctx.strokeText(item.word, wordCenterX, baselineY);
            if (highlightMode === 'glow_text') {
              ctx.shadowColor = highlightColor;
              ctx.shadowBlur = Math.round(12 * scale);
            }
          } else {
            ctx.fillStyle = activeWordTextColor;
          }
        } else {
          ctx.fillStyle = baseTextColor;
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
          ctx.lineWidth = Math.max(2, Math.round(fSize * 0.11));
          ctx.lineJoin = 'round';
          ctx.strokeText(item.word, wordCenterX, baselineY);
        }

        ctx.fillText(item.word, wordCenterX, baselineY);
        ctx.restore();

        if (direction === 'rtl') {
          cursorX -= item.width + wordGap;
        } else {
          cursorX += item.width + wordGap;
        }
      });
    });

    if (hasContainerBox) {
      ctx.restore();
    }

    ctx.restore();
  };

  const renderFrame = (overrideSec?: number) => {
    const canvas = canvasRef.current;
    const vid = videoPreviewRef.current;
    if (!canvas) return;
    if (!isAudioOnly && vid && vid.videoWidth > 0) {
      if (canvas.width !== vid.videoWidth || canvas.height !== vid.videoHeight) {
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
      }
    } else if (!vid || isAudioOnly || vid.videoWidth === 0) {
      const [sw, sh] = standaloneSize.split('x').map(Number);
      const targetW = sw || 1920;
      const targetH = sh || 1080;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }
    const w = canvas.width || 1280;
    const h = canvas.height || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const sec = overrideSec !== undefined ? overrideSec : vid ? vid.currentTime : playheadSec;
    drawKaraokeFrame(ctx, w, h, Math.round(sec * 1000), exportBgMode !== 'transparent', vid, true);
  };

  useEffect(() => {
    if ((!videoFile || isAudioOnly) && canvasRef.current) {
      const [sw, sh] = standaloneSize.split('x').map(Number);
      canvasRef.current.width = sw || 1920;
      canvasRef.current.height = sh || 1080;
      const maxCueEndSec = cues.length
        ? Math.max(...cues.map((c) => c.endMs / 1000), 2)
        : 2;
      if (!videoFile && videoDurationSec <= 1.1 && maxCueEndSec > 1.1) {
        setVideoDurationSec(maxCueEndSec);
        setTrimEndVal(maxCueEndSec);
        setSegments([{ id: `seg_${Date.now()}`, start: 0, end: maxCueEndSec, kept: true }]);
      }
    }
    if (visible && panelOpen) renderFrame();
  }, [
    cues,
    highlightColor,
    highlightMode,
    activeWordTextColor,
    baseTextColor,
    pillRadius,
    bgBoxMode,
    fontFamily,
    fontSize,
    bottomMarginPct,
    direction,
    exportBgMode,
    standaloneSize,
    videoFile,
    visible,
    panelOpen,
  ]);

  const seekTo = (targetSec: number) => {
    const vid = videoPreviewRef.current;
    const dur = Math.max(0.5, videoDurationSec || vid?.duration || 1);
    const clamped = Math.max(0, Math.min(dur, targetSec));
    setPlayheadSec(clamped);
    if (vid) {
      vid.currentTime = clamped;
      vid.onseeked = () => renderFrame(clamped);
    } else {
      renderFrame(clamped);
    }
  };

  const stopPreview = () => {
    setIsPlayingPreview(false);
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const vid = videoPreviewRef.current;
    if (vid && !vid.paused) vid.pause();
  };

  const togglePreview = () => {
    if (isPlayingPreview) {
      stopPreview();
      return;
    }
    const vid = videoPreviewRef.current;
    if (!vid) {
      if (!cues.length) {
        onNotify('ویدیو یا زیرنویسی برای پیش‌نمایش یافت نشد.');
        return;
      }
      const totalDur = Math.max(1, videoDurationSec, ...cues.map((c) => c.endMs / 1000));
      let simCur = playheadSec >= totalDur - 0.05 ? 0 : playheadSec;
      let lastTs = performance.now();
      setIsPlayingPreview(true);
      const simStep = (now: number) => {
        const dt = Math.max(0, (now - lastTs) / 1000);
        lastTs = now;
        simCur += dt;
        if (simCur >= totalDur) {
          stopPreview();
          seekTo(0);
          return;
        }
        setPlayheadSec(simCur);
        renderFrame(simCur);
        rafRef.current = requestAnimationFrame(simStep);
      };
      rafRef.current = requestAnimationFrame(simStep);
      return;
    }
    const kept = getKeptIntervals();
    if (kept.length > 0) {
      const cur = vid.currentTime;
      if (!kept.some((s) => cur >= s.start && cur <= s.end - 0.05)) {
        vid.currentTime = kept[0].start;
      }
    }
    setIsPlayingPreview(true);
    vid.play().catch(() => {});

    const step = () => {
      const cur = vid.currentTime;
      const intervals = getKeptIntervals();
      if (intervals.length > 0) {
        const activeSeg = intervals.find((s) => cur >= s.start - 0.02 && cur <= s.end);
        if (!activeSeg) {
          const nextSeg = intervals.find((s) => s.start > cur);
          if (nextSeg) {
            vid.currentTime = nextSeg.start;
          } else {
            stopPreview();
            seekTo(intervals[0].start);
            return;
          }
        }
      }
      setPlayheadSec(vid.currentTime);
      renderFrame(vid.currentTime);
      if (vid.ended) {
        stopPreview();
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const handleTrimRangeChange = (edge: 'start' | 'end', rawValue: number) => {
    const dur = Math.max(0.5, videoDurationSec || 1);
    let sVal = edge === 'start' ? rawValue : trimStartVal;
    let eVal = edge === 'end' ? rawValue : trimEndVal;
    if (edge === 'start' && sVal >= eVal - 0.15) sVal = Math.max(0, eVal - 0.15);
    if (edge === 'end' && eVal <= sVal + 0.15) eVal = Math.min(dur, sVal + 0.15);
    setTrimStartVal(sVal);
    setTrimEndVal(eVal);

    const middleCuts = segments.filter((s) => !s.kept && s.start > 0.05 && s.end < dur - 0.05);
    if (middleCuts.length === 0) {
      const nextSegs: KaraokeTimelineSegment[] = [];
      if (sVal > 0.05) nextSegs.push({ id: 'seg_trim_head', start: 0, end: sVal, kept: false });
      nextSegs.push({ id: 'seg_trim_main', start: sVal, end: eVal, kept: true });
      if (eVal < dur - 0.05) nextSegs.push({ id: 'seg_trim_tail', start: eVal, end: dur, kept: false });
      setSegments(nextSegs);
    } else {
      setSegments((prev) =>
        prev.map((seg) => (seg.end <= sVal || seg.start >= eVal ? { ...seg, kept: false } : seg))
      );
    }
    seekTo(edge === 'start' ? sVal : eVal);
  };

  const splitAtPlayhead = () => {
    const t = playheadSec;
    const idx = segments.findIndex((s) => t > s.start + 0.12 && t < s.end - 0.12);
    if (idx === -1) {
      onNotify('لطفاً مکان‌نمای پخش را در میانه یکی از بخش‌های ویدیو قرار دهید تا برش انجام شود.');
      return;
    }
    const target = segments[idx];
    const next = [...segments];
    next.splice(
      idx,
      1,
      { id: `seg_${Date.now()}_L`, start: target.start, end: t, kept: target.kept },
      { id: `seg_${Date.now()}_R`, start: t, end: target.end, kept: target.kept }
    );
    setSegments(next);
  };

  const toggleSegmentKept = (segId: string) => {
    const keptCount = segments.filter((s) => s.kept).length;
    const target = segments.find((s) => s.id === segId);
    if (!target) return;
    if (target.kept && keptCount <= 1) {
      onNotify('حداقل یک بخش از ویدیو باید برای خروجی نهایی باقی بماند.');
      return;
    }
    setSegments((prev) => prev.map((s) => (s.id === segId ? { ...s, kept: !s.kept } : s)));
  };

  const focusAndSeekCue = (cue: KaraokeCue) => {
    setSelectedCueId(cue.id);
    setActiveCueId(cue.id);
    const safeOffsetMs = Math.min(90, Math.max(20, Math.round((cue.endMs - cue.startMs) * 0.15)));
    seekTo((cue.startMs + safeOffsetMs) / 1000);
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingTimeline(true);
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekTo(ratio * Math.max(0.5, videoDurationSec));
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingTimeline) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekTo(ratio * Math.max(0.5, videoDurationSec));
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingTimeline) return;
    setIsDraggingTimeline(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const buildSrtStringFromCues = (cueList: KaraokeCue[]) => {
    const sorted = [...cueList]
      .filter((c) => sanitizeSubtitleText(c.text).length > 0)
      .sort((a, b) => a.startMs - b.startMs);
    return sorted
      .map((c, idx) => {
        const sSec = Math.max(0, c.startMs / 1000);
        const eSec = Math.max(sSec + 0.25, c.endMs / 1000);
        return `${idx + 1}\n${formatSecondsToSrtTimestamp(sSec)} --> ${formatSecondsToSrtTimestamp(eSec)}\n${sanitizeSubtitleText(c.text)}`;
      })
      .join('\n\n');
  };

  const pushTableToSrt = () => {
    const srtStr = buildSrtStringFromCues(cues);
    onSrtTextChange(srtStr);
    onNotify('تغییرات جدول زیرنویس در SRT ثبت شد.');
  };

  const shiftAllCuesMs = (deltaMs: number) => {
    if (!cues.length) return;
    const shifted = cues.map((c) => {
      const dur = Math.max(250, c.endMs - c.startMs);
      const s = Math.max(0, c.startMs + deltaMs);
      return { ...c, startMs: s, endMs: s + dur };
    });
    setCues(shifted);
    onSrtTextChange(buildSrtStringFromCues(shifted));
  };

  const handleAutoAlignCuesToAudio = async () => {
    if (!videoFile) {
      onNotify('ابتدا ویدیو را در همین پنل آپلود کنید.');
      return;
    }
    if (!cues.length) {
      onNotify('ابتدا زیرنویس را تولید یا وارد کنید.');
      return;
    }
    setIsAutoSyncing(true);
    try {
      const rawSrt = buildSrtStringFromCues(cues);
      const aligned = await realignSrtTextWithAudioFile(rawSrt, videoFile);
      if (aligned.srt) {
        onSrtTextChange(aligned.srt);
        onNotify(`✅ زمان‌بندی ${aligned.cueCount} خط زیرنویس روی موج صدای کلیپ تنظیم دقیق شد.`);
      }
    } catch (err: any) {
      onNotify(`خطا در همگام‌سازی خودکار با موج صدا: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsAutoSyncing(false);
    }
  };

  const handleSendToTtsStudio = () => {
    const activeEntries =
      cues.length > 0
        ? cues.map((c) => ({ startMs: c.startMs, text: c.text }))
        : parseSrtBlocks(srtText).map((b) => ({ startMs: Math.round(b.startSec * 1000), text: b.text }));
    const joinedText = [...activeEntries]
      .sort((a, b) => a.startMs - b.startMs)
      .map((c) => sanitizeSubtitleText(c.text))
      .filter(Boolean)
      .join(' ');
    if (!joinedText) {
      onNotify('ابتدا زیرنویس را تولید یا وارد کنید.');
      return;
    }
    if (onSendToTts) {
      onSendToTts(joinedText);
    }
  };

  const downloadSrt = () => {
    if (!cues.length) {
      onNotify('زیرنویسی برای دانلود وجود ندارد.');
      return;
    }
    const sorted = [...cues]
      .filter((c) => sanitizeSubtitleText(c.text).length > 0)
      .sort((a, b) => a.startMs - b.startMs);
    let prevEnd = 0;
    const formatted = sorted
      .map((c, i) => {
        const start = Math.max(prevEnd, c.startMs / 1000);
        const end = Math.max(start + 0.35, c.endMs / 1000);
        prevEnd = end;
        return `${i + 1}\r\n${formatSecondsToSrtTimestamp(start)} --> ${formatSecondsToSrtTimestamp(end)}\r\n${sanitizeSubtitleText(c.text)}`;
      })
      .join('\r\n\r\n');
    const baseName = videoMeta?.name ? videoMeta.name.replace(/\.[^/.]+$/, '') : `subtitle_${Date.now()}`;
    const blob = new Blob(['\uFEFF' + formatted + '\r\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadAss = () => {
    if (!cues.length) {
      onNotify('ابتدا زیرنویس را بارگذاری یا تولید کنید.');
      return;
    }
    const primaryAss = hexToAssBgrColor(highlightColor, '00');
    const secondaryAss = hexToAssBgrColor(baseTextColor, '00');
    const marginV = Math.round((bottomMarginPct / 100) * 1080);

    const header = `[Script Info]
Title: Karaoke Fluorescent Subtitles
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: KaraokeStyle,Vazirmatn,${Math.round(fontSize * 1.45)},${primaryAss},${secondaryAss},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,60,60,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

    const events = [...cues]
      .filter((c) => sanitizeSubtitleText(c.text).length > 0)
      .sort((a, b) => a.startMs - b.startMs)
      .map((cue) => {
        const sSec = cue.startMs / 1000;
        const eSec = Math.max(sSec + 0.3, cue.endMs / 1000);
        const totalCs = Math.max(10, Math.round((eSec - sSec) * 100));
        const words = sanitizeSubtitleText(cue.text).split(/\s+/).filter(Boolean);
        const weights = words.map((w) => Math.max(2, w.length + 1));
        const totalW = weights.reduce((a, b) => a + b, 0);
        const tagged = words
          .map((w, idx) => {
            const wordCs = Math.max(5, Math.round((weights[idx] / totalW) * totalCs));
            return `{\\kf${wordCs}}${w}`;
          })
          .join(' ');
        return `Dialogue: 0,${formatSecondsToAssTime(sSec)},${formatSecondsToAssTime(eSec)},KaraokeStyle,,0,0,0,,${tagged}`;
      });

    const fullAss = `${header}\n${events.join('\n')}\n`;
    const baseName = videoMeta?.name ? videoMeta.name.replace(/\.[^/.]+$/, '') : `karaoke_${Date.now()}`;
    const blob = new Blob(['\uFEFF' + fullAss], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_karaoke.ass`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const runServerFfmpegExport = async (exportTarget: 'standard_mp4' | 'transparent_overlay') => {
    if (isRendering) return;
    if (exportTarget === 'standard_mp4' && !videoFile) {
      onNotify('برای خروجی ویدیوی کامل MP4 ابتدا فایل ویدیویی را آپلود کنید.');
      return;
    }
    if (!cues.length) {
      onNotify('ابتدا زیرنویس‌های کلیپ را تولید یا اضافه کنید.');
      return;
    }

    const vid = videoPreviewRef.current;
    const maxCueEndSec = Math.max(...cues.map((c) => c.endMs / 1000), 1);
    const effectiveIntervals =
      videoFile && getKeptIntervals().length > 0
        ? getKeptIntervals()
        : [{ start: 0, end: Math.max(videoDurationSec || 0, maxCueEndSec) }];

    const totalKeptDuration = effectiveIntervals.reduce((acc, s) => acc + Math.max(0.05, s.end - s.start), 0);
    if (totalKeptDuration <= 0.1) {
      onNotify('مدت زمان خروجی معتبر نیست.');
      return;
    }

    stopPreview();
    setIsRendering(true);
    setDirectDownload((prev) => {
      if (prev?.url?.startsWith('blob:')) URL.revokeObjectURL(prev.url);
      return null;
    });
    setRenderPct(2);
    setRenderStatus(
      exportTarget === 'standard_mp4'
        ? '🎬 در حال تولید فریم‌های دقیق زیرنویس برای رندر MP4 استاندارد...'
        : '✨ در حال تولید لایه زیرنویس بدون بک‌گراند (آماده برای کامتازیا)...'
    );

    try {
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 250))]);
      }
      const [fallbackW, fallbackH] = standaloneSize.split('x').map(Number);
      const rawW = !isAudioOnly && (vid?.videoWidth || videoMeta?.width) ? (vid?.videoWidth || videoMeta?.width || fallbackW) : (fallbackW || 1920);
      const rawH = !isAudioOnly && (vid?.videoHeight || videoMeta?.height) ? (vid?.videoHeight || videoMeta?.height || fallbackH) : (fallbackH || 1080);
      const outW = Math.max(320, Math.floor(rawW / 2) * 2);
      const outH = Math.max(240, Math.floor(rawH / 2) * 2);

      // 1. Compute exact overlay state timeline across keptIntervals
      const sortedCues = [...cues]
        .filter((c) => sanitizeSubtitleText(c.text).length > 0)
        .sort((a, b) => a.startMs - b.startMs);

      interface TimelineSlice {
        key: string;
        durationSec: number;
        sampleMs: number;
        cueId: string | null;
        wordIdx: number | null;
      }

      const timelineSlices: TimelineSlice[] = [];
      let pendingCarryMs = 0;
      const pushSlice = (key: string, rawDurMs: number, sampleMs: number, cueId: string | null, wordIdx: number | null) => {
        const durMs = rawDurMs + pendingCarryMs;
        if (durMs <= 0) return;
        // Avoid losing sub-frame time (which causes audio/subtitle drift)
        if (durMs < 15) {
          const prev = timelineSlices[timelineSlices.length - 1];
          if (prev) {
            prev.durationSec += durMs / 1000;
            pendingCarryMs = 0;
          } else {
            pendingCarryMs = durMs;
          }
          return;
        }
        pendingCarryMs = 0;
        const prev = timelineSlices[timelineSlices.length - 1];
        if (prev && prev.key === key) {
          prev.durationSec += durMs / 1000;
        } else {
          timelineSlices.push({ key, durationSec: durMs / 1000, sampleMs, cueId, wordIdx });
        }
      };

      for (const seg of effectiveIntervals) {
        const segStartMs = Math.round(seg.start * 1000);
        const segEndMs = Math.round(seg.end * 1000);
        let cursorMs = segStartMs;

        const overlappingCues = sortedCues.filter((c) => c.endMs > segStartMs && c.startMs < segEndMs);
        for (const cue of overlappingCues) {
          const cStart = Math.max(segStartMs, cursorMs, cue.startMs);
          const cEnd = Math.min(segEndMs, cue.endMs);
          if (cEnd <= cStart) continue;

          if (cStart > cursorMs) {
            pushSlice('blank', cStart - cursorMs, Math.round((cursorMs + cStart) / 2), null, null);
            cursorMs = cStart;
          }

          if (highlightMode === 'static_clean') {
            pushSlice(`cue_${cue.id}_all`, cEnd - cStart, Math.round((cStart + cEnd) / 2), cue.id, 0);
            cursorMs = Math.max(cursorMs, cEnd);
          } else {
            const wordIntervals = getWordIntervalsForCue(cue);
            for (const wi of wordIntervals) {
              const wStart = Math.max(cStart, cursorMs, wi.startMs);
              const wEnd = Math.min(cEnd, wi.endMs);
              if (wEnd > wStart) {
                pushSlice(`cue_${cue.id}_w${wi.idx}`, wEnd - wStart, Math.round((wStart + wEnd) / 2), cue.id, wi.idx);
                cursorMs = wEnd;
              }
            }
            if (cursorMs < cEnd) {
              const lastWordIdx = Math.max(0, wordIntervals.length - 1);
              pushSlice(`cue_${cue.id}_w${lastWordIdx}`, cEnd - cursorMs, Math.round((cursorMs + cEnd) / 2), cue.id, lastWordIdx);
              cursorMs = cEnd;
            }
          }
        }

        if (segEndMs > cursorMs) {
          pushSlice('blank', segEndMs - cursorMs, Math.round((cursorMs + segEndMs) / 2), null, null);
          cursorMs = segEndMs;
        }
      }

      if (pendingCarryMs > 0 && timelineSlices.length > 0) {
        timelineSlices[timelineSlices.length - 1].durationSec += pendingCarryMs / 1000;
      }

      if (!timelineSlices.length) {
        timelineSlices.push({
          key: 'blank',
          durationSec: totalKeptDuration,
          sampleMs: 0,
          cueId: null,
          wordIdx: null,
        });
      }

      // 2. Render each unique overlay state once on offscreen RGBA canvas
      const offCanvas = document.createElement('canvas');
      offCanvas.width = outW;
      offCanvas.height = outH;
      const offCtx = offCanvas.getContext('2d', { alpha: true });
      if (!offCtx) throw new Error('خطا در ایجاد بوم رندر زیرنویس');

      const uniqueStates = new Map<string, TimelineSlice>();
      for (const s of timelineSlices) {
        if (!uniqueStates.has(s.key)) uniqueStates.set(s.key, s);
      }

      const renderedFrames: Array<{ key: string; base64Png: string }> = [];
      let idx = 0;
      const totalUnique = uniqueStates.size;
      for (const [key, slice] of uniqueStates.entries()) {
        idx++;
        if (slice.cueId === null) {
          offCtx.clearRect(0, 0, outW, outH);
        } else {
          drawKaraokeFrame(offCtx, outW, outH, slice.sampleMs, false, null, false, slice.wordIdx);
        }
        const base64Png = await canvasToPngBase64(offCanvas);
        renderedFrames.push({ key, base64Png });
        if (idx % 6 === 0 || idx === totalUnique) {
          setRenderPct(Math.min(28, 3 + Math.round((idx / totalUnique) * 25)));
        }
      }

      // 3. Determine server FFmpeg export mode
      const serverMode =
        exportTarget === 'standard_mp4'
          ? 'mp4_burn'
          : transparentFormat === 'webm_alpha'
            ? 'webm_alpha'
            : transparentFormat === 'mp4_chroma_green' || transparentFormat === 'mp4_chroma_blue'
              ? 'mp4_chroma'
              : 'mov_alpha';

      const chromaHex = transparentFormat === 'mp4_chroma_blue' ? '0000FF' : '00FF00';
      const origExt = videoFile?.name?.split('.').pop()?.toLowerCase() || 'mp4';

      const fetchKaraokeJson = async (url: string, init: RequestInit, fallbackErr: string): Promise<any> => {
        let lastErr: Error | null = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const resp = await fetch(url, {
              cache: 'no-store',
              credentials: 'same-origin',
              ...init,
            });
            if (resp.status === 502 || resp.status === 503 || resp.status === 504) {
              throw new GatewayHtmlError(`پاسخ موقت درگاه شبکه (کد ${resp.status})`);
            }
            const data = await parseApiJsonResponse(resp);
            if (!resp.ok) {
              throw new Error(data?.error || fallbackErr);
            }
            return data;
          } catch (err: any) {
            lastErr = err instanceof Error ? err : new Error(String(err || fallbackErr));
            if (err instanceof GatewayHtmlError && attempt < 3) {
              await warmUpApiGateway();
              await new Promise((r) => setTimeout(r, 700 * attempt));
              continue;
            }
            throw lastErr;
          }
        }
        throw lastErr || new Error(fallbackErr);
      };

      setRenderStatus('🚀 در حال آماده‌سازی موتور پردازش استاندارد FFmpeg...');
      const startData = await fetchKaraokeJson(
        '/api/karaoke/job/start',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            mode: serverMode,
            chromaHex,
            width: outW,
            height: outH,
            keptIntervals: effectiveIntervals,
            totalDurationSec: totalKeptDuration,
            hasVideoFile: exportTarget === 'standard_mp4',
            videoExt: origExt,
          }),
        },
        'خطا در ایجاد نشست پردازش ویدیو'
      );
      if (!startData?.jobId) {
        throw new Error(startData?.error || 'خطا در ایجاد نشست پردازش ویدیو');
      }
      const { jobId } = startData as { jobId: string };

      // 4. Upload original video in 4MB binary chunks if standard MP4 mode
      if (exportTarget === 'standard_mp4' && videoFile) {
        const CHUNK_SIZE = 4 * 1024 * 1024;
        const totalChunks = Math.max(1, Math.ceil(videoFile.size / CHUNK_SIZE));
        for (let c = 0; c < totalChunks; c++) {
          const blobSlice = videoFile.slice(c * CHUNK_SIZE, Math.min(videoFile.size, (c + 1) * CHUNK_SIZE));
          const buf = await blobSlice.arrayBuffer();
          setRenderStatus(`📤 در حال ارسال ویدیو به موتور تدوین (${c + 1}/${totalChunks})...`);
          await fetchKaraokeJson(
            `/api/karaoke/job/${jobId}/video-chunk`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/json' },
              body: buf,
            },
            'خطا در ارسال بخش ویدیو'
          );
          setRenderPct(28 + Math.round(((c + 1) / totalChunks) * 22));
        }
      }

      // 5. Upload overlay PNG frames in compact batches
      const BATCH_SIZE = 12;
      for (let i = 0; i < renderedFrames.length; i += BATCH_SIZE) {
        const batch = renderedFrames.slice(i, i + BATCH_SIZE);
        setRenderStatus(`🖼️ در حال ارسال لایه‌های زیرنویس (${Math.min(i + BATCH_SIZE, renderedFrames.length)}/${renderedFrames.length})...`);
        await fetchKaraokeJson(
          `/api/karaoke/job/${jobId}/overlay-batch`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ frames: batch }),
          },
          'خطا در ارسال فریم‌های زیرنویس'
        );
        const basePct = exportTarget === 'standard_mp4' ? 50 : 30;
        const spanPct = exportTarget === 'standard_mp4' ? 15 : 25;
        setRenderPct(basePct + Math.round((Math.min(i + BATCH_SIZE, renderedFrames.length) / renderedFrames.length) * spanPct));
      }

      // 6. Trigger background FFmpeg render and poll status
      const baseName = videoMeta?.name
        ? videoMeta.name.replace(/\.[^/.]+$/, '')
        : `karaoke_sub_${Date.now()}`;
      const renderJson = await fetchKaraokeJson(
        `/api/karaoke/job/${jobId}/render`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            baseName,
            timeline: timelineSlices.map((s) => ({
              key: s.key,
              durationSec: Number(s.durationSec.toFixed(4)),
            })),
          }),
        },
        'خطا در شروع رندر نهایی'
      );
      if (!renderJson?.ok) {
        throw new Error(renderJson?.error || 'خطا در شروع رندر نهایی');
      }

      setRenderStatus('⚙️ در حال ساخت فایل نهایی استاندارد (H.264 Main / Camtasia)...');
      let finalMeta: { fileName: string; mimeType: string; fileSize: number } | null = null;
      const pollStartedAt = Date.now();
      while (Date.now() - pollStartedAt < 5 * 60 * 1000) {
        await new Promise((r) => setTimeout(r, 450));
        const st = await fetchKaraokeJson(
          `/api/karaoke/job/${jobId}/status`,
          { method: 'GET', headers: { Accept: 'application/json' } },
          'خطا در دریافت وضعیت رندر'
        );
        if (st.status === 'error') {
          throw new Error(st.error || 'خطای رندر ویدیو');
        }
        const ffPct = Number(st.progress || 0);
        setRenderPct(Math.min(92, Math.max(65, Math.round(65 + ffPct * 0.27))));
        if (st.status === 'done') {
          finalMeta = {
            fileName: st.fileName || 'karaoke_output.mp4',
            mimeType: st.mimeType || 'video/mp4',
            fileSize: Number(st.fileSize || 0),
          };
          break;
        }
      }

      if (!finalMeta || !finalMeta.fileSize) {
        throw new Error('زمان پردازش ویدیو به پایان رسید یا فایل خروجی خالی بود.');
      }

      // 7. Download rendered file in binary chunks via fetch() and verify container magic bytes
      // so the browser NEVER saves an HTML proxy/fallback page renamed to .mp4 or .mov
      setRenderStatus('📥 در حال دریافت و راستی‌آزمایی فایل ویدیوی سالم...');
      const DL_CHUNK = 3 * 1024 * 1024;
      const binaryParts: BlobPart[] = [];
      let downloadedBytes = 0;

      while (downloadedBytes < finalMeta.fileSize) {
        const chunkLen = Math.min(DL_CHUNK, finalMeta.fileSize - downloadedBytes);
        let dlResp: Response | null = null;
        for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt++) {
          const resp = await fetch(
            `/api/karaoke/job/${jobId}/download?offset=${downloadedBytes}&length=${chunkLen}`,
            {
              method: 'GET',
              cache: 'no-store',
              credentials: 'same-origin',
              headers: { Accept: 'application/octet-stream' },
            }
          );
          const cType = (resp.headers.get('content-type') || '').toLowerCase();
          if ((resp.status === 502 || resp.status === 503 || resp.status === 504 || cType.includes('text/html')) && dlAttempt < 3) {
            await warmUpApiGateway();
            await new Promise((r) => setTimeout(r, 700 * dlAttempt));
            continue;
          }
          dlResp = resp;
          break;
        }
        if (!dlResp || !dlResp.ok) {
          throw new Error(`خطا در دریافت فایل خروجی از سرور (کد ${dlResp?.status || 'شبکه'})`);
        }
        const contentType = (dlResp.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('text/html')) {
          throw new Error('پاسخ HTML غیرمنتظره هنگام دریافت ویدیو دریافت شد — لطفاً صفحه را رفرش کنید و دوباره امتحان کنید.');
        }

        const buf = await dlResp.arrayBuffer();
        if (!buf.byteLength) {
          break;
        }

        if (downloadedBytes === 0) {
          const head = new Uint8Array(buf.slice(0, 12));
          if (head[0] === 0x3c /* '<' */ || head[0] === 0x7b /* '{' */) {
            throw new Error('فایل دریافتی ساختار استاندارد ویدیو ندارد (دریافت متن به‌جای باینری).');
          }
          const lowerName = finalMeta.fileName.toLowerCase();
          if (lowerName.endsWith('.mp4') || lowerName.endsWith('.mov')) {
            const boxType = String.fromCharCode(head[4] || 0, head[5] || 0, head[6] || 0, head[7] || 0);
            if (boxType !== 'ftyp') {
              throw new Error(`ساختار هدر ${lowerName.endsWith('.mov') ? 'MOV' : 'MP4'} نامعتبر است (${boxType}).`);
            }
          } else if (lowerName.endsWith('.webm')) {
            const isEbml = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
            if (!isEbml) {
              throw new Error('ساختار هدر فایل WebM نامعتبر است.');
            }
          }
        }

        binaryParts.push(buf);
        downloadedBytes += buf.byteLength;
        setRenderPct(92 + Math.min(8, Math.round((downloadedBytes / finalMeta.fileSize) * 8)));
      }

      if (downloadedBytes < finalMeta.fileSize) {
        throw new Error('دریافت فایل ویدیو ناقص ماند. لطفاً دوباره دکمه رندر را بزنید.');
      }

      const verifiedBlob = new Blob(binaryParts, { type: finalMeta.mimeType });
      const verifiedBlobUrl = URL.createObjectURL(verifiedBlob);

      setRenderPct(100);
      setRenderStatus(
        exportTarget === 'standard_mp4'
          ? `✅ فایل سالم و استاندارد MP4 آماده و دانلود شد: ${finalMeta.fileName}`
          : serverMode === 'mp4_chroma'
            ? `✅ فایل سالم زیرنویس آماده و دانلود شد (${finalMeta.fileName}) — در کامتازیا روی ترک بالایی بگذارید و Visual Properties → Remove a Color را روی رنگ پس‌زمینه بزنید.`
            : `✅ فایل شفاف Alpha آماده و دانلود شد (${finalMeta.fileName}) — بدون هیچ پس‌زمینه‌ای روی ترک بالایی ویدیو قرار می‌گیرد.`
      );
      setDirectDownload({ url: verifiedBlobUrl, fileName: finalMeta.fileName });

      const a = document.createElement('a');
      a.href = verifiedBlobUrl;
      a.download = finalMeta.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err: any) {
      setRenderStatus(`❌ خطا در رندر: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در رندر: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsRendering(false);
    }
  };

  const renderAndDownloadVideo = () => runServerFfmpegExport('standard_mp4');
  const renderAndDownloadTransparentOverlay = () => runServerFfmpegExport('transparent_overlay');

  if (!visible) return null;

  const keptIntervals = getKeptIntervals();
  const totalKeptSec = keptIntervals.reduce((sum, s) => sum + (s.end - s.start), 0);

  return (
    <div id="karaokeSubtitleStudioBox" className={`karaoke-studio-box ${embedded ? 'is-embedded' : ''}`}>
      <div className="card-header-flex" style={{ marginBottom: 0, paddingBottom: 4, borderBottom: '1px solid #1e293b' }}>
        <span style={{ fontSize: '0.84rem', fontWeight: 'bold', color: '#34d399' }}>
          ✨ استودیوی تدوین کلیپ، ویرایشگر زیرنویس و حک شبرنگ کلمه‌به‌کلمه
        </span>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-single-run"
            style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.71rem' }}
            onClick={() => {
              const blocks = parseSrtBlocks(srtText);
              if (!blocks.length) {
                onNotify('ابتدا دکمه «تولید زیرنویس SRT» را بزنید تا زیرنویس‌ها استخراج شوند.');
                return;
              }
              setCues(
                blocks.map((b, idx) => ({
                  id: `kcue_${Date.now()}_${idx}`,
                  startMs: Math.round(b.startSec * 1000),
                  endMs: Math.round(b.endSec * 1000),
                  text: sanitizeSubtitleText(b.text),
                }))
              );
            }}
          >
            🔄 بارگذاری از SRT
          </button>
          <button
            type="button"
            className="btn-single-run"
            style={{ borderColor: '#a78bfa', color: '#c4b5fd', fontSize: '0.71rem' }}
            onClick={pushTableToSrt}
          >
            ⬆️ ثبت در SRT
          </button>
          {onToggleSidebar && (
            <button
              type="button"
              className="btn-studio-secondary"
              style={{ fontSize: '0.71rem', padding: '3px 8px' }}
              onClick={onToggleSidebar}
              title="جمع کردن موقت ستون کناری برای فضای بیشتر تدوین"
            >
              {sidebarHidden ? '↩️ ستون کناری' : '⛶ تمام‌عرض'}
            </button>
          )}
          {!embedded && (
            <button
              type="button"
              className="btn-copy"
              style={{ background: '#ef4444', color: '#fff', fontSize: '0.71rem' }}
              onClick={() => {
                stopPreview();
                onClose();
              }}
            >
              ❌ بستن
            </button>
          )}
        </div>
      </div>

      <div className="karaoke-single-screen-workspace">
        <div className="karaoke-left-editor-col">
          {/* بخش ۱: تایم‌لاین برش */}
          <div className="karaoke-section-card">
            <div className="karaoke-section-title">
              <span>✂️ ۱. تایم‌لاین برش (Trim & Split)</span>
              <span style={{ fontSize: '0.68rem', color: '#34d399', fontFamily: 'monospace' }}>
                مدت اصلی: {formatSecToMmSsMs(videoDurationSec)} | خروجی نهایی: {formatSecToMmSsMs(totalKeptSec)}
              </span>
            </div>

            <div
              dir="ltr"
              className="karaoke-timeline-bar"
              style={{ touchAction: 'none', cursor: isDraggingTimeline ? 'grabbing' : 'ew-resize' }}
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={handleTimelinePointerMove}
              onPointerUp={handleTimelinePointerUp}
              onPointerCancel={handleTimelinePointerUp}
              title="برای جابه‌جایی مکان‌نمای پخش روی نوار کلیک کنید یا بکشید"
            >
              {segments.map((seg, idx) => {
                const widthPct = Math.max(2, ((seg.end - seg.start) / Math.max(0.5, videoDurationSec)) * 100);
                return (
                  <div
                    key={seg.id}
                    className={`karaoke-timeline-seg ${seg.kept ? 'kept' : 'cut'}`}
                    style={{ width: `${widthPct}%` }}
                  >
                    {seg.kept ? `بخش ${idx + 1}` : 'حذف'}
                  </div>
                );
              })}
              <div
                className="karaoke-playhead-marker"
                style={{ left: `${Math.max(0, Math.min(100, (playheadSec / Math.max(0.5, videoDurationSec)) * 100))}%` }}
              />
            </div>

            <div dir="ltr" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6, alignItems: 'end' }}>
              <label dir="rtl" style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: 2, fontWeight: 'bold' }}>
                <span>
                  ⏮️ شروع:{' '}
                  <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>
                    {formatSecToMmSsMs(keptIntervals[0]?.start ?? 0)}
                  </span>
                </span>
                <input
                  dir="ltr"
                  type="range"
                  min={0}
                  max={videoDurationSec}
                  step={0.05}
                  value={trimStartVal}
                  onChange={(e) => handleTrimRangeChange('start', parseFloat(e.target.value) || 0)}
                />
              </label>

              <label dir="rtl" style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: 2, fontWeight: 'bold' }}>
                <span>
                  🎚️ پخش:{' '}
                  <span style={{ color: '#facc15', fontFamily: 'monospace' }}>
                    {formatSecToMmSsMs(playheadSec)}
                  </span>
                </span>
                <input
                  dir="ltr"
                  type="range"
                  min={0}
                  max={videoDurationSec}
                  step={0.02}
                  value={playheadSec}
                  onChange={(e) => seekTo(parseFloat(e.target.value) || 0)}
                />
              </label>

              <label dir="rtl" style={{ fontSize: '0.68rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: 2, fontWeight: 'bold' }}>
                <span>
                  ⏭️ پایان:{' '}
                  <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>
                    {formatSecToMmSsMs(keptIntervals[keptIntervals.length - 1]?.end ?? videoDurationSec)}
                  </span>
                </span>
                <input
                  dir="ltr"
                  type="range"
                  min={0}
                  max={videoDurationSec}
                  step={0.05}
                  value={trimEndVal}
                  onChange={(e) => handleTrimRangeChange('end', parseFloat(e.target.value) || videoDurationSec)}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#f59e0b', color: '#fbbf24', fontSize: '0.7rem', padding: '2px 7px' }}
                onClick={splitAtPlayhead}
              >
                ✂️ برش (Split)
              </button>
              <button
                type="button"
                className="btn-copy"
                style={{ fontSize: '0.7rem', padding: '2px 7px' }}
                onClick={() => {
                  initTimeline(videoDurationSec);
                  seekTo(0);
                }}
              >
                🔄 بازنشانی برش
              </button>
              <span style={{ fontSize: '0.66rem', color: '#94a3b8' }}>
                با Split بخش اضافی را حذف کنید تا زیرنویس‌ها خودکار فشرده شوند.
              </span>
            </div>

            <div dir="ltr" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-start' }}>
              {segments.map((seg, idx) => (
                <div
                  key={seg.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: seg.kept ? '#064e3b' : '#450a0a',
                    border: `1px solid ${seg.kept ? '#10b981' : '#ef4444'}`,
                    borderRadius: 5,
                    padding: '3px 8px',
                    fontSize: '0.72rem',
                    color: '#f8fafc',
                  }}
                >
                  <span>
                    بخش {idx + 1}:{' '}
                    <b dir="ltr" style={{ fontFamily: 'monospace' }}>
                      {formatSecToMmSsMs(seg.start)} - {formatSecToMmSsMs(seg.end)}
                    </b>
                  </span>
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                    onClick={() => toggleSegmentKept(seg.id)}
                  >
                    {seg.kept ? '🗑️ حذف این بخش' : '♻️ بازگردانی بخش'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* بخش ۲: ویرایشگر تعاملی زیرنویس */}
          <div className="karaoke-section-card" style={{ flex: 1 }}>
            <div className="karaoke-editor-toolbar">
              <button
                type="button"
                className="btn-single-run"
                style={{ borderColor: '#38bdf8', color: '#38bdf8', fontWeight: 'bold' }}
                onClick={() => setEditorExpanded((p) => !p)}
              >
                {editorExpanded
                  ? '📝 ۲. ویرایشگر زیرنویس و زمان‌بندی (ms) ▴ (پنهان)'
                  : '📝 ۲. ویرایشگر زیرنویس و زمان‌بندی (ms) ▾ (نمایش)'}
              </button>
              {editorExpanded && (
                <div className="karaoke-editor-toolbar-actions">
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#10b981', color: '#34d399' }}
                    onClick={() => {
                      const last = cues[cues.length - 1];
                      const startMs = last ? last.endMs + 100 : Math.round(playheadSec * 1000);
                      setCues((prev) => [
                        ...prev,
                        {
                          id: `kcue_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                          startMs,
                          endMs: startMs + 2200,
                          text: 'متن زیرنویس جدید',
                        },
                      ]);
                    }}
                  >
                    ➕ خط
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isAutoSyncing || !videoFile || !cues.length}
                    style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontWeight: 'bold' }}
                    onClick={handleAutoAlignCuesToAudio}
                    title="تنظیم و قفل کردن زمان‌بندی خطوط زیرنویس روی نقاط شروع و پایان گفتار در موج صدای کلیپ"
                  >
                    {isAutoSyncing ? '⏳ در حال تنظیم...' : '🎯 همگام‌سازی با موج صدا'}
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => shiftAllCuesMs(-250)}
                    title="جلو کشیدن همه زیرنویس‌ها به اندازه ۲۵۰ میلی‌ثانیه"
                  >
                    ⏪ -250ms
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => shiftAllCuesMs(-100)}
                    title="جلو کشیدن همه زیرنویس‌ها به اندازه ۱۰۰ میلی‌ثانیه"
                  >
                    ⏪ -100ms
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => shiftAllCuesMs(100)}
                    title="عقب بردن همه زیرنویس‌ها به اندازه ۱۰۰ میلی‌ثانیه"
                  >
                    ⏩ +100ms
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => shiftAllCuesMs(250)}
                    title="عقب بردن همه زیرنویس‌ها به اندازه ۲۵۰ میلی‌ثانیه"
                  >
                    ⏩ +250ms
                  </button>
                </div>
              )}
            </div>

            {/* نوار همیشه-نمایان زیرنویس فعال یا انتخاب‌شده در حین پیش‌نمایش و ویرایش */}
            {(() => {
              const displayCueId = activeCueId || selectedCueId;
              const displayIdx = displayCueId ? cues.findIndex((c) => c.id === displayCueId) : -1;
              const displayCue = displayIdx >= 0 ? cues[displayIdx] : null;
              return (
                <div className="karaoke-selected-cue-banner">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: '0.69rem', color: '#94a3b8' }}>
                    <span>
                      👁️ زیرنویس {activeCueId ? 'در حال پخش روی پیش‌نمایش' : 'انتخاب‌شده'}:{' '}
                      {displayCue ? <b style={{ color: '#facc15' }}>خط {displayIdx + 1}</b> : 'در انتظار رسیدن به زمان زیرنویس'}
                    </span>
                    {displayCue && (
                      <span dir="ltr" style={{ fontFamily: 'monospace', color: '#38bdf8' }}>
                        {Math.round(displayCue.startMs)}ms → {Math.round(displayCue.endMs)}ms
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 'bold', color: displayCue ? '#fef08a' : '#64748b', lineHeight: 1.5 }}>
                    {displayCue ? displayCue.text : cues.length ? 'روی هر خط زیرنویس کلیک کنید یا پیش‌نمایش را پخش نمایید...' : 'زیرنویسی موجود نیست.'}
                  </div>
                </div>
              );
            })()}

            {editorExpanded && (
              <div className="karaoke-editor-table-wrap" ref={tableWrapRef}>
                <table className="karaoke-editor-table">
                  <thead>
                    <tr>
                      <th style={{ width: 26 }}>#</th>
                      <th style={{ width: 74 }}>شروع</th>
                      <th style={{ width: 74 }}>پایان</th>
                      <th>متن خط زیرنویس</th>
                      <th style={{ width: 66, textAlign: 'center' }}>عملیات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cues.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', color: '#94a3b8', padding: 10 }}>
                          هنوز زیرنویسی بارگذاری نشده است.
                        </td>
                      </tr>
                    ) : (
                      cues.map((cue, idx) => {
                        const isActiveRow = activeCueId === cue.id;
                        const isSelectedRow = selectedCueId === cue.id;
                        return (
                          <tr
                            key={cue.id}
                            ref={(el) => {
                              cueRowRefs.current[cue.id] = el;
                            }}
                            className={`${isActiveRow ? 'active-cue-row' : ''} ${isSelectedRow ? 'selected-cue-row' : ''}`.trim()}
                            onClick={() => focusAndSeekCue(cue)}
                          >
                            <td style={{ color: '#94a3b8', fontFamily: 'monospace' }}>{idx + 1}</td>
                            <td>
                              <input
                                type="number"
                                step={50}
                                min={0}
                                className="karaoke-ms-input"
                                value={Math.round(cue.startMs)}
                                onChange={(e) => {
                                  const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                  setCues((prev) =>
                                    prev.map((c) =>
                                      c.id === cue.id
                                        ? { ...c, startMs: val, endMs: c.endMs <= val ? val + 300 : c.endMs }
                                        : c
                                    )
                                  );
                                }}
                                onFocus={() => focusAndSeekCue(cue)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                step={50}
                                min={0}
                                className="karaoke-ms-input"
                                value={Math.round(cue.endMs)}
                                onChange={(e) => {
                                  const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                  setCues((prev) =>
                                    prev.map((c) =>
                                      c.id === cue.id
                                        ? { ...c, endMs: val <= c.startMs ? c.startMs + 300 : val }
                                        : c
                                    )
                                  );
                                }}
                                onFocus={() => focusAndSeekCue(cue)}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="karaoke-cue-text-input"
                                value={cue.text}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCues((prev) =>
                                    prev.map((c) => (c.id === cue.id ? { ...c, text: val } : c))
                                  );
                                }}
                                onFocus={() => focusAndSeekCue(cue)}
                              />
                            </td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ padding: '2px 6px' }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  focusAndSeekCue(cue);
                                }}
                              >
                                ▶️
                              </button>
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ padding: '2px 6px', background: '#ef4444', color: '#fff', marginRight: 3 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCues((prev) => prev.filter((c) => c.id !== cue.id));
                                }}
                              >
                                🗑️
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* ستون دوم: بوم نمایش کلیپ و کنترل‌های شبرنگ */}
        <div className="karaoke-preview-stage">
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', width: '100%' }}>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#38bdf8', color: '#38bdf8', fontWeight: 'bold', fontSize: '0.74rem', padding: '4px 9px' }}
              onClick={togglePreview}
            >
              {isPlayingPreview ? '⏸️ توقف پیش‌نمایش' : '▶️ پیش‌نمایش زنده'}
            </button>
            <button
              type="button"
              className="btn-download"
              disabled={isRendering || !videoFile}
              style={{ fontSize: '0.74rem', padding: '5px 10px' }}
              onClick={renderAndDownloadVideo}
              title="رندر ویدیوی کامل با صدا و زیرنویس استاندارد H.264 MP4 قابل اجرا در کامتازیا و همه برنامه‌ها"
            >
              🎬 رندر و دانلود MP4 استاندارد
            </button>
            <button
              type="button"
              className="btn-single-run"
              disabled={isRendering || !cues.length}
              style={{
                borderColor: '#facc15',
                background: 'rgba(250, 204, 21, 0.14)',
                color: '#fef08a',
                fontWeight: 'bold',
                fontSize: '0.74rem',
                padding: '5px 10px',
              }}
              onClick={renderAndDownloadTransparentOverlay}
              title="دانلود ویدیوی مجزای زیرنویس بدون هیچ بک‌گراندی (Alpha/پرده سبز) برای قرار دادن روی ویدیوهای دیگر در کامتازیا"
            >
              ✨ دانلود زیرنویس بدون بک‌گراند (کامتازیا)
            </button>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#f59e0b', color: '#fbbf24', fontWeight: 'bold', fontSize: '0.71rem', padding: '4px 8px' }}
              onClick={downloadAss}
            >
              📄 .ASS
            </button>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#a78bfa', color: '#c4b5fd', fontWeight: 'bold', fontSize: '0.71rem', padding: '4px 8px' }}
              onClick={downloadSrt}
            >
              📝 .SRT
            </button>
            {onSendToTts && (
              <button
                type="button"
                className="btn-single-run"
                disabled={!cues.length}
                style={{
                  borderColor: '#ec4899',
                  background: 'rgba(236, 72, 153, 0.14)',
                  color: '#f9a8d4',
                  fontWeight: 'bold',
                  fontSize: '0.72rem',
                  padding: '4px 9px',
                }}
                onClick={handleSendToTtsStudio}
                title="انتقال متن زیرنویس به استودیوی تبدیل متن به گفتار فارسی برای صداگذاری جدید با گوینده دلخواه"
              >
                🎙️ ارسال به استودیو گفتار فارسی
              </button>
            )}
            {directDownload && (
              <a
                href={directDownload.url}
                download={directDownload.fileName}
                style={{
                  background: '#2563eb',
                  color: '#fff',
                  padding: '4px 9px',
                  borderRadius: 6,
                  fontSize: '0.72rem',
                  fontWeight: 'bold',
                  textDecoration: 'none',
                }}
              >
                ⬇️ دانلود مجدد ({directDownload.fileName})
              </a>
            )}
          </div>

          {(isRendering || renderStatus) && (
            <div className="karaoke-progress-wrap">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>
                <span>{renderStatus}</span>
                <span>{renderPct}%</span>
              </div>
              <div className="karaoke-progress-bar-bg">
                <div className="karaoke-progress-bar-fill" style={{ width: `${renderPct}%` }} />
              </div>
            </div>
          )}

          <canvas id="karaokeVideoCanvas" ref={canvasRef} />

          <div className="karaoke-controls-grid" style={{ width: '100%' }}>
            <label>
              🎨 رنگ شبرنگ:
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <select
                  className="select-style"
                  style={{ flex: 1 }}
                  value={highlightColor}
                  onChange={(e) => setHighlightColor(e.target.value)}
                >
                  <option value="#facc15">زرد شبرنگ</option>
                  <option value="#39ff14">سبز فسفری</option>
                  <option value="#00f5d4">فیروزه‌ای نئونی</option>
                  <option value="#fb923c">نارنجی شبرنگ</option>
                  <option value="#f472b6">صورتی نئونی</option>
                  <option value="#ef4444">قرمز روشن</option>
                  <option value="#38bdf8">آبی نئونی</option>
                </select>
                <input
                  type="color"
                  value={highlightColor}
                  onChange={(e) => setHighlightColor(e.target.value)}
                  style={{ width: 24, height: 22, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                />
              </div>
            </label>

            <label>
              🖌️ افکت و حالت شبرنگ:
              <select
                className="select-style"
                value={highlightMode}
                onChange={(e) => setHighlightMode(e.target.value as HighlightEffectMode)}
              >
                <option value="pill_bg">شبرنگ کلمه‌به‌کلمه (کادر پشت کلمه)</option>
                <option value="glow_text">نئون درخشان کلمه فعال</option>
                <option value="both">ترکیبی (کادر شبرنگ + نئون)</option>
                <option value="underline_bar">خط‌کش رنگی زیر کلمه فعال</option>
                <option value="progressive_fill">کارائوکه پرشونده تدریجی</option>
                <option value="static_clean">زیرنویس یکدست خوانا (ثابت)</option>
              </select>
            </label>

            <label>
              ✨ رنگ کلمه فعال:
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <select
                  className="select-style"
                  style={{ flex: 1 }}
                  value={activeWordTextColor}
                  onChange={(e) => setActiveWordTextColor(e.target.value)}
                >
                  <option value="#090d16">مشکی عمیق</option>
                  <option value="#ffffff">سفید خالص</option>
                  <option value="#facc15">زرد طلایی</option>
                  <option value="#1e1b4b">سرمه‌ای تیره</option>
                </select>
                <input
                  type="color"
                  value={activeWordTextColor}
                  onChange={(e) => setActiveWordTextColor(e.target.value)}
                  style={{ width: 24, height: 22, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                />
              </div>
            </label>

            <label>
              📝 رنگ متن عادی:
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <select
                  className="select-style"
                  style={{ flex: 1 }}
                  value={baseTextColor}
                  onChange={(e) => setBaseTextColor(e.target.value)}
                >
                  <option value="#ffffff">سفید خالص</option>
                  <option value="#e2e8f0">سفید یخی</option>
                  <option value="#fef08a">زرد ملایم</option>
                  <option value="#0f172a">مشکی</option>
                </select>
                <input
                  type="color"
                  value={baseTextColor}
                  onChange={(e) => setBaseTextColor(e.target.value)}
                  style={{ width: 24, height: 22, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                />
              </div>
            </label>

            <label>
              <span>
                🔲 شعاع گوشه (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{pillRadius}</span>px)
              </span>
              <input type="range" min={0} max={28} value={pillRadius} onChange={(e) => setPillRadius(parseInt(e.target.value, 10))} />
            </label>

            <label>
              ⬛ پس‌زمینه کادر متن:
              <select
                className="select-style"
                value={bgBoxMode}
                onChange={(e) => setBgBoxMode(e.target.value as 'dark_pill' | 'solid_black' | 'outline_only')}
              >
                <option value="dark_pill">کادر مشکی نیمه‌شفاف</option>
                <option value="solid_black">کادر مشکی تیره</option>
                <option value="outline_only">بدون کادر (فقط متن و شبرنگ خالص)</option>
              </select>
            </label>

            <label>
              🔤 فونت زیرنویس:
              <select className="select-style" value={fontFamily} onChange={(e) => setFontFamily(e.target.value)}>
                <option value="'Vazirmatn', Tahoma, sans-serif">وزیرمتن</option>
                <option value="'B Titr', 'Titr', 'Vazirmatn', sans-serif">تیتر (B Titr)</option>
                <option value="'IRANYekan', 'Vazirmatn', Tahoma, sans-serif">ایران یکان</option>
                <option value="'Lalezar', cursive">لاله‌زار</option>
                <option value="Tahoma, sans-serif">تاهما</option>
              </select>
            </label>

            <label>
              <span>
                📏 اندازه قلم (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{fontSize}</span>px)
              </span>
              <input type="range" min={20} max={72} value={fontSize} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} />
            </label>

            <label>
              <span>
                📍 فاصله از پایین (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{bottomMarginPct}</span>%)
              </span>
              <input type="range" min={4} max={45} value={bottomMarginPct} onChange={(e) => setBottomMarginPct(parseInt(e.target.value, 10))} />
            </label>

            <label>
              ↔️ جهت متن:
              <select className="select-style" value={direction} onChange={(e) => setDirection(e.target.value as 'rtl' | 'ltr')}>
                <option value="rtl">راست‌به‌چین (فارسی)</option>
                <option value="ltr">چپ‌به‌راست (انگلیسی)</option>
              </select>
            </label>

            <label>
              👁️ پیش‌نمایش بوم:
              <select
                className="select-style"
                value={exportBgMode}
                onChange={(e) => setExportBgMode(e.target.value as 'video' | 'transparent')}
              >
                <option value="video">روی تصویر ویدیو</option>
                <option value="transparent">فقط زیرنویس (شطرنجیِ بدون بک‌گراند)</option>
              </select>
            </label>

            <label>
              🎞️ فرمت زیرنویس بدون بک‌گراند:
              <select
                className="select-style"
                value={transparentFormat}
                onChange={(e) => setTransparentFormat(e.target.value as TransparentOverlayFormat)}
              >
                <option value="mp4_chroma_green">MP4 پرده سبز (تضمین‌شده در کامتازیا ۸ تا ۲۰۲۴ + Remove a Color)</option>
                <option value="mp4_chroma_blue">MP4 پرده آبی (مناسب شبرنگ سبز و زرد در کامتازیا)</option>
                <option value="mov_alpha">MOV شفاف واقعی Alpha (کامتازیا ۲۰۱۹+ / پریمیر / مک)</option>
                <option value="webm_alpha">WebM شفاف واقعی (کپ‌کات و مرورگر)</option>
              </select>
            </label>

            {(!videoFile || isAudioOnly) && (
              <label>
                📐 ابعاد زیرنویس مجزا:
                <select
                  className="select-style"
                  value={standaloneSize}
                  onChange={(e) => setStandaloneSize(e.target.value as '1920x1080' | '1080x1920' | '1280x720')}
                >
                  <option value="1920x1080">1920×1080 (افقی Full HD)</option>
                  <option value="1080x1920">1080×1920 (عمودی ریلز/استوری)</option>
                  <option value="1280x720">1280×720 (HD استاندارد)</option>
                </select>
              </label>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
