import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  DeckThemeName,
  PersonaConfig,
  PowerPointDeckData,
  PowerPointSlideItem,
  ProjectMemory,
  SlideDeckFormat,
  SlideDeckLength,
  SlideGraphicDraft,
  SlideOutlineItem,
  SlideTextAlign,
  SlideTextStyle,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  GeneratePart,
  callAiGenerate,
  callAiPodcastAudio,
  cleanJsonResponseText,
  decodeBase64AudioToBuffer,
  encodeMp3FromAudioBuffer,
  encodeWavFromAudioBuffer,
  fetchSlideWebImages,
  formatSecToMmSsMs,
  resolveInputContent,
  safeParseAiJsonObject,
} from '../utils/apiClient';
import {
  DECK_THEMES,
  SLIDE_FONT_CHOICES,
  exportDeckToDocxForCopilot,
  exportDeckToPdf,
  exportDeckToPptx,
  exportDeckToVisualPptx,
  renderSlideGraphicCardDataUrl,
} from '../utils/powerpointExport';

interface PodcastTurn {
  id: string;
  speaker: 'Host' | 'Guest';
  text: string;
}

interface TurnTimeRange {
  id: string;
  startSec: number;
  endSec: number;
}

function formatMmSs(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeTurnTimeRanges(turns: PodcastTurn[], audioBuffer: AudioBuffer): TurnTimeRange[] {
  if (!turns.length || !audioBuffer || audioBuffer.duration <= 0) return [];
  const totalDur = audioBuffer.duration;
  if (turns.length === 1) {
    return [{ id: turns[0].id, startSec: 0, endSec: totalDur }];
  }

  // محاسبه وزن تقریبی مدت زمان هر خط بر اساس تعداد کاراکتر، مکث علائم نگارشی و تغییر گوینده
  const weights = turns.map((turn, idx) => {
    const trimmed = turn.text.trim();
    const charCount = Math.max(4, trimmed.replace(/\s+/g, '').length);
    const majorPauses = (trimmed.match(/[.!؟؛\n]/g) || []).length * 6;
    const minorPauses = (trimmed.match(/[،,:]/g) || []).length * 2.5;
    const speakerSwitchBonus = idx > 0 && turns[idx - 1].speaker !== turn.speaker ? 5 : 0;
    return charCount + majorPauses + minorPauses + speakerSwitchBonus;
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const boundaries: number[] = [0];
  let accWeight = 0;
  for (let i = 0; i < weights.length - 1; i++) {
    accWeight += weights[i];
    boundaries.push((accWeight / totalWeight) * totalDur);
  }
  boundaries.push(totalDur);

  // هم‌ترازی دقیق مرزها با سکوت‌های واقعی بین جملات و گویندگان در فایل صوتی
  try {
    const channelData = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;
    const winSamples = Math.max(128, Math.floor(sampleRate * 0.045));
    const hopSamples = Math.max(64, Math.floor(sampleRate * 0.015));

    for (let i = 1; i < boundaries.length - 1; i++) {
      const predSec = boundaries[i];
      const prevBound = boundaries[i - 1];
      const nextBound = boundaries[i + 1];
      const minTurnDur = Math.min(0.55, (nextBound - prevBound) * 0.25);
      const searchStartSec = Math.max(prevBound + minTurnDur, predSec - 1.35);
      const searchEndSec = Math.min(nextBound - minTurnDur, predSec + 1.35);
      if (searchEndSec <= searchStartSec + 0.05) continue;

      const startSample = Math.max(0, Math.floor(searchStartSec * sampleRate));
      const endSample = Math.min(channelData.length - winSamples, Math.floor(searchEndSec * sampleRate));
      if (endSample <= startSample) continue;

      let bestSec = predSec;
      let bestScore = Number.POSITIVE_INFINITY;
      for (let s = startSample; s <= endSample; s += hopSamples) {
        let sumSq = 0;
        for (let k = 0; k < winSamples; k++) {
          const v = channelData[s + k];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / winSamples);
        const candSec = (s + winSamples * 0.5) / sampleRate;
        const distPenalty = 1 + Math.abs(candSec - predSec) * 0.35;
        const score = rms * distPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestSec = candSec;
        }
      }
      boundaries[i] = bestSec;
    }
  } catch {
    // در صورت خطا از همان مرزهای وزنی استفاده می‌شود
  }

  return turns.map((turn, idx) => ({
    id: turn.id,
    startSec: boundaries[idx],
    endSec: boundaries[idx + 1],
  }));
}

type AudioFormatKey =
  | 'deep_dive'
  | 'brief'
  | 'critique'
  | 'debate'
  | 'solo_analysis'
  | 'news_solo'
  | 'news_duo'
  | 'narrative_doc';

type SpeakerMode = 'solo' | 'dual';
type LengthPreset = 'short' | 'default' | 'long';
type DeliveryToneKey = 'natural' | 'news' | 'emotional' | 'epic' | 'calm';

interface DeliveryToneDef {
  key: DeliveryToneKey;
  label: string;
  scriptPrompt: string;
}

const DELIVERY_TONES: DeliveryToneDef[] = [
  {
    key: 'natural',
    label: 'طبیعی و روان',
    scriptPrompt:
      'Tone: Natural, fluent, conversational and crystal-clear spoken Iranian Persian without stiffness or exaggeration.',
  },
  {
    key: 'news',
    label: 'گوینده خبر رسمی و جدی',
    scriptPrompt:
      'Tone: Formal, authoritative, serious Iranian Persian TV/radio newsroom broadcast style—crisp, objective, dignified phrasing.',
  },
  {
    key: 'emotional',
    label: 'احساسی، گرم و همدلانه',
    scriptPrompt:
      'Tone: Warm, heartfelt, empathetic and human-centered Persian phrasing that conveys genuine feeling gently while staying 100% factual.',
  },
  {
    key: 'epic',
    label: 'حماسی، قاطع و پرقدرت',
    scriptPrompt:
      'Tone: Strong, decisive, resonant and high-impact Persian delivery with short punchy sentences and authoritative rhythm.',
  },
  {
    key: 'calm',
    label: 'آرام، شمرده و پادکستی',
    scriptPrompt:
      'Tone: Calm, measured, thoughtful and unhurried podcast/documentary cadence with clear pauses and smooth transitions.',
  },
];

function cleanIncomingNewsText(raw: string): string {
  const trimmed = raw.trim();
  const marker = '📝 متن پیاده‌شده از ویدیو:';
  const idx = trimmed.indexOf(marker);
  const pure = idx !== -1 ? trimmed.slice(idx + marker.length).trim() : trimmed;
  return pure.replace(/\[بخش\s+\d+\s*•[^\]]+\]\s*/g, ' ').trim();
}

type SuiteToolKey =
  | 'video_script'
  | 'x_thread'
  | 'ig_carousel'
  | 'newsletter'
  | 'interview_qa'
  | 'fact_summary'
  | 'youtube_monologue'
  | 'news_anchor_text'
  | 'telegram_post'
  | 'timeline_brief'
  | 'powerpoint_copilot';

interface GeminiContentLabProps {
  newsInput: string;
  newsImageBase64: string | null;
  newsImageMime: string;
  newsVideoFrames: string[];
  activePersona: PersonaConfig;
  projectMemory: ProjectMemory;
  activeGeminiModel: string;
  todayEstimatedTokens?: number;
  dailyTokenLimit?: number;
  resetSignal?: number;
  embedded?: boolean;
  onSendToTts: (text: string) => void;
  onSendSlideToImageTools?: (draft: SlideGraphicDraft) => void;
  attachedSlideImages?: Record<number, string>;
  onAttachSlideImage?: (slideNumber: number, dataUrl: string) => void;
  onClearSlideImage?: (slideNumber: number) => void;
  onRecordUsage: (prompts: number, usageOrTokens: number | TokenUsagePayload, providerOverride?: AiProvider) => void;
  onNotify: (msg: string) => void;
}

const VOICE_CHOICES = [
  { id: 'Puck', label: '👨 آرش (Puck • پرانرژی)' },
  { id: 'Kore', label: '👩 سارا (Kore • رسا و خبری)' },
  { id: 'Charon', label: '🧔 کیان (Charon • بم و مستند)' },
  { id: 'Aoede', label: '👩‍💼 نگار (Aoede • گرم و روایی)' },
  { id: 'Fenrir', label: '🎙️ سپهر (Fenrir • قاطع)' },
  { id: 'Leda', label: '🌸 ترانه (Leda • مدرن)' },
];

interface AudioFormatDef {
  key: AudioFormatKey;
  group: 'notebook' | 'studio';
  title: string;
  subtitle: string;
  desc: string;
  defaultSpeakers: SpeakerMode;
  promptDirection: string;
}

const AUDIO_FORMATS: AudioFormatDef[] = [
  {
    key: 'deep_dive',
    group: 'notebook',
    title: '🎧 کندوکاو عمیق (Deep Dive)',
    subtitle: 'دو مجری هم‌تراز • غیر سوال‌وجوابی',
    desc: 'گفت‌وگوی زنده دو مجری که موضوعات منابع را می‌شکافند، به هم ربط می‌دهند و تحلیل روایی می‌سازند.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Deep Dive". Two equally informed co-hosts (Host and Guest) unpack the core story, connect hidden dots, and react naturally to each other insights ("دقیقاً و نکته جالب‌تر اینجاست...", "اگه کنار اتفاق قبلی بذاریم..."). Strictly AVOID stiff interviewer Q&A patterns.',
  },
  {
    key: 'brief',
    group: 'notebook',
    title: '⚡ مرور سریع و موجز (Brief)',
    subtitle: 'خلاصه فشرده • درک سریع',
    desc: 'چکیده کوتاه، سرراست و سریع برای انتقال فوری ایده‌های اصلی و هسته خبر در کمترین زمان.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: NotebookLM-style "Brief". Deliver a tight, crisp, zero-fluff executive audio overview capturing the core essence and 3 key takeaways immediately.',
  },
  {
    key: 'critique',
    group: 'notebook',
    title: '🔍 نقد و بررسی تخصصی (Critique)',
    subtitle: 'ارزیابی کارشناسی و سازنده',
    desc: 'بررسی دقیق نقاط قوت، زوایای پنهان، ابهام‌ها و پیشنهادهای سازنده برای ارتقای کیفیت و دقت محتوا.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Critique". Expert constructive review examining what the source proves strongly, what angles/evidence are missing or ambiguous, framing quality, and actionable suggestions—delivered collaboratively, not as generic Q&A.',
  },
  {
    key: 'debate',
    group: 'notebook',
    title: '⚖️ مناظره فکری (Debate)',
    subtitle: 'تقابل دو دیدگاه سنجیده',
    desc: 'مناظره‌ای اندیشمندانه بین دو گوینده برای روشن‌شدن زوایای متقابل، پیامدها و استدلال‌های متفاوت موضوع.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: NotebookLM-style "Debate". Two thoughtful commentators represent distinct reasoned perspectives grounded strictly in the facts/trade-offs of the source—challenging each other respectfully with arguments rather than interview questions.',
  },
  {
    key: 'solo_analysis',
    group: 'studio',
    title: '🎙️ تحلیل یک‌نفره عمیق',
    subtitle: 'مونولوگ تحلیلی تک‌گوینده',
    desc: 'تحلیل پیوسته و منسجم توسط یک تحلیلگر ارشد (مقدمه کوبنده، شکافت لایه‌ها، پیامدها و نتیجه‌گیری).',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Solo Deep Analysis Monologue. One authoritative Persian analyst speaks continuously across cohesive narrative segments: strong opening hook, deep factual unpacking, strategic context, and crisp conclusion. All turns strictly spoken by Host.',
  },
  {
    key: 'news_solo',
    group: 'studio',
    title: '📺 گویندگی خبر تک‌نفره',
    subtitle: 'بخش خبری رسمی استودیو',
    desc: 'قرائت حرفه‌ای و دقیق اخبار توسط یک گوینده خبر؛ شامل تیتر فوری، لید رسمی و مشروح گزارش.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Formal Single News Anchor Broadcast. Professional Iranian broadcast news delivery: breaking/main headline, crisp lead paragraph, structured factual details, and clean sign-off. No casual banter. All turns strictly spoken by Host.',
  },
  {
    key: 'news_duo',
    group: 'studio',
    title: '📡 گویندگی خبر دو‌نفره',
    subtitle: 'دو گوینده اتاق خبر',
    desc: 'اجرای نوبتی و هماهنگ دو گوینده استودیو که بخش‌های خبر، آمار و جزئیات را تکمیل می‌کنند.',
    defaultSpeakers: 'dual',
    promptDirection:
      'Format: Dual Studio News Anchors (co-anchoring broadcast). Host and Guest alternate delivering newsroom segments seamlessly (lead anchor reads headline & core event; co-anchor delivers factual details, figures & context; lead closes bulletin). Strictly NO Q&A interview.',
  },
  {
    key: 'narrative_doc',
    group: 'studio',
    title: '🎬 روایت مستند و داستانی',
    subtitle: 'داستان‌گویی مستندگونه',
    desc: 'روایت گرم، صحنه‌پردازانه و شنیدنی برای پادکست‌های روایی، گزارش‌های میدانی یا ویدیوهای مستند.',
    defaultSpeakers: 'solo',
    promptDirection:
      'Format: Documentary & Human Narrative. Evocative, vivid, well-paced Persian storytelling faithfully grounded in the real events/details of the source.',
  },
];

const SUITE_TOOLS: Array<{ key: SuiteToolKey; title: string; badge: string; instruction: string }> = [
  {
    key: 'video_script',
    title: '🎬 سناریوی ویدیو / ریلز',
    badge: 'پلاتو + تصویر پیشنهادی',
    instruction:
      'Write a complete, production-ready Persian short-form or YouTube video script based strictly on the input content: (1) 3-second attention-grabbing opening hook, (2) spoken narrator script in short natural sentences, (3) matching B-Roll/visual cues in brackets, and (4) closing CTA.',
  },
  {
    key: 'youtube_monologue',
    title: '🎥 تحلیل ویدیویی یوتیوب (تک‌نفره)',
    badge: 'پیشنهادی • مونولوگ ۵ دقیقه‌ای',
    instruction:
      'Write a comprehensive, engaging solo Persian YouTube commentary/analysis script strictly grounded in the source: strong opening hook, structured chapter-by-chapter analysis ([فصل ۱], [فصل ۲], ...), evidence walkthrough, and thoughtful closing remark.',
  },
  {
    key: 'news_anchor_text',
    title: '📺 متن استاندارد گوینده خبر',
    badge: 'پیشنهادی • اتاق خبر (تک/دونفره)',
    instruction:
      'Write a broadcast-ready Persian TV/Radio news bulletin script strictly from the facts: [تیتر اول], [لید خبر], [مشروح گزارش با نشانه‌گذاری تنفس گوینده], and [جمع‌بندی پایان بخش] suitable for immediate reading on air or in the TTS studio.',
  },
  {
    key: 'x_thread',
    title: '🧵 رشته‌توییت حرفه‌ای ایکس',
    badge: '۶ تا ۸ توییت متصل',
    instruction:
      'Write a cohesive 6 to 8 post Persian X (Twitter) thread strictly grounded in the input facts: Tweet 1 with a strong hook, middle tweets unpacking key verified angles, and a final concluding tweet. Number each tweet (1/..., 2/...).',
  },
  {
    key: 'ig_carousel',
    title: '📱 کاروسل اینستاگرام',
    badge: 'اسلاید به اسلاید + کپشن',
    instruction:
      'Create a structured Persian Instagram Carousel breakdown strictly from the input content: Slide 1 (Cover Title & Hook), Slides 2-6 (short punchy headline + concise 2-line body per slide), Slide 7 (Closing takeaway), followed by a clean Instagram caption and relevant hashtags.',
  },
  {
    key: 'telegram_post',
    title: '✈️ گزارش آماده کانال تلگرام',
    badge: 'پیشنهادی • خوانش سریع و مرتب',
    instruction:
      'Create a cleanly formatted Persian Telegram channel post strictly based on the source: bold headline, concise bullet-point summary of key facts, 2-sentence analytical takeaway, and clean topic hashtags.',
  },
  {
    key: 'newsletter',
    title: '📰 گزارش و خبرنامه تحلیلی',
    badge: 'تیتر + لید + بدنه کامل',
    instruction:
      'Write a polished, well-structured Persian analytical article / newsletter issue strictly based on the input facts: strong headline, journalistic lead paragraph, clear subheadings, and concise conclusion.',
  },
  {
    key: 'timeline_brief',
    title: '⏳ خط زمانی و چشم‌انداز',
    badge: 'پیشنهادی • توالی وقایع',
    instruction:
      'Extract a crisp chronological timeline of events/facts present in the source in Persian, followed by strictly grounded upcoming watchpoints/questions (without inventing unstated claims).',
  },
  {
    key: 'interview_qa',
    title: '❓ سوالات مصاحبه و چالش',
    badge: 'پرسش کلیدی + محور پاسخ',
    instruction:
      'Generate 6 sharp, journalistic Persian interview questions and grounded talking points based strictly on the input facts so an anchor or creator can conduct an informed interview or live Q&A.',
  },
  {
    key: 'fact_summary',
    title: '🛡️ خلاصه و درستی‌سنجی',
    badge: 'نکات کلیدی + چک‌لیست سندیت',
    instruction:
      'Extract in structured Persian: (1) Executive summary in 4 bullet points, (2) Verified key facts, numbers, and names strictly present in the source, and (3) Any claims or gaps that require independent confirmation before publishing.',
  },
  {
    key: 'powerpoint_copilot',
    title: '📊 استودیوی ساخت اسلاید و ارائه (نوت‌بوک)',
    badge: 'قالب Detailed/Presenter + بازبینی ساختار + PDF و PPTX',
    instruction: '',
  },
];

const SLIDE_DECK_LANGUAGES = [
  { value: 'Persian (فارسی)', label: 'فارسی (Persian)' },
  { value: 'English', label: 'English (انگلیسی)' },
  { value: 'Deutsch', label: 'Deutsch (آلمانی)' },
  { value: 'العربية', label: 'العربية (عربی)' },
  { value: 'Français', label: 'Français (فرانسوی)' },
  { value: 'Español', label: 'Español (اسپانیایی)' },
];

const SLIDE_LAYOUT_CHOICES = [
  'Cover Hero',
  'Split Text+Image',
  'Stat Cards',
  'Timeline',
  'Comparison',
  'Quote',
  'Closing',
];

export const GeminiContentLab: React.FC<GeminiContentLabProps> = ({
  newsInput,
  newsImageBase64,
  newsImageMime,
  newsVideoFrames,
  activePersona,
  projectMemory,
  activeGeminiModel,
  todayEstimatedTokens = 0,
  dailyTokenLimit = 1000000,
  resetSignal = 0,
  embedded = false,
  onSendToTts,
  onSendSlideToImageTools,
  attachedSlideImages = {},
  onAttachSlideImage,
  onClearSlideImage,
  onRecordUsage,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'podcast' | 'suite'>('podcast');
  const [labSourceText, setLabSourceText] = useState<string>('');

  // Podcast & Audio Studio states
  const [podcastStyle, setPodcastStyle] = useState<AudioFormatKey>('deep_dive');
  const [deliveryTone, setDeliveryTone] = useState<DeliveryToneKey>('natural');
  const [isAdaptingTone, setIsAdaptingTone] = useState<boolean>(false);
  const [speakerMode, setSpeakerMode] = useState<SpeakerMode>('dual');
  const [lengthPreset, setLengthPreset] = useState<LengthPreset>('default');
  const [hostVoice, setHostVoice] = useState<string>('Puck');
  const [guestVoice, setGuestVoice] = useState<string>('Kore');
  const [podcastTitle, setPodcastTitle] = useState<string>('');
  const [podcastTurns, setPodcastTurns] = useState<PodcastTurn[]>([]);
  const [isGeneratingScript, setIsGeneratingScript] = useState<boolean>(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState<boolean>(false);
  const [podcastStatus, setPodcastStatus] = useState<string>(
    'سبک و لحن اجرا را انتخاب کنید؛ با «دریافت از ورودی خبر» متن هم با همان لحن آماده می‌شود.'
  );
  const [podcastAudioBuffer, setPodcastAudioBuffer] = useState<AudioBuffer | null>(null);
  const [podcastAudioUrl, setPodcastAudioUrl] = useState<string>('');
  const [podcastExportFormat, setPodcastExportFormat] = useState<'mp3' | 'wav'>('mp3');
  const [turnRanges, setTurnRanges] = useState<TurnTimeRange[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [isPlayingPodcast, setIsPlayingPodcast] = useState<boolean>(false);

  // Content Suite tab states
  const [selectedTool, setSelectedTool] = useState<SuiteToolKey>('video_script');
  const [suiteOutput, setSuiteOutput] = useState<string>('');
  const [isRunningTool, setIsRunningTool] = useState<boolean>(false);
  const [copiedSuite, setCopiedSuite] = useState<boolean>(false);
  const [powerpointDeck, setPowerpointDeck] = useState<PowerPointDeckData | null>(null);
  const [isExportingDeck, setIsExportingDeck] = useState<boolean>(false);
  const [copiedCopilotPrompt, setCopiedCopilotPrompt] = useState<boolean>(false);
  const [copiedSlidePromptNum, setCopiedSlidePromptNum] = useState<number | null>(null);

  // NotebookLM-style Customize Slide Deck states
  const [deckFormat, setDeckFormat] = useState<SlideDeckFormat>('detailed');
  const [deckLanguage, setDeckLanguage] = useState<string>('Persian (فارسی)');
  const [deckLength, setDeckLength] = useState<SlideDeckLength>('default');
  const [deckTheme, setDeckTheme] = useState<DeckThemeName>('navy_gold');
  const [deckCustomPrompt, setDeckCustomPrompt] = useState<string>('');
  const [reviewOutlineFirst, setReviewOutlineFirst] = useState<boolean>(false);
  const [showSourcesDrawer, setShowSourcesDrawer] = useState<boolean>(false);
  const [deckSourcesSelection, setDeckSourcesSelection] = useState({
    newsInput: true,
    labText: true,
    newsImage: true,
    videoFrames: true,
    memoryAndPersona: true,
  });
  const [slideOutlineDraft, setSlideOutlineDraft] = useState<{
    deckTitle: string;
    deckSubtitle: string;
    slides: SlideOutlineItem[];
  } | null>(null);
  const [autoFetchWebImages, setAutoFetchWebImages] = useState<boolean>(true);
  const [isFetchingWebImages, setIsFetchingWebImages] = useState<boolean>(false);
  const [isGeneratingGraphics, setIsGeneratingGraphics] = useState<boolean>(false);

  // Interactive Sequential Slideshow Player & Live Slide Editor states
  const [deckViewMode, setDeckViewMode] = useState<'slideshow' | 'grid'>('slideshow');
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);
  const [isSlideshowPlaying, setIsSlideshowPlaying] = useState<boolean>(false);
  const [slideshowIntervalSec, setSlideshowIntervalSec] = useState<number>(5);
  const [slideCustomSearchQuery, setSlideCustomSearchQuery] = useState<string>('');
  const [isSearchingSingleSlideImg, setIsSearchingSingleSlideImg] = useState<boolean>(false);
  const [isFullscreenSlideshow, setIsFullscreenSlideshow] = useState<boolean>(false);

  const podcastPlayerRef = useRef<HTMLAudioElement | null>(null);
  const turnsListRef = useRef<HTMLDivElement | null>(null);
  const turnRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const slideshowStageRef = useRef<HTMLDivElement | null>(null);
  const liveRenderTokenRef = useRef<number>(0);
  const liveRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetPodcastAudioOnly = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastStatus('فایل صوتی نهایی پاک شد؛ می‌توانید سبک یا صدای جدید را امتحان کنید.');
  };

  const resetPodcastScriptAndAudio = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setPodcastTitle('');
    setPodcastTurns([]);
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastStatus('سناریو و فایل نهایی پاک شدند؛ سبک مورد نظر را انتخاب و سناریوی جدید بسازید.');
  };

  const resetLab = () => {
    if (podcastPlayerRef.current && !podcastPlayerRef.current.paused) {
      podcastPlayerRef.current.pause();
    }
    setLabSourceText('');
    setPodcastStyle('deep_dive');
    setDeliveryTone('natural');
    setIsAdaptingTone(false);
    setSpeakerMode('dual');
    setLengthPreset('default');
    setHostVoice('Puck');
    setGuestVoice('Kore');
    setPodcastTitle('');
    setPodcastTurns([]);
    setPodcastAudioBuffer(null);
    if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
    setPodcastAudioUrl('');
    setTurnRanges([]);
    setActiveTurnId(null);
    setIsPlayingPodcast(false);
    setPodcastExportFormat('mp3');
    setPodcastStatus(
      'سبک و لحن اجرا را انتخاب کنید؛ با «دریافت از ورودی خبر» متن هم با همان لحن آماده می‌شود.'
    );
    setSelectedTool('video_script');
    setSuiteOutput('');
    setCopiedSuite(false);
    setPowerpointDeck(null);
    setIsExportingDeck(false);
    setCopiedCopilotPrompt(false);
    setCopiedSlidePromptNum(null);
    setDeckFormat('detailed');
    setDeckLanguage('Persian (فارسی)');
    setDeckLength('default');
    setDeckTheme('navy_gold');
    setDeckCustomPrompt('');
    setReviewOutlineFirst(false);
    setAutoFetchWebImages(true);
    setIsFetchingWebImages(false);
    setShowSourcesDrawer(false);
    setSlideOutlineDraft(null);
    setIsGeneratingGraphics(false);
    setDeckViewMode('slideshow');
    setActiveSlideIdx(0);
    setIsSlideshowPlaying(false);
    setSlideshowIntervalSec(5);
    setSlideCustomSearchQuery('');
    setIsSearchingSingleSlideImg(false);
  };

  useEffect(() => {
    if (resetSignal > 0) {
      resetLab();
    }
  }, [resetSignal]);

  // Keep active slide custom search bar synced and clamp activeSlideIdx
  useEffect(() => {
    const slides = powerpointDeck?.slides || [];
    if (!slides.length) {
      if (isSlideshowPlaying) setIsSlideshowPlaying(false);
      return;
    }
    const safeIdx = Math.min(activeSlideIdx, slides.length - 1);
    if (safeIdx !== activeSlideIdx) {
      setActiveSlideIdx(safeIdx);
    }
    const current = slides[safeIdx];
    setSlideCustomSearchQuery(current?.imageSearchQuery || current?.title || '');
  }, [activeSlideIdx, powerpointDeck?.deckTitle, powerpointDeck?.slides.length]);

  // Sequential auto-advance slideshow timer
  useEffect(() => {
    const total = powerpointDeck?.slides.length || 0;
    if (!isSlideshowPlaying || deckViewMode !== 'slideshow' || total <= 1) return;
    const ms = Math.max(2000, slideshowIntervalSec * 1000);
    const id = setInterval(() => {
      setActiveSlideIdx((prev) => (prev + 1) % total);
    }, ms);
    return () => clearInterval(id);
  }, [isSlideshowPlaying, deckViewMode, slideshowIntervalSec, powerpointDeck?.slides.length]);

  // Track Fullscreen status for Slideshow stage
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreenSlideshow(document.fullscreenElement === slideshowStageRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard navigation when viewing sequential slideshow (skip while typing in inputs)
  useEffect(() => {
    const total = powerpointDeck?.slides.length || 0;
    if (!powerpointDeck || selectedTool !== 'powerpoint_copilot' || deckViewMode !== 'slideshow' || total <= 1) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsSlideshowPlaying(false);
        setActiveSlideIdx((prev) => (prev - 1 + total) % total);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsSlideshowPlaying(false);
        setActiveSlideIdx((prev) => (prev + 1) % total);
      } else if (e.key === ' ' && isFullscreenSlideshow) {
        e.preventDefault();
        setIsSlideshowPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [powerpointDeck?.slides.length, selectedTool, deckViewMode, isFullscreenSlideshow]);

  useEffect(() => {
    const audioEl = podcastPlayerRef.current;
    if (!audioEl || !podcastAudioUrl || turnRanges.length === 0) {
      setActiveTurnId(null);
      setIsPlayingPodcast(false);
      return;
    }

    let rafId = 0;
    const resolveTurnAtTime = (sec: number): string | null => {
      if (turnRanges.length === 0) return null;
      const found = turnRanges.find((r) => sec >= r.startSec && sec < r.endSec);
      if (found) return found.id;
      const last = turnRanges[turnRanges.length - 1];
      if (sec >= last.startSec && sec <= last.endSec + 0.25) return last.id;
      return null;
    };

    const updateHighlight = () => {
      const playing = !audioEl.paused && !audioEl.ended;
      setIsPlayingPodcast(playing);
      if (audioEl.ended) {
        setActiveTurnId(null);
        return;
      }
      if (playing || audioEl.currentTime > 0) {
        setActiveTurnId(resolveTurnAtTime(audioEl.currentTime));
      } else {
        setActiveTurnId(null);
      }
    };

    const tick = () => {
      updateHighlight();
      if (!audioEl.paused && !audioEl.ended) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handlePlay = () => {
      cancelAnimationFrame(rafId);
      tick();
    };
    const handlePauseOrSeek = () => {
      cancelAnimationFrame(rafId);
      updateHighlight();
    };
    const handleEnded = () => {
      cancelAnimationFrame(rafId);
      setIsPlayingPodcast(false);
      setActiveTurnId(null);
    };

    audioEl.addEventListener('play', handlePlay);
    audioEl.addEventListener('pause', handlePauseOrSeek);
    audioEl.addEventListener('timeupdate', handlePauseOrSeek);
    audioEl.addEventListener('seeked', handlePauseOrSeek);
    audioEl.addEventListener('ended', handleEnded);

    if (!audioEl.paused && !audioEl.ended) {
      tick();
    }

    return () => {
      cancelAnimationFrame(rafId);
      audioEl.removeEventListener('play', handlePlay);
      audioEl.removeEventListener('pause', handlePauseOrSeek);
      audioEl.removeEventListener('timeupdate', handlePauseOrSeek);
      audioEl.removeEventListener('seeked', handlePauseOrSeek);
      audioEl.removeEventListener('ended', handleEnded);
    };
  }, [podcastAudioUrl, turnRanges]);

  useEffect(() => {
    if (!activeTurnId) return;
    const container = turnsListRef.current;
    const rowEl = turnRowRefs.current[activeTurnId];
    if (!container || !rowEl) return;

    const containerRect = container.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    if (containerRect.height <= 0 || rowRect.height <= 0) return;

    const rTop = rowRect.top - containerRect.top + container.scrollTop;
    const rBottom = rTop + rowRect.height;
    const cTop = container.scrollTop;
    const cBottom = cTop + container.clientHeight;

    if (rTop < cTop + 14 || rBottom > cBottom - 14) {
      const targetScroll = Math.max(0, rTop - container.clientHeight / 2 + rowRect.height / 2);
      container.scrollTo({ top: targetScroll, behavior: 'smooth' });
    }
  }, [activeTurnId, isPlayingPodcast]);

  const handleJumpToTurn = (turnId: string) => {
    const audioEl = podcastPlayerRef.current;
    const range = turnRanges.find((r) => r.id === turnId);
    if (!audioEl || !range) return;
    audioEl.currentTime = Math.max(0, range.startSec + 0.01);
    setActiveTurnId(turnId);
    audioEl.play().catch(() => {});
  };

  const handleSelectAudioFormat = (fmt: AudioFormatDef) => {
    setPodcastStyle(fmt.key);
    setSpeakerMode(fmt.defaultSpeakers);
  };

  const adaptSourceTextToTone = async (rawSource: string, toneKey: DeliveryToneKey) => {
    const cleaned = cleanIncomingNewsText(rawSource);
    if (!cleaned) {
      onNotify('متنی برای تنظیم لحن وجود ندارد.');
      return;
    }
    const toneDef = DELIVERY_TONES.find((t) => t.key === toneKey) || DELIVERY_TONES[0];
    setLabSourceText(cleaned);
    setIsAdaptingTone(true);
    setPodcastStatus(`⏳ در حال دریافت و تنظیم متن با لحن «${toneDef.label}»...`);

    try {
      const resolved = await resolveInputContent(cleaned);
      const prompt = `You are a master Iranian Persian editor.
Rewrite and polish the following text into fluent spoken-ready Iranian Persian matching this exact delivery tone:
${toneDef.scriptPrompt}

Strict Rules:
1. Keep 100% of all real facts, names, dates, numbers, and quotes completely faithful—NEVER invent, drop, or alter facts.
2. Shape word choice, sentence rhythm, and punctuation so reading it aloud naturally conveys "${toneDef.label}".
3. Return ONLY the final rewritten Persian text itself with no explanations, headings, labels, or markdown fences.

Source Text:
${resolved}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        parts: [{ text: prompt }],
      });
      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 450,
        'gemini'
      );
      const adapted = (res.text || '').trim();
      if (adapted) {
        setLabSourceText(adapted);
        setPodcastStatus(`✅ متن ورودی با لحن «${toneDef.label}» آماده شد.`);
      } else {
        setPodcastStatus(`✅ متن خام دریافت شد (پاسخ بازنویسی خالی بود).`);
      }
    } catch (err: any) {
      setPodcastStatus(`⚠️ متن دریافت شد اما در تنظیم لحن خطا رخ داد: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsAdaptingTone(false);
    }
  };

  const handleFetchFromNewsInput = async () => {
    const trimmed = newsInput.trim();
    if (!trimmed) {
      onNotify('کادر ورودی خبر خالی است.');
      return;
    }
    await adaptSourceTextToTone(trimmed, deliveryTone);
  };

  const buildMultimodalSourcePayload = async () => {
    const chosenText = labSourceText.trim() || newsInput.trim();
    const hasMedia = Boolean(newsImageBase64) || newsVideoFrames.length > 0;
    if (!chosenText && !hasMedia) {
      throw new Error('لطفاً ابتدا در کادر ورودی خبر یا کادر این پنل، متن، لینک، تصویر یا ویدیویی وارد کنید.');
    }

    const resolvedText = chosenText
      ? await resolveInputContent(chosenText)
      : 'تصویر یا ویدیوی ضمیمه‌شده به عنوان منبع محتوا';
    const mediaParts: GeneratePart[] = [];
    if (newsImageBase64) {
      mediaParts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
    }
    if (newsVideoFrames.length > 0) {
      newsVideoFrames.slice(0, 4).forEach((b64) => {
        mediaParts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      });
    }

    const memoryHint = [
      projectMemory.preferredWords ? `واژگان پیشنهادی: ${projectMemory.preferredWords}` : '',
      projectMemory.forbiddenWords ? `واژگان ممنوعه: ${projectMemory.forbiddenWords}` : '',
      projectMemory.keyPeople ? `افراد کلیدی: ${projectMemory.keyPeople}` : '',
      projectMemory.permanentInstructions ? `دستورالعمل ثابت: ${projectMemory.permanentInstructions}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    return { resolvedText, mediaParts, memoryHint };
  };

  const handleGeneratePodcastScript = async () => {
    const selectedFormat = AUDIO_FORMATS.find((f) => f.key === podcastStyle) || AUDIO_FORMATS[0];
    setIsGeneratingScript(true);
    setPodcastStatus(`⏳ در حال نگارش سناریو با سبک «${selectedFormat.title}» توسط جمینای...`);

    try {
      const { resolvedText, mediaParts, memoryHint } = await buildMultimodalSourcePayload();
      const targetTurns =
        speakerMode === 'solo'
          ? lengthPreset === 'short'
            ? 3
            : lengthPreset === 'long'
              ? 7
              : 5
          : lengthPreset === 'short'
            ? 6
            : lengthPreset === 'long'
              ? 12
              : 8;

      const speakerInstruction =
        speakerMode === 'solo'
          ? `Speaker Mode: SOLO (single speaker only). Put ALL segments/paragraphs under speaker "Host" (${targetTurns} cohesive flowing segments). NEVER use "Guest".`
          : `Speaker Mode: DUAL (2 co-hosts/anchors). Alternate naturally between "Host" and "Guest" across approximately ${targetTurns} turns. Build ideas collaboratively or debate thoughtfully; NEVER reduce it to a boring "Host asks generic question -> Guest gives textbook answer" interview.`;

      const lengthDesc =
        lengthPreset === 'short'
          ? 'Short & punchy (brief executive pacing)'
          : lengthPreset === 'long'
            ? 'Long & thorough (deep analytical depth)'
            : 'Default balanced depth (natural broadcast pacing)';

      const selectedTone = DELIVERY_TONES.find((t) => t.key === deliveryTone) || DELIVERY_TONES[0];

      const prompt = `You are an elite Iranian Persian Audio & Broadcast Producer powered by Gemini.
Create an authentic, fluent, 100% factual Persian audio script strictly based on the provided source material.

Persona context: ${activePersona.name} (${activePersona.tone})
${memoryHint ? `Project Memory: ${memoryHint}` : ''}
${selectedFormat.promptDirection}
Delivery Tone (لحن اجرا — MANDATORY): ${selectedTone.label} — ${selectedTone.scriptPrompt}
${speakerInstruction}
Target Length: ${lengthDesc}.

Rules:
1. Write ONLY in natural, idiomatic, spoken-ready Iranian Persian (فارسی) matching the Delivery Tone "${selectedTone.label}".
2. Make each segment/turn crisp, rich, and engaging (2 to 4 natural sentences per segment). Avoid robotic greetings like "سلام شنوندگان عزیز امروز می‌خواهیم درباره..." unless appropriate for news bulletin sign-in.
3. Ground ALL facts, quotes, names, and numbers strictly in the source content; never fabricate outside claims.
4. Speaker field MUST be strictly "Host" or "Guest".
5. Return STRICTLY valid JSON:
{"title":"عنوان جذاب و کوتاه برنامه به فارسی","turns":[{"speaker":"Host","text":"متن گفتار..."}]}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        responseMimeType: 'application/json',
        parts: [{ text: `${prompt}\n\nمحتوای منبع:\n${resolvedText}` }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 900,
        'gemini'
      );

      let parsed: any = null;
      try {
        parsed = safeParseAiJsonObject(res.text);
      } catch {
        throw new Error('ساختار پاسخ دریافت‌شده برای سناریو کامل نبود؛ لطفاً دوباره دکمه نگارش سناریو را بزنید.');
      }
      const turnsRaw = Array.isArray(parsed?.turns) ? parsed.turns : [];
      if (!turnsRaw.length) throw new Error('سناریوی معتبری دریافت نشد.');

      const formattedTurns: PodcastTurn[] = turnsRaw
        .filter((t: any) => typeof t?.text === 'string' && t.text.trim())
        .map((t: any, idx: number) => ({
          id: `pt_${Date.now()}_${idx}`,
          speaker: speakerMode === 'solo' ? 'Host' : t.speaker === 'Guest' ? 'Guest' : 'Host',
          text: String(t.text).trim(),
        }));

      setPodcastTitle(String(parsed?.title || selectedFormat.title));
      setPodcastTurns(formattedTurns);
      setPodcastStatus(
        `✅ سناریوی «${selectedFormat.title}» (${formattedTurns.length} بخش • ${speakerMode === 'solo' ? 'تک‌گوینده' : 'دو‌نفره'}) آماده ویرایش و تبدیل به صوت است.`
      );
    } catch (err: any) {
      setPodcastStatus(`❌ خطا در ساخت سناریو: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در نگارش سناریو: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingScript(false);
    }
  };

  const handleGeneratePodcastAudio = async () => {
    const activeTurnRows = podcastTurns.filter((t) => t.text.trim().length > 0);
    const cleanTurns = activeTurnRows.map((t) => ({ speaker: t.speaker, text: t.text.trim() }));
    if (!cleanTurns.length) {
      onNotify('ابتدا سناریو را بسازید یا متنی اضافه کنید.');
      return;
    }

    const hasBothSpeakers =
      speakerMode === 'dual' &&
      cleanTurns.some((t) => t.speaker === 'Host') &&
      cleanTurns.some((t) => t.speaker === 'Guest');

    setIsGeneratingAudio(true);
    setPodcastStatus(
      hasBothSpeakers
        ? '🎙️ در حال ضبط صوت دو‌گوینده با مدل صوتی پیشرفته جمینای...'
        : '🎙️ در حال ضبط صوت تک‌گوینده استودیویی با جمینای...'
    );
    try {
      const res = await callAiPodcastAudio({
        turns: cleanTurns,
        hostVoice,
        guestVoice,
        style: podcastStyle,
        speakerMode: hasBothSpeakers ? 'dual' : 'solo',
        tone: deliveryTone,
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed || 'gemini-3.8-flash-tts' } : 750,
        'gemini'
      );

      const buffer = await decodeBase64AudioToBuffer(res.audioBase64, res.mimeType);
      const computedRanges = computeTurnTimeRanges(activeTurnRows, buffer);
      setPodcastAudioBuffer(buffer);
      setTurnRanges(computedRanges);
      setActiveTurnId(computedRanges[0]?.id || null);
      const wavBlob = encodeWavFromAudioBuffer(buffer);
      if (podcastAudioUrl) URL.revokeObjectURL(podcastAudioUrl);
      const nextUrl = URL.createObjectURL(wavBlob);
      setPodcastAudioUrl(nextUrl);
      setPodcastStatus(
        `✅ فایل نهایی (${formatSecToMmSsMs(buffer.duration)}) آماده پخش و دانلود به فرمت ${podcastExportFormat.toUpperCase()} است!`
      );
      setTimeout(() => {
        podcastPlayerRef.current?.play().catch(() => {});
      }, 80);
    } catch (err: any) {
      setPodcastStatus(`❌ خطا در تولید صوت: ${err?.message || 'نامشخص'}`);
      onNotify(`خطا در تولید صوت: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const handleDownloadPodcast = () => {
    if (!podcastAudioBuffer) {
      onNotify('ابتدا فایل صوتی نهایی را تولید کنید.');
      return;
    }
    const blob =
      podcastExportFormat === 'mp3'
        ? encodeMp3FromAudioBuffer(podcastAudioBuffer, 128)
        : encodeWavFromAudioBuffer(podcastAudioBuffer);
    const fileName = `gemini_${podcastStyle}_${Date.now()}.${podcastExportFormat}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const formatPowerPointDeckAsText = (deck: PowerPointDeckData): string => {
    const slidesTxt = deck.slides
      .map(
        (s) =>
          `--- اسلاید ${s.slideNumber}: ${s.title} (${s.layout}) ---\n` +
          s.bullets.map((b) => `• ${b}`).join('\n') +
          `\n🖼️ ایده تصویر: ${s.visualIdeaFa}\n🎨 Image Prompt: ${s.imagePrompt}\n🎙️ یادداشت گوینده: ${s.speakerNotes}`
      )
      .join('\n\n');
    return `📋 پرامپت آماده برای چسباندن در Copilot پاورپوینت:\n${deck.copilotPrompt}\n\n==============================\n\n📊 عنوان ارائه: ${deck.deckTitle}\n${deck.deckSubtitle ? `${deck.deckSubtitle}\n` : ''}\n${slidesTxt}`;
  };

  const availableSourceItems = [
    {
      key: 'newsInput' as const,
      label: '📰 متن کادر ورودی خبر',
      available: Boolean(newsInput.trim()),
      detail: newsInput.trim() ? `${newsInput.trim().length.toLocaleString('fa-IR')} کاراکتر` : 'خالی',
    },
    {
      key: 'labText' as const,
      label: '✍️ متن اختصاصی بالای استودیو',
      available: Boolean(labSourceText.trim()),
      detail: labSourceText.trim() ? `${labSourceText.trim().length.toLocaleString('fa-IR')} کاراکتر` : 'خالی',
    },
    {
      key: 'newsImage' as const,
      label: '🖼️ تصویر منبع خبر',
      available: Boolean(newsImageBase64),
      detail: newsImageBase64 ? 'پیوست شده' : 'ندارد',
    },
    {
      key: 'videoFrames' as const,
      label: '🎬 فریم‌های ویدیوی خبر',
      available: newsVideoFrames.length > 0,
      detail: newsVideoFrames.length > 0 ? `${newsVideoFrames.length} فریم` : 'ندارد',
    },
    {
      key: 'memoryAndPersona' as const,
      label: '🧠 پرسونای فعال و حافظه دائمی پروژه',
      available: true,
      detail: activePersona.name,
    },
  ];

  const activeSourcesCount = availableSourceItems.filter(
    (item) => item.available && deckSourcesSelection[item.key]
  ).length;

  const estimatedDeckTokens = (() => {
    const textChars =
      (deckSourcesSelection.newsInput ? newsInput.trim().length : 0) +
      (deckSourcesSelection.labText ? labSourceText.trim().length : 0) +
      deckCustomPrompt.trim().length;
    const baseInputTok = Math.max(250, Math.ceil(textChars / 4));
    const slideFactor = deckLength === 'short' ? 650 : deckLength === 'long' ? 1750 : 1150;
    const formatMultiplier = deckFormat === 'detailed' ? 1.25 : 1.0;
    const outlineExtra = reviewOutlineFirst && !slideOutlineDraft ? 380 : 0;
    return Math.round(baseInputTok + slideFactor * formatMultiplier + outlineExtra);
  })();

  const buildSlideDeckSourcePayload = async () => {
    const textBlocks: string[] = [];
    if (deckSourcesSelection.newsInput && newsInput.trim()) {
      const resolvedNews = await resolveInputContent(newsInput.trim());
      textBlocks.push(`[منبع ۱: ورودی اصلی خبر]\n${resolvedNews}`);
    }
    if (deckSourcesSelection.labText && labSourceText.trim()) {
      const resolvedLab = await resolveInputContent(labSourceText.trim());
      textBlocks.push(`[منبع ۲: متن اختصاصی استودیو]\n${resolvedLab}`);
    }

    const mediaParts: GeneratePart[] = [];
    if (deckSourcesSelection.newsImage && newsImageBase64) {
      mediaParts.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
    }
    if (deckSourcesSelection.videoFrames && newsVideoFrames.length > 0) {
      newsVideoFrames.slice(0, 2).forEach((b64) => {
        mediaParts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      });
    }

    if (textBlocks.length === 0 && mediaParts.length === 0) {
      throw new Error(
        'حداقل یک منبع دارای محتوا (متن خبر، متن استودیو، عکس یا فریم ویدیو) را انتخاب کنید یا در ورودی خبر مطلبی بنویسید.'
      );
    }

    const resolvedText =
      textBlocks.join('\n\n') || 'تصویر یا فریم‌های ویدیوی ضمیمه‌شده به عنوان منبع ارائه';

    const memoryHint = deckSourcesSelection.memoryAndPersona
      ? [
          `Persona: ${activePersona.name} (${activePersona.tone}, Vocab: ${activePersona.vocabularyStyle})`,
          projectMemory.preferredWords ? `واژگان پیشنهادی: ${projectMemory.preferredWords}` : '',
          projectMemory.forbiddenWords ? `واژگان ممنوعه: ${projectMemory.forbiddenWords}` : '',
          projectMemory.keyPeople ? `افراد کلیدی: ${projectMemory.keyPeople}` : '',
          projectMemory.permanentInstructions
            ? `دستورالعمل ثابت: ${projectMemory.permanentInstructions}`
            : '',
        ]
          .filter(Boolean)
          .join(' | ')
      : '';

    return { resolvedText, mediaParts, memoryHint };
  };

  const targetSlideCount = deckLength === 'short' ? 5 : deckLength === 'long' ? 12 : 8;

  const handleGenerateSlideOutline = async () => {
    setIsRunningTool(true);
    setPowerpointDeck(null);
    setSuiteOutput('⏳ در حال طراحی طرح کلی (Outline) اسلایدها با جمینای برای بازبینی شما...');
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildSlideDeckSourcePayload();
      const formatDirective =
        deckFormat === 'detailed'
          ? 'Detailed Deck (comprehensive, self-readable slides with rich factual detail and explanatory bullets)'
          : 'Presenter Slides (clean visual slides with concise talking points and strong presenter notes)';

      const outlinePrompt = `You are an expert Presentation Architect powered by Gemini (inspired by NotebookLM Slide Deck Studio).
Create a structured ${targetSlideCount}-slide outline strictly grounded in the provided sources.

Settings:
- Format Style: ${formatDirective}
- Target Output Language: ${deckLanguage} (ALL titles, subtitle, and slide summaries MUST be written naturally in ${deckLanguage})
- Target Slide Count: ${targetSlideCount} slides
${deckCustomPrompt.trim() ? `- User Guidance (audience, style, focus): ${deckCustomPrompt.trim()}` : ''}
${memoryHint ? `- Context & Memory: ${memoryHint}` : ''}

Return STRICTLY valid JSON:
{
  "deckTitle": "عنوان جذاب و دقیق ارائه",
  "deckSubtitle": "زیرعنوان کوتاه توضیحی",
  "outline": [
    {
      "slideNumber": 1,
      "title": "عنوان اسلاید ۱",
      "summary": "خلاصه نکات کلیدی، داده‌ها و هدف این اسلاید در ۲ جمله",
      "layout": "Cover Hero"
    }
  ]
}

CRITICAL LAYOUT DIVERSITY RULES:
- Allowed layout values: "Cover Hero", "Split Text+Image", "Stat Cards", "Timeline", "Comparison", "Quote", "Closing".
- Slide 1 MUST be "Cover Hero". The LAST slide MUST be "Closing".
- Middle slides MUST vary continuously across "Stat Cards", "Timeline", "Comparison", "Quote", and "Split Text+Image". NEVER assign the same layout to two consecutive slides!
Never invent facts not present in the sources.

Sources:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        responseMimeType: 'application/json',
        parts: [{ text: outlinePrompt }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 650,
        'gemini'
      );

      const parsed = safeParseAiJsonObject(res.text);
      const rawOutline = Array.isArray(parsed?.outline) ? parsed.outline : [];
      if (!rawOutline.length) {
        throw new Error('طرح کلی معتبری دریافت نشد؛ لطفاً دوباره تلاش کنید.');
      }

      const middleRotation = ['Split Text+Image', 'Stat Cards', 'Comparison', 'Timeline', 'Quote'];
      const cleanSlides: SlideOutlineItem[] = rawOutline.map((item: any, idx: number) => {
        const rawLayout = String(item?.layout || '').trim();
        let resolvedLayout = SLIDE_LAYOUT_CHOICES.includes(rawLayout)
          ? rawLayout
          : middleRotation[idx % middleRotation.length];
        if (idx === 0) resolvedLayout = 'Cover Hero';
        else if (idx === rawOutline.length - 1 && rawOutline.length >= 3) resolvedLayout = 'Closing';
        return {
          slideNumber: idx + 1,
          title: String(item?.title || `اسلاید ${idx + 1}`).trim(),
          summary: String(item?.summary || '').trim(),
          layout: resolvedLayout,
        };
      });

      // Ensure no two adjacent middle slides keep identical layout
      for (let i = 1; i < cleanSlides.length - 1; i++) {
        if (cleanSlides[i].layout === cleanSlides[i - 1].layout) {
          cleanSlides[i].layout =
            middleRotation.find((lay) => lay !== cleanSlides[i - 1].layout && lay !== cleanSlides[i + 1]?.layout) ||
            middleRotation[i % middleRotation.length];
        }
      }

      setSlideOutlineDraft({
        deckTitle: String(parsed?.deckTitle || 'ارائه هوشمند اسلایدی').trim(),
        deckSubtitle: String(parsed?.deckSubtitle || '').trim(),
        slides: cleanSlides,
      });
      setSuiteOutput(
        `✅ طرح کلی (${cleanSlides.length} اسلاید) آماده شد! ساختار اسلایدها را در بالا بررسی/ویرایش کرده و سپس دکمه «تایید ساختار و ساخت اسلایدهای نهایی» را بزنید.`
      );
    } catch (err: any) {
      const msg = `❌ خطا در ساخت طرح کلی: ${err?.message || 'نامشخص'}`;
      setSuiteOutput(msg);
      onNotify(msg);
    } finally {
      setIsRunningTool(false);
    }
  };

  const enrichDeckWithImagesAndRenderCards = async (
    baseDeck: PowerPointDeckData,
    shouldFetchWeb: boolean,
    forceWebRefresh = false
  ): Promise<{ finalDeck: PowerPointDeckData; webFoundCount: number }> => {
    let workingSlides = baseDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: forceWebRefresh ? undefined : attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      imageSourceTitle: forceWebRefresh ? undefined : s.imageSourceTitle,
      imageCandidates: forceWebRefresh ? undefined : s.imageCandidates,
    }));

    // Attach source news image on Slide 1 (when available & enabled) unless doing a pure web refresh
    if (!forceWebRefresh && deckSourcesSelection.newsImage && newsImageBase64 && workingSlides.length > 0) {
      if (!workingSlides[0].imageDataUrl) {
        const mime = newsImageMime || 'image/jpeg';
        const newsDataUrl = `data:${mime};base64,${newsImageBase64}`;
        workingSlides[0] = {
          ...workingSlides[0],
          imageDataUrl: newsDataUrl,
          imageSourceTitle: 'تصویر پیوست خبر',
          imageCandidates: [{ dataUrl: newsDataUrl, sourceTitle: 'تصویر پیوست خبر' }],
        };
        if (onAttachSlideImage) onAttachSlideImage(workingSlides[0].slideNumber, newsDataUrl);
      }
    }

    let webFoundCount = 0;
    if (shouldFetchWeb) {
      setIsFetchingWebImages(true);
      try {
        const slidesNeedingWeb = workingSlides.filter((s) => !s.imageDataUrl);
        if (slidesNeedingWeb.length > 0) {
          const payload = slidesNeedingWeb.map((s) => ({
            slideNumber: s.slideNumber,
            query: s.imageSearchQuery || s.title,
            slideText: `${s.title} — ${s.bullets.slice(0, 2).join(' / ')}`,
            fallbackQuery: s.title,
            deckQuery: baseDeck.deckTitle,
          }));
          const webMap = await fetchSlideWebImages(payload, { candidateLimit: 4 });
          workingSlides = workingSlides.map((s) => {
            const hit = webMap[s.slideNumber];
            if (hit?.dataUrl) {
              webFoundCount += 1;
              if (onAttachSlideImage) onAttachSlideImage(s.slideNumber, hit.dataUrl);
              const candidateList = [
                { dataUrl: hit.dataUrl, sourceTitle: hit.sourceTitle || 'تصویر پیشنهادی' },
                ...(Array.isArray(hit.alternatives) ? hit.alternatives : []),
              ];
              return {
                ...s,
                imageDataUrl: hit.dataUrl,
                imageSourceTitle: hit.sourceTitle || 'تصویر مرتبط از وب',
                imageCandidates: candidateList,
              };
            }
            return s;
          });
        }
      } catch {
        // Fallback smoothly: if web image search fails temporarily, keep whatever images exist & render slides cleanly
      } finally {
        setIsFetchingWebImages(false);
      }
    }

    // If video frames exist and any slide still lacks an image, attach unused video frames cleanly
    if (!forceWebRefresh && deckSourcesSelection.videoFrames && newsVideoFrames.length > 0) {
      let frameIdx = 0;
      workingSlides = workingSlides.map((s) => {
        if (!s.imageDataUrl && frameIdx < newsVideoFrames.length) {
          const frameDataUrl = `data:image/jpeg;base64,${newsVideoFrames[frameIdx]}`;
          frameIdx += 1;
          if (onAttachSlideImage) onAttachSlideImage(s.slideNumber, frameDataUrl);
          return {
            ...s,
            imageDataUrl: frameDataUrl,
            imageSourceTitle: `فریم ویدیوی منبع ${frameIdx}`,
          };
        }
        return s;
      });
    }

    const deckWithPhotos: PowerPointDeckData = {
      ...baseDeck,
      slides: workingSlides,
    };

    setIsGeneratingGraphics(true);
    try {
      const renderedSlides = await Promise.all(
        deckWithPhotos.slides.map(async (slide) => {
          const visualCardDataUrl = await renderSlideGraphicCardDataUrl(
            slide,
            deckWithPhotos,
            deckLanguage
          );
          return {
            ...slide,
            visualCardDataUrl,
          };
        })
      );
      return {
        finalDeck: { ...deckWithPhotos, slides: renderedSlides },
        webFoundCount,
      };
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleGenerateFinalSlideDeck = async (confirmedOutline?: {
    deckTitle: string;
    deckSubtitle: string;
    slides: SlideOutlineItem[];
  }) => {
    setIsRunningTool(true);
    setSuiteOutput('⏳ در حال ساخت اسلایدهای نهایی، پرامپت تصاویر و یادداشت‌های گوینده...');
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildSlideDeckSourcePayload();
      const selectedTone = DELIVERY_TONES.find((t) => t.key === deliveryTone) || DELIVERY_TONES[0];
      const slideCount = confirmedOutline ? confirmedOutline.slides.length : targetSlideCount;

      const formatSpec =
        deckFormat === 'detailed'
          ? `Format: DETAILED DECK (Self-readable presentation).
For EACH slide, write 3 to 4 crisp, informative bullet points (10–20 words each) containing specific facts, numbers, and clear context.`
          : `Format: PRESENTER SLIDES (Clean visual presentation).
For EACH slide, write 2 to 3 ultra-crisp, scannable key bullets (max 10 words each) plus concise "speakerNotes" (1 to 2 spoken sentences).`;

      const outlineSection = confirmedOutline
        ? `\nMANDATORY APPROVED OUTLINE (FOLLOW THIS EXACT SLIDE LIST & ORDER):\nDeck Title: ${confirmedOutline.deckTitle}\nDeck Subtitle: ${confirmedOutline.deckSubtitle}\n${confirmedOutline.slides
            .map(
              (s, i) =>
                `Slide ${i + 1}: Title="${s.title}" | Layout="${s.layout}" | Focus="${s.summary}"`
            )
            .join('\n')}\n`
        : '';

      const deckPrompt = `You are a master Presentation Designer & Visual Strategist powered by Gemini (NotebookLM Slide Deck Studio).
${formatSpec}

Configuration:
- Target Output Language: ${deckLanguage} (Write "deckTitle", "deckSubtitle", every slide's "title", "bullets", and "speakerNotes" strictly in natural ${deckLanguage})
- Exact Number of Slides: ${slideCount}
- Selected Theme: ${deckTheme}
- Delivery Tone for Speaker Notes: ${selectedTone.label}
${deckCustomPrompt.trim() ? `- Custom User Guidance: ${deckCustomPrompt.trim()}` : ''}
${memoryHint ? `- Context & Project Memory: ${memoryHint}` : ''}
${outlineSection}

Return STRICTLY valid JSON matching this exact structure:
{
  "deckTitle": "عنوان دقیق و جذاب ارائه",
  "deckSubtitle": "زیرعنوان کوتاه توضیحی",
  "themeName": "${deckTheme}",
  "copilotPrompt": "ONE concise prompt (max 900 chars) for PowerPoint Copilot to build this ${slideCount}-slide deck in ${deckLanguage}.",
  "slides": [
    {
      "slideNumber": 1,
      "title": "عنوان اسلاید",
      "layout": "Cover Hero / Split Text+Image / Stat Cards / Timeline / Comparison / Quote / Closing",
      "bullets": ["نکته ۱", "نکته ۲", "نکته ۳"],
      "visualIdeaFa": "توضیح کوتاه فارسی درباره تصویر یا نمودار مناسب این اسلاید (حداکثر ۱۲ کلمه)",
      "imageSearchQuery": "Exact 2-5 word Web Image Search query (Bing/DuckDuckGo) strictly matching THIS slide's specific person, place, event, or subject (use Persian keywords for Iran-specific news/figures, or clean English nouns for global/tech/economy topics)",
      "imagePrompt": "Concise 8-12 word English editorial photo prompt, widescreen 16:9",
      "speakerNotes": "متن کوتاه و روان گوینده (۱ تا ۲ جمله)"
    }
  ]
}

CRITICAL DESIGN & PHOTO RULES:
1. Ground ALL facts, numbers, dates, and names strictly in the source input. Never invent unverified claims.
2. Produce EXACTLY ${slideCount} slides numbered 1 to ${slideCount}.
3. NON-UNIFORM LAYOUT DIVERSITY (MANDATORY):
   - Slide 1 MUST use "Cover Hero".
   - The last slide MUST use "Closing".
   - Middle slides MUST rotate across "Stat Cards" (include concrete numbers/metrics in bullets), "Timeline" (chronological steps/dates), "Comparison" (contrasting two sides/pros-cons), "Quote" (a strong key quote/insight in the first bullet), and "Split Text+Image".
   - NEVER use the same "layout" on two consecutive slides!
4. IMAGE SEARCH QUERY (CRITICAL FOR PHOTO RELEVANCE): For EVERY slide, write a highly specific 2–5 word "imageSearchQuery" that works like a real Google/Bing Image search for THAT exact slide's topic (include exact entity/person/city/device/event names from the slide; never repeat queries across slides; never include camera/style fluff like "4k", "cinematic", "concept", "golden hour").
5. "visualIdeaFa" MUST be written in Persian; "imagePrompt" MUST be in English.

Sources:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        systemInstruction:
          'You are a structured Presentation JSON API. Output ONLY valid, complete JSON matching the requested schema without markdown fences or extra prose.',
        responseMimeType: 'application/json',
        parts: [{ text: deckPrompt }, ...mediaParts],
      });

      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 1200,
        'gemini'
      );

      const parsed = safeParseAiJsonObject(res.text);
      const rawSlides = Array.isArray(parsed?.slides) ? parsed.slides : [];
      if (!rawSlides.length) {
        throw new Error('اسلایدی در خروجی دریافت نشد؛ لطفاً دوباره تلاش کنید.');
      }

      const middlePool = ['Split Text+Image', 'Stat Cards', 'Comparison', 'Timeline', 'Quote'];
      const slides: PowerPointSlideItem[] = rawSlides.map((s: any, idx: number) => {
        const rawLay = String(s?.layout || '').trim();
        let layoutVal = SLIDE_LAYOUT_CHOICES.includes(rawLay)
          ? rawLay
          : middlePool[idx % middlePool.length];
        if (!confirmedOutline) {
          if (idx === 0) layoutVal = 'Cover Hero';
          else if (idx === rawSlides.length - 1 && rawSlides.length >= 3) layoutVal = 'Closing';
        }
        return {
          slideNumber: Number(s?.slideNumber) || idx + 1,
          title: String(s?.title || `اسلاید ${idx + 1}`).trim(),
          layout: layoutVal,
          bullets: Array.isArray(s?.bullets)
            ? s.bullets.map((b: any) => String(b).trim()).filter(Boolean)
            : typeof s?.bullets === 'string' && s.bullets.trim()
              ? s.bullets
                  .split('\n')
                  .map((b: string) => b.replace(/^[•\-*]\s*/, '').trim())
                  .filter(Boolean)
              : [],
          visualIdeaFa: String(s?.visualIdeaFa || '').trim(),
          imagePrompt: String(s?.imagePrompt || '').trim(),
          imageSearchQuery: String(s?.imageSearchQuery || '').trim(),
          speakerNotes: String(s?.speakerNotes || '').trim(),
        };
      });

      // Guarantee non-repetitive adjacent layouts when outline wasn't manually locked
      if (!confirmedOutline && slides.length >= 3) {
        for (let i = 1; i < slides.length - 1; i++) {
          if (slides[i].layout === slides[i - 1].layout) {
            slides[i].layout =
              middlePool.find((lay) => lay !== slides[i - 1].layout && lay !== slides[i + 1]?.layout) ||
              middlePool[i % middlePool.length];
          }
        }
      }

      const fallbackCopilotPrompt = `Create a ${slides.length}-slide ${deckFormat === 'detailed' ? 'comprehensive' : 'clean visual presenter'} PowerPoint deck in ${deckLanguage} titled "${String(parsed?.deckTitle || confirmedOutline?.deckTitle || 'ارائه هوشمند').trim()}". Use ${deckTheme} visual styling and summarize: ${slides.map((s) => `${s.slideNumber}. ${s.title}`).join(' | ')}`;

      const deckData: PowerPointDeckData = {
        deckTitle: String(parsed?.deckTitle || confirmedOutline?.deckTitle || 'ارائه هوشمند').trim(),
        deckSubtitle: String(parsed?.deckSubtitle || confirmedOutline?.deckSubtitle || '').trim(),
        themeName: deckTheme,
        copilotPrompt: String(parsed?.copilotPrompt || fallbackCopilotPrompt).trim(),
        slides,
      };

      setPowerpointDeck(deckData);
      setSlideOutlineDraft(null);
      setSuiteOutput(
        autoFetchWebImages
          ? '⏳ اسلایدها ساخته شدند؛ در حال دریافت عکس‌های مرتبط از وب و رندر چیدمان متنوع ۱۶:۹...'
          : '⏳ اسلایدها ساخته شدند؛ در حال رندر نسخه گرافیکی متنوع ۱۶:۹...'
      );

      const { finalDeck, webFoundCount } = await enrichDeckWithImagesAndRenderCards(
        deckData,
        autoFetchWebImages,
        false
      );
      setActiveSlideIdx(0);
      setIsSlideshowPlaying(false);
      setDeckViewMode('slideshow');
      setPowerpointDeck(finalDeck);
      setSuiteOutput(formatPowerPointDeckAsText(finalDeck));
      onNotify(
        autoFetchWebImages
          ? `ارائه ${finalDeck.slides.length} اسلایدی با ${webFoundCount} عکس مرتبط از وب و پیش‌نمایش پشت‌سرهم آماده شد!`
          : `ارائه ${finalDeck.slides.length} اسلایدی با چیدمان‌های متنوع آماده شد!`
      );
    } catch (err: any) {
      const msg = `❌ خطا در ساخت اسلایدها: ${err?.message || 'نامشخص'}`;
      setSuiteOutput(msg);
      onNotify(msg);
    } finally {
      setIsRunningTool(false);
    }
  };

  const handleFetchWebImagesForDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    try {
      const { finalDeck, webFoundCount } = await enrichDeckWithImagesAndRenderCards(merged, true, true);
      setPowerpointDeck(finalDeck);
      onNotify(
        webFoundCount > 0
          ? `${webFoundCount} عکس مرتبط و غیرتکراری از جستجوی وب (با انتخاب‌گر چندتصویری) برای اسلایدها جایگزین و رندر شد.`
          : 'عکس جدیدی یافت نشد؛ چیدمان گرافیکی اسلایدها به‌روزرسانی شد.'
      );
    } catch (err: any) {
      onNotify(`خطا در دریافت عکس وب: ${err?.message || 'نامشخص'}`);
    }
  };

  const handleBatchRenderGraphicSlides = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsGeneratingGraphics(true);
    try {
      const updatedSlides = await Promise.all(
        merged.slides.map(async (slide) => {
          const visualCardDataUrl = await renderSlideGraphicCardDataUrl(
            slide,
            merged,
            deckLanguage
          );
          return {
            ...slide,
            visualCardDataUrl,
          };
        })
      );
      setPowerpointDeck({
        ...merged,
        slides: updatedSlides,
      });
      onNotify(`نسخه گرافیکی ۱۶:۹ تمام ${updatedSlides.length} اسلاید آماده نمایش و دانلود PDF/PPTX شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت نسخه گرافیکی اسلایدها: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleExportPdfDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToPdf(merged, deckLanguage);
      onNotify(`فایل یکجای PDF گرافیکی "${fileName}" آماده و دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل PDF: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportVisualPptxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToVisualPptx(merged, deckLanguage);
      onNotify(`فایل پاورپوینت تصویری "${fileName}" با یادداشت گوینده دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت پاورپوینت تصویری: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleRunContentTool = async (toolKey: SuiteToolKey) => {
    const tool = SUITE_TOOLS.find((t) => t.key === toolKey) || SUITE_TOOLS[0];
    setSelectedTool(toolKey);
    if (toolKey === 'powerpoint_copilot') {
      return;
    }

    setPowerpointDeck(null);
    setSlideOutlineDraft(null);
    setIsRunningTool(true);
    setSuiteOutput(`⏳ در حال تولید «${tool.title}» با جمینای بر اساس محتوای شما...`);
    try {
      const { resolvedText, mediaParts, memoryHint } = await buildMultimodalSourcePayload();
      const selectedTone = DELIVERY_TONES.find((t) => t.key === deliveryTone) || DELIVERY_TONES[0];

      const prompt = `You are a versatile Persian Media Producer powered by Gemini.
Active Persona: ${activePersona.name} (${activePersona.tone}, Vocab: ${activePersona.vocabularyStyle})
Delivery Tone (لحن اجرا): ${selectedTone.label} — ${selectedTone.scriptPrompt}
${memoryHint ? `Project Memory: ${memoryHint}` : ''}

Task: ${tool.instruction}

Strict rules:
1. Write cleanly in fluent Persian (فارسی) reflecting the requested Delivery Tone "${selectedTone.label}".
2. Ground all facts, names, dates, and figures strictly in the source input/media. Do not invent unverified details.
3. Return clean, ready-to-publish formatted text with clear line breaks.

Source Input:
${resolvedText}`;

      const res = await callAiGenerate({
        provider: 'gemini',
        model: activeGeminiModel,
        parts: [{ text: prompt }, ...mediaParts],
      });
      onRecordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 800,
        'gemini'
      );
      setSuiteOutput((res.text || '').trim() || 'خروجی دریافت نشد.');
    } catch (err: any) {
      const msg = `❌ خطا در تولید محتوا: ${err?.message || 'نامشخص'}`;
      setSuiteOutput(msg);
      onNotify(msg);
    } finally {
      setIsRunningTool(false);
    }
  };

  const getDeckWithAttachedImages = (): PowerPointDeckData | null => {
    if (!powerpointDeck) return null;
    return {
      ...powerpointDeck,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
  };

  const handleExportPptxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToPptx(merged);
      onNotify(`فایل پاورپوینت قابل ویرایش "${fileName}" آماده و دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل پاورپوینت: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleExportDocxDeck = async () => {
    const merged = getDeckWithAttachedImages();
    if (!merged) return;
    setIsExportingDeck(true);
    try {
      const fileName = await exportDeckToDocxForCopilot(merged);
      onNotify(`فایل Word آماده Copilot ("${fileName}") دانلود شد.`);
    } catch (err: any) {
      onNotify(`خطا در ساخت فایل Word: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExportingDeck(false);
    }
  };

  const handleSendDeckNotesToTts = () => {
    if (!powerpointDeck?.slides?.length) return;
    const combinedNotes = powerpointDeck.slides
      .map((s) => s.speakerNotes.trim() || `${s.title}. ${s.bullets.join('، ')}`)
      .filter(Boolean)
      .join('\n\n');
    if (!combinedNotes) {
      onNotify('یادداشت گوینده‌ای در اسلایدها یافت نشد.');
      return;
    }
    onSendToTts(combinedNotes);
    onNotify('متن کامل گویندگی تمام اسلایدها به استودیوی گفتار فارسی ارسال شد.');
  };

  const scheduleSingleSlideRender = (
    nextDeck: PowerPointDeckData,
    targetSlideNumber: number,
    immediate = false
  ) => {
    if (liveRenderTimerRef.current) {
      clearTimeout(liveRenderTimerRef.current);
      liveRenderTimerRef.current = null;
    }
    const token = ++liveRenderTokenRef.current;
    const executeRender = async () => {
      const target = nextDeck.slides.find((s) => s.slideNumber === targetSlideNumber);
      if (!target) return;
      const hydratedTarget: PowerPointSlideItem = {
        ...target,
        imageDataUrl: attachedSlideImages[target.slideNumber] || target.imageDataUrl,
      };
      try {
        const cardUrl = await renderSlideGraphicCardDataUrl(hydratedTarget, nextDeck, deckLanguage);
        if (liveRenderTokenRef.current !== token) return;
        setPowerpointDeck((prev) =>
          prev
            ? {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.slideNumber === targetSlideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                ),
              }
            : prev
        );
      } catch {
        // Preserve text edit even if canvas render hits transient issue
      }
    };

    if (immediate) {
      void executeRender();
    } else {
      liveRenderTimerRef.current = setTimeout(() => {
        void executeRender();
      }, 210);
    }
  };

  const updateSlideLive = (
    slideIdx: number,
    updater: (s: PowerPointSlideItem) => PowerPointSlideItem,
    immediateRender = false
  ) => {
    if (!powerpointDeck || !powerpointDeck.slides[slideIdx]) return;
    const nextSlides = powerpointDeck.slides.map((s, idx) => (idx === slideIdx ? updater(s) : s));
    const nextDeckTitle = slideIdx === 0 ? nextSlides[0].title : powerpointDeck.deckTitle;
    const nextDeck: PowerPointDeckData = {
      ...powerpointDeck,
      deckTitle: nextDeckTitle,
      slides: nextSlides,
    };
    setPowerpointDeck(nextDeck);
    setSuiteOutput(formatPowerPointDeckAsText(nextDeck));
    const targetSlideNumber = nextSlides[slideIdx].slideNumber;
    scheduleSingleSlideRender(nextDeck, targetSlideNumber, immediateRender);
  };

  const updateSlideTypography = (
    slideIdx: number,
    patch: Partial<SlideTextStyle>,
    immediateRender = true
  ) => {
    updateSlideLive(
      slideIdx,
      (s) => ({
        ...s,
        textStyle: {
          ...(powerpointDeck?.defaultTextStyle || {}),
          ...(s.textStyle || {}),
          ...patch,
        },
      }),
      immediateRender
    );
  };

  const handleApplyTypographyToAllSlides = async (styleToApply: SlideTextStyle) => {
    if (!powerpointDeck) return;
    const cleanStyle: SlideTextStyle = { ...styleToApply };
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      defaultTextStyle: cleanStyle,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        textStyle: { ...cleanStyle },
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
      onNotify('تنظیمات فونت، اندازه و رنگ متن روی تمام اسلایدها اعمال شد.');
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleResetSlideTypography = (slideIdx: number) => {
    updateSlideLive(
      slideIdx,
      (s) => ({
        ...s,
        textStyle: undefined,
      }),
      true
    );
  };

  const handleChangeDeckThemeLive = async (newTheme: DeckThemeName) => {
    setDeckTheme(newTheme);
    if (!powerpointDeck) return;
    const updatedDeck: PowerPointDeckData = {
      ...powerpointDeck,
      themeName: newTheme,
      slides: powerpointDeck.slides.map((s) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
      })),
    };
    setPowerpointDeck(updatedDeck);
    setIsGeneratingGraphics(true);
    try {
      const reRendered = await Promise.all(
        updatedDeck.slides.map(async (s) => ({
          ...s,
          visualCardDataUrl: await renderSlideGraphicCardDataUrl(s, updatedDeck, deckLanguage),
        }))
      );
      setPowerpointDeck({ ...updatedDeck, slides: reRendered });
    } finally {
      setIsGeneratingGraphics(false);
    }
  };

  const handleSelectCandidatePhoto = (
    slideNumber: number,
    cand: { dataUrl: string; sourceTitle: string }
  ) => {
    if (!powerpointDeck) return;
    if (onAttachSlideImage) onAttachSlideImage(slideNumber, cand.dataUrl);
    const nextSlides = powerpointDeck.slides.map((s) =>
      s.slideNumber === slideNumber
        ? {
            ...s,
            imageDataUrl: cand.dataUrl,
            imageSourceTitle: cand.sourceTitle,
          }
        : s
    );
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
    setPowerpointDeck(nextDeck);
    // Render target slide immediately with the newly selected photo
    const target = nextSlides.find((s) => s.slideNumber === slideNumber);
    if (target) {
      const token = ++liveRenderTokenRef.current;
      void renderSlideGraphicCardDataUrl({ ...target, imageDataUrl: cand.dataUrl }, nextDeck, deckLanguage).then(
        (cardUrl) => {
          if (liveRenderTokenRef.current !== token) return;
          setPowerpointDeck((prev) =>
            prev
              ? {
                  ...prev,
                  slides: prev.slides.map((s) =>
                    s.slideNumber === slideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                  ),
                }
              : prev
          );
        }
      );
    }
  };

  const handleSearchSingleSlideWebImages = async (slideIdx: number, rawQuery: string) => {
    if (!powerpointDeck || !powerpointDeck.slides[slideIdx]) return;
    const targetSlide = powerpointDeck.slides[slideIdx];
    const cleanQ = rawQuery.trim() || targetSlide.title;
    setIsSearchingSingleSlideImg(true);
    try {
      const webMap = await fetchSlideWebImages(
        [
          {
            slideNumber: targetSlide.slideNumber,
            query: cleanQ,
            slideText: `${targetSlide.title} — ${targetSlide.bullets.slice(0, 2).join(' / ')}`,
            fallbackQuery: targetSlide.title,
            deckQuery: powerpointDeck.deckTitle,
          },
        ],
        { candidateLimit: 6 }
      );
      const hit = webMap[targetSlide.slideNumber];
      if (!hit?.dataUrl) {
        onNotify(`تصویر مناسبی برای عبارت «${cleanQ}» یافت نشد؛ کلیدواژه دیگری را امتحان کنید.`);
        return;
      }
      const candidateList = [
        { dataUrl: hit.dataUrl, sourceTitle: hit.sourceTitle || 'تصویر پیشنهادی' },
        ...(Array.isArray(hit.alternatives) ? hit.alternatives : []),
      ];
      if (onAttachSlideImage) onAttachSlideImage(targetSlide.slideNumber, hit.dataUrl);
      const nextSlides = powerpointDeck.slides.map((s, idx) =>
        idx === slideIdx
          ? {
              ...s,
              imageSearchQuery: cleanQ,
              imageDataUrl: hit.dataUrl,
              imageSourceTitle: hit.sourceTitle || 'تصویر مرتبط از وب',
              imageCandidates: candidateList,
            }
          : s
      );
      const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
      setPowerpointDeck(nextDeck);
      const renderedUrl = await renderSlideGraphicCardDataUrl(
        { ...nextSlides[slideIdx], imageDataUrl: hit.dataUrl },
        nextDeck,
        deckLanguage
      );
      setPowerpointDeck((prev) =>
        prev
          ? {
              ...prev,
              slides: prev.slides.map((s, idx) =>
                idx === slideIdx ? { ...s, visualCardDataUrl: renderedUrl } : s
              ),
            }
          : prev
      );
      onNotify(`${candidateList.length} عکس مرتبط برای اسلاید ${targetSlide.slideNumber} یافت شد!`);
    } catch (err: any) {
      onNotify(`خطا در جستجوی تصویر اسلاید: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsSearchingSingleSlideImg(false);
    }
  };

  const syncRenumberedSlideAttachments = (slidesList: PowerPointSlideItem[]) => {
    slidesList.forEach((s) => {
      if (s.imageDataUrl && onAttachSlideImage) {
        onAttachSlideImage(s.slideNumber, s.imageDataUrl);
      } else if (!s.imageDataUrl && onClearSlideImage) {
        onClearSlideImage(s.slideNumber);
      }
    });
  };

  const handleMoveSlideInDeck = (idx: number, direction: -1 | 1) => {
    if (!powerpointDeck) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= powerpointDeck.slides.length) return;
    setIsSlideshowPlaying(false);
    const hydrated = powerpointDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
    }));
    [hydrated[idx], hydrated[targetIdx]] = [hydrated[targetIdx], hydrated[idx]];
    const renumbered = hydrated.map((s, n) => ({ ...s, slideNumber: n + 1 }));
    syncRenumberedSlideAttachments(renumbered);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: renumbered };
    setPowerpointDeck(nextDeck);
    setSuiteOutput(formatPowerPointDeckAsText(nextDeck));
    setActiveSlideIdx(targetIdx);
  };

  const handleAddSlideInDeck = async () => {
    if (!powerpointDeck) return;
    setIsSlideshowPlaying(false);
    const insertAt = Math.min(powerpointDeck.slides.length, activeSlideIdx + 1);
    const hydrated: PowerPointSlideItem[] = powerpointDeck.slides.map((s) => ({
      ...s,
      imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
    }));
    const newBlank: PowerPointSlideItem = {
      slideNumber: insertAt + 1,
      title: `اسلاید جدید ${insertAt + 1}`,
      layout: 'Split Text+Image',
      bullets: ['نکته کلیدی اول را اینجا بنویسید', 'نکته کلیدی دوم را اضافه کنید'],
      imagePrompt: 'clean modern editorial infographic background widescreen',
      imageSearchQuery: powerpointDeck.deckTitle,
      visualIdeaFa: 'اسلاید افزوده‌شده توسط کاربر',
      speakerNotes: '',
    };
    hydrated.splice(insertAt, 0, newBlank);
    const renumbered = hydrated.map((s, n) => ({ ...s, slideNumber: n + 1 }));
    syncRenumberedSlideAttachments(renumbered);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: renumbered };
    setPowerpointDeck(nextDeck);
    setSuiteOutput(formatPowerPointDeckAsText(nextDeck));
    setActiveSlideIdx(insertAt);
    scheduleSingleSlideRender(nextDeck, insertAt + 1, true);
  };

  const handleDeleteSlideInDeck = (idx: number) => {
    if (!powerpointDeck || powerpointDeck.slides.length <= 1) return;
    setIsSlideshowPlaying(false);
    const lastOldNum = powerpointDeck.slides.length;
    const filtered = powerpointDeck.slides
      .filter((_, sIdx) => sIdx !== idx)
      .map((s, n) => ({
        ...s,
        imageDataUrl: attachedSlideImages[s.slideNumber] || s.imageDataUrl,
        slideNumber: n + 1,
      }));
    syncRenumberedSlideAttachments(filtered);
    if (onClearSlideImage) onClearSlideImage(lastOldNum);
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: filtered };
    setPowerpointDeck(nextDeck);
    setSuiteOutput(formatPowerPointDeckAsText(nextDeck));
    setActiveSlideIdx(Math.min(idx, filtered.length - 1));
  };

  const handleToggleFullscreenStage = async () => {
    const el = slideshowStageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      onNotify('مرورگر اجازه حالت تمام‌صفحه را مسدود کرد.');
    }
  };

  const handleClearPhotoOnSlide = (slideNumber: number) => {
    if (!powerpointDeck) return;
    if (onClearSlideImage) onClearSlideImage(slideNumber);
    const nextSlides = powerpointDeck.slides.map((s) =>
      s.slideNumber === slideNumber
        ? {
            ...s,
            imageDataUrl: undefined,
            imageSourceTitle: undefined,
          }
        : s
    );
    const nextDeck: PowerPointDeckData = { ...powerpointDeck, slides: nextSlides };
    setPowerpointDeck(nextDeck);
    const target = nextSlides.find((s) => s.slideNumber === slideNumber);
    if (target) {
      void renderSlideGraphicCardDataUrl(target, nextDeck, deckLanguage).then((cardUrl) => {
        setPowerpointDeck((prev) =>
          prev
            ? {
                ...prev,
                slides: prev.slides.map((s) =>
                  s.slideNumber === slideNumber ? { ...s, visualCardDataUrl: cardUrl } : s
                ),
              }
            : prev
        );
      });
    }
  };

  const handleSlideImageUpload = (slideNumber: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result;
      if (typeof dataUrl === 'string' && onAttachSlideImage) {
        onAttachSlideImage(slideNumber, dataUrl);
        const uploadedCand = { dataUrl, sourceTitle: 'تصویر آپلودشده' };
        setPowerpointDeck((prev) => {
          if (!prev) return prev;
          const nextSlides = prev.slides.map((s) =>
            s.slideNumber === slideNumber
              ? {
                  ...s,
                  imageDataUrl: dataUrl,
                  imageSourceTitle: 'تصویر آپلودشده',
                  imageCandidates: [uploadedCand, ...(s.imageCandidates || []).slice(0, 4)],
                }
              : s
          );
          const nextDeck: PowerPointDeckData = { ...prev, slides: nextSlides };
          const target = nextSlides.find((s) => s.slideNumber === slideNumber);
          if (target) {
            void renderSlideGraphicCardDataUrl(target, nextDeck, deckLanguage).then((cardUrl) => {
              setPowerpointDeck((cur) =>
                cur
                  ? {
                      ...cur,
                      slides: cur.slides.map((sl) =>
                        sl.slideNumber === slideNumber ? { ...sl, visualCardDataUrl: cardUrl } : sl
                      ),
                    }
                  : cur
              );
            });
          }
          return nextDeck;
        });
        onNotify(`تصویر روی اسلاید ${slideNumber} قرار گرفت و پیش‌نمایش و خروجی PDF/PPTX به‌روز شد.`);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const notebookFormats = AUDIO_FORMATS.filter((f) => f.group === 'notebook');
  const studioFormats = AUDIO_FORMATS.filter((f) => f.group === 'studio');

  return (
    <div className={embedded ? 'embedded-studio-inner' : 'card gemini-lab-card'} id="geminiContentLabCard">
      <div className="card-header-flex">
        {embedded ? (
          <span style={{ fontSize: '0.76rem', color: '#94a3b8', fontWeight: 'bold' }}>
            ✍️ منبع و تنظیمات اجرای استودیوی جمینای:
          </span>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h4 className="card-title" style={{ color: '#38bdf8', margin: 0 }}>
              🌐 استودیوی هوشمند جمینای (پادکست‌های نوت‌بوک، گویندگی خبر و تحلیل چندرسانه‌ای)
            </h4>
            <span className="gemini-lab-badge">Gemini Audio &amp; Content Lab</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: '0.74rem', color: '#94a3b8', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>🎭 لحن اجرا:</span>
            <select
              className="select-mini"
              value={deliveryTone}
              onChange={(e) => setDeliveryTone(e.target.value as DeliveryToneKey)}
            >
              {DELIVERY_TONES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn-single-run"
            disabled={isAdaptingTone}
            style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
            title="متن ورودی خبر را دریافت کرده و دقیقاً با لحن انتخابی آماده می‌کند"
            onClick={handleFetchFromNewsInput}
          >
            {isAdaptingTone ? '⏳ در حال تنظیم لحن...' : '📥 دریافت از ورودی خبر'}
          </button>
          {labSourceText.trim() && (
            <button
              type="button"
              className="btn-single-run"
              disabled={isAdaptingTone}
              style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
              title="متن فعلی داخل کادر را با لحن اجرا بازنویسی می‌کند"
              onClick={() => adaptSourceTextToTone(labSourceText, deliveryTone)}
            >
              ✨ اعمال لحن روی متن
            </button>
          )}
          <button type="button" className="btn-copy" onClick={resetLab}>
            🔄 ریست کامل پنل
          </button>
        </div>
      </div>

      {/* منبع ورودی اختصاصی این پنل */}
      <textarea
        style={{ height: 68, fontSize: '0.84rem', lineHeight: 1.55, marginBottom: isAdaptingTone ? 4 : 10 }}
        placeholder="اختیاری: موضوع یا متن خاص این استودیو را بنویسید؛ با زدن «دریافت از ورودی خبر» متن خبر متناسب با «لحن اجرا» وارد و تنظیم می‌شود..."
        value={labSourceText}
        onChange={(e) => setLabSourceText(e.target.value)}
      />
      {isAdaptingTone && (
        <div style={{ fontSize: '0.74rem', color: '#38bdf8', marginBottom: 8 }}>
          ⏳ در حال بازنویسی و هماهنگ‌سازی متن با لحن انتخابی...
        </div>
      )}

      {/* تب‌های امکانات جمینای */}
      <div className="gemini-lab-tabs">
        <button
          type="button"
          className={`gemini-lab-tab ${activeTab === 'podcast' ? 'active' : ''}`}
          onClick={() => setActiveTab('podcast')}
        >
          🎙️ استودیوی پادکست، نقد، مناظره و گویندگی خبر (یک و دو‌نفره)
        </button>
        <button
          type="button"
          className={`gemini-lab-tab ${activeTab === 'suite' ? 'active' : ''}`}
          onClick={() => setActiveTab('suite')}
        >
          🧰 بسته تولید محتوای متنی و ویدیویی (۱۱ فرمت تخصصی)
        </button>
      </div>

      {activeTab === 'podcast' ? (
        <div className="gemini-lab-section">
          {/* گروه ۱: سبک‌های نوت‌بوک جمینای مطابق تصویر */}
          <div style={{ fontSize: '0.76rem', fontWeight: 'bold', color: '#38bdf8', marginBottom: 6 }}>
            ✨ ۱. سبک‌های اصلی پادکست نوت‌بوکی جمینای (تحلیلی و غیر سوال‌وجوابی):
          </div>
          <div className="podcast-format-grid">
            {notebookFormats.map((fmt) => (
              <button
                key={fmt.key}
                type="button"
                className={`podcast-format-card ${podcastStyle === fmt.key ? 'active' : ''}`}
                onClick={() => handleSelectAudioFormat(fmt)}
              >
                <div className="podcast-format-head">
                  <span className="podcast-format-title">{fmt.title}</span>
                  <span className="podcast-format-check">{podcastStyle === fmt.key ? '✓' : ''}</span>
                </div>
                <div className="podcast-format-sub">{fmt.subtitle}</div>
                <div className="podcast-format-desc">{fmt.desc}</div>
              </button>
            ))}
          </div>

          {/* گروه ۲: فرمت‌های پیشنهادی استودیویی (تک‌نفره و گویندگی خبر) */}
          <div style={{ fontSize: '0.76rem', fontWeight: 'bold', color: '#c084fc', marginTop: 10, marginBottom: 6 }}>
            🎯 ۲. فرمت‌های پیشنهادی (تحلیل یک‌نفره، گویندگی خبر و روایت مستند):
          </div>
          <div className="podcast-format-grid">
            {studioFormats.map((fmt) => (
              <button
                key={fmt.key}
                type="button"
                className={`podcast-format-card studio-variant ${podcastStyle === fmt.key ? 'active' : ''}`}
                onClick={() => handleSelectAudioFormat(fmt)}
              >
                <div className="podcast-format-head">
                  <span className="podcast-format-title">{fmt.title}</span>
                  <span className="podcast-format-check">{podcastStyle === fmt.key ? '✓' : ''}</span>
                </div>
                <div className="podcast-format-sub">{fmt.subtitle}</div>
                <div className="podcast-format-desc">{fmt.desc}</div>
              </button>
            ))}
          </div>

          {/* تنظیمات گویندگان و طول برنامه */}
          <div className="tts-controls-grid" style={{ marginTop: 10 }}>
            <label>
              <span>👥 حالت اجرا:</span>
              <select
                className="select-style"
                value={speakerMode}
                onChange={(e) => setSpeakerMode(e.target.value as SpeakerMode)}
              >
                <option value="dual">دو‌نفره (دو گوینده هماهنگ)</option>
                <option value="solo">یک‌نفره (تک‌گوینده / مونولوگ)</option>
              </select>
            </label>

            <label>
              <span>⏱️ طول برنامه:</span>
              <select
                className="select-style"
                value={lengthPreset}
                onChange={(e) => setLengthPreset(e.target.value as LengthPreset)}
              >
                <option value="short">کوتاه (فشرده و سریع)</option>
                <option value="default">استاندارد (متعادل)</option>
                <option value="long">مفصل و عمیق (تحلیلی)</option>
              </select>
            </label>

            <label>
              <span>{speakerMode === 'solo' ? '🎤 صدای گوینده:' : '🎤 گوینده اول (میزبان الف):'}</span>
              <select className="select-style" value={hostVoice} onChange={(e) => setHostVoice(e.target.value)}>
                {VOICE_CHOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>

            {speakerMode === 'dual' && (
              <label>
                <span>🎧 گوینده دوم (همکار / کارشناس ب):</span>
                <select className="select-style" value={guestVoice} onChange={(e) => setGuestVoice(e.target.value)}>
                  {VOICE_CHOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
            <button
              type="button"
              className="btn-run"
              disabled={isGeneratingScript}
              style={{ flex: 1, minWidth: 210, background: 'linear-gradient(135deg, #0284c7, #6366f1)' }}
              onClick={handleGeneratePodcastScript}
            >
              {isGeneratingScript ? '⏳ در حال نگارش سناریو...' : '📝 ۱. نگارش سناریوی سبک انتخابی'}
            </button>
            <button
              type="button"
              className="btn-run"
              disabled={isGeneratingAudio || podcastTurns.length === 0}
              style={{ flex: 1, minWidth: 210, background: 'linear-gradient(135deg, #059669, #0284c7)' }}
              onClick={handleGeneratePodcastAudio}
            >
              {isGeneratingAudio ? '⏳ در حال ضبط صوت با جمینای...' : '🎙️ ۲. تولید فایل صوتی نهایی با جمینای'}
            </button>
          </div>

          <div style={{ fontSize: '0.76rem', color: '#38bdf8', marginTop: 8 }}>{podcastStatus}</div>

          {/* پنل سناریوی پادکست با دکمه ریست مجزا */}
          {podcastTurns.length > 0 && (
            <div className="podcast-script-box">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <span style={{ fontWeight: 'bold', fontSize: '0.84rem', color: '#facc15' }}>
                  📜 سناریوی برنامه{podcastTitle ? `: ${podcastTitle}` : ''}
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                    onClick={() =>
                      setPodcastTurns((prev) => [
                        ...prev,
                        {
                          id: `pt_${Date.now()}`,
                          speaker:
                            speakerMode === 'solo'
                              ? 'Host'
                              : prev[prev.length - 1]?.speaker === 'Host'
                                ? 'Guest'
                                : 'Host',
                          text: '',
                        },
                      ])
                    }
                  >
                    ➕ افزودن بخش
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ background: '#dc2626', color: '#fff' }}
                    title="پاک کردن سناریو و صوت فعلی برای انتخاب سبک جدید"
                    onClick={resetPodcastScriptAndAudio}
                  >
                    🔄 ریست سناریو
                  </button>
                </div>
              </div>

              {activeTurnId && (() => {
                const activeIdx = podcastTurns.findIndex((t) => t.id === activeTurnId);
                const activeTurn = activeIdx >= 0 ? podcastTurns[activeIdx] : null;
                if (!activeTurn) return null;
                const speakerTitle =
                  activeTurn.speaker === 'Host'
                    ? speakerMode === 'solo'
                      ? `بخش ${activeIdx + 1}`
                      : `گوینده الف (${activeIdx + 1})`
                    : `گوینده ب (${activeIdx + 1})`;
                return (
                  <div className="podcast-active-banner">
                    <span style={{ fontSize: '0.73rem', fontWeight: 'bold', color: '#facc15' }}>
                      {isPlayingPodcast ? '🔊 در حال پخش زنده' : '⏸️ متوقف‌شده روی'} • {speakerTitle}
                    </span>
                    <span style={{ fontSize: '0.82rem', color: '#f8fafc', lineHeight: 1.55 }}>
                      {activeTurn.text}
                    </span>
                  </div>
                );
              })()}

              <div className="podcast-turns-list" ref={turnsListRef}>
                {podcastTurns.map((turn, idx) => {
                  const isActiveRow = activeTurnId === turn.id;
                  const turnRange = turnRanges.find((r) => r.id === turn.id);
                  return (
                    <div
                      key={turn.id}
                      ref={(el) => {
                        turnRowRefs.current[turn.id] = el;
                      }}
                      className={`podcast-turn-row ${isActiveRow ? 'active-turn-row' : ''}`}
                    >
                      <button
                        type="button"
                        className={`podcast-speaker-badge ${turn.speaker === 'Host' ? 'host' : 'guest'}`}
                        title={speakerMode === 'dual' ? 'برای تغییر گوینده این بخش کلیک کنید' : 'تک‌گوینده'}
                        onClick={() => {
                          if (speakerMode === 'solo') return;
                          setPodcastTurns((prev) =>
                            prev.map((t) =>
                              t.id === turn.id ? { ...t, speaker: t.speaker === 'Host' ? 'Guest' : 'Host' } : t
                            )
                          );
                        }}
                      >
                        {isActiveRow ? '🔊 ' : ''}
                        {turn.speaker === 'Host'
                          ? speakerMode === 'solo'
                            ? `🎙️ بخش ${idx + 1}`
                            : `🎤 گوینده الف (${idx + 1})`
                          : `🎧 گوینده ب (${idx + 1})`}
                      </button>
                      {turnRange && podcastAudioUrl && (
                        <button
                          type="button"
                          className="podcast-time-btn"
                          title="پخش از ابتدای همین بخش"
                          onClick={() => handleJumpToTurn(turn.id)}
                        >
                          ▶️ {formatMmSs(turnRange.startSec)}
                        </button>
                      )}
                      <input
                        type="text"
                        style={{ flex: 1, fontSize: '0.82rem', padding: '5px 8px' }}
                        value={turn.text}
                        placeholder="متن این بخش را بنویسید یا ویرایش کنید..."
                        onChange={(e) => {
                          const val = e.target.value;
                          setPodcastTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, text: val } : t)));
                        }}
                      />
                      <button
                        type="button"
                        className="btn-copy"
                        style={{ background: '#ef4444', color: '#fff', padding: '4px 7px' }}
                        onClick={() => setPodcastTurns((prev) => prev.filter((t) => t.id !== turn.id))}
                      >
                        🗑️
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* پنل فایل نهایی پادکست با دکمه ریست مجزا */}
          {podcastAudioUrl && podcastAudioBuffer && (
            <div className="tts-waveform-box" style={{ marginTop: 10 }}>
              <div className="card-header-flex" style={{ marginBottom: 0 }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#34d399' }}>
                  🎧 فایل نهایی صوتی ({formatSecToMmSsMs(podcastAudioBuffer.duration)})
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="select-style"
                    style={{ fontSize: '0.76rem' }}
                    value={podcastExportFormat}
                    onChange={(e) => setPodcastExportFormat(e.target.value as 'mp3' | 'wav')}
                  >
                    <option value="mp3">فرمت MP3 (پیش‌فرض)</option>
                    <option value="wav">فرمت WAV (کیفیت کامل)</option>
                  </select>
                  <button type="button" className="btn-download" onClick={handleDownloadPodcast}>
                    📥 دانلود ({podcastExportFormat.toUpperCase()})
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ background: '#dc2626', color: '#fff', padding: '6px 10px' }}
                    title="پاک کردن فایل صوتی نهایی برای امتحان سبک یا صدای دیگر"
                    onClick={resetPodcastAudioOnly}
                  >
                    🔄 ریست فایل نهایی
                  </button>
                </div>
              </div>
              <audio ref={podcastPlayerRef} src={podcastAudioUrl} controls style={{ width: '100%', height: 38 }} />
            </div>
          )}
        </div>
      ) : (
        <div className="gemini-lab-section">
          <div className="gemini-suite-grid">
            {SUITE_TOOLS.map((tool) => (
              <button
                key={tool.key}
                type="button"
                disabled={isRunningTool}
                className={`gemini-suite-tool-btn ${selectedTool === tool.key ? 'active' : ''}`}
                onClick={() => handleRunContentTool(tool.key)}
              >
                <div style={{ fontWeight: 'bold', fontSize: '0.82rem' }}>{tool.title}</div>
                <div style={{ fontSize: '0.68rem', color: '#94a3b8' }}>{tool.badge}</div>
              </button>
            ))}
          </div>

          {selectedTool === 'powerpoint_copilot' && (
            <div className="nb-deck-customizer">
              <div className="nb-deck-header">
                <div className="nb-deck-title-group">
                  <span style={{ fontSize: '1.05rem' }} aria-hidden="true">🗂️</span>
                  <div>
                    <div className="nb-deck-heading">سفارشی‌سازی ارائه اسلایدی (Customize Slide Deck)</div>
                    <div className="nb-deck-sub">
                      تنظیم قالب، زبان، تعداد اسلایدها، منابع ورودی و بازبینی ساختار پیش از تولید نهایی
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => {
                    setSelectedTool('video_script');
                    setSlideOutlineDraft(null);
                  }}
                >
                  ✖️ بستن تنظیمات اسلاید
                </button>
              </div>

              {/* 1. قالب ارائه (Format) */}
              <div className="nb-field-label">قالب ارائه (Format)</div>
              <div className="nb-format-grid">
                <button
                  type="button"
                  className={`nb-format-card ${deckFormat === 'detailed' ? 'active' : ''}`}
                  onClick={() => setDeckFormat('detailed')}
                >
                  <div className="nb-format-card-top">
                    <span className="nb-format-title">ارائه کامل و خودخوان (Detailed Deck)</span>
                    <span className="nb-format-radio">{deckFormat === 'detailed' ? '✓' : ''}</span>
                  </div>
                  <div className="nb-format-desc">
                    ارائه‌ای جامع با متن کامل، جزئیات و داده‌های دقیق؛ مناسب برای ارسال ایمیلی/پیام‌رسانی و مطالعه مستقل.
                  </div>
                </button>

                <button
                  type="button"
                  className={`nb-format-card ${deckFormat === 'presenter' ? 'active' : ''}`}
                  onClick={() => setDeckFormat('presenter')}
                >
                  <div className="nb-format-card-top">
                    <span className="nb-format-title">اسلایدهای سخنرانی (Presenter Slides)</span>
                    <span className="nb-format-radio">{deckFormat === 'presenter' ? '✓' : ''}</span>
                  </div>
                  <div className="nb-format-desc">
                    اسلایدهای خلوت و دیداری با تیتر و نکات کلیدی کوتاه به همراه یادداشت گوینده برای ارائه زنده یا ویدیو.
                  </div>
                </button>
              </div>

              {/* 2. ردیف زبان، طول ارائه، تم و منابع */}
              <div className="nb-options-row">
                <div className="nb-option-col">
                  <label className="nb-field-label" htmlFor="nbDeckLangSelect">
                    انتخاب زبان (Choose language)
                  </label>
                  <select
                    id="nbDeckLangSelect"
                    className="select-style nb-select"
                    value={deckLanguage}
                    onChange={(e) => setDeckLanguage(e.target.value)}
                  >
                    {SLIDE_DECK_LANGUAGES.map((lang) => (
                      <option key={lang.value} value={lang.value}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="nb-option-col">
                  <label className="nb-field-label" htmlFor="nbDeckLengthSelect">
                    تعداد اسلاید / طول ارائه (Length)
                  </label>
                  <select
                    id="nbDeckLengthSelect"
                    className="select-style nb-select"
                    value={deckLength}
                    onChange={(e) => setDeckLength(e.target.value as SlideDeckLength)}
                  >
                    <option value="short">کوتاه (۵ اسلاید)</option>
                    <option value="default">پیش‌فرض / متعادل (۸ اسلاید)</option>
                    <option value="long">جامع و مفصل (۱۲ اسلاید)</option>
                  </select>
                </div>

                <div className="nb-option-col">
                  <label className="nb-field-label" htmlFor="nbDeckThemeSelect">
                    تم رنگی و بصری (Theme)
                  </label>
                  <select
                    id="nbDeckThemeSelect"
                    className="select-style nb-select"
                    value={deckTheme}
                    onChange={(e) => setDeckTheme(e.target.value as DeckThemeName)}
                  >
                    <option value="navy_gold">سرمه‌ای و طلایی (Navy Gold)</option>
                    <option value="editorial_dark">تاریک تحریریه (Editorial Dark)</option>
                    <option value="clean_sky">روشن آسمان (Clean Sky)</option>
                    <option value="crimson_news">سرخ خبری (Crimson News)</option>
                  </select>
                </div>

                <div className="nb-option-col">
                  <span className="nb-field-label">منابع ساخت ارائه (Sources)</span>
                  <button
                    type="button"
                    className={`nb-sources-trigger ${showSourcesDrawer ? 'is-open' : ''}`}
                    onClick={() => setShowSourcesDrawer((v) => !v)}
                  >
                    <span>
                      {activeSourcesCount.toLocaleString('fa-IR')} منبع فعال
                    </span>
                    <span>{showSourcesDrawer ? '▴' : '▾'}</span>
                  </button>
                </div>
              </div>

              {showSourcesDrawer && (
                <div className="nb-sources-drawer">
                  <div className="nb-sources-grid">
                    {availableSourceItems.map((srcItem) => (
                      <label
                        key={srcItem.key}
                        className={`nb-source-check ${!srcItem.available ? 'is-empty' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={deckSourcesSelection[srcItem.key]}
                          disabled={!srcItem.available}
                          onChange={(e) =>
                            setDeckSourcesSelection((prev) => ({
                              ...prev,
                              [srcItem.key]: e.target.checked,
                            }))
                          }
                        />
                        <span className="nb-source-name">{srcItem.label}</span>
                        <span className="nb-source-meta">{srcItem.detail}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. توضیح هدف، مخاطب و سبک */}
              <div className="nb-prompt-block">
                <label className="nb-field-label" htmlFor="nbDeckCustomPrompt">
                  توصیف ارائه دلخواه شما (مخاطب، سبک و تمرکز کلیدی)
                </label>
                <textarea
                  id="nbDeckCustomPrompt"
                  className="nb-prompt-textarea"
                  rows={2}
                  placeholder="مثلاً: یک ارائه گام‌به‌گام برای مخاطب عمومی با لحن شفاف، نمودارهای آماری و نتیجه‌گیری اجرایی بساز..."
                  value={deckCustomPrompt}
                  onChange={(e) => setDeckCustomPrompt(e.target.value)}
                />
              </div>

              {/* 4. کلید بازبینی طرح کلی + دریافت خودکار عکس وب */}
              <div className="nb-outline-toggle-row">
                <div className="nb-outline-toggle-text">
                  <div className="nb-outline-toggle-title">
                    یافتن خودکار عکس مرتبط از جستجوی وب برای هر اسلاید (رایگان و هماهنگ با جمینای)
                  </div>
                  <div className="nb-outline-toggle-sub">
                    بدون نیاز به کلید پولی؛ جمینای عبارت جستجوی دقیق هر اسلاید را می‌سازد و تصویر مرتبط از جستجوی وب (Bing / DuckDuckGo / Wikipedia) روی اسلاید قرار می‌گیرد.
                  </div>
                </div>
                <label className="nb-switch" aria-label="دریافت خودکار عکس از وب">
                  <input
                    type="checkbox"
                    checked={autoFetchWebImages}
                    onChange={(e) => setAutoFetchWebImages(e.target.checked)}
                  />
                  <span className="nb-switch-slider" />
                </label>
              </div>

              <div className="nb-outline-toggle-row">
                <div className="nb-outline-toggle-text">
                  <div className="nb-outline-toggle-title">
                    بازبینی و ویرایش طرح کلی اسلایدها پیش از ساخت نهایی (Review slide outline)
                  </div>
                  <div className="nb-outline-toggle-sub">
                    اگر روشن باشد، ابتدا ساختار و تیتر اسلایدها ساخته می‌شود تا قبل از تولید متن کامل و خروجی گرافیکی، آن‌ها را ویرایش کنید.
                  </div>
                </div>
                <label className="nb-switch" aria-label="بازبینی طرح کلی اسلایدها">
                  <input
                    type="checkbox"
                    checked={reviewOutlineFirst}
                    onChange={(e) => setReviewOutlineFirst(e.target.checked)}
                  />
                  <span className="nb-switch-slider" />
                </label>
              </div>

              {/* 5. نوار مصرف هوش مصنوعی (AI Usage) + دکمه تولید */}
              <div className="nb-footer-bar">
                <div className="nb-usage-box">
                  <div className="nb-usage-head">
                    <span>مصرف هوش مصنوعی (AI Usage)</span>
                    <span className="nb-usage-nums">
                      مصرف امروز: {todayEstimatedTokens.toLocaleString('fa-IR')} · تخمین این ارائه: ~{estimatedDeckTokens.toLocaleString('fa-IR')} توکن
                    </span>
                  </div>
                  <div className="nb-usage-track">
                    <div
                      className="nb-usage-used"
                      style={{
                        width: `${Math.min(100, (todayEstimatedTokens / Math.max(10000, dailyTokenLimit)) * 100)}%`,
                      }}
                    />
                    <div
                      className="nb-usage-est"
                      style={{
                        width: `${Math.min(
                          100 - Math.min(100, (todayEstimatedTokens / Math.max(10000, dailyTokenLimit)) * 100),
                          Math.max(3, (estimatedDeckTokens / Math.max(10000, dailyTokenLimit)) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="nb-usage-legend">
                    <span>
                      <span className="nb-dot-used" aria-hidden="true" /> استفاده‌شده امروز
                    </span>
                    <span>
                      <span className="nb-dot-est" aria-hidden="true" /> تخمین این درخواست
                    </span>
                  </div>
                </div>

                <div className="nb-action-btns">
                  {reviewOutlineFirst ? (
                    <button
                      type="button"
                      className="nb-btn-primary"
                      disabled={isRunningTool}
                      onClick={handleGenerateSlideOutline}
                    >
                      {isRunningTool ? '⏳ در حال طراحی طرح کلی...' : '📋 تولید طرح کلی برای بازبینی'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="nb-btn-primary"
                      disabled={isRunningTool}
                      onClick={() => handleGenerateFinalSlideDeck()}
                    >
                      {isRunningTool ? '⏳ در حال ساخت اسلایدها...' : '🚀 تولید فوری ارائه (Generate now)'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* مرحله بازبینی و ویرایش طرح کلی (Outline Editor) */}
          {selectedTool === 'powerpoint_copilot' && slideOutlineDraft && (
            <div className="nb-outline-editor">
              <div className="card-header-flex" style={{ marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#38bdf8' }}>
                    ✏️ بازبینی و ویرایش طرح کلی اسلایدها ({slideOutlineDraft.slides.length.toLocaleString('fa-IR')} اسلاید)
                  </div>
                  <div style={{ fontSize: '0.73rem', color: '#94a3b8' }}>
                    تیترها، چیدمان و محور محتوای هر اسلاید را دلخواه ویرایش، جابه‌جا یا اضافه کنید و سپس اسلایدهای نهایی را بسازید.
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-single-run"
                    onClick={() =>
                      setSlideOutlineDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              slides: [
                                ...prev.slides,
                                {
                                  slideNumber: prev.slides.length + 1,
                                  title: `اسلاید جدید ${prev.slides.length + 1}`,
                                  summary: 'محور و نکات کلیدی این اسلاید...',
                                  layout: 'Split Text+Image',
                                },
                              ],
                            }
                          : prev
                      )
                    }
                  >
                    ➕ افزودن اسلاید
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => setSlideOutlineDraft(null)}
                  >
                    ↩️ بازگشت
                  </button>
                  <button
                    type="button"
                    className="nb-btn-primary"
                    disabled={isRunningTool || slideOutlineDraft.slides.length === 0}
                    onClick={() => handleGenerateFinalSlideDeck(slideOutlineDraft)}
                  >
                    {isRunningTool ? '⏳ در حال ساخت نهایی...' : '✨ تایید ساختار و ساخت اسلایدهای نهایی'}
                  </button>
                </div>
              </div>

              <div className="nb-outline-meta-inputs">
                <input
                  type="text"
                  className="nb-outline-input"
                  value={slideOutlineDraft.deckTitle}
                  placeholder="عنوان اصلی ارائه..."
                  onChange={(e) =>
                    setSlideOutlineDraft((prev) => (prev ? { ...prev, deckTitle: e.target.value } : prev))
                  }
                />
                <input
                  type="text"
                  className="nb-outline-input"
                  value={slideOutlineDraft.deckSubtitle}
                  placeholder="زیرعنوان توضیحی..."
                  onChange={(e) =>
                    setSlideOutlineDraft((prev) =>
                      prev ? { ...prev, deckSubtitle: e.target.value } : prev
                    )
                  }
                />
              </div>

              <div className="nb-outline-list">
                {slideOutlineDraft.slides.map((item, idx) => (
                  <div key={`outline_${idx}`} className="nb-outline-row">
                    <div className="nb-outline-row-head">
                      <span className="pptx-slide-num-badge">اسلاید {idx + 1}</span>
                      <select
                        className="select-mini"
                        value={item.layout}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSlideOutlineDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  slides: prev.slides.map((s, sIdx) =>
                                    sIdx === idx ? { ...s, layout: val } : s
                                  ),
                                }
                              : prev
                          );
                        }}
                      >
                        {SLIDE_LAYOUT_CHOICES.map((lay) => (
                          <option key={lay} value={lay}>
                            {lay}
                          </option>
                        ))}
                      </select>
                      <div style={{ display: 'flex', gap: 4, marginRight: 'auto' }}>
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={idx === 0}
                          onClick={() =>
                            setSlideOutlineDraft((prev) => {
                              if (!prev || idx === 0) return prev;
                              const next = [...prev.slides];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              return {
                                ...prev,
                                slides: next.map((s, n) => ({ ...s, slideNumber: n + 1 })),
                              };
                            })
                          }
                        >
                          ⬆️
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          disabled={idx === slideOutlineDraft.slides.length - 1}
                          onClick={() =>
                            setSlideOutlineDraft((prev) => {
                              if (!prev || idx === prev.slides.length - 1) return prev;
                              const next = [...prev.slides];
                              [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                              return {
                                ...prev,
                                slides: next.map((s, n) => ({ ...s, slideNumber: n + 1 })),
                              };
                            })
                          }
                        >
                          ⬇️
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          style={{ background: '#dc2626', color: '#fff' }}
                          disabled={slideOutlineDraft.slides.length <= 1}
                          onClick={() =>
                            setSlideOutlineDraft((prev) => {
                              if (!prev || prev.slides.length <= 1) return prev;
                              const next = prev.slides
                                .filter((_, sIdx) => sIdx !== idx)
                                .map((s, n) => ({ ...s, slideNumber: n + 1 }));
                              return { ...prev, slides: next };
                            })
                          }
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      className="nb-outline-input"
                      value={item.title}
                      placeholder="تیتر اسلاید..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setSlideOutlineDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                slides: prev.slides.map((s, sIdx) =>
                                  sIdx === idx ? { ...s, title: val } : s
                                ),
                              }
                            : prev
                        );
                      }}
                    />
                    <textarea
                      className="nb-outline-textarea"
                      rows={2}
                      value={item.summary}
                      placeholder="خلاصه محورها و داده‌های این اسلاید..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setSlideOutlineDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                slides: prev.slides.map((s, sIdx) =>
                                  sIdx === idx ? { ...s, summary: val } : s
                                ),
                              }
                            : prev
                        );
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* نمایش خروجی کامل ارائه + تولید کارت‌های گرافیکی + خروجی PDF و PPTX */}
          {powerpointDeck && selectedTool === 'powerpoint_copilot' && (
            <div className="pptx-deck-studio-box">
              <div className="card-header-flex" style={{ marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 'bold', color: '#facc15' }}>
                    📊 {powerpointDeck.deckTitle}
                  </div>
                  {powerpointDeck.deckSubtitle && (
                    <div style={{ fontSize: '0.73rem', color: '#94a3b8', marginTop: 2 }}>
                      {powerpointDeck.deckSubtitle}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isFetchingWebImages || isGeneratingGraphics}
                    style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                    onClick={handleFetchWebImagesForDeck}
                    title="جستجو و جایگزینی عکس مرتبط از موتورهای جستجوی وب برای همه اسلایدها بر اساس کلیدواژه‌های دقیق جمینای"
                  >
                    {isFetchingWebImages
                      ? '⏳ در حال جستجوی عکس از وب...'
                      : '🌐 دریافت/نوسازی عکس وب'}
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isGeneratingGraphics || isFetchingWebImages}
                    style={{ borderColor: '#f59e0b', color: '#fcd34d' }}
                    onClick={handleBatchRenderGraphicSlides}
                    title="رندر کارت‌های گرافیکی ۱۶:۹ آماده برای تمام اسلایدها (شامل تصاویر پیوست‌شده)"
                  >
                    {isGeneratingGraphics
                      ? '⏳ در حال رندر کارت‌های گرافیکی...'
                      : '🎨 رندر مجدد نسخه گرافیکی'}
                  </button>
                  <button
                    type="button"
                    className="btn-download"
                    disabled={isExportingDeck}
                    style={{ background: '#dc2626', borderColor: '#ef4444' }}
                    onClick={handleExportPdfDeck}
                    title="دانلود یکجای تمام اسلایدهای گرافیکی در یک فایل PDF با نسبت ۱۶:۹"
                  >
                    {isExportingDeck ? '⏳ در حال ساخت...' : '📕 دانلود PDF گرافیکی (.pdf)'}
                  </button>
                  <button
                    type="button"
                    className="btn-download"
                    disabled={isExportingDeck}
                    style={{ background: '#0284c7', borderColor: '#38bdf8' }}
                    onClick={handleExportVisualPptxDeck}
                    title="دانلود پاورپوینت تصویری تمام‌صفحه با کیفیت ۱۶:۹ و یادداشت گوینده"
                  >
                    {isExportingDeck ? '⏳ در حال ساخت...' : '🖼️ پاورپوینت تصویری (.pptx)'}
                  </button>
                  <button
                    type="button"
                    className="btn-download"
                    disabled={isExportingDeck}
                    onClick={handleExportPptxDeck}
                    title="دانلود پاورپوینت با متن و کادرهای قابل ویرایش (.pptx)"
                  >
                    {isExportingDeck ? '⏳ در حال ساخت...' : '📥 پاورپوینت قابل ویرایش (.pptx)'}
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isExportingDeck}
                    style={{ borderColor: '#60a5fa', color: '#93c5fd' }}
                    onClick={handleExportDocxDeck}
                    title="دانلود فایل Word ساختاریافته برای Copilot پاورپوینت"
                  >
                    📄 Word برای Copilot (.docx)
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                    onClick={() => {
                      navigator.clipboard.writeText(powerpointDeck.copilotPrompt).then(() => {
                        setCopiedCopilotPrompt(true);
                        setTimeout(() => setCopiedCopilotPrompt(false), 1600);
                        onNotify('پرامپت آماده Copilot در حافظه کپی شد.');
                      });
                    }}
                  >
                    {copiedCopilotPrompt ? '✅ کپی شد' : '📋 کپی پرامپت Copilot'}
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                    onClick={handleSendDeckNotesToTts}
                    title="ارسال یادداشت‌های سخنران همه اسلایدها به استودیوی تبدیل متن به گفتار فارسی"
                  >
                    🎙️ تبدیل یادداشت اسلایدها به صوت
                  </button>
                  <button
                    type="button"
                    className="btn-copy"
                    style={{ background: '#dc2626', color: '#fff' }}
                    onClick={() => setPowerpointDeck(null)}
                  >
                    ✖️ بستن نمای اسلایدها
                  </button>
                </div>
              </div>

              <div className="pptx-copilot-prompt-box">
                <div style={{ fontSize: '0.73rem', fontWeight: 'bold', color: '#38bdf8', marginBottom: 4 }}>
                  🤖 پرامپت آماده برای چسباندن در Microsoft PowerPoint Copilot:
                </div>
                <div style={{ fontSize: '0.78rem', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                  {powerpointDeck.copilotPrompt}
                </div>
              </div>

              {/* انتخاب‌گر نمای پخش پشت‌سرهم قابل ویرایش یا نمای شبکه‌ای */}
              <div className="nb-view-switcher">
                <button
                  type="button"
                  className={`nb-view-tab ${deckViewMode === 'slideshow' ? 'active' : ''}`}
                  onClick={() => setDeckViewMode('slideshow')}
                >
                  🎬 پیش‌نمایش پشت‌سرهم و ویرایش زنده (Slideshow Editor)
                </button>
                <button
                  type="button"
                  className={`nb-view-tab ${deckViewMode === 'grid' ? 'active' : ''}`}
                  onClick={() => {
                    setIsSlideshowPlaying(false);
                    setDeckViewMode('grid');
                  }}
                >
                  🗂️ نمای شبکه‌ای تمام اسلایدها ({powerpointDeck.slides.length.toLocaleString('fa-IR')})
                </button>
              </div>

              {deckViewMode === 'slideshow' ? (
                (() => {
                  const totalSlides = powerpointDeck.slides.length;
                  const safeIdx = Math.min(activeSlideIdx, Math.max(0, totalSlides - 1));
                  const curSlide = powerpointDeck.slides[safeIdx];
                  if (!curSlide) return null;
                  const activePhotoUrl = attachedSlideImages[curSlide.slideNumber] || curSlide.imageDataUrl;
                  const themePalette = DECK_THEMES[powerpointDeck.themeName] || DECK_THEMES.navy_gold;
                  const candidates =
                    curSlide.imageCandidates && curSlide.imageCandidates.length > 0
                      ? curSlide.imageCandidates
                      : activePhotoUrl
                        ? [{ dataUrl: activePhotoUrl, sourceTitle: curSlide.imageSourceTitle || 'تصویر اسلاید' }]
                        : [];

                  return (
                    <div
                      className={`nb-slideshow-workspace ${isFullscreenSlideshow ? 'is-fullscreen' : ''}`}
                    >
                      {/* ستون اصلی نمایشگر اسلاید و نوار پخش */}
                      <div className="nb-slideshow-stage-col" ref={slideshowStageRef}>
                        <div className="nb-slideshow-stage-topbar">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span className="pptx-slide-num-badge">
                              اسلاید {(safeIdx + 1).toLocaleString('fa-IR')} از{' '}
                              {totalSlides.toLocaleString('fa-IR')}
                            </span>
                            <span className="pptx-slide-layout-pill">{curSlide.layout}</span>
                            {isSlideshowPlaying && (
                              <span className="nb-live-play-badge">● در حال پخش خودکار</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <button
                              type="button"
                              className="btn-copy"
                              onClick={handleToggleFullscreenStage}
                              title="نمایش تمام‌صفحه یا خروج (Esc)"
                            >
                              {isFullscreenSlideshow ? '🗗 خروج از تمام‌صفحه' : '⛶ تمام‌صفحه'}
                            </button>
                          </div>
                        </div>

                        {/* قاب ۱۶:۹ اسلاید با انیمیشن جابه‌جایی */}
                        <div className="nb-slideshow-canvas-box">
                          {curSlide.visualCardDataUrl ? (
                            <img
                              key={`slide_stage_${curSlide.slideNumber}_${safeIdx}`}
                              src={curSlide.visualCardDataUrl}
                              alt={curSlide.title}
                              className="nb-slideshow-stage-img"
                            />
                          ) : (
                            <div className="nb-slideshow-html-fallback">
                              <div className="nb-fallback-title">{curSlide.title}</div>
                              <ul>
                                {curSlide.bullets.map((b, bi) => (
                                  <li key={bi}>{b}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {totalSlides > 1 && (
                            <>
                              <button
                                type="button"
                                className="nb-stage-arrow is-prev"
                                title="اسلاید قبلی (کلید جهت راست)"
                                onClick={() => {
                                  setIsSlideshowPlaying(false);
                                  setActiveSlideIdx((prev) => (prev - 1 + totalSlides) % totalSlides);
                                }}
                              >
                                ›
                              </button>
                              <button
                                type="button"
                                className="nb-stage-arrow is-next"
                                title="اسلاید بعدی (کلید جهت چپ)"
                                onClick={() => {
                                  setIsSlideshowPlaying(false);
                                  setActiveSlideIdx((prev) => (prev + 1) % totalSlides);
                                }}
                              >
                                ‹
                              </button>
                            </>
                          )}
                        </div>

                        {/* کنترلرهای پخش خودکار و دکمه‌های اسلاید */}
                        <div className="nb-slideshow-controls">
                          <div className="nb-slideshow-ctrl-group">
                            <button
                              type="button"
                              className="btn-copy"
                              disabled={totalSlides <= 1}
                              onClick={() => {
                                setIsSlideshowPlaying(false);
                                setActiveSlideIdx((prev) => (prev - 1 + totalSlides) % totalSlides);
                              }}
                            >
                              ⏮️ قبلی
                            </button>
                            <button
                              type="button"
                              className={`nb-play-toggle-btn ${isSlideshowPlaying ? 'is-playing' : ''}`}
                              disabled={totalSlides <= 1}
                              onClick={() => setIsSlideshowPlaying((p) => !p)}
                            >
                              {isSlideshowPlaying ? '⏸️ توقف پخش' : '▶️ پخش پشت‌سرهم'}
                            </button>
                            <button
                              type="button"
                              className="btn-copy"
                              disabled={totalSlides <= 1}
                              onClick={() => {
                                setIsSlideshowPlaying(false);
                                setActiveSlideIdx((prev) => (prev + 1) % totalSlides);
                              }}
                            >
                              ⏭️ بعدی
                            </button>
                          </div>

                          <div className="nb-slideshow-ctrl-group">
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.73rem', color: '#94a3b8' }}>
                              <span>⏱️ مکث:</span>
                              <select
                                className="select-mini"
                                value={slideshowIntervalSec}
                                onChange={(e) => setSlideshowIntervalSec(Number(e.target.value) || 5)}
                              >
                                <option value={3}>۳ ثانیه</option>
                                <option value={5}>۵ ثانیه</option>
                                <option value={8}>۸ ثانیه</option>
                                <option value={12}>۱۲ ثانیه</option>
                              </select>
                            </label>
                            <button
                              type="button"
                              className="btn-single-run"
                              style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                              onClick={() => {
                                const note =
                                  curSlide.speakerNotes.trim() ||
                                  `${curSlide.title}. ${curSlide.bullets.join('، ')}`;
                                onSendToTts(note);
                                onNotify(`متن اسلاید ${curSlide.slideNumber} به استودیوی گویندگی ارسال شد.`);
                              }}
                            >
                              🔊 خوانش این اسلاید
                            </button>
                          </div>
                        </div>

                        {/* نوار فیلم‌استریپ پایین اسلایدها (جابه‌جایی، افزودن و حذف) */}
                        <div className="nb-slideshow-filmstrip-bar">
                          <div className="nb-filmstrip-scroll">
                            {powerpointDeck.slides.map((sl, idx) => (
                              <button
                                key={`strip_${sl.slideNumber}_${idx}`}
                                type="button"
                                className={`nb-filmstrip-item ${idx === safeIdx ? 'active' : ''}`}
                                onClick={() => {
                                  setIsSlideshowPlaying(false);
                                  setActiveSlideIdx(idx);
                                }}
                                title={sl.title}
                              >
                                <div className="nb-filmstrip-thumb">
                                  {sl.visualCardDataUrl ? (
                                    <img src={sl.visualCardDataUrl} alt={sl.title} />
                                  ) : (
                                    <span>{sl.title}</span>
                                  )}
                                  <span className="nb-filmstrip-num">{idx + 1}</span>
                                </div>
                                <div className="nb-filmstrip-label">{sl.title}</div>
                              </button>
                            ))}
                          </div>
                          <div className="nb-filmstrip-manage">
                            <button
                              type="button"
                              className="btn-copy"
                              disabled={safeIdx === 0}
                              title="جابه‌جایی این اسلاید به قبل"
                              onClick={() => handleMoveSlideInDeck(safeIdx, -1)}
                            >
                              ⬅️ جابه‌جایی
                            </button>
                            <button
                              type="button"
                              className="btn-copy"
                              disabled={safeIdx === totalSlides - 1}
                              title="جابه‌جایی این اسلاید به بعد"
                              onClick={() => handleMoveSlideInDeck(safeIdx, 1)}
                            >
                              ➡️ جابه‌جایی
                            </button>
                            <button
                              type="button"
                              className="btn-single-run"
                              style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                              onClick={handleAddSlideInDeck}
                            >
                              ➕ اسلاید جدید
                            </button>
                            <button
                              type="button"
                              className="btn-copy"
                              style={{ background: '#dc2626', color: '#fff' }}
                              disabled={totalSlides <= 1}
                              onClick={() => handleDeleteSlideInDeck(safeIdx)}
                            >
                              🗑️ حذف این اسلاید
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* ستون ویرایشگر زنده اسلاید فعال (مخفی در حالت تمام‌صفحه) */}
                      {!isFullscreenSlideshow && (
                        <div className="nb-slideshow-editor-col">
                          <div className="nb-editor-header">
                            ✏️ ویرایش زنده اسلاید {(safeIdx + 1).toLocaleString('fa-IR')}
                          </div>

                          <div className="nb-editor-row-2col">
                            <label className="nb-editor-field">
                              <span>📐 چیدمان اسلاید:</span>
                              <select
                                className="select-style"
                                value={curSlide.layout}
                                onChange={(e) => {
                                  const newLay = e.target.value;
                                  updateSlideLive(safeIdx, (s) => ({ ...s, layout: newLay }), true);
                                }}
                              >
                                {SLIDE_LAYOUT_CHOICES.map((lay) => (
                                  <option key={lay} value={lay}>
                                    {lay}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="nb-editor-field">
                              <span>🎨 تم کل ارائه:</span>
                              <select
                                className="select-style"
                                value={powerpointDeck.themeName}
                                onChange={(e) =>
                                  void handleChangeDeckThemeLive(e.target.value as DeckThemeName)
                                }
                              >
                                <option value="navy_gold">سرمه‌ای طلایی (Navy Gold)</option>
                                <option value="editorial_dark">تاریک تحریریه (Editorial Dark)</option>
                                <option value="clean_sky">روشن آسمان (Clean Sky)</option>
                                <option value="crimson_news">سرخ خبری (Crimson News)</option>
                              </select>
                            </label>
                          </div>

                          <label className="nb-editor-field">
                            <span>📝 تیتر اسلاید:</span>
                            <input
                              type="text"
                              className="nb-outline-input"
                              value={curSlide.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateSlideLive(safeIdx, (s) => ({ ...s, title: val }), false);
                              }}
                            />
                          </label>

                          <div className="nb-editor-field">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span>📌 نکات اسلاید:</span>
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ fontSize: '0.68rem', padding: '2px 7px' }}
                                onClick={() =>
                                  updateSlideLive(
                                    safeIdx,
                                    (s) => ({ ...s, bullets: [...s.bullets, 'نکته جدید'] }),
                                    true
                                  )
                                }
                              >
                                ➕ افزودن نکته
                              </button>
                            </div>
                            <div className="nb-editor-bullets-list">
                              {curSlide.bullets.map((bul, bIdx) => (
                                <div key={`eb_${safeIdx}_${bIdx}`} className="nb-editor-bullet-row">
                                  <input
                                    type="text"
                                    className="nb-outline-input"
                                    value={bul}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      updateSlideLive(
                                        safeIdx,
                                        (s) => ({
                                          ...s,
                                          bullets: s.bullets.map((old, i) => (i === bIdx ? val : old)),
                                        }),
                                        false
                                      );
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="btn-copy"
                                    style={{ background: '#dc2626', color: '#fff', padding: '3px 7px' }}
                                    disabled={curSlide.bullets.length <= 1}
                                    onClick={() =>
                                      updateSlideLive(
                                        safeIdx,
                                        (s) => ({
                                          ...s,
                                          bullets: s.bullets.filter((_, i) => i !== bIdx),
                                        }),
                                        true
                                      )
                                    }
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* تنظیمات تایپوگرافی: نوع خط، اندازه، پررنگی، رنگ و ترازبندی */}
                          {(() => {
                            const activeTypo: SlideTextStyle = {
                              ...(powerpointDeck.defaultTextStyle || {}),
                              ...(curSlide.textStyle || {}),
                            };
                            const curFont = activeTypo.fontFamily || 'Vazirmatn';
                            const curTitleScale = Number(activeTypo.titleScale || 1);
                            const curBodyScale = Number(activeTypo.bodyScale || 1);
                            const curAlign: SlideTextAlign = activeTypo.textAlign || 'auto';
                            const isTitleBold = activeTypo.titleBold !== false;
                            const isBodyBold = Boolean(activeTypo.bodyBold);
                            const titleColorVal =
                              activeTypo.titleColor || `#${themePalette.titleColor}`;
                            const bodyColorVal =
                              activeTypo.bodyColor || `#${themePalette.bodyColor}`;

                            return (
                              <div className="nb-editor-typo-box">
                                <div className="nb-typo-header-row">
                                  <span>🔤 فونت، اندازه، رنگ و تراز متن:</span>
                                  <button
                                    type="button"
                                    className="btn-copy"
                                    style={{ fontSize: '0.67rem', padding: '2px 7px' }}
                                    onClick={() => handleResetSlideTypography(safeIdx)}
                                  >
                                    ↺ پیش‌فرض تم
                                  </button>
                                </div>

                                <div className="nb-editor-row-2col">
                                  <label className="nb-editor-field">
                                    <span>نوع خط (Font):</span>
                                    <select
                                      className="select-style"
                                      value={curFont}
                                      onChange={(e) =>
                                        updateSlideTypography(
                                          safeIdx,
                                          { fontFamily: e.target.value },
                                          true
                                        )
                                      }
                                    >
                                      {SLIDE_FONT_CHOICES.map((f) => (
                                        <option key={f.value} value={f.value}>
                                          {f.label}
                                        </option>
                                      ))}
                                    </select>
                                  </label>

                                  <div className="nb-editor-field">
                                    <span>تراز متن:</span>
                                    <div className="nb-align-btn-group">
                                      {(
                                        [
                                          { id: 'auto', label: 'خودکار' },
                                          { id: 'right', label: 'راست' },
                                          { id: 'center', label: 'وسط' },
                                          { id: 'left', label: 'چپ' },
                                        ] as Array<{ id: SlideTextAlign; label: string }>
                                      ).map((al) => (
                                        <button
                                          key={al.id}
                                          type="button"
                                          className={`nb-align-btn ${curAlign === al.id ? 'active' : ''}`}
                                          onClick={() =>
                                            updateSlideTypography(
                                              safeIdx,
                                              { textAlign: al.id },
                                              true
                                            )
                                          }
                                        >
                                          {al.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                {/* کنترل اندازه، ضخامت و رنگ تیتر */}
                                <div className="nb-typo-slider-row">
                                  <span className="nb-typo-row-label">
                                    اندازه تیتر ({Math.round(curTitleScale * 100).toLocaleString('fa-IR')}٪):
                                  </span>
                                  <input
                                    type="range"
                                    min={0.6}
                                    max={2.2}
                                    step={0.05}
                                    value={curTitleScale}
                                    onChange={(e) =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { titleScale: Number(e.target.value) },
                                        false
                                      )
                                    }
                                  />
                                  <button
                                    type="button"
                                    className={`nb-bold-toggle ${isTitleBold ? 'active' : ''}`}
                                    title="ضخامت تیتر (Bold)"
                                    onClick={() =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { titleBold: !isTitleBold },
                                        true
                                      )
                                    }
                                  >
                                    B
                                  </button>
                                  <input
                                    type="color"
                                    className="nb-color-swatch"
                                    title="رنگ تیتر"
                                    value={titleColorVal}
                                    onChange={(e) =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { titleColor: e.target.value },
                                        false
                                      )
                                    }
                                  />
                                </div>

                                {/* کنترل اندازه، ضخامت و رنگ متن نکات */}
                                <div className="nb-typo-slider-row">
                                  <span className="nb-typo-row-label">
                                    اندازه متن ({Math.round(curBodyScale * 100).toLocaleString('fa-IR')}٪):
                                  </span>
                                  <input
                                    type="range"
                                    min={0.6}
                                    max={2.2}
                                    step={0.05}
                                    value={curBodyScale}
                                    onChange={(e) =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { bodyScale: Number(e.target.value) },
                                        false
                                      )
                                    }
                                  />
                                  <button
                                    type="button"
                                    className={`nb-bold-toggle ${isBodyBold ? 'active' : ''}`}
                                    title="ضخامت متن نکات (Bold)"
                                    onClick={() =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { bodyBold: !isBodyBold },
                                        true
                                      )
                                    }
                                  >
                                    B
                                  </button>
                                  <input
                                    type="color"
                                    className="nb-color-swatch"
                                    title="رنگ متن نکات"
                                    value={bodyColorVal}
                                    onChange={(e) =>
                                      updateSlideTypography(
                                        safeIdx,
                                        { bodyColor: e.target.value },
                                        false
                                      )
                                    }
                                  />
                                </div>

                                <button
                                  type="button"
                                  className="btn-single-run"
                                  disabled={isGeneratingGraphics}
                                  style={{
                                    borderColor: '#38bdf8',
                                    color: '#7dd3fc',
                                    fontSize: '0.72rem',
                                    width: '100%',
                                  }}
                                  onClick={() => void handleApplyTypographyToAllSlides(activeTypo)}
                                >
                                  📋 اعمال همین فونت و استایل روی تمام {totalSlides.toLocaleString('fa-IR')} اسلاید
                                </button>
                              </div>
                            );
                          })()}

                          <label className="nb-editor-field">
                            <span>🎙️ یادداشت گوینده (Speaker Notes):</span>
                            <textarea
                              rows={2}
                              className="nb-outline-textarea"
                              value={curSlide.speakerNotes}
                              placeholder="متن خوانش یا یادداشت سخنران برای این اسلاید..."
                              onChange={(e) => {
                                const val = e.target.value;
                                setPowerpointDeck((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        slides: prev.slides.map((s, idx) =>
                                          idx === safeIdx ? { ...s, speakerNotes: val } : s
                                        ),
                                      }
                                    : prev
                                );
                              }}
                            />
                          </label>

                          {/* انتخاب‌گر هوشمند عکس و جستجوی اختصاصی همین اسلاید */}
                          <div className="nb-editor-photo-box">
                            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38bdf8' }}>
                              🖼️ تصویر اسلاید و گزینه‌های جایگزین وب:
                            </div>
                            <div className="nb-photo-search-bar">
                              <input
                                type="text"
                                className="nb-outline-input"
                                value={slideCustomSearchQuery}
                                placeholder="عبارت جستجوی دقیق‌تر (فارسی یا انگلیسی)..."
                                onChange={(e) => setSlideCustomSearchQuery(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSearchSingleSlideWebImages(safeIdx, slideCustomSearchQuery);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="btn-single-run"
                                disabled={isSearchingSingleSlideImg}
                                style={{ borderColor: '#10b981', color: '#6ee7b7', whiteSpace: 'nowrap' }}
                                onClick={() =>
                                  void handleSearchSingleSlideWebImages(safeIdx, slideCustomSearchQuery)
                                }
                              >
                                {isSearchingSingleSlideImg ? '⏳...' : '🔍 جستجوی عکس'}
                              </button>
                            </div>

                            {candidates.length > 0 && (
                              <div className="nb-photo-picker-grid">
                                {candidates.map((cand, cIdx) => {
                                  const isPicked = activePhotoUrl === cand.dataUrl;
                                  return (
                                    <button
                                      key={`cand_${curSlide.slideNumber}_${cIdx}`}
                                      type="button"
                                      className={`nb-photo-pick-btn ${isPicked ? 'active' : ''}`}
                                      title={cand.sourceTitle}
                                      onClick={() =>
                                        handleSelectCandidatePhoto(curSlide.slideNumber, cand)
                                      }
                                    >
                                      <img src={cand.dataUrl} alt={cand.sourceTitle} />
                                      {isPicked && <span className="nb-photo-pick-check">✓</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <div className="pptx-slide-actions" style={{ marginTop: 4 }}>
                              {onAttachSlideImage && (
                                <label
                                  className="btn-copy"
                                  style={{
                                    cursor: 'pointer',
                                    fontSize: '0.71rem',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                  }}
                                >
                                  📎 آپلود عکس دلخواه
                                  <input
                                    type="file"
                                    accept="image/*"
                                    style={{ display: 'none' }}
                                    onChange={(e) => handleSlideImageUpload(curSlide.slideNumber, e)}
                                  />
                                </label>
                              )}
                              {onSendSlideToImageTools && (
                                <button
                                  type="button"
                                  className="btn-single-run"
                                  style={{ borderColor: '#facc15', color: '#fde047', fontSize: '0.71rem' }}
                                  onClick={() =>
                                    onSendSlideToImageTools({
                                      id: Date.now(),
                                      slideNumber: curSlide.slideNumber,
                                      title: curSlide.title,
                                      subtitle: curSlide.bullets.slice(0, 2).join(' • '),
                                      visualIdeaFa: curSlide.visualIdeaFa,
                                      imagePrompt: curSlide.imagePrompt,
                                      accentColor: `#${themePalette.accent}`,
                                      bgStartColor: `#${themePalette.bg}`,
                                      bgEndColor: `#${themePalette.bgEnd}`,
                                    })
                                  }
                                >
                                  🎨 ساخت در استودیوی تصویر
                                </button>
                              )}
                              {activePhotoUrl && (
                                <button
                                  type="button"
                                  className="btn-copy"
                                  style={{ background: '#dc2626', color: '#fff', fontSize: '0.71rem' }}
                                  onClick={() => handleClearPhotoOnSlide(curSlide.slideNumber)}
                                >
                                  🗑️ حذف عکس
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="pptx-slides-grid">
                  {powerpointDeck.slides.map((slide, sIdx) => {
                    const themePalette = DECK_THEMES[powerpointDeck.themeName] || DECK_THEMES.navy_gold;
                    const slideImg = attachedSlideImages[slide.slideNumber] || slide.imageDataUrl;
                    const gridCandidates = slide.imageCandidates || [];
                    return (
                      <div key={slide.slideNumber} className="pptx-slide-card">
                        <div className="pptx-slide-card-head">
                          <span className="pptx-slide-num-badge">اسلاید {slide.slideNumber}</span>
                          <span className="pptx-slide-layout-pill">{slide.layout}</span>
                        </div>
                        {slide.visualCardDataUrl && (
                          <div className="pptx-slide-thumb-wrap" style={{ borderColor: '#f59e0b' }}>
                            <img
                              src={slide.visualCardDataUrl}
                              alt={`کارت گرافیکی اسلاید ${slide.slideNumber}`}
                              className="pptx-slide-thumb-img"
                            />
                          </div>
                        )}
                        <div className="pptx-slide-title">{slide.title}</div>
                        <ul className="pptx-slide-bullets">
                          {slide.bullets.map((b, bIdx) => (
                            <li key={bIdx}>{b}</li>
                          ))}
                        </ul>
                        <div className="pptx-slide-visual-cue">
                          <div>
                            <b>🖼️ ایده تصویر:</b> {slide.visualIdeaFa}
                          </div>
                          {slide.speakerNotes && (
                            <div style={{ marginTop: 4, color: '#cbd5e1' }}>
                              <b>🎙️ متن گوینده:</b> {slide.speakerNotes}
                            </div>
                          )}
                        </div>

                        {slideImg && (
                          <div className="pptx-slide-thumb-wrap">
                            <img src={slideImg} alt={slide.title} className="pptx-slide-thumb-img" />
                            {slide.imageSourceTitle && (
                              <div style={{ fontSize: '0.66rem', color: '#94a3b8', padding: '2px 6px' }}>
                                📷 منبع تصویر: {slide.imageSourceTitle}
                              </div>
                            )}
                            {gridCandidates.length > 1 && (
                              <div className="nb-photo-picker-grid" style={{ width: '100%' }}>
                                {gridCandidates.map((cand, cIdx) => (
                                  <button
                                    key={`gc_${slide.slideNumber}_${cIdx}`}
                                    type="button"
                                    className={`nb-photo-pick-btn ${slideImg === cand.dataUrl ? 'active' : ''}`}
                                    title={cand.sourceTitle}
                                    onClick={() => handleSelectCandidatePhoto(slide.slideNumber, cand)}
                                  >
                                    <img src={cand.dataUrl} alt={cand.sourceTitle} />
                                    {slideImg === cand.dataUrl && (
                                      <span className="nb-photo-pick-check">✓</span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}
                            {onClearSlideImage && (
                              <button
                                type="button"
                                className="btn-copy"
                                style={{ background: '#dc2626', color: '#fff', fontSize: '0.66rem', padding: '2px 6px' }}
                                onClick={() => handleClearPhotoOnSlide(slide.slideNumber)}
                              >
                                🗑️ حذف عکس اسلاید
                              </button>
                            )}
                          </div>
                        )}

                        <div className="pptx-slide-actions">
                          <button
                            type="button"
                            className="btn-single-run"
                            style={{ borderColor: '#38bdf8', color: '#7dd3fc', fontSize: '0.71rem' }}
                            onClick={() => {
                              setActiveSlideIdx(sIdx);
                              setDeckViewMode('slideshow');
                            }}
                          >
                            ✏️ ویرایش در پخش زنده
                          </button>
                          {onSendSlideToImageTools && (
                            <button
                              type="button"
                              className="btn-single-run"
                              style={{ borderColor: '#facc15', color: '#fde047', fontSize: '0.71rem' }}
                              onClick={() =>
                                onSendSlideToImageTools({
                                  id: Date.now(),
                                  slideNumber: slide.slideNumber,
                                  title: slide.title,
                                  subtitle: slide.bullets.slice(0, 2).join(' • '),
                                  visualIdeaFa: slide.visualIdeaFa,
                                  imagePrompt: slide.imagePrompt,
                                  accentColor: `#${themePalette.accent}`,
                                  bgStartColor: `#${themePalette.bg}`,
                                  bgEndColor: `#${themePalette.bgEnd}`,
                                })
                              }
                            >
                              🎨 طراحی عکس
                            </button>
                          )}
                          {onAttachSlideImage && (
                            <label
                              className="btn-copy"
                              style={{
                                cursor: 'pointer',
                                fontSize: '0.71rem',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              📎 آپلود عکس
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                onChange={(e) => handleSlideImageUpload(slide.slideNumber, e)}
                              />
                            </label>
                          )}
                          {slide.imagePrompt && (
                            <button
                              type="button"
                              className="btn-copy"
                              style={{ fontSize: '0.71rem' }}
                              onClick={() => {
                                navigator.clipboard.writeText(slide.imagePrompt).then(() => {
                                  setCopiedSlidePromptNum(slide.slideNumber);
                                  setTimeout(() => setCopiedSlidePromptNum(null), 1500);
                                });
                              }}
                            >
                              {copiedSlidePromptNum === slide.slideNumber ? '✅ پرامپت کپی شد' : '📋 پرامپت عکس'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 10 }}>
            <div className="card-header-flex" style={{ marginBottom: 6 }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#38bdf8' }}>
                ✨ خروجی تولیدشده (قابل ویرایش):
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ borderColor: '#a855f7', color: '#d8b4fe' }}
                  onClick={() => {
                    if (!suiteOutput.trim() || suiteOutput.startsWith('⏳') || suiteOutput.startsWith('❌')) {
                      onNotify('ابتدا یکی از فرمت‌های محتوا را تولید کنید.');
                      return;
                    }
                    onSendToTts(suiteOutput.trim());
                    onNotify('متن خروجی به استودیوی تبدیل متن به گفتار فارسی ارسال شد.');
                  }}
                >
                  🎙️ ارسال به استودیوی گویندگی
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => {
                    if (!suiteOutput.trim()) return;
                    navigator.clipboard.writeText(suiteOutput).then(() => {
                      setCopiedSuite(true);
                      setTimeout(() => setCopiedSuite(false), 1500);
                    });
                  }}
                >
                  {copiedSuite ? '✅ کپی شد' : '📋 کپی خروجی'}
                </button>
                <button
                  type="button"
                  className="btn-copy"
                  style={{ background: '#dc2626', color: '#fff' }}
                  onClick={() => {
                    setSuiteOutput('');
                    setPowerpointDeck(null);
                    setSlideOutlineDraft(null);
                  }}
                >
                  🔄 ریست خروجی
                </button>
              </div>
            </div>
            <textarea
              style={{ height: 185, fontSize: '0.86rem', lineHeight: 1.7 }}
              placeholder="روی هر یک از ابزارهای بالا (سناریوی ویدیو، تحلیل تک‌نفره یوتیوب، متن گوینده خبر، رشته‌توییت، کاروسل، تلگرام، خبرنامه، خط زمانی، سوالات مصاحبه، درستی‌سنجی یا استودیوی ساخت اسلاید نوت‌بوک) کلیک کنید..."
              value={suiteOutput}
              onChange={(e) => setSuiteOutput(e.target.value)}
            />
          </div>
        </div>
      )}
    </div>
  );
};
