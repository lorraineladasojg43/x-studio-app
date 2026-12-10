import React, { useEffect, useRef, useState } from 'react';
import { TokenUsagePayload } from '../types/appTypes';
import {
  callAiTts,
  decodeBase64AudioToBuffer,
  encodeMp3FromAudioBuffer,
  encodeWavFromAudioBuffer,
  formatSecToMmSsMs,
} from '../utils/apiClient';

interface PersianTtsStudioProps {
  newsInput: string;
  incomingText?: { id: number; text: string } | null;
  resetSignal?: number;
  embedded?: boolean;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload) => void;
  onNotify: (msg: string) => void;
}

interface TtsVoiceOption {
  id: string;
  label: string;
  badge: string;
  badgeColor: string;
  desc: string;
  gender: 'female' | 'male';
  pitch: number;
}

interface AudioTimelineSegment {
  id: string;
  start: number;
  end: number;
  kept: boolean;
}

const TTS_VOICES: TtsVoiceOption[] = [
  { id: 'Kore', label: '👩 سارا (Kore)', badge: 'خانم • خبری', badgeColor: '#c084fc', desc: 'رسا، شفاف و مناسب اخبار و گزارش‌های رسمی', gender: 'female', pitch: 1.0 },
  { id: 'Puck', label: '👨 آرش (Puck)', badge: 'آقا • پرانرژی', badgeColor: '#38bdf8', desc: 'پویا، جذاب و مناسب محتوای وایرال و شبکه‌های اجتماعی', gender: 'male', pitch: 0.98 },
  { id: 'Charon', label: '🧔 کیان (Charon)', badge: 'آقا • بم و مستند', badgeColor: '#34d399', desc: 'عمیق، حماسی و مناسب روایت‌های تحلیلی و مستند', gender: 'male', pitch: 0.92 },
  { id: 'Aoede', label: '👩‍💼 نگار (Aoede)', badge: 'خانم • گرم و روایی', badgeColor: '#f472b6', desc: 'صمیمی، دلنشین و مناسب داستان‌گویی و روایت انسانی', gender: 'female', pitch: 1.03 },
  { id: 'Fenrir', label: '🎙️ سپهر (Fenrir)', badge: 'آقا • قاطع', badgeColor: '#fbbf24', desc: 'محکم، صریح و مناسب تیترهای فوری و هشداردهنده', gender: 'male', pitch: 0.95 },
  { id: 'Leda', label: '🌸 ترانه (Leda)', badge: 'خانم • جوان و مدرن', badgeColor: '#fb923c', desc: 'سبک، امروزی و مناسب کلیپ‌های کوتاه اینستاگرام و ایکس', gender: 'female', pitch: 1.05 },
];

