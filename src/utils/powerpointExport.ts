import PptxGenJS from 'pptxgenjs';
import { jsPDF } from 'jspdf';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import {
  DeckThemeName,
  PowerPointDeckData,
  PowerPointSlideItem,
  SlideTextAlign,
  SlideTextStyle,
} from '../types/appTypes';

export interface SlideFontChoice {
  value: string;
  label: string;
  cssStack: string;
}

export const SLIDE_FONT_CHOICES: SlideFontChoice[] = [
  {
    value: 'Vazirmatn',
    label: 'وزیرمتن (مدرن و استاندارد)',
    cssStack: "'Vazirmatn', 'IRANYekan', Tahoma, sans-serif",
  },
  {
    value: 'IRANYekan',
    label: 'ایران‌یکان (کلاسیک و خوانا)',
    cssStack: "'IRANYekan', 'Vazirmatn', Tahoma, sans-serif",
  },
  {
    value: 'Lalezar',
    label: 'لاله‌زار (تیتر ضخیم و پرقدرت)',
    cssStack: "'Lalezar', 'Vazirmatn', Tahoma, sans-serif",
  },
  {
    value: 'Markazi Text',
    label: 'مرکزی (مطبوعاتی و کتابی)',
    cssStack: "'Markazi Text', 'Vazirmatn', Tahoma, sans-serif",
  },
  {
    value: 'Amiri',
    label: 'امیری (نسخ کلاسیک و رسمی)',
    cssStack: "'Amiri', 'Vazirmatn', serif",
  },
  {
    value: 'Lateef',
    label: 'لطیف (تحریری و ظریف)',
    cssStack: "'Lateef', 'Vazirmatn', serif",
  },
  {
    value: 'Tahoma',
    label: 'تاهوما (استاندارد آفیس)',
    cssStack: "Tahoma, 'Vazirmatn', Arial, sans-serif",
  },
];

export interface DeckThemePalette {
  bg: string;
  bgEnd: string;
  cardBg: string;
  cardBorder: string;
  accent: string;
  titleColor: string;
  bodyColor: string;
  mutedColor: string;
  badgeBg: string;
  badgeText: string;
}

export const DECK_THEMES: Record<DeckThemeName, DeckThemePalette> = {
  navy_gold: {
    bg: '0B132B',
    bgEnd: '1C2541',
    cardBg: '152238',
    cardBorder: '2B4162',
    accent: 'FACC15',
    titleColor: 'F8FAFC',
    bodyColor: 'E2E8F0',
    mutedColor: '94A3B8',
    badgeBg: '1E3A5F',
    badgeText: 'FACC15',
  },
  editorial_dark: {
    bg: '0F172A',
    bgEnd: '1E293B',
    cardBg: '172033',
    cardBorder: '334155',
    accent: '38BDF8',
    titleColor: 'F8FAFC',
    bodyColor: 'E2E8F0',
    mutedColor: '94A3B8',
    badgeBg: '0C4A6E',
    badgeText: '7DD3FC',
  },
  clean_sky: {
    bg: 'F8FAFC',
    bgEnd: 'EFF6FF',
    cardBg: 'FFFFFF',
    cardBorder: 'CBD5E1',
    accent: '2563EB',
    titleColor: '0F172A',
    bodyColor: '1E293B',
    mutedColor: '475569',
    badgeBg: 'DBEAFE',
    badgeText: '1D4ED8',
  },
  crimson_news: {
    bg: '180D12',
    bgEnd: '2B121C',
    cardBg: '26131C',
    cardBorder: '5B2333',
    accent: 'F43F5E',
    titleColor: 'FFF1F2',
    bodyColor: 'FFE4E6',
    mutedColor: 'FDA4AF',
    badgeBg: '4C0519',
    badgeText: 'FB7185',
  },
};

function safeBaseFileName(title: string, fallback: string): string {
  const cleaned = (title || '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, '_')
    .trim()
    .slice(0, 48);
  return cleaned || fallback;
}

type NormalizedSlideLayout =
  | 'cover'
  | 'stat'
  | 'timeline'
  | 'comparison'
  | 'quote'
  | 'closing'
  | 'split_banner'
  | 'split_flipped'
  | 'split_standard';

function resolveSlideLayoutKind(
  rawLayout: string,
  slideNumber: number,
  totalSlides: number
): NormalizedSlideLayout {
  const lower = String(rawLayout || '').toLowerCase();
  if (slideNumber === 1 || lower.includes('cover') || lower.includes('hero')) return 'cover';
  if (lower.includes('stat') || lower.includes('kpi') || lower.includes('metric') || lower.includes('data')) {
    return 'stat';
  }
  if (lower.includes('time') || lower.includes('step') || lower.includes('process') || lower.includes('road')) {
    return 'timeline';
  }
  if (lower.includes('comp') || lower.includes('vs') || lower.includes('contrast') || lower.includes('before')) {
    return 'comparison';
  }
  if (lower.includes('quote') || lower.includes('call') || lower.includes('highlight')) {
    return 'quote';
  }
  if (
    lower.includes('clos') ||
    lower.includes('summary') ||
    lower.includes('end') ||
    (totalSlides >= 4 && slideNumber === totalSlides)
  ) {
    return 'closing';
  }
  if (slideNumber % 3 === 0) return 'split_banner';
  if (slideNumber % 2 === 1) return 'split_flipped';
  return 'split_standard';
}

function extractMetricToken(text: string, fallbackIndex: number): { token: string; body: string } {
  const clean = (text || '').trim();
  const numMatch = clean.match(
    /([$€£]?\s*[\d۰-۹]+(?:[.,٫/][\d۰-۹]+)?\s*(?:%|٪|میلیارد|میلیون|هزار|درصد|تومان|دلار|سال|ساعت|روز|K|M|B)?)/i
  );
  if (numMatch && numMatch[1] && numMatch[1].trim().length <= 18) {
    return {
      token: numMatch[1].trim(),
      body: clean,
    };
  }
  return {
    token: String(fallbackIndex + 1).padStart(2, '0'),
    body: clean,
  };
}

function drawCoverFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 16,
  borderColor?: string
) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  const imgRatio = img.width / Math.max(1, img.height);
  const boxRatio = w / Math.max(1, h);
  let dw = w;
  let dh = h;
  let dx = x;
  let dy = y;
  if (imgRatio > boxRatio) {
    dw = dh * imgRatio;
    dx = x - (dw - w) / 2;
  } else {
    dh = dw / imgRatio;
    dy = y - (dh - h) / 2;
  }
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();

  if (borderColor) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

function clampScale(val: unknown, fallback = 1): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(2.4, Math.max(0.5, n));
}

