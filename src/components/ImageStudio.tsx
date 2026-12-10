import React, { useEffect, useRef, useState } from 'react';
import { SlideGraphicDraft } from '../types/appTypes';

interface StickerItem {
  id: string;
  name: string;
  img: HTMLImageElement;
  xPct: number;
  yPct: number;
  scalePct: number;
  cropTop: number;
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
  borderWidth: number;
  borderColor: string;
}

interface ShapeItem {
  id: string;
  type: string;
  color: string;
  opacity: number;
  aboveStickers: boolean;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface ExtraTextItem {
  id: string;
  text: string;
  color: string;
  size: number;
  font: string;
  xPct: number;
  yPct: number;
}

interface CanvasSnapshot {
  isOverlayEnabled: boolean;
  mainText: string;
  subtitleText: string;
  textStyle: string;
  textColor: string;
  textFont: string;
  textPos: string;
  maxLines: number;
  fontSize: number;
  subtitleStyle: string;
  subtitleColor: string;
  subtitleFont: string;
  subtitleSize: number;
  gradientMode: string;
  gradientColor: string;
  gradientOpacity: number;
  mainTextOffset: { x: number; y: number };
  subtitleOffset: { x: number; y: number };
  shapes: ShapeItem[];
  selectedShapeId: string | null;
  extraTexts: ExtraTextItem[];
  selectedExtraTextId: string | null;
  stickers: StickerItem[];
  selectedStickerId: string | null;
}

interface BoxRect {
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ImageStudioProps {
  overlayText: string;
  onOverlayTextChange: (val: string) => void;
  sidebarHidden: boolean;
  onToggleSidebar: () => void;
  resetSignal: number;
  embedded?: boolean;
  panelOpen?: boolean;
  incomingSlideDraft?: SlideGraphicDraft | null;
  onExportCanvasToSlide?: (slideNumber: number, dataUrl: string) => void;
  onNotify: (msg: string) => void;
  onConfirm: (msg: string, onYes: () => void) => void;
}

const FONT_OPTIONS = [
  { value: "'IRANYekan', 'Vazirmatn', Tahoma, sans-serif", label: 'ایران یکان' },
  { value: "'Vazirmatn', Tahoma, sans-serif", label: 'وزیرمتن' },
  { value: "'Lalezar', cursive", label: 'لاله‌زار' },
  { value: "'B Titr', 'Titr', 'Vazirmatn', sans-serif", label: 'تیتر' },
  { value: "'Markazi Text', serif", label: 'مرکزی' },
  { value: "'Amiri', serif", label: 'امیری' },
  { value: "'Lateef', cursive", label: 'لطیف' },
  { value: 'Tahoma, sans-serif', label: 'تاهما' },
];

export const ImageStudio: React.FC<ImageStudioProps> = ({
  overlayText,
  onOverlayTextChange,
  sidebarHidden,
  onToggleSidebar,
  resetSignal,
  embedded = false,
  panelOpen = true,
  incomingSlideDraft = null,
  onExportCanvasToSlide,
  onNotify,
  onConfirm,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickerInputRef = useRef<HTMLInputElement | null>(null);

  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageStatusText, setImageStatusText] = useState<string>('تصویر جایگزین خود را انتخاب کنید:');
  const [isOverlayEnabled, setIsOverlayEnabled] = useState<boolean>(false);
  const [activeSlideNumber, setActiveSlideNumber] = useState<number | null>(null);

  // Main Headline controls
  const [textStyle, setTextStyle] = useState<string>('shadow');
  const [textColor, setTextColor] = useState<string>('#ffffff');
  const [textFont, setTextFont] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [textPos, setTextPos] = useState<string>('bottom');
  const [maxLines, setMaxLines] = useState<number>(1);
  const [fontSize, setFontSize] = useState<number>(45);
  const [mainTextOffset, setMainTextOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Subtitle controls
  const [subtitleText, setSubtitleText] = useState<string>('');
  const [subtitleStyle, setSubtitleStyle] = useState<string>('none');
  const [subtitleColor, setSubtitleColor] = useState<string>('#ffffff');
  const [subtitleFont, setSubtitleFont] = useState<string>("'Vazirmatn', Tahoma, sans-serif");
  const [subtitleSize, setSubtitleSize] = useState<number>(28);
  const [subtitleOffset, setSubtitleOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Extra Texts
  const [newExtraText, setNewExtraText] = useState<string>('');
  const [newExtraColor, setNewExtraColor] = useState<string>('#facc15');
  const [newExtraSize, setNewExtraSize] = useState<number>(32);
  const [newExtraFont, setNewExtraFont] = useState<string>("'IRANYekan', 'Vazirmatn', Tahoma, sans-serif");
  const [extraTexts, setExtraTexts] = useState<ExtraTextItem[]>([]);
  const [selectedExtraTextId, setSelectedExtraTextId] = useState<string | null>(null);

  // Shapes
  const [shapeType, setShapeType] = useState<string>('double_slant');
  const [shapeColor, setShapeColor] = useState<string>('#dc2626');
  const [shapeOpacity, setShapeOpacity] = useState<number>(95);
  const [shapes, setShapes] = useState<ShapeItem[]>([]);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);

  // Stickers
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);

  // Gradient
  const [gradientMode, setGradientMode] = useState<string>('none');
  const [gradientColor, setGradientColor] = useState<string>('#000000');
  const [gradientOpacity, setGradientOpacity] = useState<number>(75);
  const [customGradColors, setCustomGradColors] = useState<Array<{ value: string; label: string }>>([]);

  // Eyedropper & Auto Match
  const [eyedropperTarget, setEyedropperTarget] = useState<'main' | 'subtitle' | null>(null);
  const [autoMatched, setAutoMatched] = useState<boolean>(false);
  const preAutoMatchRef = useRef<CanvasSnapshot | null>(null);

  // History Undo/Redo
  const undoStackRef = useRef<CanvasSnapshot[]>([]);
  const redoStackRef = useRef<CanvasSnapshot[]>([]);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);

  // Drag state
  const dragTargetRef = useRef<{ type: 'mainText' | 'subtitle' | 'extraText' | 'shape' | 'sticker'; id?: string } | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hitBoxesRef = useRef<{
    mainText: BoxRect | null;
    subtitle: BoxRect | null;
    stickers: BoxRect[];
    shapes: BoxRect[];
    extraTexts: BoxRect[];
  }>({ mainText: null, subtitle: null, stickers: [], shapes: [], extraTexts: [] });

  const makeSnapshot = (): CanvasSnapshot => ({
    isOverlayEnabled,
    mainText: overlayText,
    subtitleText,
    textStyle,
    textColor,
    textFont,
    textPos,
    maxLines,
    fontSize,
    subtitleStyle,
    subtitleColor,
    subtitleFont,
    subtitleSize,
    gradientMode,
    gradientColor,
    gradientOpacity,
    mainTextOffset: { ...mainTextOffset },
    subtitleOffset: { ...subtitleOffset },
    shapes: JSON.parse(JSON.stringify(shapes)),
    selectedShapeId,
    extraTexts: JSON.parse(JSON.stringify(extraTexts)),
    selectedExtraTextId,
    stickers: stickers.map((s) => ({ ...s })),
    selectedStickerId,
  });

  const syncHistoryFlags = () => {
    setCanUndo(undoStackRef.current.length > 1);
    setCanRedo(redoStackRef.current.length > 0);
  };

  const pushHistory = (customSnap?: CanvasSnapshot) => {
    const snap = customSnap || makeSnapshot();
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > 35) undoStackRef.current.shift();
    redoStackRef.current = [];
    syncHistoryFlags();
  };

  const applySnapshot = (snap: CanvasSnapshot) => {
    setIsOverlayEnabled(snap.isOverlayEnabled);
    onOverlayTextChange(snap.mainText);
    setSubtitleText(snap.subtitleText);
    setTextStyle(snap.textStyle);
    setTextColor(snap.textColor);
    setTextFont(snap.textFont);
    setTextPos(snap.textPos);
    setMaxLines(snap.maxLines);
    setFontSize(snap.fontSize);
    setSubtitleStyle(snap.subtitleStyle);
    setSubtitleColor(snap.subtitleColor);
    setSubtitleFont(snap.subtitleFont);
    setSubtitleSize(snap.subtitleSize);
    setGradientMode(snap.gradientMode);
    setGradientColor(snap.gradientColor);
    setGradientOpacity(snap.gradientOpacity);
    setMainTextOffset({ ...snap.mainTextOffset });
    setSubtitleOffset({ ...snap.subtitleOffset });
    setShapes(JSON.parse(JSON.stringify(snap.shapes)));
    setSelectedShapeId(snap.selectedShapeId);
    setExtraTexts(JSON.parse(JSON.stringify(snap.extraTexts)));
    setSelectedExtraTextId(snap.selectedExtraTextId);
    setStickers(snap.stickers.map((s) => ({ ...s })));
    setSelectedStickerId(snap.selectedStickerId);
    syncHistoryFlags();
  };

  const handleUndo = () => {
    if (undoStackRef.current.length <= 1) return;
    const cur = undoStackRef.current.pop();
    if (cur) redoStackRef.current.push(cur);
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (prev) applySnapshot(prev);
  };