export const PersianTtsStudio: React.FC<PersianTtsStudioProps> = ({
  newsInput,
  incomingText = null,
  resetSignal = 0,
  embedded = false,
  onRecordUsage,
  onNotify,
}) => {
  const [selectedVoice, setSelectedVoice] = useState<TtsVoiceOption>(TTS_VOICES[0]);
  const [ttsText, setTtsText] = useState<string>('');
  const [styleInstruction, setStyleInstruction] = useState<string>('natural');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>('آماده تبدیل متن فارسی به گفتار');
  const [statusColor, setStatusColor] = useState<string>('#94a3b8');

  const [rawAudioBuffer, setRawAudioBuffer] = useState<AudioBuffer | null>(null);
  const [editedWavBlob, setEditedWavBlob] = useState<Blob | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string>('');
  const [outputDurationSec, setOutputDurationSec] = useState<number>(0);

  // Multi-segment timeline & scrubber state
  const [segments, setSegments] = useState<AudioTimelineSegment[]>([]);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState<boolean>(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState<boolean>(false);

  // Audio editor sliders
  const [speed, setSpeed] = useState<number>(1.0);
  const [pitchSemitones, setPitchSemitones] = useState<number>(0);
  const [gainPct, setGainPct] = useState<number>(100);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(10);
  const [effectPreset, setEffectPreset] = useState<string>('clean');
  const [exportFormat, setExportFormat] = useState<'mp3' | 'wav' | 'webm'>('mp3');

  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const renderedBufferRef = useRef<AudioBuffer | null>(null);
  const needsReRenderRef = useRef<boolean>(false);
  const pendingSeekSecRef = useRef<number | null>(null);
  const pendingAutoPlayRef = useRef<boolean>(false);
  const playheadSecRef = useRef<number>(0);
  playheadSecRef.current = playheadSec;

  useEffect(() => {
    if (incomingText && incomingText.text.trim()) {
      setTtsText(incomingText.text.trim());
    }
  }, [incomingText]);

  const getKeptIntervals = (
    segList: AudioTimelineSegment[] = segments,
    totalDur: number = rawAudioBuffer?.duration || 0
  ) => {
    if (!segList.length) {
      return totalDur > 0 ? [{ start: 0, end: totalDur }] : [];
    }
    const kept = segList
      .filter((s) => s.kept && s.end - s.start > 0.04)
      .map((s) => ({ start: s.start, end: s.end }))
      .sort((a, b) => a.start - b.start);
    if (!kept.length) return [];
    const merged = [{ ...kept[0] }];
    for (let i = 1; i < kept.length; i++) {
      const last = merged[merged.length - 1];
      if (kept[i].start <= last.end + 0.02) {
        last.end = Math.max(last.end, kept[i].end);
      } else {
        merged.push({ ...kept[i] });
      }
    }
    return merged;
  };

  const mapRawSecToEditedSec = (
    rawSec: number,
    keptIntervals: Array<{ start: number; end: number }>,
    effectiveRate: number
  ) => {
    let rawKeptBefore = 0;
    for (const seg of keptIntervals) {
      if (rawSec <= seg.start) break;
      if (rawSec >= seg.end) {
        rawKeptBefore += seg.end - seg.start;
      } else {
        rawKeptBefore += rawSec - seg.start;
        break;
      }
    }
    return Math.max(0, rawKeptBefore / Math.max(0.1, effectiveRate));
  };

  const mapEditedSecToRawSec = (
    editedSec: number,
    keptIntervals: Array<{ start: number; end: number }>,
    effectiveRate: number
  ) => {
    if (!keptIntervals.length) return 0;
    let remainingRaw = Math.max(0, editedSec * effectiveRate);
    for (const seg of keptIntervals) {
      const len = seg.end - seg.start;
      if (remainingRaw <= len) {
        return seg.start + remainingRaw;
      }
      remainingRaw -= len;
    }
    return keptIntervals[keptIntervals.length - 1].end;
  };

  const drawWaveform = (
    buf: AudioBuffer,
    segList: AudioTimelineSegment[],
    currentPlayheadSec: number
  ) => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const data = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / w));
    const amp = h / 2;
    const dur = Math.max(0.1, buf.duration);
    const activeSegs = segList.length ? segList : [{ id: 'default', start: 0, end: dur, kept: true }];

    // Background tint for cut vs kept regions
    activeSegs.forEach((seg) => {
      const sx = (seg.start / dur) * w;
      const ex = (seg.end / dur) * w;
      ctx.fillStyle = seg.kept ? 'rgba(139, 92, 246, 0.14)' : 'rgba(239, 68, 68, 0.16)';
      ctx.fillRect(sx, 0, Math.max(1, ex - sx), h);
    });

    // Waveform bars
    for (let i = 0; i < w; i++) {
      let min = 1.0;
      let max = -1.0;
      for (let j = 0; j < step; j++) {
        const datum = data[i * step + j] || 0;
        if (datum < min) min = datum;
        if (datum > max) max = datum;
      }
      const timeAtX = (i / w) * dur;
      const ownerSeg = activeSegs.find((s) => timeAtX >= s.start && timeAtX <= s.end);
      const isKept = ownerSeg ? ownerSeg.kept : true;
      ctx.fillStyle = isKept ? '#a855f7' : '#475569';
      const barTop = (1 + min) * amp;
      const barHeight = Math.max(2, (max - min) * amp);
      ctx.fillRect(i, barTop, 1.5, barHeight);
    }

    // Cut/split boundary lines
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    activeSegs.forEach((seg, idx) => {
      if (idx > 0) {
        const x = (seg.start / dur) * w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
    });
    ctx.restore();

    // Draggable Playhead Scrubber (نوار حرکت)
    const phX = Math.max(3, Math.min(w - 3, (currentPlayheadSec / dur) * w));
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(phX, 0);
    ctx.lineTo(phX, h);
    ctx.stroke();

    // Top handle triangle/cap
    ctx.fillStyle = '#facc15';
    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(phX - 7, 0);
    ctx.lineTo(phX + 7, 0);
    ctx.lineTo(phX, 11);
    ctx.closePath();
    ctx.fill();

    // Bottom handle dot
    ctx.beginPath();
    ctx.arc(phX, h - 5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const renderEditedAudio = async (
    buf: AudioBuffer,
    opts: {
      speed: number;
      pitch: number;
      gain: number;
      segList: AudioTimelineSegment[];
      effect: string;
    },
    autoPlay: boolean
  ) => {
    const keptIntervals = getKeptIntervals(opts.segList, buf.duration);
    if (!keptIntervals.length) return null;

    const totalSliceDuration = keptIntervals.reduce((acc, s) => acc + Math.max(0.05, s.end - s.start), 0);
    const pitchFactor = Math.pow(2, opts.pitch / 12);
    const effectiveRate = opts.speed * pitchFactor;
    const outputDuration = Math.max(0.15, totalSliceDuration / effectiveRate);
    const sampleRate = buf.sampleRate || 24000;
    const outFrames = Math.max(1, Math.ceil(outputDuration * sampleRate));

    const offlineCtx = new OfflineAudioContext(1, outFrames, sampleRate);
    const gainMul = opts.gain / 100;
    const gainNode = offlineCtx.createGain();
    gainNode.gain.setValueAtTime(gainMul, 0);

    if (opts.effect === 'fade_edges') {
      const fadeDur = Math.min(0.35, outputDuration * 0.25);
      gainNode.gain.setValueAtTime(0.01, 0);
      gainNode.gain.linearRampToValueAtTime(gainMul, fadeDur);
      gainNode.gain.setValueAtTime(gainMul, Math.max(fadeDur, outputDuration - fadeDur));
      gainNode.gain.linearRampToValueAtTime(0.01, outputDuration);
    }

    let filterInput: AudioNode = gainNode;
    if (opts.effect === 'radio_warm') {
      const lowShelf = offlineCtx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 220;
      lowShelf.gain.value = 6.5;
      lowShelf.connect(gainNode);
      filterInput = lowShelf;
    } else if (opts.effect === 'studio_crisp') {
      const highShelf = offlineCtx.createBiquadFilter();
      highShelf.type = 'highshelf';
      highShelf.frequency.value = 3200;
      highShelf.gain.value = 5.5;
      highShelf.connect(gainNode);
      filterInput = highShelf;
    }

    gainNode.connect(offlineCtx.destination);

    let outCursor = 0;
    keptIntervals.forEach((seg) => {
      const segDur = Math.max(0.04, seg.end - seg.start);
      const src = offlineCtx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = effectiveRate;
      src.connect(filterInput);
      src.start(outCursor, seg.start, segDur);
      outCursor += segDur / effectiveRate;
    });

    const renderedBuffer = await offlineCtx.startRendering();
    renderedBufferRef.current = renderedBuffer;
    needsReRenderRef.current = false;
    const wavBlob = encodeWavFromAudioBuffer(renderedBuffer);
    setEditedWavBlob(wavBlob);
    setOutputDurationSec(renderedBuffer.duration);

    const targetResumeEditedSec = Math.min(
      renderedBuffer.duration,
      mapRawSecToEditedSec(playheadSecRef.current, keptIntervals, effectiveRate)
    );

    pendingSeekSecRef.current =
      targetResumeEditedSec > 0 && targetResumeEditedSec < renderedBuffer.duration - 0.04
        ? targetResumeEditedSec
        : null;
    pendingAutoPlayRef.current = autoPlay;

    if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
    const nextUrl = URL.createObjectURL(wavBlob);
    setAudioObjectUrl(nextUrl);
    drawWaveform(buf, opts.segList, playheadSecRef.current);

    return { wavBlob, renderedBuffer };
  };

  const resetTtsPanelState = () => {
    const player = audioPlayerRef.current;
    if (player && !player.paused) player.pause();
    setIsPlayingPreview(false);
    setSelectedVoice(TTS_VOICES[0]);
    setTtsText('');
    setStyleInstruction('natural');
    setRawAudioBuffer(null);
    renderedBufferRef.current = null;
    needsReRenderRef.current = false;
    setEditedWavBlob(null);
    if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
    setAudioObjectUrl('');
    setOutputDurationSec(0);
    setSegments([]);
    setPlayheadSec(0);
    setSpeed(1.0);
    setPitchSemitones(0);
    setGainPct(100);
    setTrimStart(0);
    setTrimEnd(10);
    setEffectPreset('clean');
    setExportFormat('mp3');
    setStatusColor('#94a3b8');
    setStatusMsg('آماده تبدیل متن فارسی به گفتار');
  };

  // Full Reset handler from parent "ریست خروجی‌ها"
  useEffect(() => {
    if (resetSignal > 0) {
      resetTtsPanelState();
    }
  }, [resetSignal]);

  // Redraw waveform whenever playhead or segments change
  useEffect(() => {
    if (rawAudioBuffer) {
      drawWaveform(rawAudioBuffer, segments, playheadSec);
    }
  }, [playheadSec, segments, rawAudioBuffer]);

  // Re-render audio when sliders or segments change
  useEffect(() => {
    if (!rawAudioBuffer) return;
    needsReRenderRef.current = true;
    const timer = setTimeout(() => {
      renderEditedAudio(
        rawAudioBuffer,
        { speed, pitch: pitchSemitones, gain: gainPct, segList: segments, effect: effectPreset },
        false
      );
    }, 180);
    return () => clearTimeout(timer);
  }, [speed, pitchSemitones, gainPct, segments, effectPreset]);

  // Sync playhead scrubber smoothly during playback
  useEffect(() => {
    const player = audioPlayerRef.current;
    if (!player || !rawAudioBuffer) return;

    let rafId: number | null = null;
    const syncPlayhead = () => {
      if (!isDraggingPlayhead) {
        const kept = getKeptIntervals(segments, rawAudioBuffer.duration);
        const effRate = speed * Math.pow(2, pitchSemitones / 12);
        const mappedRaw = mapEditedSecToRawSec(player.currentTime, kept, effRate);
        setPlayheadSec(mappedRaw);
      }
      if (!player.paused && !player.ended) {
        rafId = requestAnimationFrame(syncPlayhead);
      }
    };

    const handlePlay = () => {
      setIsPlayingPreview(true);
      rafId = requestAnimationFrame(syncPlayhead);
    };
    const handlePauseOrEnded = () => {
      setIsPlayingPreview(false);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const handleTimeUpdate = () => {
      if (!isDraggingPlayhead && player.paused) {
        const kept = getKeptIntervals(segments, rawAudioBuffer.duration);
        const effRate = speed * Math.pow(2, pitchSemitones / 12);
        setPlayheadSec(mapEditedSecToRawSec(player.currentTime, kept, effRate));
      }
    };

    player.addEventListener('play', handlePlay);
    player.addEventListener('pause', handlePauseOrEnded);
    player.addEventListener('ended', handlePauseOrEnded);
    player.addEventListener('timeupdate', handleTimeUpdate);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      player.removeEventListener('play', handlePlay);
      player.removeEventListener('pause', handlePauseOrEnded);
      player.removeEventListener('ended', handlePauseOrEnded);
      player.removeEventListener('timeupdate', handleTimeUpdate);
    };
  }, [rawAudioBuffer, segments, speed, pitchSemitones, isDraggingPlayhead]);

  const initAudioTimeline = (dur: number) => {
    const safeDur = Math.max(0.2, dur);
    const initialSegs: AudioTimelineSegment[] = [
      { id: `aseg_${Date.now()}`, start: 0, end: safeDur, kept: true },
    ];
    setSegments(initialSegs);
    setTrimStart(0);
    setTrimEnd(safeDur);
    setPlayheadSec(0);
    return initialSegs;
  };

  const seekAudioByRawSec = (targetRawSec: number, autoPlayIfRequested = false) => {
    if (!rawAudioBuffer) return;
    const clamped = Math.max(0, Math.min(rawAudioBuffer.duration, targetRawSec));
    setPlayheadSec(clamped);
    drawWaveform(rawAudioBuffer, segments, clamped);

    const player = audioPlayerRef.current;
    if (player && player.duration) {
      const kept = getKeptIntervals(segments, rawAudioBuffer.duration);
      const effRate = speed * Math.pow(2, pitchSemitones / 12);
      const targetEdited = mapRawSecToEditedSec(clamped, kept, effRate);
      player.currentTime = Math.max(0, Math.min(player.duration, targetEdited));
      if (autoPlayIfRequested) {
        player.play().catch(() => {});
      }
    }
  };

  const computeRawSecFromPointer = (clientX: number, el: HTMLElement) => {
    if (!rawAudioBuffer) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * rawAudioBuffer.duration;
  };

  const handleWaveformPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!rawAudioBuffer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingPlayhead(true);
    const targetSec = computeRawSecFromPointer(e.clientX, e.currentTarget);
    seekAudioByRawSec(targetSec, false);
  };

  const handleWaveformPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingPlayhead || !rawAudioBuffer) return;
    const targetSec = computeRawSecFromPointer(e.clientX, e.currentTarget);
    seekAudioByRawSec(targetSec, false);
  };

  const handleWaveformPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingPlayhead) return;
    setIsDraggingPlayhead(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!rawAudioBuffer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingPlayhead(true);
    const targetSec = computeRawSecFromPointer(e.clientX, e.currentTarget);
    seekAudioByRawSec(targetSec, false);
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingPlayhead || !rawAudioBuffer) return;
    const targetSec = computeRawSecFromPointer(e.clientX, e.currentTarget);
    seekAudioByRawSec(targetSec, false);
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingPlayhead) return;
    setIsDraggingPlayhead(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleTrimRangeChange = (edge: 'start' | 'end', rawValue: number) => {
    if (!rawAudioBuffer) return;
    const dur = Math.max(0.2, rawAudioBuffer.duration);
    let sVal = edge === 'start' ? rawValue : trimStart;
    let eVal = edge === 'end' ? rawValue : trimEnd;
    if (edge === 'start' && sVal >= eVal - 0.1) sVal = Math.max(0, eVal - 0.1);
    if (edge === 'end' && eVal <= sVal + 0.1) eVal = Math.min(dur, sVal + 0.1);
    setTrimStart(sVal);
    setTrimEnd(eVal);

    const middleCuts = segments.filter((s) => !s.kept && s.start > 0.05 && s.end < dur - 0.05);
    if (middleCuts.length === 0) {
      const nextSegs: AudioTimelineSegment[] = [];
      if (sVal > 0.04) nextSegs.push({ id: 'aseg_head', start: 0, end: sVal, kept: false });
      nextSegs.push({ id: 'aseg_main', start: sVal, end: eVal, kept: true });
      if (eVal < dur - 0.04) nextSegs.push({ id: 'aseg_tail', start: eVal, end: dur, kept: false });
      setSegments(nextSegs);
    } else {
      setSegments((prev) =>
        prev.map((seg) => (seg.end <= sVal || seg.start >= eVal ? { ...seg, kept: false } : seg))
      );
    }
    seekAudioByRawSec(edge === 'start' ? sVal : eVal, false);
  };

  const splitAtPlayhead = () => {
    if (!rawAudioBuffer) return;
    const t = playheadSec;
    const idx = segments.findIndex((s) => t > s.start + 0.08 && t < s.end - 0.08);
    if (idx === -1) {
      onNotify('لطفاً نوار حرکت روی موج صوتی را در میانه یکی از بخش‌های صدا قرار دهید تا برش انجام شود.');
      return;
    }
    const target = segments[idx];
    const next = [...segments];
    next.splice(
      idx,
      1,
      { id: `aseg_${Date.now()}_L`, start: target.start, end: t, kept: target.kept },
      { id: `aseg_${Date.now()}_R`, start: t, end: target.end, kept: target.kept }
    );
    setSegments(next);
  };

  const toggleSegmentKept = (segId: string) => {
    const keptCount = segments.filter((s) => s.kept).length;
    const target = segments.find((s) => s.id === segId);
    if (!target) return;
    if (target.kept && keptCount <= 1) {
      onNotify('حداقل یک بخش از صدا باید برای خروجی نهایی باقی بماند.');
      return;
    }
    setSegments((prev) => prev.map((s) => (s.id === segId ? { ...s, kept: !s.kept } : s)));
  };

  const handleGenerate = async () => {
    const cleanText = ttsText.trim();
    if (!cleanText) {
      onNotify('لطفاً ابتدا متن فارسی مورد نظر را در کادر وارد کنید.');
      return;
    }

    setIsGenerating(true);
    setStatusColor('#38bdf8');
    setStatusMsg(`⏳ در حال تولید صدای فارسی با گوینده "${selectedVoice.id}"...`);

    try {
      const res = await callAiTts({
        text: cleanText,
        voiceName: selectedVoice.id,
        style: styleInstruction,
      });
      onRecordUsage(
        1,
        res.usage
          ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed || 'gemini-3.8-flash-lite-tts' }
          : 450
      );

      const audioBuffer = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
      const dur = Math.max(0.2, audioBuffer.duration);
      setRawAudioBuffer(audioBuffer);
      setSpeed(1.0);
      setPitchSemitones(0);
      setGainPct(100);
      setEffectPreset('clean');
      const initialSegs = initAudioTimeline(dur);

      await renderEditedAudio(
        audioBuffer,
        { speed: 1.0, pitch: 0, gain: 100, segList: initialSegs, effect: 'clean' },
        true
      );

      setStatusColor('#10b981');
      setStatusMsg(`✅ فایل صوتی فارسی با گوینده "${selectedVoice.id}" تولید شد و آماده برش چندبخشی و دانلود است.`);
    } catch (err: any) {
      setStatusColor('#ef4444');
      setStatusMsg(`❌ خطا در تولید گفتار: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در تبدیل متن به گفتار: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownload = async () => {
    if (!rawAudioBuffer) {
      onNotify('ابتدا صوت را تولید کنید.');
      return;
    }

    let wavBlob = editedWavBlob;
    let renderedBuf = renderedBufferRef.current;
    if (!wavBlob || !renderedBuf || needsReRenderRef.current) {
      const rendered = await renderEditedAudio(
        rawAudioBuffer,
        { speed, pitch: pitchSemitones, gain: gainPct, segList: segments, effect: effectPreset },
        false
      );
      if (!rendered) return;
      wavBlob = rendered.wavBlob;
      renderedBuf = rendered.renderedBuffer;
    }

    let finalBlob: Blob = wavBlob;
    if (exportFormat === 'mp3') {
      finalBlob = encodeMp3FromAudioBuffer(renderedBuf, 128);
    }

    const fileName = `persian_tts_${selectedVoice.id.toLowerCase()}_${Date.now()}.${exportFormat}`;
    const url = URL.createObjectURL(finalBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const keptIntervals = rawAudioBuffer ? getKeptIntervals(segments, rawAudioBuffer.duration) : [];

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card tts-studio-card'} id="persianTtsStudioCard">
      <div className="card-header-flex">
        {embedded ? (
          <span style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold' }}>
            🎭 ۱. انتخاب گوینده فارسی (صدای طبیعی هوش مصنوعی):
          </span>
        ) : (
          <h4 className="card-title" style={{ color: '#c084fc' }}>
            🎙️ استودیوی تبدیل متن به گفتار فارسی (گویندگی، برش چندبخشی و دانلود)
          </h4>
        )}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-single-run"
            style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
            onClick={() => {
              const trimmed = newsInput.trim();
              if (!trimmed) {
                onNotify('کادر ورودی خبر خالی است.');
                return;
              }
              const marker = '📝 متن پیاده‌شده از ویدیو:';
              const idx = trimmed.indexOf(marker);
              const pure = idx !== -1 ? trimmed.slice(idx + marker.length).trim() : trimmed;
              setTtsText(pure.replace(/\[بخش\s+\d+\s*•[^\]]+\]\s*/g, ' ').trim());
            }}
          >
            📥 دریافت از ورودی خبر
          </button>
          <button
            type="button"
            className="btn-copy"
            onClick={resetTtsPanelState}
          >
            🔄 ریست
          </button>
        </div>
      </div>

      {!embedded && (
        <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginBottom: 6, fontWeight: 'bold' }}>
          🎭 ۱. انتخاب گوینده فارسی (صدای طبیعی هوش مصنوعی):
        </div>
      )}

      <div className="tts-voice-grid">
        {TTS_VOICES.map((v) => (
          <div
            key={v.id}
            className={`tts-voice-card ${selectedVoice.id === v.id ? 'active' : ''}`}
            onClick={() => setSelectedVoice(v)}
          >
            <div className="tts-voice-name">
              <span>{v.label}</span>
              <span style={{ fontSize: '0.68rem', color: v.badgeColor }}>{v.badge}</span>
            </div>
            <div className="tts-voice-desc">{v.desc}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 'bold' }}>
          ✍️ ۲. متن فارسی جهت تبدیل به گفتار (قابل ویرایش):
        </span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <label style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
            🎭 لحن اجرا:{' '}
            <select
              className="select-mini"
              value={styleInstruction}
              onChange={(e) => setStyleInstruction(e.target.value)}
            >
              <option value="natural">طبیعی و روان</option>
              <option value="news">گوینده خبر رسمی و جدی</option>
              <option value="emotional">احساسی، گرم و همدلانه</option>
              <option value="epic">حماسی، قاطع و پرقدرت</option>
              <option value="calm">آرام، شمرده و پادکستی</option>
            </select>
          </label>
          <button
            type="button"
            className="btn-copy"
            style={{ fontSize: '0.72rem' }}
            onClick={() => {
              const el = textAreaRef.current;
              if (!el) return;
              const start = el.selectionStart || ttsText.length;
              const end = el.selectionEnd || ttsText.length;
              const next = ttsText.slice(0, start) + ' ... ' + ttsText.slice(end);
              setTtsText(next);
            }}
          >
            ⏸️ افزودن مکث کوتاه
          </button>
        </div>
      </div>

      <textarea
        ref={textAreaRef}
        style={{ height: 92, fontSize: '0.9rem', lineHeight: 1.65 }}
        placeholder="جملات فارسی خود را اینجا بنویسید تا با صدای گوینده انتخاب‌شده تولید شود..."
        value={ttsText}
        onChange={(e) => setTtsText(e.target.value)}
      />

      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="btn-run"
          disabled={isGenerating}
          style={{ background: 'linear-gradient(135deg, #7c3aed, #2563eb)', flex: 2 }}
          onClick={handleGenerate}
        >
          🎙️ تولید صوت فارسی با گوینده انتخابی
        </button>
        <span style={{ fontSize: '0.76rem', color: statusColor, flex: 3 }}>{statusMsg}</span>
      </div>

      {rawAudioBuffer && (
        <div className="tts-waveform-box">
          <div className="card-header-flex" style={{ marginBottom: 0, borderBottom: '1px solid #1e293b', paddingBottom: 6 }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 'bold', color: '#34d399' }}>
              🎚️ ۳. ویرایشگر صوت، نوار حرکت تعاملی و برش چندبخشی (Trim &amp; Split)
            </span>
            <span style={{ fontSize: '0.74rem', color: '#38bdf8', fontFamily: 'monospace' }}>
              مدت اصلی: {formatSecToMmSsMs(rawAudioBuffer.duration)} | خروجی نهایی: {formatSecToMmSsMs(outputDurationSec)} | نوار حرکت: {formatSecToMmSsMs(playheadSec)}
            </span>
          </div>

          <canvas
            id="ttsWaveformCanvas"
            ref={waveformCanvasRef}
            width={900}
            height={88}
            style={{ cursor: isDraggingPlayhead ? 'grabbing' : 'ew-resize', touchAction: 'none' }}
            title="نوار حرکت را با موس بکشید یا کلیک کنید تا محل پخش و برش جابه‌جا شود"
            onPointerDown={handleWaveformPointerDown}
            onPointerMove={handleWaveformPointerMove}
            onPointerUp={handleWaveformPointerUp}
            onPointerCancel={handleWaveformPointerUp}
          />

          {/* Interactive Multi-Segment Timeline Bar */}
          <div
            dir="ltr"
            className="karaoke-timeline-bar"
            style={{ touchAction: 'none', cursor: isDraggingPlayhead ? 'grabbing' : 'ew-resize' }}
            title="برای جابه‌جایی نوار حرکت کلیک کنید یا بکشید"
            onPointerDown={handleTimelinePointerDown}
            onPointerMove={handleTimelinePointerMove}
            onPointerUp={handleTimelinePointerUp}
            onPointerCancel={handleTimelinePointerUp}
          >
            {segments.map((seg, idx) => {
              const widthPct = Math.max(2, ((seg.end - seg.start) / Math.max(0.2, rawAudioBuffer.duration)) * 100);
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
              style={{
                left: `${Math.max(0, Math.min(100, (playheadSec / Math.max(0.2, rawAudioBuffer.duration)) * 100))}%`,
              }}
            />
          </div>

          {/* Split & Multi-cut Controls */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#f59e0b', color: '#fbbf24', fontSize: '0.74rem', padding: '3px 9px' }}
              onClick={splitAtPlayhead}
            >
              ✂️ برش در محل نوار حرکت (Split)
            </button>
            <button
              type="button"
              className="btn-copy"
              style={{ fontSize: '0.74rem', padding: '3px 9px' }}
              onClick={() => {
                initAudioTimeline(rawAudioBuffer.duration);
              }}
            >
              🔄 بازنشانی برش‌های صدا
            </button>
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.74rem', padding: '3px 9px' }}
              onClick={() => seekAudioByRawSec(playheadSec, true)}
            >
              ▶️ پخش از محل نوار حرکت
            </button>
            <span style={{ fontSize: '0.68rem', color: '#94a3b8' }}>
              نوار حرکت را روی تامبنیل موج صوتی بکشید، با Split تقسیم کنید و هر چند بخش اضافی را حذف نمایید.
            </span>
          </div>

          {/* Segment Pills (Delete/Restore any subset of audio segments) */}
          <div dir="ltr" style={{ display: 'flex', gap: 5, flexWrap: 'wrap', justifyContent: 'flex-start' }}>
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
                <span
                  style={{ cursor: 'pointer' }}
                  title="پرش نوار حرکت به ابتدای این بخش"
                  onClick={() => seekAudioByRawSec(seg.start, false)}
                >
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

          <audio
            ref={audioPlayerRef}
            src={audioObjectUrl}
            controls
            style={{ width: '100%', height: 36, borderRadius: 6 }}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (pendingSeekSecRef.current !== null) {
                el.currentTime = Math.min(el.duration || 0, pendingSeekSecRef.current);
                pendingSeekSecRef.current = null;
              }
              if (pendingAutoPlayRef.current) {
                pendingAutoPlayRef.current = false;
                el.play().catch(() => {});
              }
            }}
          />

          <div className="tts-controls-grid">
            <label>
              <span>
                ⏩ سرعت پخش (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{speed.toFixed(2)}x</span>)
              </span>
              <input type="range" min={0.65} max={1.5} step={0.05} value={speed} onChange={(e) => setSpeed(parseFloat(e.target.value))} />
            </label>

            <label>
              <span>
                🎵 تغییر گام / زیر و بمی صدا (
                <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>
                  {pitchSemitones > 0 ? `+${pitchSemitones}` : pitchSemitones}
                </span>{' '}
                نیم‌پرده)
              </span>
              <input type="range" min={-6} max={6} step={1} value={pitchSemitones} onChange={(e) => setPitchSemitones(parseInt(e.target.value, 10))} />
            </label>

            <label>
              <span>
                🔊 تقویت حجم صدا (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{gainPct}%</span>)
              </span>
              <input type="range" min={40} max={200} step={5} value={gainPct} onChange={(e) => setGainPct(parseInt(e.target.value, 10))} />
            </label>

            <label>
              <span>
                🎚️ نوار حرکت (<span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{playheadSec.toFixed(2)}s</span>)
              </span>
              <input
                dir="ltr"
                type="range"
                min={0}
                max={rawAudioBuffer.duration}
                step={0.02}
                value={playheadSec}
                onChange={(e) => seekAudioByRawSec(parseFloat(e.target.value) || 0, false)}
              />
            </label>

            <label>
              <span>
                ✂️ برش از ابتدا (<span style={{ color: '#facc15', fontFamily: 'monospace' }}>{(keptIntervals[0]?.start ?? trimStart).toFixed(2)}s</span>)
              </span>
              <input
                dir="ltr"
                type="range"
                min={0}
                max={rawAudioBuffer.duration}
                step={0.05}
                value={trimStart}
                onChange={(e) => handleTrimRangeChange('start', parseFloat(e.target.value) || 0)}
              />
            </label>

            <label>
              <span>
                ✂️ برش تا انتها (<span style={{ color: '#facc15', fontFamily: 'monospace' }}>{(keptIntervals[keptIntervals.length - 1]?.end ?? trimEnd).toFixed(2)}s</span>)
              </span>
              <input
                dir="ltr"
                type="range"
                min={0.1}
                max={rawAudioBuffer.duration}
                step={0.05}
                value={trimEnd}
                onChange={(e) => handleTrimRangeChange('end', parseFloat(e.target.value) || rawAudioBuffer.duration)}
              />
            </label>

            <label>
              <span>✨ افکت نهایی صدا:</span>
              <select className="select-style" value={effectPreset} onChange={(e) => setEffectPreset(e.target.value)}>
                <option value="clean">استاندارد (شفاف و بدون افکت)</option>
                <option value="radio_warm">گرمای رادیویی / پادکستی (Bass Boost)</option>
                <option value="studio_crisp">استودیویی شفاف (Voice Clarity)</option>
                <option value="fade_edges">محو نرم ابتدا و انتها (Fade In/Out)</option>
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-single-run"
                style={{
                  borderColor: isPlayingPreview ? '#ef4444' : '#38bdf8',
                  color: isPlayingPreview ? '#fca5a5' : '#38bdf8',
                  fontWeight: 'bold',
                }}
                onClick={() => {
                  const player = audioPlayerRef.current;
                  if (isPlayingPreview && player && !player.paused) {
                    player.pause();
                    setIsPlayingPreview(false);
                    return;
                  }
                  if (!needsReRenderRef.current && player && editedWavBlob) {
                    if (player.ended) {
                      player.currentTime = 0;
                    }
                    player.play().catch(() => {});
                    return;
                  }
                  renderEditedAudio(
                    rawAudioBuffer,
                    { speed, pitch: pitchSemitones, gain: gainPct, segList: segments, effect: effectPreset },
                    true
                  );
                }}
              >
                {isPlayingPreview ? '⏸️ توقف پخش پیش‌نمایش' : '▶️ اعمال ویرایش و پخش پیش‌نمایش'}
              </button>
              <button
                type="button"
                className="btn-copy"
                onClick={() => {
                  setSpeed(1.0);
                  setPitchSemitones(0);
                  setGainPct(100);
                  setEffectPreset('clean');
                  initAudioTimeline(rawAudioBuffer.duration);
                }}
              >
                🔄 بازنشانی تنظیمات صوت
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="select-style"
                style={{ fontSize: '0.78rem' }}
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'mp3' | 'wav' | 'webm')}
              >
                <option value="mp3">فرمت MP3 (پیش‌فرض • استاندارد و کم‌حجم)</option>
                <option value="wav">فرمت WAV (کیفیت استودیویی بدون افت)</option>
                <option value="webm">فرمت WebM / OGG (پخش تحت وب)</option>
              </select>
              <button type="button" className="btn-download" onClick={handleDownload}>
                📥 دانلود فایل صوتی نهایی
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