function normalizeHexNoHash(input: string | undefined, fallbackNoHash: string): string {
  const clean = String(input || '')
    .trim()
    .replace(/^#/, '')
    .toUpperCase();
  if (/^[0-9A-F]{6}$/.test(clean)) return clean;
  return fallbackNoHash;
}

interface ResolvedSlideTypography {
  fontKey: string;
  cssStack: string;
  pptxFontFace: string;
  titleScale: number;
  bodyScale: number;
  titleBold: boolean;
  bodyBold: boolean;
  titleHex: string;
  titlePptxHex: string;
  bodyHex: string;
  bodyPptxHex: string;
  align: 'right' | 'center' | 'left';
  textAlignSetting: SlideTextAlign;
}

function resolveSlideTypography(
  slide: PowerPointSlideItem,
  deck: PowerPointDeckData,
  palette: DeckThemePalette,
  isRtl: boolean
): ResolvedSlideTypography {
  const merged: SlideTextStyle = {
    ...(deck.defaultTextStyle || {}),
    ...(slide.textStyle || {}),
  };
  const fontKey = merged.fontFamily || 'Vazirmatn';
  const choice = SLIDE_FONT_CHOICES.find((f) => f.value === fontKey) || SLIDE_FONT_CHOICES[0];
  const titlePptxHex = normalizeHexNoHash(merged.titleColor, palette.titleColor);
  const bodyPptxHex = normalizeHexNoHash(merged.bodyColor, palette.bodyColor);
  const textAlignSetting: SlideTextAlign = merged.textAlign || 'auto';
  const align: 'right' | 'center' | 'left' =
    textAlignSetting === 'auto' ? (isRtl ? 'right' : 'left') : textAlignSetting;

  return {
    fontKey: choice.value,
    cssStack: choice.cssStack,
    pptxFontFace: choice.value,
    titleScale: clampScale(merged.titleScale, 1),
    bodyScale: clampScale(merged.bodyScale, 1),
    titleBold: merged.titleBold !== false,
    bodyBold: Boolean(merged.bodyBold),
    titleHex: `#${titlePptxHex}`,
    titlePptxHex,
    bodyHex: `#${bodyPptxHex}`,
    bodyPptxHex,
    align,
    textAlignSetting,
  };
}

async function ensureSlideFontLoaded(fontKey: string): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load(`400 28px "${fontKey}"`),
        document.fonts.load(`700 36px "${fontKey}"`),
      ]),
      new Promise((resolve) => setTimeout(resolve, 180)),
    ]);
  } catch {
    // Keep going seamlessly with fallback if offline
  }
}