  const handleRedo = () => {
    if (redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop();
    if (next) {
      undoStackRef.current.push(next);
      applySnapshot(next);
    }
  };

  const performFullStudioReset = () => {
    setLoadedImage(null);
    setIsOverlayEnabled(false);
    setTextStyle('shadow');
    setTextColor('#ffffff');
    setTextFont("'Vazirmatn', Tahoma, sans-serif");
    setTextPos('bottom');
    setMaxLines(1);
    setFontSize(45);
    setSubtitleStyle('none');
    setSubtitleColor('#ffffff');
    setSubtitleFont("'Vazirmatn', Tahoma, sans-serif");
    setSubtitleSize(28);
    setNewExtraText('');
    setNewExtraColor('#facc15');
    setNewExtraSize(32);
    setNewExtraFont("'IRANYekan', 'Vazirmatn', Tahoma, sans-serif");
    setShapeType('double_slant');
    setShapeColor('#dc2626');
    setShapeOpacity(95);
    setStickers([]);
    setSelectedStickerId(null);
    setShapes([]);
    setSelectedShapeId(null);
    setExtraTexts([]);
    setSelectedExtraTextId(null);
    setMainTextOffset({ x: 0, y: 0 });
    setSubtitleOffset({ x: 0, y: 0 });
    setSubtitleText('');
    setGradientMode('none');
    setGradientColor('#000000');
    setGradientOpacity(75);
    setCustomGradColors([]);
    setEyedropperTarget(null);
    setAutoMatched(false);
    setActiveSlideNumber(null);
    preAutoMatchRef.current = null;
    undoStackRef.current = [];
    redoStackRef.current = [];
    syncHistoryFlags();
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (stickerInputRef.current) stickerInputRef.current.value = '';
    setImageStatusText('تصویر جایگزین خود را انتخاب کنید:');
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  useEffect(() => {
    if (resetSignal > 0) {
      performFullStudioReset();
    }
  }, [resetSignal]);

  const loadSlideGraphicBackdrop = (
    bgStart: string,
    bgEnd: string,
    accent: string,
    slideNum: number | null,
    titleText?: string,
    subText?: string,
    visualIdea?: string
  ) => {
    const w = 1600;
    const h = 900;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, bgStart);
    grad.addColorStop(1, bgEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle editorial grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Accent radial glow
    const rad = ctx.createRadialGradient(w * 0.2, h * 0.25, 30, w * 0.2, h * 0.25, 520);
    rad.addColorStop(0, `${accent}33`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // Top accent bar & corner frame
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, 12);
    ctx.strokeStyle = `${accent}66`;
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, w - 72, h - 72);

    if (slideNum !== null) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(w - 190, 62, 126, 48, 12);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = "900 22px 'Vazirmatn', Tahoma, sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`اسلاید ${slideNum}`, w - 127, 87);
    }

    const img = new Image();
    img.onload = () => {
      setLoadedImage(img);
      if (titleText !== undefined) onOverlayTextChange(titleText);
      if (subText !== undefined) setSubtitleText(subText);
      setIsOverlayEnabled(Boolean(titleText || subText));
      setTextPos('center');
      setMaxLines(2);
      setFontSize(52);
      setTextStyle('shadow');
      setTextColor('#ffffff');
      setSubtitleSize(28);
      setSubtitleStyle('shadow');
      setSubtitleColor('#e2e8f0');
      setMainTextOffset({ x: 0, y: -35 });
      setSubtitleOffset({ x: 0, y: 15 });
      setActiveSlideNumber(slideNum);
      setImageStatusText(
        slideNum !== null
          ? `📊 بوم ۱۶:۹ اسلاید ${slideNum} آماده شد${visualIdea ? ` — ایده تصویر: ${visualIdea}` : ''} (می‌توانید عکس دلخواه روی آن بارگیری یا همین طرح را مستقیماً به اسلاید برگردانید).`
          : '✅ بوم گرافیکی ۱۶:۹ ساخته شد — می‌توانید تیتر، عکس اضافه یا لایه‌ها را روی آن تنظیم کنید.'
      );
      requestAnimationFrame(() => {
        syncCanvasDisplayAspect(w, h);
        redrawCanvas();
      });
    };
    img.src = off.toDataURL('image/png');
  };

  useEffect(() => {
    if (!incomingSlideDraft) return;
    loadSlideGraphicBackdrop(
      incomingSlideDraft.bgStartColor || '#0b132b',
      incomingSlideDraft.bgEndColor || '#1c2541',
      incomingSlideDraft.accentColor || '#facc15',
      incomingSlideDraft.slideNumber,
      incomingSlideDraft.title,
      incomingSlideDraft.subtitle,
      incomingSlideDraft.visualIdeaFa
    );
  }, [incomingSlideDraft]);