export async function exportDeckToPptx(deck: PowerPointDeckData): Promise<string> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 inches
  pptx.rtlMode = true;
  pptx.title = deck.deckTitle || 'Presentation';
  pptx.subject = deck.deckSubtitle || '';

  const palette = DECK_THEMES[deck.themeName] || DECK_THEMES.navy_gold;
  const totalSlides = deck.slides.length;

  for (const slideItem of deck.slides) {
    const kind = resolveSlideLayoutKind(slideItem.layout, slideItem.slideNumber, totalSlides);
    const isRtlSlide = /[\u0600-\u06FF]/.test(slideItem.title || deck.deckTitle || 'ا');
    const typo = resolveSlideTypography(slideItem, deck, palette, isRtlSlide);
    const fontFace = typo.pptxFontFace;
    const s = pptx.addSlide();
    s.background = { color: palette.bg };

    if (kind === 'cover') {
      s.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 13.333,
        h: 0.14,
        fill: { color: palette.accent },
        line: { color: palette.accent, width: 0 },
      });
      const hasCoverImg = Boolean(slideItem.imageDataUrl);
      const titleX = hasCoverImg ? 5.85 : 1.0;
      const titleW = hasCoverImg ? 6.8 : 11.3;

      s.addShape(pptx.ShapeType.roundRect, {
        x: titleX + titleW - 2.6,
        y: 0.95,
        w: 2.6,
        h: 0.42,
        rectRadius: 0.12,
        fill: { color: palette.badgeBg },
        line: { color: palette.accent, width: 1 },
      });
      s.addText('ارائه هوشمند', {
        x: titleX + titleW - 2.6,
        y: 0.95,
        w: 2.6,
        h: 0.42,
        fontFace,
        fontSize: 12,
        bold: true,
        color: palette.badgeText,
        align: 'center',
        valign: 'middle',
        rtlMode: true,
      });

      s.addText(deck.deckTitle || slideItem.title || 'ارائه پاورپوینت', {
        x: titleX,
        y: 1.55,
        w: titleW,
        h: 1.85,
        fontFace,
        fontSize: Math.round(48 * typo.titleScale),
        bold: typo.titleBold,
        color: typo.titlePptxHex,
        align: typo.align,
        valign: 'top',
        rtlMode: true,
        breakLine: true,
      });

      if (deck.deckSubtitle) {
        s.addText(deck.deckSubtitle, {
          x: titleX,
          y: 3.5,
          w: titleW,
          h: 1.25,
          fontFace,
          fontSize: Math.round(26 * typo.bodyScale),
          bold: typo.bodyBold,
          color: palette.mutedColor,
          align: typo.align,
          valign: 'top',
          rtlMode: true,
        });
      }

      if (slideItem.bullets?.length) {
        s.addShape(pptx.ShapeType.roundRect, {
          x: titleX,
          y: 4.9,
          w: titleW,
          h: 1.8,
          rectRadius: 0.12,
          fill: { color: palette.cardBg },
          line: { color: palette.cardBorder, width: 1 },
        });
        s.addText(
          slideItem.bullets.slice(0, 3).map((b) => ({
            text: `• ${b}`,
            options: {
              breakLine: true,
              fontFace,
              fontSize: Math.round(22 * typo.bodyScale),
              bold: typo.bodyBold,
              color: typo.bodyPptxHex,
              rtlMode: true,
            },
          })),
          {
            x: titleX + 0.25,
            y: 5.02,
            w: titleW - 0.5,
            h: 1.55,
            align: typo.align,
            valign: 'top',
            rtlMode: true,
          }
        );
      }

      if (hasCoverImg && slideItem.imageDataUrl) {
        s.addImage({
          data: slideItem.imageDataUrl,
          x: 0.65,
          y: 0.95,
          w: 4.85,
          h: 5.7,
          sizing: { type: 'cover', w: 4.85, h: 5.7 },
        });
      }
    } else {
      // Standard Header Band for non-cover slides
      s.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 13.333,
        h: 0.1,
        fill: { color: palette.accent },
        line: { color: palette.accent, width: 0 },
      });
      s.addShape(pptx.ShapeType.roundRect, {
        x: 11.9,
        y: 0.36,
        w: 0.85,
        h: 0.5,
        rectRadius: 0.1,
        fill: { color: palette.accent },
        line: { color: palette.accent, width: 0 },
      });
      s.addText(String(slideItem.slideNumber).padStart(2, '0'), {
        x: 11.9,
        y: 0.36,
        w: 0.85,
        h: 0.5,
        fontFace: 'Tahoma',
        fontSize: 15,
        bold: true,
        color: deck.themeName === 'clean_sky' ? 'FFFFFF' : '0F172A',
        align: 'center',
        valign: 'middle',
      });
      s.addText(slideItem.title, {
        x: 3.2,
        y: 0.24,
        w: 8.5,
        h: 0.78,
        fontFace,
        fontSize: Math.round(36 * typo.titleScale),
        bold: typo.titleBold,
        color: typo.titlePptxHex,
        align: typo.align,
        valign: 'middle',
        rtlMode: true,
      });
      s.addText(slideItem.layout || kind, {
        x: 0.58,
        y: 0.38,
        w: 2.6,
        h: 0.42,
        fontFace,
        fontSize: 11,
        bold: true,
        color: palette.badgeText,
        align: 'left',
        valign: 'middle',
      });

      const bullets = slideItem.bullets?.length ? slideItem.bullets : [slideItem.title];

      if (kind === 'stat') {
        const cards = bullets.slice(0, 4);
        const hasImg = Boolean(slideItem.imageDataUrl);
        const topY = hasImg ? 3.25 : 1.35;
        const cardH = hasImg ? 3.65 : 5.45;
        if (hasImg && slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: 0.58,
            y: 1.25,
            w: 12.17,
            h: 1.75,
            sizing: { type: 'cover', w: 12.17, h: 1.75 },
          });
        }
        const totalW = 12.17;
        const gap = 0.25;
        const w = (totalW - gap * (cards.length - 1)) / cards.length;
        cards.forEach((b, idx) => {
          const cx = 0.58 + (cards.length - 1 - idx) * (w + gap);
          const { token, body } = extractMetricToken(b, idx);
          s.addShape(pptx.ShapeType.roundRect, {
            x: cx,
            y: topY,
            w,
            h: cardH,
            rectRadius: 0.14,
            fill: { color: palette.cardBg },
            line: { color: idx === 0 ? palette.accent : palette.cardBorder, width: 1.2 },
          });
          s.addText(token, {
            x: cx + 0.18,
            y: topY + 0.24,
            w: w - 0.36,
            h: 0.88,
            fontFace,
            fontSize: Math.round(38 * typo.titleScale),
            bold: typo.titleBold,
            color: palette.accent,
            align: typo.align,
            rtlMode: true,
          });
          s.addText(body, {
            x: cx + 0.18,
            y: topY + 1.2,
            w: w - 0.36,
            h: cardH - 1.38,
            fontFace,
            fontSize: Math.round(23 * typo.bodyScale),
            bold: typo.bodyBold,
            color: typo.bodyPptxHex,
            align: typo.align,
            valign: 'top',
            rtlMode: true,
          });
        });
      } else if (kind === 'timeline') {
        const steps = bullets.slice(0, 4);
        const hasImg = Boolean(slideItem.imageDataUrl);
        const areaW = hasImg ? 8.35 : 12.17;
        const areaX = hasImg ? 4.4 : 0.58;
        if (hasImg && slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: 0.58,
            y: 1.35,
            w: 3.55,
            h: 5.5,
            sizing: { type: 'cover', w: 3.55, h: 5.5 },
          });
        }
        // Horizontal spine
        s.addShape(pptx.ShapeType.rect, {
          x: areaX + 0.4,
          y: 2.02,
          w: areaW - 0.8,
          h: 0.06,
          fill: { color: palette.accent },
          line: { color: palette.accent, width: 0 },
        });
        const gap = 0.22;
        const cardW = (areaW - gap * (steps.length - 1)) / steps.length;
        steps.forEach((stepTxt, idx) => {
          const cx = areaX + (steps.length - 1 - idx) * (cardW + gap);
          s.addShape(pptx.ShapeType.ellipse, {
            x: cx + cardW / 2 - 0.26,
            y: 1.79,
            w: 0.52,
            h: 0.52,
            fill: { color: palette.accent },
            line: { color: palette.bg, width: 1.5 },
          });
          s.addText(String(idx + 1), {
            x: cx + cardW / 2 - 0.26,
            y: 1.79,
            w: 0.52,
            h: 0.52,
            fontFace: 'Tahoma',
            fontSize: 13,
            bold: true,
            color: deck.themeName === 'clean_sky' ? 'FFFFFF' : '0F172A',
            align: 'center',
            valign: 'middle',
          });
          s.addShape(pptx.ShapeType.roundRect, {
            x: cx,
            y: 2.65,
            w: cardW,
            h: 4.15,
            rectRadius: 0.12,
            fill: { color: palette.cardBg },
            line: { color: palette.cardBorder, width: 1 },
          });
          s.addText(stepTxt, {
            x: cx + 0.16,
            y: 2.85,
            w: cardW - 0.32,
            h: 3.75,
            fontFace,
            fontSize: Math.round(22 * typo.bodyScale),
            bold: typo.bodyBold,
            color: typo.bodyPptxHex,
            align: typo.align,
            valign: 'top',
            rtlMode: true,
          });
        });
      } else if (kind === 'comparison') {
        const half = Math.ceil(bullets.length / 2);
        const colRight = bullets.slice(0, half);
        const colLeft = bullets.slice(half);
        const hasImg = Boolean(slideItem.imageDataUrl);
        const topY = hasImg ? 3.25 : 1.38;
        const cardH = hasImg ? 3.65 : 5.45;
        if (hasImg && slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: 0.58,
            y: 1.25,
            w: 12.17,
            h: 1.78,
            sizing: { type: 'cover', w: 12.17, h: 1.78 },
          });
        }
        [
          { x: 6.82, items: colRight, border: palette.accent },
          { x: 0.58, items: colLeft.length ? colLeft : [slideItem.visualIdeaFa || slideItem.title], border: palette.badgeText },
        ].forEach((col) => {
          s.addShape(pptx.ShapeType.roundRect, {
            x: col.x,
            y: topY,
            w: 5.93,
            h: cardH,
            rectRadius: 0.14,
            fill: { color: palette.cardBg },
            line: { color: col.border, width: 1.3 },
          });
          s.addText(
            col.items.map((txt) => ({
              text: `◆  ${txt}`,
              options: {
                breakLine: true,
                fontFace,
                fontSize: Math.round(24 * typo.bodyScale),
                bold: typo.bodyBold,
                color: typo.bodyPptxHex,
                rtlMode: true,
                paraSpaceAfter: 14,
              },
            })),
            {
              x: col.x + 0.25,
              y: topY + 0.3,
              w: 5.43,
              h: cardH - 0.55,
              align: typo.align,
              valign: 'top',
              rtlMode: true,
            }
          );
        });
      } else if (kind === 'quote') {
        const hasImg = Boolean(slideItem.imageDataUrl);
        if (hasImg && slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: 0.58,
            y: 1.38,
            w: 4.35,
            h: 5.45,
            sizing: { type: 'cover', w: 4.35, h: 5.45 },
          });
        }
        const qX = hasImg ? 5.25 : 1.05;
        const qW = hasImg ? 7.5 : 11.23;
        s.addShape(pptx.ShapeType.roundRect, {
          x: qX,
          y: 1.38,
          w: qW,
          h: 5.45,
          rectRadius: 0.16,
          fill: { color: palette.cardBg },
          line: { color: palette.accent, width: 1.6 },
        });
        s.addText(`« ${bullets[0] || slideItem.title} »`, {
          x: qX + 0.4,
          y: 1.75,
          w: qW - 0.8,
          h: 2.75,
          fontFace,
          fontSize: Math.round(36 * typo.titleScale),
          bold: typo.titleBold,
          color: typo.titlePptxHex,
          align: 'center',
          valign: 'middle',
          rtlMode: true,
        });
        if (bullets.length > 1) {
          s.addText(
            bullets.slice(1).map((txt) => ({
              text: `• ${txt}`,
              options: {
                breakLine: true,
                fontFace,
                fontSize: Math.round(23 * typo.bodyScale),
                bold: typo.bodyBold,
                color: typo.bodyPptxHex,
                rtlMode: true,
                paraSpaceAfter: 10,
              },
            })),
            {
              x: qX + 0.4,
              y: 4.65,
              w: qW - 0.8,
              h: 1.9,
              align: typo.align,
              valign: 'top',
              rtlMode: true,
            }
          );
        }
      } else if (kind === 'split_banner') {
        if (slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: 0.58,
            y: 1.25,
            w: 12.17,
            h: 2.35,
            sizing: { type: 'cover', w: 12.17, h: 2.35 },
          });
        }
        const cols = bullets.slice(0, 3);
        const topY = slideItem.imageDataUrl ? 3.85 : 1.45;
        const cardH = slideItem.imageDataUrl ? 3.05 : 5.3;
        const gap = 0.25;
        const cardW = (12.17 - gap * (cols.length - 1)) / cols.length;
        cols.forEach((b, idx) => {
          const cx = 0.58 + (cols.length - 1 - idx) * (cardW + gap);
          s.addShape(pptx.ShapeType.roundRect, {
            x: cx,
            y: topY,
            w: cardW,
            h: cardH,
            rectRadius: 0.14,
            fill: { color: palette.cardBg },
            line: { color: palette.cardBorder, width: 1 },
          });
          s.addText(b, {
            x: cx + 0.2,
            y: topY + 0.25,
            w: cardW - 0.4,
            h: cardH - 0.5,
            fontFace,
            fontSize: Math.round(23 * typo.bodyScale),
            bold: typo.bodyBold,
            color: typo.bodyPptxHex,
            align: typo.align,
            valign: 'top',
            rtlMode: true,
          });
        });
      } else {
        // split_standard / split_flipped / closing
        const imageOnRight = kind === 'split_flipped';
        const textX = imageOnRight ? 0.58 : 5.95;
        const textW = 6.8;
        const imgX = imageOnRight ? 7.7 : 0.58;
        const imgW = 5.05;

        s.addShape(pptx.ShapeType.roundRect, {
          x: textX,
          y: 1.38,
          w: textW,
          h: 5.45,
          rectRadius: 0.14,
          fill: { color: palette.cardBg },
          line: { color: kind === 'closing' ? palette.accent : palette.cardBorder, width: 1.2 },
        });
        s.addText(
          bullets.map((b) => ({
            text: `◆  ${b}`,
            options: {
              breakLine: true,
              fontFace,
              fontSize: Math.round(26 * typo.bodyScale),
              bold: typo.bodyBold,
              color: typo.bodyPptxHex,
              rtlMode: true,
              paraSpaceAfter: 14,
            },
          })),
          {
            x: textX + 0.28,
            y: 1.72,
            w: textW - 0.56,
            h: 4.8,
            align: typo.align,
            valign: 'top',
            rtlMode: true,
          }
        );

        if (slideItem.imageDataUrl) {
          s.addImage({
            data: slideItem.imageDataUrl,
            x: imgX,
            y: 1.38,
            w: imgW,
            h: 5.45,
            sizing: { type: 'cover', w: imgW, h: 5.45 },
          });
        } else {
          s.addShape(pptx.ShapeType.roundRect, {
            x: imgX,
            y: 1.38,
            w: imgW,
            h: 5.45,
            rectRadius: 0.14,
            fill: { color: palette.cardBg },
            line: { color: palette.accent, width: 1.2, dashType: 'dash' },
          });
          s.addText(slideItem.visualIdeaFa || slideItem.title, {
            x: imgX + 0.25,
            y: 2.2,
            w: imgW - 0.5,
            h: 2.5,
            fontFace,
            fontSize: 13,
            color: palette.bodyColor,
            align: 'right',
            valign: 'top',
            rtlMode: true,
          });
        }
      }
    }

    if (slideItem.speakerNotes) {
      s.addNotes(slideItem.speakerNotes);
    }
  }

  const fileName = `${safeBaseFileName(deck.deckTitle, 'slides_deck')}_${Date.now()}.pptx`;
  await pptx.writeFile({ fileName });
  return fileName;
}