  const syncCanvasDisplayAspect = (imgW: number, imgH: number) => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const w = Math.max(1, imgW || 1200);
    const h = Math.max(1, imgH || 675);
    canvas.width = w;
    canvas.height = h;
    const maxStageW = Math.max(260, stage.clientWidth || 720);
    const maxStageH = Math.max(320, Math.round(window.innerHeight * 0.72));
    const scale = Math.min(maxStageW / w, maxStageH / h);
    canvas.style.width = `${Math.round(w * scale)}px`;
    canvas.style.height = `${Math.round(h * scale)}px`;
  };

  useEffect(() => {
    const handleResize = () => {
      if (loadedImage) {
        syncCanvasDisplayAspect(
          loadedImage.naturalWidth || loadedImage.width || 1200,
          loadedImage.naturalHeight || loadedImage.height || 675
        );
        redrawCanvas();
      }
    };
    if (panelOpen && loadedImage) {
      requestAnimationFrame(handleResize);
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [loadedImage, sidebarHidden, panelOpen]);

  const wrapTextToLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, linesLimit: number) => {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let currentLine = words[0] || '';
    for (let i = 1; i < words.length; i++) {
      const word = words[i];
      const width = ctx.measureText(currentLine + ' ' + word).width;
      if (width < maxWidth) currentLine += ' ' + word;
      else {
        lines.push(currentLine);
        currentLine = word;
      }
    }
    if (currentLine) lines.push(currentLine);
    if (lines.length > linesLimit) {
      const trimmed = lines.slice(0, linesLimit);
      trimmed[linesLimit - 1] = trimmed[linesLimit - 1].replace(/\s+\S*$/, '') + '...';
      return trimmed;
    }
    return lines;
  };

  const redrawCanvas = (hideSelectionOutline = false) => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedImage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    hitBoxesRef.current = { mainText: null, subtitle: null, stickers: [], shapes: [], extraTexts: [] };

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(loadedImage, 0, 0, w, h);

    // 1. Gradient
    if (gradientMode !== 'none') {
      const hex = gradientColor || '#000000';
      const opacityVal = gradientOpacity / 100;
      const r = parseInt(hex.slice(1, 3), 16) || 0;
      const g = parseInt(hex.slice(3, 5), 16) || 0;
      const b = parseInt(hex.slice(5, 7), 16) || 0;
      const solid = `rgba(${r}, ${g}, ${b}, ${opacityVal})`;
      const mid = `rgba(${r}, ${g}, ${b}, ${opacityVal * 0.45})`;
      const clear = `rgba(${r}, ${g}, ${b}, 0)`;

      ctx.save();
      let grad: CanvasGradient | null = null;
      if (gradientMode === 'bottom_up') {
        grad = ctx.createLinearGradient(0, h, 0, h * 0.25);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'top_down') {
        grad = ctx.createLinearGradient(0, 0, 0, h * 0.75);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'left_right') {
        grad = ctx.createLinearGradient(0, 0, w * 0.75, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'right_left') {
        grad = ctx.createLinearGradient(w, 0, w * 0.25, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'radial_vignette') {
        const radius = Math.max(w, h) * 0.72;
        grad = ctx.createRadialGradient(w / 2, h / 2, radius * 0.35, w / 2, h / 2, radius);
        grad.addColorStop(0, clear);
        grad.addColorStop(0.65, mid);
        grad.addColorStop(1, solid);
      } else if (gradientMode === 'center_glow') {
        const radius = Math.max(w, h) * 0.65;
        grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, radius);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.55, mid);
        grad.addColorStop(1, clear);
      } else if (gradientMode === 'diagonal') {
        grad = ctx.createLinearGradient(0, h, w, 0);
        grad.addColorStop(0, solid);
        grad.addColorStop(0.5, mid);
        grad.addColorStop(1, clear);
      }
      if (grad) {
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    const drawShape = (sh: ShapeItem) => {
      const cx = sh.xPct * w;
      const cy = sh.yPct * h;
      const sw = Math.max(20, (sh.wPct || 0.5) * w);
      const shH = Math.max(8, (sh.hPct || 0.14) * h);
      const x = cx - sw / 2;
      const y = cy - shH / 2;
      const slant = Math.min(sw * 0.22, shH * 0.65);

      ctx.save();
      ctx.globalAlpha = sh.opacity ?? 0.95;
      ctx.fillStyle = sh.color || '#dc2626';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;

      ctx.beginPath();
      if (sh.type === 'double_slant') {
        ctx.moveTo(x + slant, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw - slant, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'slant_right') {
        ctx.moveTo(x, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw - slant, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'slant_left') {
        ctx.moveTo(x + slant, y);
        ctx.lineTo(x + sw, y);
        ctx.lineTo(x + sw, y + shH);
        ctx.lineTo(x, y + shH);
        ctx.closePath();
      } else if (sh.type === 'rounded') {
        ctx.roundRect(x, y, sw, shH, Math.min(22, shH * 0.25, sw * 0.15));
      } else if (sh.type === 'capsule') {
        ctx.roundRect(x, y, sw, shH, shH / 2);
      } else if (sh.type === 'circle') {
        ctx.ellipse(cx, cy, sw / 2, shH / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(x, y, sw, shH);
      }
      ctx.fill();

      if (!hideSelectionOutline && sh.id === selectedShapeId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
      }
      ctx.restore();
      hitBoxesRef.current.shapes.push({ id: sh.id, x, y, w: sw, h: shH });
    };

    // 2. Shapes below stickers
    shapes.filter((s) => !s.aboveStickers).forEach(drawShape);

    // 3. Stickers
    stickers.forEach((stk) => {
      const rawW = stk.img.naturalWidth || stk.img.width || 200;
      const rawH = stk.img.naturalHeight || stk.img.height || 200;
      const cTop = Math.min(0.45, Math.max(0, stk.cropTop / 100));
      const cBottom = Math.min(0.45, Math.max(0, stk.cropBottom / 100));
      const cLeft = Math.min(0.45, Math.max(0, stk.cropLeft / 100));
      const cRight = Math.min(0.45, Math.max(0, stk.cropRight / 100));

      const sx = rawW * cLeft;
      const sy = rawH * cTop;
      const sWidth = Math.max(10, rawW * (1 - cLeft - cRight));
      const sHeight = Math.max(10, rawH * (1 - cTop - cBottom));
      const targetW = w * stk.scalePct;
      const targetH = targetW * (sHeight / Math.max(1, sWidth));
      const drawX = stk.xPct * w - targetW / 2;
      const drawY = stk.yPct * h - targetH / 2;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(stk.img, sx, sy, sWidth, sHeight, drawX, drawY, targetW, targetH);

      if (stk.borderWidth > 0) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = stk.borderColor || '#facc15';
        ctx.lineWidth = stk.borderWidth;
        ctx.strokeRect(drawX, drawY, targetW, targetH);
      }

      if (!hideSelectionOutline && stk.id === selectedStickerId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(drawX - 4, drawY - 4, targetW + 8, targetH + 8);
      }
      ctx.restore();
      hitBoxesRef.current.stickers.push({ id: stk.id, x: drawX, y: drawY, w: targetW, h: targetH });
    });

    // 3.5 Shapes above stickers
    shapes.filter((s) => s.aboveStickers).forEach(drawShape);

    // 4. Extra Texts
    extraTexts.forEach((txtObj) => {
      if (!txtObj.text) return;
      const fSize = Math.round((txtObj.size || 32) * (w / 800));
      ctx.save();
      ctx.font = `900 ${fSize}px ${txtObj.font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      const tx = txtObj.xPct * w;
      const ty = txtObj.yPct * h;
      const tWidth = ctx.measureText(txtObj.text).width;

      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = txtObj.color || '#facc15';
      ctx.fillText(txtObj.text, tx, ty);

      if (!hideSelectionOutline && txtObj.id === selectedExtraTextId) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(tx - tWidth / 2 - 8, ty - fSize * 0.65, tWidth + 16, fSize * 1.3);
      }
      ctx.restore();
      hitBoxesRef.current.extraTexts.push({
        id: txtObj.id,
        x: tx - tWidth / 2 - 8,
        y: ty - fSize * 0.65,
        w: tWidth + 16,
        h: fSize * 1.3,
      });
    });

    // 5. Main Headline & Subtitle (always top layer)
    if (!isOverlayEnabled) return;
    const cleanMain = overlayText.trim();
    const cleanSub = subtitleText.trim();
    if (!cleanMain && !cleanSub) return;

    const scaleFactor = w / 800;
    const finalFontSize = Math.round(fontSize * scaleFactor);
    const lineHeight = finalFontSize * 1.35;
    const finalSubSize = Math.round(subtitleSize * scaleFactor);
    const subLineHeight = finalSubSize * 1.3;

    ctx.font = `900 ${finalFontSize}px ${textFont}`;
    const maxTextWidth = w * 0.88;
    const mainLines = cleanMain ? wrapTextToLines(ctx, cleanMain, maxTextWidth, maxLines) : [];

    ctx.font = `700 ${finalSubSize}px ${subtitleFont}`;
    const subLines = cleanSub ? wrapTextToLines(ctx, cleanSub, maxTextWidth, 2) : [];

    const mainBlockH = mainLines.length * lineHeight;
    const gapBetween = mainLines.length > 0 && subLines.length > 0 ? Math.round(finalSubSize * 0.65) : 0;
    const subBlockH = subLines.length * subLineHeight;
    const totalHeight = mainBlockH + gapBetween + subBlockH;

    let baseStartY: number;
    if (textPos === 'top') baseStartY = h * 0.08 + finalFontSize;
    else if (textPos === 'center') baseStartY = (h - totalHeight) / 2 + finalFontSize * 0.85;
    else baseStartY = h - h * 0.08 - totalHeight + finalFontSize * 0.85;

    if (mainLines.length > 0) {
      ctx.font = `900 ${finalFontSize}px ${textFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';

      const maxLineW = Math.max(...mainLines.map((l) => ctx.measureText(l).width));
      const padX = 28 * scaleFactor;
      const padY = 14 * scaleFactor;
      const boxW = Math.min(w * 0.94, maxLineW + padX * 2);
      const boxH = mainBlockH + padY * 1.5;
      const mainCenterX = w / 2 + mainTextOffset.x;
      const boxX = mainCenterX - boxW / 2;
      const boxY = baseStartY - finalFontSize * 0.65 - padY * 0.5 + mainTextOffset.y;

      hitBoxesRef.current.mainText = { x: boxX, y: boxY, w: boxW, h: boxH };

      ctx.save();
      if (textStyle.startsWith('double_slant_') || textStyle.startsWith('slant_')) {
        const bgMap: Record<string, string> = {
          double_slant_red: '#dc2626',
          double_slant_dark: '#0f172a',
          double_slant_gold: '#d97706',
          double_slant_blue: '#1d4ed8',
          slant_red_right: '#dc2626',
          slant_red_left: '#dc2626',
          slant_dark_right: '#0f172a',
        };
        ctx.fillStyle = bgMap[textStyle] || '#dc2626';
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 4;
        const slant = 24 * scaleFactor;
        ctx.beginPath();
        if (textStyle.startsWith('double_slant_')) {
          ctx.moveTo(boxX + slant, boxY);
          ctx.lineTo(boxX + boxW, boxY);
          ctx.lineTo(boxX + boxW - slant, boxY + boxH);
          ctx.lineTo(boxX, boxY + boxH);
        } else if (textStyle.endsWith('_right')) {
          ctx.moveTo(boxX, boxY);
          ctx.lineTo(boxX + boxW, boxY);
          ctx.lineTo(boxX + boxW - slant, boxY + boxH);
          ctx.lineTo(boxX, boxY + boxH);
        } else {
          ctx.moveTo(boxX + slant, boxY);
          ctx.lineTo(boxX + boxW, boxY);
          ctx.lineTo(boxX + boxW, boxY + boxH);
          ctx.lineTo(boxX, boxY + boxH);
        }
        ctx.closePath();
        ctx.fill();
      } else if (textStyle.startsWith('beam_')) {
        const beamColors: Record<string, string> = {
          beam_red: '#ef4444',
          beam_green: '#10b981',
          beam_white: '#ffffff',
          beam_blue: '#3b82f6',
          beam_gold: '#facc15',
          beam_purple: '#a855f7',
          beam_cyan: '#06b6d4',
        };
        const bCol = beamColors[textStyle] || '#ef4444';
        ctx.fillStyle = 'rgba(9, 13, 22, 0.78)';
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.shadowColor = bCol;
        ctx.shadowBlur = 14;
        ctx.fillStyle = bCol;
        ctx.fillRect(boxX, boxY + boxH - 4 * scaleFactor, boxW, 4 * scaleFactor);
      } else if (textStyle.startsWith('pill_') || textStyle === 'yt_gradient_pill') {
        const pillColors: Record<string, string> = {
          pill_red: '#dc2626',
          pill_yellow: '#eab308',
          pill_emerald: '#059669',
          pill_blue: '#2563eb',
          pill_purple: '#7c3aed',
        };
        if (textStyle === 'yt_gradient_pill') {
          const g = ctx.createLinearGradient(boxX, boxY, boxX + boxW, boxY + boxH);
          g.addColorStop(0, '#1d4ed8');
          g.addColorStop(1, '#7c3aed');
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle = pillColors[textStyle] || '#dc2626';
        }
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 4;
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, boxH / 2);
        ctx.fill();
      } else if (
        textStyle.startsWith('box_') ||
        textStyle === 'yt_yellow_badge' ||
        textStyle === 'yt_red_ribbon' ||
        textStyle.startsWith('brush_')
      ) {
        const boxColors: Record<string, string> = {
          box_black: 'rgba(10, 15, 28, 0.88)',
          box_red: '#dc2626',
          box_navy: '#1e3a8a',
          box_white: 'rgba(255, 255, 255, 0.94)',
          box_gold: '#b45309',
          yt_yellow_badge: '#facc15',
          yt_red_ribbon: '#dc2626',
          brush_red: '#b91c1c',
          brush_black: '#111827',
        };
        ctx.fillStyle = boxColors[textStyle] || 'rgba(10, 15, 28, 0.88)';
        ctx.shadowColor = 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 4;
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 8 * scaleFactor);
        ctx.fill();
      }
      ctx.restore();

      mainLines.forEach((line, index) => {
        const lineY = baseStartY + index * lineHeight + mainTextOffset.y;
        ctx.save();
        if (textStyle === 'outline_stroke') {
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = Math.max(4, finalFontSize * 0.14);
          ctx.lineJoin = 'round';
          ctx.strokeText(line, mainCenterX, lineY);
        } else if (textStyle === 'yellow_glow') {
          ctx.shadowColor = 'rgba(250, 204, 21, 0.9)';
          ctx.shadowBlur = 18;
        } else {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
          ctx.shadowBlur = 8;
          ctx.shadowOffsetX = 2;
          ctx.shadowOffsetY = 3;
        }
        ctx.fillStyle = textColor;
        ctx.fillText(line, mainCenterX, lineY);
        ctx.restore();
      });
    }

    if (subLines.length > 0) {
      const subStartY = baseStartY + mainBlockH + gapBetween;
      ctx.font = `700 ${finalSubSize}px ${subtitleFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';

      const maxSubW = Math.max(...subLines.map((l) => ctx.measureText(l).width));
      const subPadX = 22 * scaleFactor;
      const subPadY = 10 * scaleFactor;
      const subBoxW = Math.min(w * 0.92, maxSubW + subPadX * 2);
      const subBoxH = subBlockH + subPadY * 1.4;
      const subCenterX = w / 2 + subtitleOffset.x;
      const subBoxX = subCenterX - subBoxW / 2;
      const subBoxY = subStartY - finalSubSize * 0.65 - subPadY * 0.4 + subtitleOffset.y;

      hitBoxesRef.current.subtitle = { x: subBoxX, y: subBoxY, w: subBoxW, h: subBoxH };

      if (subtitleStyle !== 'none') {
        ctx.save();
        const subBgColors: Record<string, string> = {
          double_slant_red: '#dc2626',
          double_slant_dark: '#0f172a',
          double_slant_gold: '#d97706',
          double_slant_blue: '#1d4ed8',
          slant_red_right: '#dc2626',
          slant_red_left: '#dc2626',
          slant_dark_right: '#0f172a',
          beam_red: 'rgba(15,23,42,0.85)',
          beam_green: 'rgba(15,23,42,0.85)',
          beam_white: 'rgba(15,23,42,0.85)',
          beam_blue: 'rgba(15,23,42,0.85)',
          beam_gold: 'rgba(15,23,42,0.85)',
          beam_purple: 'rgba(15,23,42,0.85)',
          beam_cyan: 'rgba(15,23,42,0.85)',
          brush_red: '#b91c1c',
          brush_black: '#111827',
          yt_yellow_badge: '#facc15',
          yt_red_ribbon: '#dc2626',
          yt_gradient_pill: '#1d4ed8',
          pill_red: '#dc2626',
          pill_yellow: '#eab308',
          pill_emerald: '#059669',
          pill_blue: '#2563eb',
          pill_purple: '#7c3aed',
          pill_dark: 'rgba(15, 23, 42, 0.85)',
          box_red: '#dc2626',
          box_black: 'rgba(10, 15, 28, 0.88)',
          box_navy: '#1e3a8a',
          box_gold: '#b45309',
        };
        ctx.fillStyle = subBgColors[subtitleStyle] || 'rgba(15, 23, 42, 0.85)';
        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 3;
        ctx.beginPath();
        if (subtitleStyle.startsWith('pill_') || subtitleStyle === 'yt_gradient_pill') {
          ctx.roundRect(subBoxX, subBoxY, subBoxW, subBoxH, subBoxH / 2);
        } else {
          ctx.roundRect(subBoxX, subBoxY, subBoxW, subBoxH, 6 * scaleFactor);
        }
        ctx.fill();
        ctx.restore();
      }

      subLines.forEach((line, index) => {
        const lineY = subStartY + index * subLineHeight + subtitleOffset.y;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = subtitleColor;
        ctx.fillText(line, subCenterX, lineY);
        ctx.restore();
      });
    }
  };

  useEffect(() => {
    if (loadedImage) {
      redrawCanvas();
    }
  }, [
    loadedImage,
    isOverlayEnabled,
    overlayText,
    subtitleText,
    textStyle,
    textColor,
    textFont,
    textPos,
    maxLines,
    fontSize,
    mainTextOffset,
    subtitleStyle,
    subtitleColor,
    subtitleFont,
    subtitleSize,
    subtitleOffset,
    extraTexts,
    selectedExtraTextId,
    shapes,
    selectedShapeId,
    stickers,
    selectedStickerId,
    gradientMode,
    gradientColor,
    gradientOpacity,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleMainImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const origW = img.naturalWidth || img.width || 1200;
        const origH = img.naturalHeight || img.height || 675;
        setLoadedImage(img);
        setIsOverlayEnabled(false);
        setMainTextOffset({ x: 0, y: 0 });
        setSubtitleOffset({ x: 0, y: 0 });
        syncCanvasDisplayAspect(origW, origH);
        setImageStatusText(`✅ تصویر بارگیری شد (${origW}×${origH}) — می‌توانید متن، شکل و عکس اضافه را با ماوس روی بوم جابه‌جا کنید.`);
        undoStackRef.current = [];
        redoStackRef.current = [];
        pushHistory({
          ...makeSnapshot(),
          isOverlayEnabled: false,
          mainTextOffset: { x: 0, y: 0 },
          subtitleOffset: { x: 0, y: 0 },
        });
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleStickersUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    if (!loadedImage) {
      onNotify('ابتدا تصویر اصلی پس‌زمینه را بارگیری کنید تا تصاویر اضافه روی آن قرار بگیرند.');
      e.target.value = '';
      return;
    }
    files.forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const newStk: StickerItem = {
            id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            img,
            xPct: Math.min(0.8, 0.25 + (stickers.length + idx) * 0.12),
            yPct: Math.min(0.8, 0.25 + (stickers.length + idx) * 0.1),
            scalePct: 0.26,
            cropTop: 0,
            cropBottom: 0,
            cropLeft: 0,
            cropRight: 0,
            borderWidth: 0,
            borderColor: '#facc15',
          };
          setStickers((prev) => [...prev, newStk]);
          setSelectedStickerId(newStk.id);
          pushHistory();
        };
        img.src = ev.target?.result as string;
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const getPointerPos = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      y: (clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    };
  };

  const isPointInBox = (px: number, py: number, box: BoxRect | null) => {
    if (!box) return false;
    return px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h;
  };

  const handleCanvasPointerDown = (clientX: number, clientY: number, prevent: () => void) => {
    if (!loadedImage) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (eyedropperTarget) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((clientX - rect.left) * (canvas.width / rect.width))));
      const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((clientY - rect.top) * (canvas.height / rect.height))));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const pixel = ctx.getImageData(x, y, 1, 1).data;
        const hex = '#' + [pixel[0], pixel[1], pixel[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
        if (eyedropperTarget === 'main') setTextColor(hex);
        else setSubtitleColor(hex);
      }
      setEyedropperTarget(null);
      prevent();
      return;
    }

    const pos = getPointerPos(clientX, clientY);
    lastPointerRef.current = pos;
    const boxes = hitBoxesRef.current;

    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.mainText)) {
      dragTargetRef.current = { type: 'mainText' };
      prevent();
      return;
    }
    if (isOverlayEnabled && isPointInBox(pos.x, pos.y, boxes.subtitle)) {
      dragTargetRef.current = { type: 'subtitle' };
      prevent();
      return;
    }
    for (let i = boxes.extraTexts.length - 1; i >= 0; i--) {
      const tb = boxes.extraTexts[i];
      if (isPointInBox(pos.x, pos.y, tb)) {
        setSelectedExtraTextId(tb.id || null);
        dragTargetRef.current = { type: 'extraText', id: tb.id };
        prevent();
        return;
      }
    }
    const aboveShapeBoxes = boxes.shapes.filter((sb) => shapes.find((s) => s.id === sb.id)?.aboveStickers);
    for (let i = aboveShapeBoxes.length - 1; i >= 0; i--) {
      const shb = aboveShapeBoxes[i];
      if (isPointInBox(pos.x, pos.y, shb)) {
        setSelectedShapeId(shb.id || null);
        dragTargetRef.current = { type: 'shape', id: shb.id };
        prevent();
        return;
      }
    }
    for (let i = boxes.stickers.length - 1; i >= 0; i--) {
      const sb = boxes.stickers[i];
      if (isPointInBox(pos.x, pos.y, sb)) {
        setSelectedStickerId(sb.id || null);
        dragTargetRef.current = { type: 'sticker', id: sb.id };
        prevent();
        return;
      }
    }
    const belowShapeBoxes = boxes.shapes.filter((sb) => !shapes.find((s) => s.id === sb.id)?.aboveStickers);
    for (let i = belowShapeBoxes.length - 1; i >= 0; i--) {
      const shb = belowShapeBoxes[i];
      if (isPointInBox(pos.x, pos.y, shb)) {
        setSelectedShapeId(shb.id || null);
        dragTargetRef.current = { type: 'shape', id: shb.id };
        prevent();
        return;
      }
    }
  };

  useEffect(() => {
    const onMove = (clientX: number, clientY: number) => {
      const target = dragTargetRef.current;
      const canvas = canvasRef.current;
      if (!target || !loadedImage || !canvas) return;
      const pos = getPointerPos(clientX, clientY);
      const dx = pos.x - lastPointerRef.current.x;
      const dy = pos.y - lastPointerRef.current.y;
      lastPointerRef.current = pos;

      if (target.type === 'mainText') {
        setMainTextOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (target.type === 'subtitle') {
        setSubtitleOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      } else if (target.type === 'extraText') {
        setExtraTexts((prev) =>
          prev.map((t) =>
            t.id === target.id
              ? {
                  ...t,
                  xPct: Math.max(0.02, Math.min(0.98, t.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, t.yPct + dy / canvas.height)),
                }
              : t
          )
        );
      } else if (target.type === 'shape') {
        setShapes((prev) =>
          prev.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  xPct: Math.max(0.02, Math.min(0.98, s.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, s.yPct + dy / canvas.height)),
                }
              : s
          )
        );
      } else if (target.type === 'sticker') {
        setStickers((prev) =>
          prev.map((s) =>
            s.id === target.id
              ? {
                  ...s,
                  xPct: Math.max(0.02, Math.min(0.98, s.xPct + dx / canvas.width)),
                  yPct: Math.max(0.02, Math.min(0.98, s.yPct + dy / canvas.height)),
                }
              : s
          )
        );
      }
    };

    const handleMouseMove = (e: MouseEvent) => onMove(e.clientX, e.clientY);
    const handleTouchMove = (e: TouchEvent) => {
      if (dragTargetRef.current && e.touches[0]) {
        e.preventDefault();
        onMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const handleUp = () => {
      if (dragTargetRef.current) {
        dragTargetRef.current = null;
        pushHistory();
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleUp);
    };
  }, [loadedImage]);

  const toggleAutoMatchColors = () => {
    if (!loadedImage) {
      onNotify('ابتدا یک تصویر روی بوم بارگیری کنید تا رنگ‌ها با عکس تطبیق داده شوند.');
      return;
    }
    if (autoMatched) {
      if (preAutoMatchRef.current) {
        applySnapshot(preAutoMatchRef.current);
        preAutoMatchRef.current = null;
      }
      setAutoMatched(false);
      return;
    }

    preAutoMatchRef.current = makeSnapshot();
    setAutoMatched(true);

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = 64;
    tempCanvas.height = 64;
    const tCtx = tempCanvas.getContext('2d');
    if (!tCtx) return;
    tCtx.drawImage(loadedImage, 0, 0, 64, 64);
    const data = tCtx.getImageData(0, 0, 64, 64).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    let maxSat = -1;
    let domR = 220;
    let domG = 38;
    let domB = 38;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (sat > maxSat && lum > 0.18 && lum < 0.85) {
        maxSat = sat;
        domR = r;
        domG = g;
        domB = b;
      }
    }

    const avgLum = (0.299 * (rSum / count) + 0.587 * (gSum / count) + 0.114 * (bSum / count)) / 255;
    const toHex = (r: number, g: number, b: number) =>
      '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    const domHex = toHex(domR, domG, domB);
    const darkDomHex = toHex(domR * 0.42, domG * 0.42, domB * 0.42);

    if (avgLum > 0.58) {
      setTextColor('#facc15');
      setSubtitleColor('#ffffff');
      if (gradientMode === 'none') setGradientMode('bottom_up');
      setGradientColor('#0f172a');
    } else {
      setTextColor('#ffffff');
      setSubtitleColor('#facc15');
    }

    setShapeColor(domHex);
    setShapes((prev) => prev.map((sh) => ({ ...sh, color: domHex })));
    setStickers((prev) => prev.map((st) => (st.borderWidth > 0 ? { ...st, borderColor: domHex } : st)));

    if (maxSat > 0.25) {
      setCustomGradColors((prev) =>
        prev.some((c) => c.value === darkDomHex) ? prev : [...prev, { value: darkDomHex, label: 'رنگ هماهنگ با عکس' }]
      );
      setGradientColor(darkDomHex);
    }
    setIsOverlayEnabled(true);
    pushHistory();
  };

  const handleDownloadPng = () => {
    if (!loadedImage || !canvasRef.current) {
      onNotify('لطفاً ابتدا یک تصویر بارگیری کنید.');
      return;
    }
    redrawCanvas(true);
    const link = document.createElement('a');
    link.download = `x-post-studio-${Date.now()}.png`;
    link.href = canvasRef.current.toDataURL('image/png', 1.0);
    link.click();
    redrawCanvas(false);
  };

  const selectedShape = shapes.find((s) => s.id === selectedShapeId) || null;
  const selectedSticker = stickers.find((s) => s.id === selectedStickerId) || null;
  const selectedExtraText = extraTexts.find((t) => t.id === selectedExtraTextId) || null;

  const shapeNamesMap: Record<string, string> = {
    double_slant: 'دولبه مورب',
    slant_right: 'مورب راست',
    slant_left: 'مورب چپ',
    rect: 'مستطیل',
    rounded: 'کادر گرد',
    capsule: 'کپسول',
    circle: 'دایره',
    accent_bar: 'نوار خطی',
  };

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card'}>
      {embedded ? (
        <div style={{ fontSize: '0.74rem', color: '#94a3b8', marginBottom: 8 }}>
          💡 تیتر و زیرتیتر همیشه بالاتر از همه لایه‌ها قرار می‌گیرند
        </div>
      ) : (
        <div className="card-header-flex">
          <h4 className="card-title">🖼️ استودیوی تصویر، متنواره و لایه‌های گرافیکی</h4>
          <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
            💡 تیتر و زیرتیتر همیشه بالاتر از همه لایه‌ها قرار می‌گیرند
          </span>
        </div>
      )}

      <div className="image-preview-container" style={embedded ? { marginTop: 0 } : undefined}>
        <div className="studio-top-bar">
          <button type="button" className="btn-upload" onClick={() => fileInputRef.current?.click()}>
            📁 انتخاب و بارگیری تصویر دلخواه
          </button>
          <button
            type="button"
            className="btn-studio-secondary"
            title="ایجاد یک بوم ۱۶:۹ آماده برای طراحی اسلاید یا پوستر بدون نیاز به آپلود عکس"
            onClick={() => loadSlideGraphicBackdrop('#0f172a', '#1e293b', '#38bdf8', activeSlideNumber)}
          >
            🎨 بوم گرافیکی ۱۶:۹
          </button>
          <button
            type="button"
            className="btn-apply-overlay"
            onClick={() => {
              if (!loadedImage) {
                onNotify('لطفاً ابتدا یک تصویر از سیستم خود بارگیری کنید.');
                return;
              }
              if (!overlayText.trim() && !subtitleText.trim()) {
                onNotify('لطفاً متنواره یا زیرتیتر را در کادر بالا وارد کنید.');
                return;
              }
              setIsOverlayEnabled(true);
              pushHistory();
            }}
          >
            ✨ اعمال متنواره روی تصویر
          </button>
          <button type="button" className="btn-download" onClick={handleDownloadPng}>
            📥 دانلود تصویر نهایی
          </button>
          {activeSlideNumber !== null && loadedImage && onExportCanvasToSlide && (
            <button
              type="button"
              className="btn-single-run"
              style={{ borderColor: '#facc15', color: '#fde047', fontWeight: 'bold' }}
              onClick={() => {
                if (!canvasRef.current) return;
                redrawCanvas(true);
                const dataUrl = canvasRef.current.toDataURL('image/png', 0.95);
                redrawCanvas(false);
                onExportCanvasToSlide(activeSlideNumber, dataUrl);
              }}
            >
              📊 ثبت روی اسلاید {activeSlideNumber} (پاورپوینت)
            </button>
          )}
          <button type="button" className="btn-studio-secondary" onClick={handleUndo} disabled={!canUndo} title="برگشت به مرحله قبل (Ctrl+Z)">
            ↩️ آندو (برگشت)
          </button>
          <button type="button" className="btn-studio-secondary" onClick={handleRedo} disabled={!canRedo} title="انجام مجدد مرحله بعد (Ctrl+Y)">
            ↪️ ردو (انجام مجدد)
          </button>
          <button
            type="button"
            className="btn-studio-danger"
            onClick={() => {
              if (!loadedImage && stickers.length === 0 && shapes.length === 0 && extraTexts.length === 0 && !isOverlayEnabled) return;
              onConfirm('آیا مطمئن هستید که می‌خواهید کل استودیوی تصویر، متنواره‌ها و لایه‌ها را پاک کنید؟', performFullStudioReset);
            }}
          >
            🧹 ریست بوم و لایه‌ها
          </button>
          <button type="button" className="btn-auto-color-static" onClick={toggleAutoMatchColors}>
            {autoMatched ? '🎨 لغو تطبیق خودکار رنگ' : '🎨 تطبیق خودکار رنگ با عکس'}
          </button>
          <button
            type="button"
            className="btn-studio-secondary"
            onClick={onToggleSidebar}
            title="جمع کردن موقت ستون کناری برای بزرگ‌تر شدن فضای بوم طراحی"
          >
            {sidebarHidden ? '↩️ بازگشت ستون کناری' : '⛶ تمام‌عرض کردن بوم'}
          </button>
        </div>

        <div className="studio-split-layout">
          <div className="studio-modules-column">
            {/* ماژول ۱: تیتر اصلی */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>📰 تیتر اصلی (بالاترین لایه)</span>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.7rem' }}
                  onClick={() => {
                    setMainTextOffset({ x: 0, y: 0 });
                    pushHistory();
                  }}
                >
                  🎯 بازنشانی جای تیتر
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  id="customOverlayInput"
                  className="select-style"
                  style={{ flexGrow: 1, padding: '8px 10px', fontSize: '0.88rem', textAlign: 'right' }}
                  placeholder="متنواره اصلی خود را اینجا بنویسید یا کپی کنید..."
                  value={overlayText}
                  onChange={(e) => onOverlayTextChange(e.target.value)}
                />
                <button type="button" className="btn-copy" onClick={() => onOverlayTextChange('')}>
                  ❌ پاک‌سازی
                </button>
              </div>
              <div className="studio-module-controls">
                <label>
                  🎨 استایل کادر تیتر:
                  <select className="select-style" value={textStyle} onChange={(e) => setTextStyle(e.target.value)}>
                    <option value="double_slant_red">کادر خبری قرمز دولبه مورب</option>
                    <option value="double_slant_dark">کادر خبری مشکی دولبه مورب</option>
                    <option value="double_slant_gold">کادر خبری طلایی دولبه مورب</option>
                    <option value="double_slant_blue">کادر خبری آبی دولبه مورب</option>
                    <option value="slant_red_right">کادر خبری قرمز یک‌لبه مورب (راست)</option>
                    <option value="slant_red_left">کادر خبری قرمز یک‌لبه مورب (چپ)</option>
                    <option value="slant_dark_right">کادر خبری مشکی یک‌لبه مورب</option>
                    <option value="beam_red">تیتر خبری با خط نور قرمز</option>
                    <option value="beam_green">تیتر خبری با خط نور سبز</option>
                    <option value="beam_white">تیتر خبری با خط نور سفید</option>
                    <option value="beam_blue">تیتر خبری با خط نور آبی</option>
                    <option value="beam_gold">تیتر خبری با خط نور طلایی</option>
                    <option value="beam_purple">تیتر خبری با خط نور بنفش</option>
                    <option value="beam_cyan">تیتر خبری با خط نور فیروزه‌ای</option>
                    <option value="headline_white_gold">تیتر دوگانه سفید و طلایی با سایه عمیق</option>
                    <option value="shadow">سایه تیره مشکی</option>
                    <option value="yt_yellow_badge">تیتر یوتیوبی زرد با سایه سخت</option>
                    <option value="yt_red_ribbon">نوار قرمز یوتیوبی Breaking</option>
                    <option value="yt_gradient_pill">کپسول گرادیانی یوتیوبی</option>
                    <option value="pill_red">کپسولی قرمز</option>
                    <option value="pill_yellow">کپسولی زرد طلایی</option>
                    <option value="pill_emerald">کپسولی سبز زمردی</option>
                    <option value="pill_blue">کپسولی آبی سلطنتی</option>
                    <option value="pill_purple">کپسولی بنفش مدرن</option>
                    <option value="brush_red">نوار قلم‌مویی قرمز</option>
                    <option value="brush_black">نوار قلم‌مویی مشکی</option>
                    <option value="box_black">کادر مشکی تخت</option>
                    <option value="box_red">کادر قرمز خبری تخت</option>
                    <option value="box_navy">کادر سرمه‌ای تخت</option>
                    <option value="box_white">کادر سفید تخت</option>
                    <option value="box_gold">کادر طلایی تیره تخت</option>
                    <option value="outline_stroke">حاشیه دور حروف (Stroke)</option>
                    <option value="yellow_glow">متن زرد با درخشش</option>
                  </select>
                </label>
                <label>
                  🎨 رنگ متن:
                  <select className="select-style" value={textColor} onChange={(e) => setTextColor(e.target.value)}>
                    <option value="#ffffff">سفید</option>
                    <option value="#facc15">زرد</option>
                    <option value="#ef4444">قرمز</option>
                    <option value="#10b981">سبز</option>
                    <option value="#38bdf8">آبی روشن</option>
                    <option value="#fb923c">نارنجی</option>
                    <option value="#000000">مشکی</option>
                    {![ '#ffffff', '#facc15', '#ef4444', '#10b981', '#38bdf8', '#fb923c', '#000000' ].includes(textColor) && (
                      <option value={textColor}>رنگ انتخابی ({textColor.toUpperCase()})</option>
                    )}
                  </select>
                  <input
                    type="color"
                    value={textColor}
                    onChange={(e) => setTextColor(e.target.value)}
                    style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ padding: '2px 7px', fontSize: '0.78rem', background: eyedropperTarget === 'main' ? '#f59e0b' : '#0284c7', color: '#fff' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      setEyedropperTarget((prev) => (prev === 'main' ? null : 'main'));
                    }}
                  >
                    {eyedropperTarget === 'main' ? '🎯 کلیک روی عکس' : '🖌️'}
                  </button>
                </label>
                <label>
                  🔤 فونت:
                  <select className="select-style" value={textFont} onChange={(e) => setTextFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📍 موقعیت:
                  <select
                    className="select-style"
                    value={textPos}
                    onChange={(e) => {
                      setTextPos(e.target.value);
                      setMainTextOffset({ x: 0, y: 0 });
                      setSubtitleOffset({ x: 0, y: 0 });
                    }}
                  >
                    <option value="bottom">پایین صفحه</option>
                    <option value="center">مرکز تصویر</option>
                    <option value="top">بالای صفحه</option>
                  </select>
                </label>
                <label>
                  ☰ ردیف:
                  <select className="select-style" value={maxLines} onChange={(e) => setMaxLines(parseInt(e.target.value, 10))}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} خط
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📐 اندازه تیتر:
                  <input type="range" min={20} max={80} value={fontSize} style={{ width: 80 }} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} />
                </label>
              </div>
            </div>

            {/* ماژول ۲: زیرتیتر */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>📝 زیرتیتر (بالاتر از همه لایه‌ها)</span>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ fontSize: '0.7rem' }}
                  onClick={() => {
                    setSubtitleOffset({ x: 0, y: 0 });
                    pushHistory();
                  }}
                >
                  🎯 بازنشانی جای زیرتیتر
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  className="select-style"
                  style={{ flexGrow: 1, padding: '7px 10px', fontSize: '0.84rem', textAlign: 'right' }}
                  placeholder="زیرتیتر یا توضیح کوتاه تکمیلی (اختیاری)..."
                  value={subtitleText}
                  onChange={(e) => setSubtitleText(e.target.value)}
                />
                <button type="button" className="btn-copy" onClick={() => setSubtitleText('')}>
                  ❌ حذف
                </button>
              </div>
              <div className="studio-module-controls">
                <label>
                  🖼️ کادر زیرتیتر:
                  <select className="select-style" value={subtitleStyle} onChange={(e) => setSubtitleStyle(e.target.value)}>
                    <option value="double_slant_red">کادر خبری قرمز دولبه مورب</option>
                    <option value="double_slant_dark">کادر خبری مشکی دولبه مورب</option>
                    <option value="double_slant_gold">کادر خبری طلایی دولبه مورب</option>
                    <option value="double_slant_blue">کادر خبری آبی دولبه مورب</option>
                    <option value="slant_red_right">کادر خبری قرمز یک‌لبه مورب (راست)</option>
                    <option value="slant_red_left">کادر خبری قرمز یک‌لبه مورب (چپ)</option>
                    <option value="slant_dark_right">کادر خبری مشکی یک‌لبه مورب</option>
                    <option value="beam_red">زیرتیتر با خط نور قرمز</option>
                    <option value="beam_green">زیرتیتر با خط نور سبز</option>
                    <option value="beam_white">زیرتیتر با خط نور سفید</option>
                    <option value="beam_blue">زیرتیتر با خط نور آبی</option>
                    <option value="beam_gold">زیرتیتر با خط نور طلایی</option>
                    <option value="beam_purple">زیرتیتر با خط نور بنفش</option>
                    <option value="beam_cyan">زیرتیتر با خط نور فیروزه‌ای</option>
                    <option value="none">سایه تیره مشکی (بدون کادر)</option>
                    <option value="brush_red">نوار قلم‌مویی قرمز</option>
                    <option value="brush_black">نوار قلم‌مویی مشکی</option>
                    <option value="yt_yellow_badge">کادر زرد یوتیوبی</option>
                    <option value="yt_red_ribbon">نوار قرمز یوتیوبی Breaking</option>
                    <option value="yt_gradient_pill">کپسول گرادیانی یوتیوبی</option>
                    <option value="pill_red">کپسولی قرمز</option>
                    <option value="pill_yellow">کپسولی زرد طلایی</option>
                    <option value="pill_emerald">کپسولی سبز زمردی</option>
                    <option value="pill_blue">کپسولی آبی سلطنتی</option>
                    <option value="pill_purple">کپسولی بنفش مدرن</option>
                    <option value="pill_dark">کپسولی تیره نرم</option>
                    <option value="box_red">کادر قرمز تخت</option>
                    <option value="box_black">کادر مشکی تخت</option>
                    <option value="box_navy">کادر سرمه‌ای تخت</option>
                    <option value="box_gold">کادر طلایی تخت</option>
                  </select>
                </label>
                <label>
                  🎨 رنگ زیرتیتر:
                  <select className="select-style" value={subtitleColor} onChange={(e) => setSubtitleColor(e.target.value)}>
                    <option value="#ffffff">سفید</option>
                    <option value="#facc15">زرد طلایی</option>
                    <option value="#e2e8f0">خاکستری روشن</option>
                    <option value="#38bdf8">آبی روشن</option>
                    <option value="#f87171">قرمز روشن</option>
                    <option value="#34d399">سبز زمردی</option>
                    <option value="#fb923c">نارنجی</option>
                    <option value="#0f172a">مشکی</option>
                    {!['#ffffff', '#facc15', '#e2e8f0', '#38bdf8', '#f87171', '#34d399', '#fb923c', '#0f172a'].includes(subtitleColor) && (
                      <option value={subtitleColor}>رنگ انتخابی ({subtitleColor.toUpperCase()})</option>
                    )}
                  </select>
                  <input
                    type="color"
                    value={subtitleColor}
                    onChange={(e) => setSubtitleColor(e.target.value)}
                    style={{ width: 28, height: 24, border: '1px solid #475569', borderRadius: 4, padding: 0, cursor: 'pointer' }}
                  />
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ padding: '2px 7px', fontSize: '0.78rem', background: eyedropperTarget === 'subtitle' ? '#f59e0b' : '#0284c7', color: '#fff' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      setEyedropperTarget((prev) => (prev === 'subtitle' ? null : 'subtitle'));
                    }}
                  >
                    {eyedropperTarget === 'subtitle' ? '🎯 کلیک روی عکس' : '🖌️'}
                  </button>
                </label>
                <label>
                  🔤 فونت زیرتیتر:
                  <select className="select-style" value={subtitleFont} onChange={(e) => setSubtitleFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  📏 اندازه زیرتیتر:
                  <input type="range" min={16} max={55} value={subtitleSize} style={{ width: 80 }} onChange={(e) => setSubtitleSize(parseInt(e.target.value, 10))} />
                </label>
              </div>
            </div>

            {/* ماژول متن‌های اضافه جدید */}
            <div className="studio-module-card">
              <div className="studio-module-title">
                <span>✍️ متن‌های اضافه جدید روی بوم</span>
                <button
                  type="button"
                  className="btn-studio-secondary"
                  style={{ background: '#2563eb', padding: '4px 10px', fontSize: '0.74rem' }}
                  onClick={() => {
                    if (!loadedImage) {
                      onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                      return;
                    }
                    const txt = newExtraText.trim();
                    if (!txt) {
                      onNotify('لطفاً متن جدید را بنویسید.');
                      return;
                    }
                    const item: ExtraTextItem = {
                      id: `etext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      text: txt,
                      color: newExtraColor,
                      size: newExtraSize,
                      font: newExtraFont,
                      xPct: 0.5,
                      yPct: Math.min(0.85, 0.25 + extraTexts.length * 0.1),
                    };
                    setExtraTexts((prev) => [...prev, item]);
                    setSelectedExtraTextId(item.id);
                    setNewExtraText('');
                    pushHistory();
                  }}
                >
                  ➕ افزودن متن جدید
                </button>
              </div>
              <div className="studio-module-controls">
                <input
                  type="text"
                  className="select-style"
                  style={{ flex: 1, minWidth: 170, padding: '6px 8px', textAlign: 'right' }}
                  placeholder="متن جدید را بنویسید..."
                  value={newExtraText}
                  onChange={(e) => setNewExtraText(e.target.value)}
                />
                <label>
                  رنگ:
                  <input type="color" value={newExtraColor} onChange={(e) => setNewExtraColor(e.target.value)} style={{ width: 28, height: 24, border: 'none', padding: 0, cursor: 'pointer' }} />
                </label>
                <label>
                  اندازه:
                  <input type="range" min={16} max={72} value={newExtraSize} style={{ width: 65 }} onChange={(e) => setNewExtraSize(parseInt(e.target.value, 10))} />
                </label>
                <label>
                  فونت:
                  <select className="select-style" style={{ fontSize: '0.74rem' }} value={newExtraFont} onChange={(e) => setNewExtraFont(e.target.value)}>
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {selectedExtraText && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                  <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>✏️ ویرایش متن انتخاب‌شده:</span>
                  <input
                    type="text"
                    className="select-style"
                    style={{ flex: 1, minWidth: 140, padding: '4px 7px', fontSize: '0.78rem', textAlign: 'right' }}
                    value={selectedExtraText.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, text: val } : t)));
                    }}
                  />
                  <input
                    type="color"
                    value={selectedExtraText.color}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, color: val } : t)));
                    }}
                    style={{ width: 26, height: 22, border: 'none', padding: 0 }}
                  />
                  <label>
                    اندازه{' '}
                    <input
                      type="range"
                      min={16}
                      max={72}
                      value={selectedExtraText.size}
                      style={{ width: 60 }}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, size: val } : t)));
                      }}
                    />
                  </label>
                  <label>
                    فونت{' '}
                    <select
                      className="select-style"
                      style={{ fontSize: '0.74rem' }}
                      value={selectedExtraText.font}
                      onChange={(e) => {
                        const val = e.target.value;
                        setExtraTexts((prev) => prev.map((t) => (t.id === selectedExtraText.id ? { ...t, font: val } : t)));
                      }}
                    >
                      {FONT_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              <div className="overlay-stickers-list">
                {extraTexts.map((t, idx) => (
                  <div
                    key={t.id}
                    className={`sticker-chip ${t.id === selectedExtraTextId ? 'selected' : ''}`}
                    onClick={() => setSelectedExtraTextId(t.id)}
                  >
                    <span>
                      ✍️ {idx + 1}. {t.text.length > 16 ? t.text.slice(0, 16) + '...' : t.text}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExtraTexts((prev) => prev.filter((x) => x.id !== t.id));
                        if (selectedExtraTextId === t.id) setSelectedExtraTextId(null);
                        pushHistory();
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ستون سمت چپ: بوم تصویر */}
          <div className="studio-canvas-column">
            <div style={{ fontSize: '0.82rem', color: '#94a3b8', textAlign: 'center' }}>{imageStatusText}</div>
            <div ref={stageRef} className={`canvas-display-stage ${loadedImage ? 'has-image' : ''}`}>
              <canvas
                id="imageCanvas"
                ref={canvasRef}
                className="draggable-canvas"
                style={{ cursor: eyedropperTarget ? 'crosshair' : 'grab' }}
                onMouseDown={(e) => handleCanvasPointerDown(e.clientX, e.clientY, () => e.preventDefault())}
                onTouchStart={(e) => {
                  if (e.touches[0]) handleCanvasPointerDown(e.touches[0].clientX, e.touches[0].clientY, () => e.preventDefault());
                }}
              />
            </div>
            <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleMainImageUpload} />

            <div className="studio-below-canvas">
              {/* ماژول ۴: اشکال هندسی */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🔷 اشکال هندسی (بالای تصویر و زیر نوشته‌ها)</span>
                </div>
                <div className="studio-module-controls">
                  <label>
                    نوع شکل:
                    <select className="select-style" value={shapeType} onChange={(e) => setShapeType(e.target.value)}>
                      <option value="double_slant">کادر خبری دولبه مورب</option>
                      <option value="slant_right">کادر خبری یک‌لبه مورب (راست)</option>
                      <option value="slant_left">کادر خبری یک‌لبه مورب (چپ)</option>
                      <option value="rect">مستطیل تخت</option>
                      <option value="rounded">کادر مستطیل گرد</option>
                      <option value="capsule">کپسول (Pill)</option>
                      <option value="circle">دایره / بیضی</option>
                      <option value="accent_bar">نوار خطی تاکیدی</option>
                    </select>
                  </label>
                  <label>
                    رنگ:
                    <input type="color" value={shapeColor} onChange={(e) => setShapeColor(e.target.value)} style={{ width: 30, height: 24, border: 'none', padding: 0, cursor: 'pointer' }} />
                  </label>
                  <label>
                    شفافیت:
                    <input type="range" min={15} max={100} value={shapeOpacity} style={{ width: 60 }} onChange={(e) => setShapeOpacity(parseInt(e.target.value, 10))} />
                  </label>
                  <button
                    type="button"
                    className="btn-studio-secondary"
                    style={{ background: '#1d4ed8' }}
                    onClick={() => {
                      if (!loadedImage) {
                        onNotify('ابتدا یک تصویر روی بوم بارگیری کنید.');
                        return;
                      }
                      const isBar = shapeType === 'accent_bar';
                      const isCircle = shapeType === 'circle';
                      const newShape: ShapeItem = {
                        id: `shape_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        type: shapeType,
                        color: shapeColor,
                        opacity: shapeOpacity / 100,
                        aboveStickers: false,
                        xPct: 0.5,
                        yPct: 0.78,
                        wPct: isCircle ? 0.22 : 0.52,
                        hPct: isBar ? 0.025 : isCircle ? 0.22 : 0.14,
                      };
                      setShapes((prev) => [...prev, newShape]);
                      setSelectedShapeId(newShape.id);
                      pushHistory();
                    }}
                  >
                    ➕ افزودن شکل
                  </button>
                </div>

                {selectedShape && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                    <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>📐 تنظیم شکل:</span>
                    <label>
                      عرض{' '}
                      <input
                        type="range"
                        min={5}
                        max={100}
                        value={Math.round(selectedShape.wPct * 100)}
                        style={{ width: 58 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, wPct: v } : s)));
                        }}
                      />
                    </label>
                    <label>
                      ارتفاع{' '}
                      <input
                        type="range"
                        min={3}
                        max={100}
                        value={Math.round(selectedShape.hPct * 100)}
                        style={{ width: 55 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, hPct: v } : s)));
                        }}
                      />
                    </label>
                    <label>
                      شفافیت{' '}
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={Math.round(selectedShape.opacity * 100)}
                        style={{ width: 50 }}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) / 100;
                          setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, opacity: v } : s)));
                        }}
                      />
                    </label>
                    <input
                      type="color"
                      value={selectedShape.color}
                      onChange={(e) => {
                        const v = e.target.value;
                        setShapes((prev) => prev.map((s) => (s.id === selectedShape.id ? { ...s, color: v } : s)));
                      }}
                      style={{ width: 26, height: 22, border: 'none', padding: 0 }}
                    />
                    <button
                      type="button"
                      className="btn-copy"
                      style={{ background: '#0f766e', color: '#fff' }}
                      onClick={() => {
                        setShapes((prev) =>
                          prev.map((s) => (s.id === selectedShape.id ? { ...s, aboveStickers: !s.aboveStickers } : s))
                        );
                        pushHistory();
                      }}
                    >
                      {selectedShape.aboveStickers ? '🔽 زیر عکس افزوده' : '🔼 روی عکس افزوده'}
                    </button>
                  </div>
                )}

                <div className="overlay-stickers-list">
                  {shapes.map((sh, idx) => (
                    <div
                      key={sh.id}
                      className={`sticker-chip ${sh.id === selectedShapeId ? 'selected' : ''}`}
                      onClick={() => setSelectedShapeId(sh.id)}
                    >
                      <span>
                        🔷 {idx + 1}. {shapeNamesMap[sh.type] || 'شکل'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShapes((prev) => prev.filter((x) => x.id !== sh.id));
                          if (selectedShapeId === sh.id) setSelectedShapeId(null);
                          pushHistory();
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* ماژول ۵: لایه‌های عکس و لوگو */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🖼️ لایه‌های عکس و لوگو (با کادر رنگی)</span>
                </div>
                <div className="studio-module-controls">
                  <input ref={stickerInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handleStickersUpload} />
                  <button type="button" className="btn-studio-secondary" onClick={() => stickerInputRef.current?.click()}>
                    ➕ افزودن عکس / لوگو
                  </button>
                  {selectedSticker && (
                    <label>
                      🔎 مقیاس:
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={Math.round(selectedSticker.scalePct * 100)}
                        style={{ width: 70 }}
                        onChange={(e) => {
                          const v = Math.max(0.05, Math.min(1.5, parseInt(e.target.value, 10) / 100));
                          setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, scalePct: v } : s)));
                        }}
                      />
                    </label>
                  )}
                </div>

                {selectedSticker && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                      <span style={{ fontSize: '0.72rem', color: '#facc15', fontWeight: 'bold' }}>🖼️ کادر عکس:</span>
                      <label>
                        ضخامت:
                        <input
                          type="range"
                          min={0}
                          max={24}
                          value={selectedSticker.borderWidth}
                          style={{ width: 65 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10) || 0;
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, borderWidth: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        رنگ کادر:
                        <input
                          type="color"
                          value={selectedSticker.borderColor}
                          onChange={(e) => {
                            const v = e.target.value;
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, borderColor: v } : s)));
                          }}
                          style={{ width: 28, height: 22, border: 'none', padding: 0, cursor: 'pointer' }}
                        />
                      </label>
                      <select
                        className="select-mini"
                        value=""
                        onChange={(e) => {
                          const hex = e.target.value;
                          if (!hex) return;
                          setStickers((prev) =>
                            prev.map((s) =>
                              s.id === selectedSticker.id
                                ? { ...s, borderColor: hex, borderWidth: s.borderWidth > 0 ? s.borderWidth : 6 }
                                : s
                            )
                          );
                          pushHistory();
                        }}
                      >
                        <option value="">رنگ آماده...</option>
                        <option value="#ffffff">سفید</option>
                        <option value="#facc15">طلایی</option>
                        <option value="#dc2626">قرمز خبری</option>
                        <option value="#10b981">سبز زمردی</option>
                        <option value="#38bdf8">آبی فیروزه‌ای</option>
                        <option value="#0f172a">مشکی</option>
                      </select>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', background: '#1e293b', padding: '6px 8px', borderRadius: 5, border: '1px solid #334155' }}>
                      <span style={{ fontSize: '0.72rem', color: '#38bdf8', fontWeight: 'bold' }}>✂️ برش:</span>
                      <label>
                        بالا{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropTop}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropTop: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        پایین{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropBottom}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropBottom: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        چپ{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropLeft}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropLeft: v } : s)));
                          }}
                        />
                      </label>
                      <label>
                        راست{' '}
                        <input
                          type="range"
                          min={0}
                          max={45}
                          value={selectedSticker.cropRight}
                          style={{ width: 48 }}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            setStickers((prev) => prev.map((s) => (s.id === selectedSticker.id ? { ...s, cropRight: v } : s)));
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-copy"
                        onClick={() => {
                          setStickers((prev) =>
                            prev.map((s) =>
                              s.id === selectedSticker.id
                                ? { ...s, cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 }
                                : s
                            )
                          );
                          pushHistory();
                        }}
                      >
                        بازنشانی
                      </button>
                    </div>
                  </>
                )}

                <div className="overlay-stickers-list">
                  {stickers.map((stk, idx) => (
                    <div
                      key={stk.id}
                      className={`sticker-chip ${stk.id === selectedStickerId ? 'selected' : ''}`}
                      onClick={() => setSelectedStickerId(stk.id)}
                    >
                      <span>
                        🖼️ لایه {idx + 1}: {stk.name.length > 14 ? stk.name.slice(0, 14) + '...' : stk.name}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setStickers((prev) => prev.filter((x) => x.id !== stk.id));
                          if (selectedStickerId === stk.id) setSelectedStickerId(null);
                          pushHistory();
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* ماژول ۳: شیب نوری */}
              <div className="studio-module-card">
                <div className="studio-module-title">
                  <span>🌅 شیب نوری (Gradient)</span>
                </div>
                <div className="studio-module-controls">
                  <label>
                    حالت:
                    <select className="select-style" value={gradientMode} onChange={(e) => setGradientMode(e.target.value)}>
                      <option value="none">بدون شیب</option>
                      <option value="bottom_up">پایین به بالا</option>
                      <option value="top_down">بالا به پایین</option>
                      <option value="left_right">چپ به راست</option>
                      <option value="right_left">راست به چپ</option>
                      <option value="radial_vignette">حاشیه تیره (Vignette)</option>
                      <option value="center_glow">درخشش مرکزی</option>
                      <option value="diagonal">مورب سینمایی</option>
                    </select>
                  </label>
                  <label>
                    رنگ:
                    <select className="select-style" value={gradientColor} onChange={(e) => setGradientColor(e.target.value)}>
                      <option value="#000000">مشکی سینمایی</option>
                      <option value="#991b1b">قرمز تیره خبری</option>
                      <option value="#0f172a">سرمه‌ای عمیق</option>
                      <option value="#1e3a8a">آبی سلطنتی</option>
                      <option value="#064e3b">سبز زمردی تیره</option>
                      <option value="#78350f">طلایی / کهربایی تیره</option>
                      <option value="#4c1d95">بنفش تیره</option>
                      <option value="#ffffff">سفید مهتابی</option>
                      {customGradColors.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    شدت:
                    <input type="range" min={10} max={100} value={gradientOpacity} style={{ width: 70 }} onChange={(e) => setGradientOpacity(parseInt(e.target.value, 10))} />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