export async function exportDeckToDocxForCopilot(deck: PowerPointDeckData): Promise<string> {
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      bidirectional: true,
      children: [new TextRun({ text: deck.deckTitle || 'ارائه پاورپوینت', bold: true })],
    }),
  ];

  if (deck.deckSubtitle) {
    children.push(
      new Paragraph({
        bidirectional: true,
        spacing: { after: 200 },
        children: [new TextRun({ text: deck.deckSubtitle, italics: true })],
      })
    );
  }

  children.push(
    new Paragraph({
      bidirectional: true,
      spacing: { after: 260 },
      children: [
        new TextRun({
          text: `دستورالعمل کوپایلوت: این سند را به عنوان یک ارائه اسلایدی حرفه‌ای و گرافیکی در زبان فارسی (راست‌به‌چپ) با تصاویر متناسب برای هر اسلاید تبدیل کن. تم رنگی پیشنهادی: ${deck.themeName}`,
          bold: true,
        }),
      ],
    })
  );

  for (const slide of deck.slides) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        bidirectional: true,
        spacing: { before: 280, after: 120 },
        children: [new TextRun({ text: `اسلاید ${slide.slideNumber}: ${slide.title}`, bold: true })],
      })
    );

    children.push(
      new Paragraph({
        bidirectional: true,
        spacing: { after: 80 },
        children: [new TextRun({ text: `چیدمان پیشنهادی: ${slide.layout}`, color: '475569' })],
      })
    );

    for (const bullet of slide.bullets) {
      children.push(
        new Paragraph({
          bidirectional: true,
          bullet: { level: 0 },
          spacing: { after: 60 },
          children: [new TextRun({ text: bullet })],
        })
      );
    }

    if (slide.visualIdeaFa || slide.imagePrompt) {
      children.push(
        new Paragraph({
          bidirectional: true,
          spacing: { before: 80, after: 60 },
          children: [
            new TextRun({
              text: `پیشنهاد تصویر اسلاید: ${slide.visualIdeaFa}${slide.imagePrompt ? ` (${slide.imagePrompt})` : ''}`,
              italics: true,
              color: '1D4ED8',
            }),
          ],
        })
      );
    }

    if (slide.speakerNotes) {
      children.push(
        new Paragraph({
          bidirectional: true,
          spacing: { after: 160 },
          children: [
            new TextRun({
              text: `یادداشت گوینده: ${slide.speakerNotes}`,
              color: '334155',
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const fileName = `${safeBaseFileName(deck.deckTitle, 'copilot_outline')}_copilot_${Date.now()}.docx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileName;
}

function loadImageAsync(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export async function renderSlideGraphicCardDataUrl(
  slide: PowerPointSlideItem,
  deck: PowerPointDeckData,
  outputLanguage = 'Persian'
): Promise<string> {
  const W = 1600;
  const H = 900;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const palette = DECK_THEMES[deck.themeName] || DECK_THEMES.navy_gold;
  const isRtl =
    outputLanguage.includes('Persian') ||
    outputLanguage.includes('فارسی') ||
    outputLanguage.includes('Arabic') ||
    outputLanguage.includes('عربی') ||
    /[\u0600-\u06FF]/.test(slide.title || deck.deckTitle);

  const bgHex = `#${palette.bg}`;
  const bgEndHex = `#${palette.bgEnd}`;
  const cardHex = `#${palette.cardBg}`;
  const borderHex = `#${palette.cardBorder}`;
  const accentHex = `#${palette.accent}`;
  const typo = resolveSlideTypography(slide, deck, palette, isRtl);
  await ensureSlideFontLoaded(typo.fontKey);

  const titleHex = typo.titleHex;
  const bodyHex = typo.bodyHex;
  const mutedHex = `#${palette.mutedColor}`;
  const badgeBgHex = `#${palette.badgeBg}`;
  const badgeTextHex = `#${palette.badgeText}`;
  const kind = resolveSlideLayoutKind(slide.layout, slide.slideNumber, deck.slides.length);

  // Dynamic background gradient
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, bgHex);
  grad.addColorStop(1, bgEndHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Alternating ambient glow position per slide
  const glowX = slide.slideNumber % 2 === 0 ? W - 280 : 280;
  const glowY = slide.slideNumber % 3 === 0 ? H - 220 : 220;
  const glow = ctx.createRadialGradient(glowX, glowY, 40, glowX, glowY, 560);
  glow.addColorStop(0, `${accentHex}28`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural lines
  ctx.strokeStyle = `${borderHex}30`;
  ctx.lineWidth = 1;
  for (let gx = 80; gx < W; gx += 120) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 80; gy < H; gy += 120) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Top accent ribbon
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, W, 10);

  const fontPrimary = typo.cssStack;
  const titleWgt = typo.titleBold ? '800' : '500';
  const coverTitleWgt = typo.titleBold ? '900' : '600';
  const bodyWgt = typo.bodyBold ? '700' : '500';
  const resolvedAlignX = (boxLeft: number, boxWidth: number, padInner = 24): number => {
    if (typo.align === 'center') return boxLeft + boxWidth / 2;
    if (typo.align === 'right') return boxLeft + boxWidth - padInner;
    return boxLeft + padInner;
  };
  ctx.direction = isRtl ? 'rtl' : 'ltr';

  const embeddedImg = slide.imageDataUrl ? await loadImageAsync(slide.imageDataUrl) : null;
  const bullets = slide.bullets?.length ? slide.bullets : [slide.title];

  const drawFallbackVisualBlock = (vx: number, vy: number, vw: number, vh: number, label: string) => {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(vx, vy, vw, vh, 18);
    const vGrad = ctx.createLinearGradient(vx, vy, vx + vw, vy + vh);
    vGrad.addColorStop(0, badgeBgHex);
    vGrad.addColorStop(1, bgHex);
    ctx.fillStyle = vGrad;
    ctx.fill();
    ctx.strokeStyle = `${accentHex}88`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip();

    // Multi-bar geometric infographic pattern
    for (let i = 0; i < 5; i++) {
      const barH = 60 + ((slide.slideNumber * 37 + i * 43) % 160);
      const barW = Math.max(24, (vw - 140) / 7);
      const bx = vx + 55 + i * (barW + 18);
      ctx.fillStyle = i === 2 ? `${accentHex}AA` : `${accentHex}33`;
      ctx.beginPath();
      ctx.roundRect(bx, vy + vh * 0.56 - barH, barW, barH, 8);
      ctx.fill();
    }

    ctx.fillStyle = titleHex;
    ctx.font = `700 21px ${fontPrimary}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ideaLines = wrapCanvasText(ctx, label, vw - 64, 3);
    ideaLines.forEach((line, idx) => {
      ctx.fillText(line, vx + vw / 2, vy + vh * 0.76 + idx * 32);
    });
    ctx.restore();
  };

  const drawSlideHeader = () => {
    const padX = 64;
    const numBoxX = isRtl ? W - padX - 78 : padX;
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.roundRect(numBoxX, 42, 78, 54, 12);
    ctx.fill();

    ctx.fillStyle = deck.themeName === 'clean_sky' ? '#FFFFFF' : '#0F172A';
    ctx.font = `900 25px ${fontPrimary}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(slide.slideNumber).padStart(2, '0'), numBoxX + 39, 70);

    const headerTitlePx = Math.round(62 * typo.titleScale);
    ctx.fillStyle = titleHex;
    ctx.font = `${titleWgt} ${headerTitlePx}px ${fontPrimary}`;
    const slotLeft = isRtl ? padX + 205 : padX + 102;
    const slotW = W - padX * 2 - 315;
    ctx.textAlign = typo.align;
    ctx.textBaseline = 'middle';
    const headerTitleX = resolvedAlignX(slotLeft, slotW, 0);
    let headerLines = wrapCanvasText(ctx, slide.title, slotW, 2);
    if (headerLines.length > 1) {
      const compactPx = Math.round(44 * typo.titleScale);
      ctx.font = `${titleWgt} ${compactPx}px ${fontPrimary}`;
      headerLines = wrapCanvasText(ctx, slide.title, slotW, 2);
      ctx.fillText(headerLines[0] || '', headerTitleX, 46);
      if (headerLines[1]) {
        ctx.fillText(headerLines[1], headerTitleX, 92);
      }
    } else {
      ctx.fillText(headerLines[0] || slide.title, headerTitleX, 69);
    }

    ctx.fillStyle = badgeTextHex;
    ctx.font = `700 22px ${fontPrimary}`;
    ctx.textAlign = isRtl ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(slide.layout || kind, isRtl ? padX : W - padX, 69);

    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX, 122);
    ctx.lineTo(W - padX, 122);
    ctx.stroke();
  };

  if (kind === 'cover') {
    const pad = 64;
    const visualW = 540;
    const visualX = isRtl ? pad : W - pad - visualW;
    const textBoxLeft = isRtl ? pad + visualW + 48 : pad;
    const textMaxW = W - pad * 2 - visualW - 52;
    const coverTextX = resolvedAlignX(textBoxLeft, textMaxW, 0);

    if (embeddedImg) {
      drawCoverFittedImage(ctx, embeddedImg, visualX, 82, visualW, H - 164, 22, `${accentHex}99`);
      // Bottom caption scrim inside cover photo
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(visualX, 82, visualW, H - 164, 22);
      ctx.clip();
      const scrim = ctx.createLinearGradient(0, H - 230, 0, H - 82);
      scrim.addColorStop(0, 'rgba(0,0,0,0)');
      scrim.addColorStop(1, 'rgba(2,6,23,0.78)');
      ctx.fillStyle = scrim;
      ctx.fillRect(visualX, H - 230, visualW, 148);
      if (slide.imageSourceTitle) {
        ctx.fillStyle = '#E2E8F0';
        ctx.font = `500 18px ${fontPrimary}`;
        ctx.textAlign = 'center';
        ctx.fillText(slide.imageSourceTitle.slice(0, 48), visualX + visualW / 2, H - 108);
      }
      ctx.restore();
    } else {
      drawFallbackVisualBlock(visualX, 82, visualW, H - 164, slide.visualIdeaFa || deck.deckTitle);
    }

    ctx.textAlign = typo.align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = accentHex;
    ctx.font = `800 26px ${fontPrimary}`;
    ctx.fillText(
      isRtl ? `اسلاید ۱ از ${deck.slides.length} · ارائه هوشمند` : `SLIDE 1 OF ${deck.slides.length}`,
      coverTextX,
      86
    );

    const coverTitlePx = Math.round(78 * typo.titleScale);
    const coverTitleStep = Math.round(92 * typo.titleScale);
    ctx.fillStyle = titleHex;
    ctx.font = `${coverTitleWgt} ${coverTitlePx}px ${fontPrimary}`;
    const titleLines = wrapCanvasText(ctx, deck.deckTitle || slide.title, textMaxW, 2);
    let cursorY = 132;
    titleLines.forEach((line) => {
      ctx.fillText(line, coverTextX, cursorY);
      cursorY += coverTitleStep;
    });

    if (deck.deckSubtitle) {
      cursorY += 8;
      const subPx = Math.round(38 * typo.bodyScale);
      const subStep = Math.round(50 * typo.bodyScale);
      ctx.fillStyle = mutedHex;
      ctx.font = `${bodyWgt} ${subPx}px ${fontPrimary}`;
      const subLines = wrapCanvasText(ctx, deck.deckSubtitle, textMaxW, 2);
      subLines.forEach((line) => {
        ctx.fillText(line, coverTextX, cursorY);
        cursorY += subStep;
      });
    }

    const boxY = Math.min(Math.max(cursorY + 20, 420), 530);
    const boxX = textBoxLeft;
    ctx.fillStyle = cardHex;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, textMaxW, H - boxY - 76, 16);
    ctx.fill();
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 2;
    ctx.stroke();

    const coverBulPx = Math.round(36 * typo.bodyScale);
    const coverBulStep = Math.round(48 * typo.bodyScale);
    ctx.fillStyle = bodyHex;
    ctx.font = `${bodyWgt} ${coverBulPx}px ${fontPrimary}`;
    ctx.textAlign = typo.align;
    let bY = boxY + 22;
    const coverBulX = resolvedAlignX(boxX, textMaxW, 24);
    bullets.slice(0, 3).forEach((b) => {
      const bLines = wrapCanvasText(ctx, `◆  ${b}`, textMaxW - 48, 2);
      bLines.forEach((l) => {
        if (bY < H - 102) {
          ctx.fillText(l, coverBulX, bY);
          bY += coverBulStep;
        }
      });
      bY += 6;
    });
  } else if (kind === 'stat') {
    drawSlideHeader();
    const padX = 64;
    const cards = bullets.slice(0, 4);
    const hasImg = Boolean(embeddedImg);
    if (hasImg && embeddedImg) {
      drawCoverFittedImage(ctx, embeddedImg, padX, 144, W - padX * 2, 200, 16, `${accentHex}77`);
    }
    const cardTopY = hasImg ? 368 : 156;
    const cardH = H - cardTopY - 76;
    const gap = 22;
    const cardW = (W - padX * 2 - gap * (cards.length - 1)) / cards.length;

    cards.forEach((b, idx) => {
      const colPos = isRtl ? cards.length - 1 - idx : idx;
      const cx = padX + colPos * (cardW + gap);
      const { token, body } = extractMetricToken(b, idx);

      ctx.fillStyle = cardHex;
      ctx.beginPath();
      ctx.roundRect(cx, cardTopY, cardW, cardH, 18);
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? accentHex : borderHex;
      ctx.lineWidth = idx === 0 ? 2.5 : 1.5;
      ctx.stroke();

      // Top accent meter strip
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      ctx.roundRect(cx + 22, cardTopY + 24, Math.max(48, (cardW - 44) * (0.45 + ((idx + 1) % 3) * 0.22)), 7, 4);
      ctx.fill();

      // Big KPI Token
      const statTokenPx = Math.round((token.length > 9 ? 54 : 68) * typo.titleScale);
      ctx.fillStyle = accentHex;
      ctx.font = `${coverTitleWgt} ${statTokenPx}px ${fontPrimary}`;
      ctx.textAlign = typo.align;
      ctx.textBaseline = 'top';
      ctx.fillText(token, resolvedAlignX(cx, cardW, 22), cardTopY + 46);

      // Metric Detail Text
      const statBodyPx = Math.round((cards.length >= 4 ? 34 : 38) * typo.bodyScale);
      const statBodyStep = Math.round(46 * typo.bodyScale);
      ctx.fillStyle = bodyHex;
      ctx.font = `${bodyWgt} ${statBodyPx}px ${fontPrimary}`;
      const lines = wrapCanvasText(ctx, body, cardW - 44, hasImg ? 5 : 7);
      let ty = cardTopY + 132;
      const textX = resolvedAlignX(cx, cardW, 22);
      lines.forEach((line) => {
        if (ty < cardTopY + cardH - 42) {
          ctx.fillText(line, textX, ty);
          ty += statBodyStep;
        }
      });
    });
  } else if (kind === 'timeline') {
    drawSlideHeader();
    const padX = 64;
    const steps = bullets.slice(0, 4);
    const hasImg = Boolean(embeddedImg);
    const imgW = hasImg ? 380 : 0;
    const areaW = hasImg ? W - padX * 2 - imgW - 30 : W - padX * 2;
    const areaX = hasImg ? (isRtl ? padX + imgW + 30 : padX) : padX;

    if (hasImg && embeddedImg) {
      const imgX = isRtl ? padX : W - padX - imgW;
      drawCoverFittedImage(ctx, embeddedImg, imgX, 152, imgW, H - 228, 18, `${accentHex}88`);
    }

    // Horizontal Spine Line
    const spineY = 216;
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(areaX + 40, spineY);
    ctx.lineTo(areaX + areaW - 40, spineY);
    ctx.stroke();

    const gap = 20;
    const cardW = (areaW - gap * (steps.length - 1)) / steps.length;
    const cardTopY = 278;
    const cardH = H - cardTopY - 76;

    steps.forEach((stepTxt, idx) => {
      const colPos = isRtl ? steps.length - 1 - idx : idx;
      const cx = areaX + colPos * (cardW + gap);
      const centerX = cx + cardW / 2;

      // Node Circle
      ctx.fillStyle = accentHex;
      ctx.beginPath();
      ctx.arc(centerX, spineY, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = bgHex;
      ctx.stroke();

      ctx.fillStyle = deck.themeName === 'clean_sky' ? '#FFFFFF' : '#0F172A';
      ctx.font = `900 28px ${fontPrimary}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), centerX, spineY + 1);

      // Step Card
      ctx.fillStyle = cardHex;
      ctx.beginPath();
      ctx.roundRect(cx, cardTopY, cardW, cardH, 16);
      ctx.fill();
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const stepPx = Math.round((steps.length >= 4 ? 34 : 38) * typo.bodyScale);
      const stepStep = Math.round(46 * typo.bodyScale);
      ctx.fillStyle = bodyHex;
      ctx.font = `${bodyWgt} ${stepPx}px ${fontPrimary}`;
      ctx.textAlign = typo.align;
      ctx.textBaseline = 'top';
      const lines = wrapCanvasText(ctx, stepTxt, cardW - 36, 8);
      let sy = cardTopY + 26;
      const stepX = resolvedAlignX(cx, cardW, 18);
      lines.forEach((line) => {
        if (sy < cardTopY + cardH - 42) {
          ctx.fillText(line, stepX, sy);
          sy += stepStep;
        }
      });
    });
  } else if (kind === 'comparison') {
    drawSlideHeader();
    const padX = 64;
    const hasImg = Boolean(embeddedImg);
    if (hasImg && embeddedImg) {
      drawCoverFittedImage(ctx, embeddedImg, padX, 142, W - padX * 2, 190, 16, `${accentHex}77`);
    }
    const topY = hasImg ? 356 : 154;
    const colH = H - topY - 76;
    const colW = (W - padX * 2 - 44) / 2;
    const rightColX = W - padX - colW;
    const leftColX = padX;

    const half = Math.ceil(bullets.length / 2);
    const groupA = bullets.slice(0, half);
    const groupB = bullets.slice(half);

    const columns = [
      {
        x: isRtl ? rightColX : leftColX,
        items: groupA,
        heading: isRtl ? 'محور اول' : 'Perspective A',
        headBg: accentHex,
        headText: deck.themeName === 'clean_sky' ? '#FFFFFF' : '#0F172A',
      },
      {
        x: isRtl ? leftColX : rightColX,
        items: groupB.length ? groupB : [slide.visualIdeaFa || slide.title],
        heading: isRtl ? 'محور دوم' : 'Perspective B',
        headBg: badgeBgHex,
        headText: badgeTextHex,
      },
    ];

    columns.forEach((col) => {
      ctx.fillStyle = cardHex;
      ctx.beginPath();
      ctx.roundRect(col.x, topY, colW, colH, 18);
      ctx.fill();
      ctx.strokeStyle = col.headBg;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Column header band
      ctx.fillStyle = col.headBg;
      ctx.beginPath();
      ctx.roundRect(col.x + 18, topY + 16, colW - 36, 52, 10);
      ctx.fill();

      ctx.fillStyle = col.headText;
      ctx.font = `800 30px ${fontPrimary}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(col.heading, col.x + colW / 2, topY + 42);

      const compBodyPx = Math.round((hasImg ? 35 : 40) * typo.bodyScale);
      const compStep = Math.round((hasImg ? 45 : 52) * typo.bodyScale);
      ctx.fillStyle = bodyHex;
      ctx.font = `${bodyWgt} ${compBodyPx}px ${fontPrimary}`;
      ctx.textAlign = typo.align;
      ctx.textBaseline = 'top';
      let cy = topY + 86;
      const compTextX = resolvedAlignX(col.x, colW, 24);
      col.items.forEach((txt) => {
        const lines = wrapCanvasText(ctx, `◆  ${txt}`, colW - 48, 3);
        lines.forEach((l) => {
          if (cy < topY + colH - 42) {
            ctx.fillText(l, compTextX, cy);
            cy += compStep;
          }
        });
        cy += 10;
      });
    });

    // Center VS badge
    ctx.fillStyle = bgHex;
    ctx.beginPath();
    ctx.arc(W / 2, topY + colH / 2, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = accentHex;
    ctx.font = `900 22px ${fontPrimary}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', W / 2, topY + colH / 2 + 1);
  } else if (kind === 'quote') {
    drawSlideHeader();
    const padX = 64;
    const hasImg = Boolean(embeddedImg);
    const imgW = hasImg ? 460 : 0;
    const qX = hasImg ? (isRtl ? padX + imgW + 36 : padX) : padX;
    const qW = hasImg ? W - padX * 2 - imgW - 36 : W - padX * 2;
    const qY = 152;
    const qH = H - qY - 76;

    if (hasImg && embeddedImg) {
      const imgX = isRtl ? padX : W - padX - imgW;
      drawCoverFittedImage(ctx, embeddedImg, imgX, qY, imgW, qH, 20, `${accentHex}99`);
    }

    ctx.fillStyle = cardHex;
    ctx.beginPath();
    ctx.roundRect(qX, qY, qW, qH, 22);
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Giant quote mark glyph
    ctx.fillStyle = `${accentHex}33`;
    ctx.font = `900 130px ${fontPrimary}`;
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('«', isRtl ? qX + qW - 30 : qX + 30, qY + 6);

    // Main Quote Statement
    const quotePx = Math.round(56 * typo.titleScale);
    const quoteStep = Math.round(72 * typo.titleScale);
    ctx.fillStyle = titleHex;
    ctx.font = `${titleWgt} ${quotePx}px ${fontPrimary}`;
    ctx.textAlign = typo.textAlignSetting === 'auto' ? 'center' : typo.align;
    ctx.textBaseline = 'top';
    const quoteLines = wrapCanvasText(ctx, bullets[0] || slide.title, qW - 96, 3);
    let qTextY = qY + 86;
    const quoteX = typo.textAlignSetting === 'auto' ? qX + qW / 2 : resolvedAlignX(qX, qW, 48);
    quoteLines.forEach((line) => {
      ctx.fillText(line, quoteX, qTextY);
      qTextY += quoteStep;
    });

    if (bullets.length > 1) {
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(qX + 80, qTextY + 14);
      ctx.lineTo(qX + qW - 80, qTextY + 14);
      ctx.stroke();

      const qBodyPx = Math.round(36 * typo.bodyScale);
      const qBodyStep = Math.round(48 * typo.bodyScale);
      ctx.fillStyle = bodyHex;
      ctx.font = `${bodyWgt} ${qBodyPx}px ${fontPrimary}`;
      ctx.textAlign = typo.align;
      let subY = qTextY + 36;
      const qSubX = resolvedAlignX(qX, qW, 48);
      bullets.slice(1, 4).forEach((b) => {
        const subLines = wrapCanvasText(ctx, `• ${b}`, qW - 96, 2);
        subLines.forEach((l) => {
          if (subY < qY + qH - 42) {
            ctx.fillText(l, qSubX, subY);
            subY += qBodyStep;
          }
        });
        subY += 6;
      });
    }
  } else if (kind === 'split_banner') {
    drawSlideHeader();
    const padX = 64;
    const bannerH = embeddedImg ? 245 : 175;
    if (embeddedImg) {
      drawCoverFittedImage(ctx, embeddedImg, padX, 142, W - padX * 2, bannerH, 18, `${accentHex}88`);
    } else {
      drawFallbackVisualBlock(padX, 142, W - padX * 2, bannerH, slide.visualIdeaFa || slide.title);
    }

    const cols = bullets.slice(0, 3);
    const cardsY = 142 + bannerH + 24;
    const cardH = H - cardsY - 74;
    const gap = 22;
    const cardW = (W - padX * 2 - gap * (cols.length - 1)) / cols.length;

    cols.forEach((b, idx) => {
      const colPos = isRtl ? cols.length - 1 - idx : idx;
      const cx = padX + colPos * (cardW + gap);

      ctx.fillStyle = cardHex;
      ctx.beginPath();
      ctx.roundRect(cx, cardsY, cardW, cardH, 16);
      ctx.fill();
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const bannerNumX = resolvedAlignX(cx, cardW, 22);
      ctx.fillStyle = accentHex;
      ctx.font = `900 34px ${fontPrimary}`;
      ctx.textAlign = typo.align;
      ctx.textBaseline = 'top';
      ctx.fillText(`0${idx + 1}`, bannerNumX, cardsY + 18);

      const bannerBodyPx = Math.round(36 * typo.bodyScale);
      const bannerStep = Math.round(48 * typo.bodyScale);
      ctx.fillStyle = bodyHex;
      ctx.font = `${bodyWgt} ${bannerBodyPx}px ${fontPrimary}`;
      const lines = wrapCanvasText(ctx, b, cardW - 44, 5);
      let ty = cardsY + 68;
      lines.forEach((line) => {
        if (ty < cardsY + cardH - 42) {
          ctx.fillText(line, bannerNumX, ty);
          ty += bannerStep;
        }
      });
    });
  } else {
    // split_standard / split_flipped / closing
    drawSlideHeader();
    const padX = 64;
    const visualW = 520;
    const gap = 34;
    const textCardW = W - padX * 2 - visualW - gap;
    const colY = 148;
    const colH = H - colY - 74;

    const imageOnRightSide = kind === 'split_flipped';
    const visualX = imageOnRightSide
      ? isRtl
        ? W - padX - visualW
        : padX
      : isRtl
        ? padX
        : W - padX - visualW;
    const textCardX = imageOnRightSide
      ? isRtl
        ? padX
        : padX + visualW + gap
      : isRtl
        ? W - padX - textCardW
        : padX;

    // Text Card
    ctx.fillStyle = cardHex;
    ctx.beginPath();
    ctx.roundRect(textCardX, colY, textCardW, colH, 18);
    ctx.fill();
    ctx.strokeStyle = kind === 'closing' ? accentHex : borderHex;
    ctx.lineWidth = kind === 'closing' ? 2.5 : 2;
    ctx.stroke();

    ctx.textAlign = typo.align;
    ctx.textBaseline = 'top';
    const bulletStartX = resolvedAlignX(textCardX, textCardW, 30);
    const bulletMaxW = textCardW - 60;
    let curY = colY + 28;
    const isDense = bullets.length > 4 || bullets.some((b) => b.length > 90);
    const baseBodyPx = isDense ? 38 : 44;
    const bodyFontSize = Math.round(baseBodyPx * typo.bodyScale);
    const lineH = Math.round((isDense ? 48 : 56) * typo.bodyScale);

    bullets.forEach((b, idx) => {
      if (curY > colY + colH - 56) return;
      if (typo.align === 'center') {
        ctx.fillStyle = bodyHex;
        ctx.font = `${bodyWgt} ${bodyFontSize}px ${fontPrimary}`;
        const wrapped = wrapCanvasText(ctx, `◆  ${b}`, bulletMaxW, isDense ? 3 : 3);
        wrapped.forEach((wLine) => {
          if (curY <= colY + colH - 46) {
            ctx.fillText(wLine, bulletStartX, curY);
            curY += lineH;
          }
        });
      } else {
        ctx.fillStyle = accentHex;
        ctx.font = `800 ${bodyFontSize}px ${fontPrimary}`;
        ctx.fillText(`${idx + 1}.`, bulletStartX, curY);

        ctx.fillStyle = bodyHex;
        ctx.font = `${bodyWgt} ${bodyFontSize}px ${fontPrimary}`;
        const textOffset = typo.align === 'right' ? bulletStartX - 50 : bulletStartX + 50;
        const wrapped = wrapCanvasText(ctx, b, bulletMaxW - 54, isDense ? 3 : 3);
        wrapped.forEach((wLine) => {
          if (curY <= colY + colH - 46) {
            ctx.fillText(wLine, textOffset, curY);
            curY += lineH;
          }
        });
      }
      curY += isDense ? 10 : 14;
    });

    if (embeddedImg) {
      drawCoverFittedImage(ctx, embeddedImg, visualX, colY, visualW, colH, 18, `${accentHex}99`);
    } else {
      drawFallbackVisualBlock(visualX, colY, visualW, colH, slide.visualIdeaFa || slide.title);
    }
  }

  // Quiet Footer
  ctx.fillStyle = mutedHex;
  ctx.font = `600 22px ${fontPrimary}`;
  ctx.textAlign = isRtl ? 'right' : 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(deck.deckTitle || '', isRtl ? W - 64 : 64, H - 20);

  ctx.textAlign = isRtl ? 'left' : 'right';
  ctx.fillText(`${slide.slideNumber} / ${deck.slides.length}`, isRtl ? 64 : W - 64, H - 20);

  return canvas.toDataURL('image/jpeg', 0.92);
}

export async function exportDeckToPdf(
  deck: PowerPointDeckData,
  outputLanguage = 'Persian'
): Promise<string> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: [960, 540],
  });

  for (let i = 0; i < deck.slides.length; i++) {
    const slide = deck.slides[i];
    const dataUrl =
      slide.visualCardDataUrl ||
      (await renderSlideGraphicCardDataUrl(slide, deck, outputLanguage));
    if (i > 0) {
      doc.addPage([960, 540], 'landscape');
    }
    if (dataUrl) {
      doc.addImage(dataUrl, 'JPEG', 0, 0, 960, 540, undefined, 'FAST');
    }
  }

  const fileName = `${safeBaseFileName(deck.deckTitle, 'slides_deck')}_${Date.now()}.pdf`;
  doc.save(fileName);
  return fileName;
}

export async function exportDeckToVisualPptx(
  deck: PowerPointDeckData,
  outputLanguage = 'Persian'
): Promise<string> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.rtlMode = true;
  pptx.title = deck.deckTitle || 'Visual Presentation';
  pptx.subject = deck.deckSubtitle || '';

  for (const slideItem of deck.slides) {
    const dataUrl =
      slideItem.visualCardDataUrl ||
      (await renderSlideGraphicCardDataUrl(slideItem, deck, outputLanguage));
    const s = pptx.addSlide();
    if (dataUrl) {
      s.addImage({
        data: dataUrl,
        x: 0,
        y: 0,
        w: 13.333,
        h: 7.5,
      });
    }
    if (slideItem.speakerNotes) {
      s.addNotes(slideItem.speakerNotes);
    }
  }

  const fileName = `${safeBaseFileName(deck.deckTitle, 'visual_slides')}_visual_${Date.now()}.pptx`;
  await pptx.writeFile({ fileName });
  return fileName;
}
