import React, { useEffect, useRef, useState } from 'react';
import { AiChatPanel } from './components/AiChatPanel';
import { GeminiContentLab } from './components/GeminiContentLab';
import { ImageStudio } from './components/ImageStudio';
import { KaraokeStudio } from './components/KaraokeStudio';
import { LeftSidebar } from './components/LeftSidebar';
import { PersianTtsStudio } from './components/PersianTtsStudio';
import {
  ACCOUNT_TAB_LABELS,
  AiProvider,
  DEFAULT_HANDLES,
  DEFAULT_PERSONAS,
  DashboardData,
  GeminiQuotaLimits,
  HistoryEntry,
  PROVIDER_MODELS,
  PersonaConfig,
  ProjectMemory,
  SECTION_META,
  STORAGE_KEYS,
  SectionKey,
  SlideGraphicDraft,
  ThemeName,
  TokenUsagePayload,
  UserStats,
} from './types/appTypes';
import {
  GeneratePart,
  buildPromptForMode,
  buildSrtFromSegments,
  buildSystemInstruction,
  calculateItemScores,
  callAiGenerate,
  callAiSubtitleChunk,
  callAiTranscribe,
  cleanJsonResponseText,
  decodeVideoFileToAudioBuffer,
  distributeTextAcrossSpeechSegments,
  extractMono16kWavChunksFromVideoFile,
  extractSilenceAwareWavChunksFromVideoFile,
  fetchUrlAsPersianText,
  formatSecondsAsMinSec,
  getCurrentDateContext,
  getMondayBasedDayIndex,
  resolveInputContent,
  sanitizeSubtitleText,
} from './utils/apiClient';

function createInitialStats(): UserStats {
  const now = new Date();
  const today = now.toLocaleDateString('fa-IR');
  const minKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
  return {
    totalPromptsWeek: 0,
    todayPrompts: 0,
    todayApiRequests: 0,
    todayEstimatedTokens: 0,
    todayPromptTokens: 0,
    todayCompletionTokens: 0,
    hourTokens: 0,
    hourRequests: 0,
    minTokens: 0,
    minRequests: 0,
    lastMinuteKey: minKey,
    lastRequestTokens: null,
    geminiLimits: {
      tpmLimit: 250000,
      hourTokensLimit: 1000000,
      tpdLimit: 5000000,
      rpmLimit: 30,
      hourRequestsLimit: 250,
      rpdLimit: 1500,
    },
    lastDate: today,
    lastHour: now.getHours(),
    weeklyData: [0, 0, 0, 0, 0, 0, 0],
    groqUsage: {
      minTokens: 0,
      dayTokens: 0,
      minRequests: 0,
      dayRequests: 0,
      lastDate: today,
      lastMinuteKey: minKey,
    },
  };
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  // Theme & Layout
  const [theme, setTheme] = useState<ThemeName>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME) as ThemeName | null;
    return saved || 'theme-dark';
  });
  const [sidebarHidden, setSidebarHidden] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.SIDEBAR_HIDDEN) === '1'
  );
  const [language, setLanguage] = useState<string>('Persian (فارسی)');

  // Provider & Model
  const [activeProvider, setActiveProvider] = useState<AiProvider>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_PROVIDER);
    return saved === 'groq' ? 'groq' : 'gemini';
  });
  const [modelByProvider, setModelByProvider] = useState<Record<AiProvider, string>>(() => {
    const saved = loadJsonStorage<Partial<Record<AiProvider, string>>>(
      STORAGE_KEYS.ACTIVE_MODEL_BY_PROVIDER,
      {}
    );
    const validGemini = new Set(PROVIDER_MODELS.gemini.map((m) => m.value));
    const validGroq = new Set(PROVIDER_MODELS.groq.map((m) => m.value));
    return {
      gemini: saved.gemini && validGemini.has(saved.gemini) ? saved.gemini : 'gemini-3.5-flash-lite',
      groq: saved.groq && validGroq.has(saved.groq) ? saved.groq : 'openai/gpt-oss-120b',
    };
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusLevel, setStatusLevel] = useState<'ok' | 'warning' | 'error'>('ok');

  // Accounts & Personas & Memory
  const [currentAccount, setCurrentAccount] = useState<number>(1);
  const [accountHandles, setAccountHandles] = useState<Record<number, string>>(() =>
    loadJsonStorage(STORAGE_KEYS.HANDLES, DEFAULT_HANDLES)
  );
  const [personas, setPersonas] = useState<Record<number, PersonaConfig>>(() =>
    loadJsonStorage(STORAGE_KEYS.PERSONAS, DEFAULT_PERSONAS)
  );
  const [projectMemory, setProjectMemory] = useState<ProjectMemory>(() =>
    loadJsonStorage(STORAGE_KEYS.MEMORY, {
      preferredWords: '',
      forbiddenWords: '',
      preferredHashtags: '',
      keyPeople: '',
      permanentInstructions: '',
    })
  );
  const [customPrompt, setCustomPrompt] = useState<string>('');

  // Inputs
  const [newsInput, setNewsInput] = useState<string>('');
  const [newsImageBase64, setNewsImageBase64] = useState<string | null>(null);
  const [newsImageMime, setNewsImageMime] = useState<string>('image/jpeg');
  const [newsImagePreviewUrl, setNewsImagePreviewUrl] = useState<string>('');
  const [newsImageStatus, setNewsImageStatus] = useState<string>('تصویری انتخاب نشده است');
  const [isExtractingImageText, setIsExtractingImageText] = useState<boolean>(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState<boolean>(false);
  const [isFetchingUrlPersian, setIsFetchingUrlPersian] = useState<boolean>(false);

  const [newsVideoFile, setNewsVideoFile] = useState<File | null>(null);
  const [newsVideoFrames, setNewsVideoFrames] = useState<string[]>([]);
  const [newsVideoMeta, setNewsVideoMeta] = useState<{
    name: string;
    durationSec: number;
    width: number;
    height: number;
  } | null>(null);
  const [newsVideoPreviewUrl, setNewsVideoPreviewUrl] = useState<string>('');
  const [newsVideoStatus, setNewsVideoStatus] = useState<string>('ویدیویی انتخاب نشده است');
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const lastTranscribedFpRef = useRef<string>('');
  const lastTranscriptTextRef = useRef<string>('');

  // Independent Karaoke & Clip Editing Studio Video State
  const [karaokeVideoFile, setKaraokeVideoFile] = useState<File | null>(null);
  const [karaokeVideoMeta, setKaraokeVideoMeta] = useState<{
    name: string;
    durationSec: number;
    width: number;
    height: number;
  } | null>(null);
  const [karaokeVideoPreviewUrl, setKaraokeVideoPreviewUrl] = useState<string>('');
  const [karaokeVideoStatus, setKaraokeVideoStatus] = useState<string>('ویدیو یا صوتی برای تدوین انتخاب نشده است');
  const [karaokeSrtText, setKaraokeSrtText] = useState<string>('');
  const [isTranscribingKaraoke, setIsTranscribingKaraoke] = useState<boolean>(false);
  const [isGeneratingKaraokeSrt, setIsGeneratingKaraokeSrt] = useState<boolean>(false);
  const [karaokeResetSignal, setKaraokeResetSignal] = useState<number>(0);
  const lastKaraokeTranscribedFpRef = useRef<string>('');
  const lastKaraokeTranscriptTextRef = useRef<string>('');

  const newsImageInputRef = useRef<HTMLInputElement | null>(null);
  const newsVideoInputRef = useRef<HTMLInputElement | null>(null);
  const karaokeVideoInputRef = useRef<HTMLInputElement | null>(null);
  const karaokeAudioInputRef = useRef<HTMLInputElement | null>(null);
  const karaokeVideoPreviewRef = useRef<HTMLVideoElement | null>(null);

  // Outputs
  const [isGeneratingAll, setIsGeneratingAll] = useState<boolean>(false);
  const [posts, setPosts] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<string[]>([]);
  const [comments, setComments] = useState<string[]>([]);
  const [overlays, setOverlays] = useState<string[]>([]);
  const [hashtags, setHashtags] = useState<string>('منتظر اجرا...');
  const [emojis, setEmojis] = useState<string>('منتظر اجرا...');
  const [aiSuggestions, setAiSuggestions] = useState<string>('منتظر اجرا...');
  const [schedule, setSchedule] = useState<string>('منتظر اجرا...');
  const [sectionStatus, setSectionStatus] = useState<Partial<Record<SectionKey, string>>>({});

  // Visual Director Pro
  const [promptStrategy, setPromptStrategy] = useState<string>('News / Breaking News');
  const [promptStyle, setPromptStyle] = useState<string>('photorealistic');
  const [promptAspectRatio, setPromptAspectRatio] = useState<string>('16:9');
  const [masterPrompt, setMasterPrompt] = useState<string>('');
  const [originalMasterBeforeBgOnly, setOriginalMasterBeforeBgOnly] = useState<string | null>(null);
  const [bgOnlyChecked, setBgOnlyChecked] = useState<boolean>(false);
  const [imagePromptReport, setImagePromptReport] = useState<string>('');
  const [variants, setVariants] = useState<{ A: string; B: string; C: string; D: string }>({
    A: 'Prompt A (Breaking News): منتظر اجرا...',
    B: 'Prompt B (Human Story): منتظر اجرا...',
    C: 'Prompt C (Editorial Magazine): منتظر اجرا...',
    D: 'Prompt D (Viral X): منتظر اجرا...',
  });

  // Image studio overlay text sync & TTS incoming text sync
  const [overlayText, setOverlayText] = useState<string>('');
  const [studioResetSignal, setStudioResetSignal] = useState<number>(0);
  const [ttsIncomingText, setTtsIncomingText] = useState<{ id: number; text: string } | null>(null);
  const [slideGraphicDraft, setSlideGraphicDraft] = useState<SlideGraphicDraft | null>(null);
  const [attachedSlideImages, setAttachedSlideImages] = useState<Record<number, string>>({});

  // Translations map
  const [translations, setTranslations] = useState<Record<string, { visible: boolean; text: string }>>({});

  // History & Stats
  const [history, setHistory] = useState<HistoryEntry[]>(() =>
    loadJsonStorage(STORAGE_KEYS.HISTORY, [])
  );
  const [userStats, setUserStats] = useState<UserStats>(() => {
    const saved = loadJsonStorage<UserStats | null>(STORAGE_KEYS.STATS, null);
    return saved || createInitialStats();
  });

  // Collapsible Content Panels (all collapsed by default for a tidy, compact dashboard)
  type PanelId =
    | 'x_text'
    | 'visual_director'
    | 'image_studio'
    | 'karaoke_studio'
    | 'persian_tts'
    | 'gemini_lab'
    | 'ai_chat';
  const [openPanels, setOpenPanels] = useState<Record<PanelId, boolean>>({
    x_text: false,
    visual_director: false,
    image_studio: false,
    karaoke_studio: false,
    persian_tts: false,
    gemini_lab: false,
    ai_chat: false,
  });
  const [aiChatMsgCount, setAiChatMsgCount] = useState<number>(0);

  const allPanelsOpen = Object.values(openPanels).every(Boolean);

  const openPanel = (id: PanelId) => {
    setOpenPanels((prev) => ({ ...prev, [id]: true }));
    if (id === 'image_studio') {
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  };

  const togglePanel = (id: PanelId) => {
    setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] }));
    if (id === 'image_studio') {
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  };

  const expandAllPanels = () => {
    setOpenPanels({
      x_text: true,
      visual_director: true,
      image_studio: true,
      karaoke_studio: true,
      persian_tts: true,
      gemini_lab: true,
      ai_chat: true,
    });
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  };

  const collapseAllPanels = () => {
    setOpenPanels({
      x_text: false,
      visual_director: false,
      image_studio: false,
      karaoke_studio: false,
      persian_tts: false,
      gemini_lab: false,
      ai_chat: false,
    });
  };

  // Copied feedback & In-app Toast + Confirm Modal (no window.alert / window.confirm)
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{ message: string; onYes: () => void } | null>(null);

  const notify = (msg: string) => {
    setToastMsg(msg);
  };

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const askConfirm = (message: string, onYes: () => void) => {
    setConfirmState({ message, onYes });
  };

  useEffect(() => {
    document.body.className = theme;
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const toggleSidebar = () => {
    setSidebarHidden((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.SIDEBAR_HIDDEN, next ? '1' : '0');
      return next;
    });
  };

  const activeModel = modelByProvider[activeProvider];
  const activeModelLabel =
    PROVIDER_MODELS[activeProvider].find((m) => m.value === activeModel)?.label || activeModel;

  const recordUsage = (
    promptCount: number,
    usageOrTokens: number | TokenUsagePayload,
    providerOverride?: AiProvider
  ) => {
    const now = new Date();
    const today = now.toLocaleDateString('fa-IR');
    const currentHour = now.getHours();
    const minKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    const timeStr = now.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const payload: TokenUsagePayload =
      typeof usageOrTokens === 'number'
        ? {
            totalTokens: Math.max(0, usageOrTokens),
            promptTokens: Math.round(usageOrTokens * 0.4),
            completionTokens: Math.round(usageOrTokens * 0.6),
            isExact: false,
          }
        : usageOrTokens;

    const totalTok = Math.max(0, Number(payload.totalTokens) || 0);
    const inTok = Math.max(0, Number(payload.promptTokens ?? Math.round(totalTok * 0.4)) || 0);
    const outTok = Math.max(0, Number(payload.completionTokens ?? Math.max(0, totalTok - inTok)) || 0);
    const usedProv = providerOverride || payload.provider || activeProvider;
    const usedModel = payload.modelUsed || (usedProv === 'groq' ? modelByProvider.groq : modelByProvider.gemini);

    setUserStats((prev) => {
      const next: UserStats = {
        ...prev,
        weeklyData: [...prev.weeklyData],
        groqUsage: { ...prev.groqUsage },
      };
      if (next.lastDate !== today) {
        next.todayPrompts = 0;
        next.todayApiRequests = 0;
        next.todayEstimatedTokens = 0;
        next.todayPromptTokens = 0;
        next.todayCompletionTokens = 0;
        next.hourTokens = 0;
        next.hourRequests = 0;
        next.minTokens = 0;
        next.minRequests = 0;
        next.lastDate = today;
      }
      if (next.lastHour !== currentHour) {
        next.hourTokens = 0;
        next.hourRequests = 0;
        next.lastHour = currentHour;
      }
      if (next.lastMinuteKey !== minKey) {
        next.minTokens = 0;
        next.minRequests = 0;
        next.lastMinuteKey = minKey;
      }

      next.todayPrompts += promptCount;
      next.todayApiRequests += 1;
      next.todayEstimatedTokens += totalTok;
      next.todayPromptTokens = (next.todayPromptTokens || 0) + inTok;
      next.todayCompletionTokens = (next.todayCompletionTokens || 0) + outTok;
      next.hourTokens += totalTok;
      next.hourRequests += 1;
      next.minTokens = (next.minTokens || 0) + totalTok;
      next.minRequests = (next.minRequests || 0) + 1;
      next.lastRequestTokens = {
        prompt: inTok,
        completion: outTok,
        total: totalTok,
        isExact: Boolean(payload.isExact),
        model: usedModel,
        provider: usedProv,
        time: timeStr,
      };
      next.weeklyData[getMondayBasedDayIndex(now)] += promptCount;

      if (usedProv === 'groq') {
        if (next.groqUsage.lastDate !== today) {
          next.groqUsage.dayTokens = 0;
          next.groqUsage.dayRequests = 0;
          next.groqUsage.minTokens = 0;
          next.groqUsage.minRequests = 0;
          next.groqUsage.lastDate = today;
        }
        if (next.groqUsage.lastMinuteKey !== minKey) {
          next.groqUsage.minTokens = 0;
          next.groqUsage.minRequests = 0;
          next.groqUsage.lastMinuteKey = minKey;
        }
        next.groqUsage.minTokens += totalTok;
        next.groqUsage.dayTokens += totalTok;
        next.groqUsage.minRequests += 1;
        next.groqUsage.dayRequests += 1;
      }

      localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(next));
      return next;
    });
  };

  const copyText = (text: string, idKey: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(idKey);
      setTimeout(() => {
        setCopiedId((cur) => (cur === idKey ? null : cur));
      }, 1500);
    });
  };

  const updateMemoryField = (field: keyof ProjectMemory, val: string) => {
    setProjectMemory((prev) => {
      const next = { ...prev, [field]: val };
      localStorage.setItem(STORAGE_KEYS.MEMORY, JSON.stringify(next));
      return next;
    });
  };

  const updateHandle = (accNum: number, val: string) => {
    setAccountHandles((prev) => {
      const next = { ...prev, [accNum]: val };
      localStorage.setItem(STORAGE_KEYS.HANDLES, JSON.stringify(next));
      return next;
    });
  };

  // News Image Upload
  const handleNewsImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = (ev.target?.result as string) || '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setNewsImageBase64(dataUrl.slice(commaIdx + 1));
        setNewsImageMime(file.type || 'image/jpeg');
        setNewsImagePreviewUrl(dataUrl);
        setNewsImageStatus(`✅ ${file.name}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const clearNewsImage = () => {
    setNewsImageBase64(null);
    setNewsImagePreviewUrl('');
    setNewsImageStatus('تصویری انتخاب نشده است');
    setIsExtractingImageText(false);
    setIsAnalyzingImage(false);
    if (newsImageInputRef.current) newsImageInputRef.current.value = '';
  };

  const extractNewsImageTextToInput = async () => {
    if (!newsImageBase64) {
      notify('لطفاً ابتدا یک تصویر خبر آپلود کنید.');
      return;
    }
    setIsExtractingImageText(true);
    setNewsImageStatus('⏳ در حال خواندن و تبدیل نوشته‌های روی تصویر به فارسی...');
    try {
      const prompt = `Read ALL visible text inside this image accurately (headlines, captions, banners, social posts, documents, signs, screenshots).
Rules:
1. If any text is already in Persian (فارسی), transcribe it faithfully in Persian without omitting anything.
2. If any text is in another language (English, Arabic, French, German, etc.), translate it accurately and naturally into fluent Persian (فارسی).
3. Preserve clear line breaks and headings.
4. Return ONLY the extracted Persian text without any intro, quotes, or commentary.`;

      const modelToUse = activeProvider === 'gemini' ? activeModel : 'gemini-4-hydrogen';
      const res = await callAiGenerate({
        provider: 'gemini',
        model: modelToUse,
        parts: [
          { text: prompt },
          { inlineData: { mimeType: newsImageMime, data: newsImageBase64 } },
        ],
      });

      const extracted = (res.text || '').trim();
      if (!extracted) {
        throw new Error('متنی در تصویر شناسایی نشد.');
      }

      recordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 500,
        'gemini'
      );
      const marker = '🖼️ متن استخراج‌شده از تصویر:';
      setNewsInput((prev) => {
        const existing = prev.trim();
        if (!existing) return extracted;
        if (existing.includes(marker)) {
          const prefix = existing.split(marker)[0].trim();
          return prefix ? `${prefix}\n\n${marker}\n${extracted}` : extracted;
        }
        return `${existing}\n\n${marker}\n${extracted}`;
      });
      setNewsImageStatus('✅ نوشته‌های روی تصویر به فارسی استخراج و در کادر ورودی خبر وارد شد.');
      notify('نوشته‌های روی تصویر به زبان فارسی در کادر ورودی خبر وارد شد.');
    } catch (err: any) {
      setNewsImageStatus(`❌ خطا در استخراج متن تصویر: ${err?.message || 'نامشخص'}`);
      notify(`خطا در استخراج متن تصویر: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsExtractingImageText(false);
    }
  };

  const analyzeNewsImageToInput = async () => {
    if (!newsImageBase64) {
      notify('لطفاً ابتدا یک تصویر خبر آپلود کنید.');
      return;
    }
    setIsAnalyzingImage(true);
    setNewsImageStatus('⏳ در حال استخراج خبر از تصویر به فارسی...');
    try {
      const prompt = `Read this news image and extract ONLY the actual news story, headline, and factual news content into clean, natural Persian (فارسی) suitable for a news input box.
Rules:
1. Do NOT write any visual analysis or description of photography, colors, lighting, camera angle, background, expressions, or appearance.
2. Focus strictly on extracting and translating (if non-Persian) the news report, core event, headlines, quotes, facts, and numbers from the image into cohesive Persian news text.
3. Return ONLY the clean Persian news text directly without any title, prefix like "تحلیل تصویر:", bullets, or commentary.`;

      const modelToUse = activeProvider === 'gemini' ? activeModel : 'gemini-4-hydrogen';
      const res = await callAiGenerate({
        provider: 'gemini',
        model: modelToUse,
        parts: [
          { text: prompt },
          { inlineData: { mimeType: newsImageMime, data: newsImageBase64 } },
        ],
      });

      const extractedNews = (res.text || '').trim();
      if (!extractedNews) {
        throw new Error('خبری از تصویر استخراج نشد.');
      }

      recordUsage(
        1,
        res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 550,
        'gemini'
      );
      const marker = '📰 خبر استخراج‌شده از تصویر:';
      setNewsInput((prev) => {
        const existing = prev.trim();
        if (!existing) return extractedNews;
        if (existing.includes(marker)) {
          const prefix = existing.split(marker)[0].trim();
          return prefix ? `${prefix}\n\n${marker}\n${extractedNews}` : extractedNews;
        }
        return `${existing}\n\n${marker}\n${extractedNews}`;
      });
      setNewsImageStatus('✅ خبر تصویر به فارسی استخراج و در کادر ورودی خبر قرار گرفت.');
      notify('خبر موجود در تصویر به زبان فارسی در باکس ورودی خبر وارد شد.');
    } catch (err: any) {
      setNewsImageStatus(`❌ خطا در استخراج خبر تصویر: ${err?.message || 'نامشخص'}`);
      notify(`خطا در استخراج خبر تصویر: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsAnalyzingImage(false);
    }
  };

  // News Video Upload
  const handleNewsVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNewsVideoFile(file);
    setNewsVideoStatus(`⏳ در حال پردازش و استخراج صحنه‌های کلیدی "${file.name}"...`);

    if (newsVideoPreviewUrl) URL.revokeObjectURL(newsVideoPreviewUrl);
    const objectUrl = URL.createObjectURL(file);
    setNewsVideoPreviewUrl(objectUrl);

    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.muted = true;
    tempVideo.playsInline = true;
    tempVideo.src = objectUrl;

    tempVideo.onloadedmetadata = async () => {
      const duration = Math.max(0.5, tempVideo.duration || 1);
      const samplePoints = [0.1, 0.35, 0.65, 0.9].map((r) =>
        Math.min(duration - 0.05, Math.max(0, duration * r))
      );
      const frames: string[] = [];
      const offCanvas = document.createElement('canvas');
      const targetW = Math.min(768, tempVideo.videoWidth || 640);
      const ratio = (tempVideo.videoHeight || 360) / Math.max(1, tempVideo.videoWidth || 640);
      offCanvas.width = targetW;
      offCanvas.height = Math.max(1, Math.round(targetW * ratio));
      const offCtx = offCanvas.getContext('2d');

      for (let i = 0; i < samplePoints.length; i++) {
        await new Promise<void>((resolve) => {
          tempVideo.currentTime = samplePoints[i];
          tempVideo.onseeked = () => {
            if (offCtx) {
              offCtx.drawImage(tempVideo, 0, 0, offCanvas.width, offCanvas.height);
              const dataUrl = offCanvas.toDataURL('image/jpeg', 0.8);
              const b64 = dataUrl.split(',')[1];
              if (b64) frames.push(b64);
            }
            resolve();
          };
          tempVideo.onerror = () => resolve();
        });
      }

      setNewsVideoFrames(frames);
      setNewsVideoMeta({
        name: file.name,
        durationSec: Math.round(duration),
        width: tempVideo.videoWidth,
        height: tempVideo.videoHeight,
      });
      setNewsVideoStatus(
        `✅ ویدیو "${file.name}" (${Math.round(duration)} ثانیه • ${frames.length} فریم کلیدی آماده تحلیل و پیاده‌سازی متن)`
      );
    };

    tempVideo.onerror = () => {
      setNewsVideoFrames([]);
      setNewsVideoMeta(null);
      setNewsVideoStatus('❌ خطا در بارگذاری فایل ویدیویی');
    };
  };

  const clearNewsVideo = () => {
    if (newsVideoPreviewUrl) URL.revokeObjectURL(newsVideoPreviewUrl);
    setNewsVideoFile(null);
    setNewsVideoFrames([]);
    setNewsVideoMeta(null);
    setNewsVideoPreviewUrl('');
    setNewsVideoStatus('ویدیویی انتخاب نشده است');
    lastTranscribedFpRef.current = '';
    lastTranscriptTextRef.current = '';
    if (newsVideoInputRef.current) newsVideoInputRef.current.value = '';
  };

  const isKaraokeAudioFile = (file: File | null) =>
    Boolean(file && (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac|opus|wma)$/i.test(file.name)));

  // Independent Karaoke Studio Video & Audio Handlers
  const loadVideoIntoKaraokeStudio = (file: File) => {
    const audioOnly = isKaraokeAudioFile(file);
    setKaraokeVideoFile(file);
    setKaraokeSrtText('');
    lastKaraokeTranscribedFpRef.current = '';
    lastKaraokeTranscriptTextRef.current = '';
    setKaraokeVideoStatus(
      audioOnly
        ? `⏳ در حال بارگذاری اطلاعات صوت "${file.name}"...`
        : `⏳ در حال بارگذاری اطلاعات ویدیو "${file.name}"...`
    );

    if (karaokeVideoPreviewUrl) URL.revokeObjectURL(karaokeVideoPreviewUrl);
    const objectUrl = URL.createObjectURL(file);
    setKaraokeVideoPreviewUrl(objectUrl);

    const tempMedia = document.createElement(audioOnly ? 'audio' : 'video') as HTMLMediaElement;
    tempMedia.preload = 'metadata';
    tempMedia.muted = true;
    tempMedia.src = objectUrl;

    tempMedia.onloadedmetadata = () => {
      const duration = Math.max(0.5, tempMedia.duration || 1);
      const vidW = audioOnly ? 1920 : ((tempMedia as HTMLVideoElement).videoWidth || 1920);
      const vidH = audioOnly ? 1080 : ((tempMedia as HTMLVideoElement).videoHeight || 1080);
      setKaraokeVideoMeta({
        name: file.name,
        durationSec: Math.round(duration),
        width: vidW,
        height: vidH,
      });
      setKaraokeVideoStatus(
        audioOnly
          ? `✅ فایل صوتی "${file.name}" (${Math.round(duration)} ثانیه) آماده تولید زیرنویس همخوان و خروجی شفاف کامتازیا`
          : `✅ ویدیو "${file.name}" (${Math.round(duration)} ثانیه) آماده تدوین، پیاده‌سازی متن و زیرنویس شبرنگ`
      );
    };

    tempMedia.onerror = async () => {
      try {
        const decoded = await decodeVideoFileToAudioBuffer(file);
        const duration = Math.max(0.5, decoded.duration || 1);
        setKaraokeVideoMeta({
          name: file.name,
          durationSec: Math.round(duration),
          width: 1920,
          height: 1080,
        });
        setKaraokeVideoStatus(
          `✅ فایل صوتی "${file.name}" (${Math.round(duration)} ثانیه) آماده تولید زیرنویس همخوان و خروجی`
        );
      } catch {
        setKaraokeVideoMeta(null);
        setKaraokeVideoStatus(audioOnly ? '❌ خطا در بارگذاری فایل صوتی' : '❌ خطا در بارگذاری فایل ویدیویی');
      }
    };
  };

  const handleKaraokeVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadVideoIntoKaraokeStudio(file);
  };

  const clearKaraokeVideo = () => {
    if (karaokeVideoPreviewUrl) URL.revokeObjectURL(karaokeVideoPreviewUrl);
    setKaraokeVideoFile(null);
    setKaraokeVideoMeta(null);
    setKaraokeVideoPreviewUrl('');
    setKaraokeVideoStatus('ویدیو یا صوتی برای تدوین انتخاب نشده است');
    setKaraokeSrtText('');
    lastKaraokeTranscribedFpRef.current = '';
    lastKaraokeTranscriptTextRef.current = '';
    if (karaokeVideoInputRef.current) karaokeVideoInputRef.current.value = '';
    if (karaokeAudioInputRef.current) karaokeAudioInputRef.current.value = '';
  };

  const resetKaraokePanel = () => {
    clearKaraokeVideo();
    setKaraokeResetSignal((s) => s + 1);
    notify('پنل استودیوی تدوین کلیپ و ویرایشگر زیرنویس ریست شد.');
  };

  const extractPureTranscriptFromInputBox = (rawVal: string = newsInput) => {
    const raw = rawVal.trim();
    if (!raw) return '';
    const marker = '📝 متن پیاده‌شده از ویدیو:';
    const markerIdx = raw.indexOf(marker);
    let extracted = markerIdx !== -1 ? raw.slice(markerIdx + marker.length).trim() : raw;
    extracted = extracted.replace(/\[بخش\s+\d+\s*•[^\]]+\]\s*/g, ' ').trim();
    return extracted;
  };

  const transcribeUploadedVideoToInput = async (silentMode = false): Promise<string> => {
    if (!newsVideoFile) {
      if (!silentMode) notify('لطفاً ابتدا یک فایل ویدیویی آپلود کنید.');
      return '';
    }
    setIsTranscribing(true);
    setNewsVideoStatus('🎙️ مرحله ۱: در حال استخراج و فشرده‌سازی صدای کلیپ به بخش‌های ۱ دقیقه‌ای...');

    try {
      const chunks = await extractMono16kWavChunksFromVideoFile(newsVideoFile);
      if (!chunks.length) throw new Error('مسیر صوتی قابل استخراج در این ویدیو یافت نشد.');

      const transcriptParts: string[] = [];
      const pureParts: string[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const rangeLabel = `${formatSecondsAsMinSec(chunk.startSec)} تا ${formatSecondsAsMinSec(chunk.endSec)}`;
        setNewsVideoStatus(`🎙️ مرحله ۱: در حال پیاده‌سازی دقیق متن بخش ${i + 1} از ${chunks.length} (${rangeLabel})...`);

        const prompt = `Listen strictly to the spoken audio in this clip and write ONLY the exact spoken words in Persian (فارسی) word-for-word.
STRICT VERBATIM RULES (NO EXCEPTIONS):
1. Rely 100% ONLY on the actual spoken audio. If the speaker speaks Persian, transcribe EVERY word verbatim EXACTLY as pronounced. NEVER rephrase, paraphrase, "correct", normalize, or substitute any spoken word, month, date, slogan, name, or historical event (for instance, NEVER replace one month/event name with another from background knowledge).
2. If the spoken audio is NOT Persian (e.g. English, French, Arabic, German, etc.), translate EVERY spoken phrase literally and faithfully into pure grammatical Persian word-for-word without altering names, dates, months, numbers, or adding/omitting anything. NEVER output raw English words or phonetic Pinglish transliteration.
3. Return ONLY the clean Persian transcript text without any intro, labels, or commentary.`;

        const res = await callAiTranscribe({
          wavBase64: chunk.wavBase64,
          mimeType: chunk.mimeType,
          prompt,
        });
        if (res.text.trim()) {
          recordUsage(
            1,
            res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 600,
            'gemini'
          );
          const cleanPart = res.text.trim();
          pureParts.push(cleanPart);
          transcriptParts.push(chunks.length > 1 ? `[بخش ${i + 1} • ${rangeLabel}]\n${cleanPart}` : cleanPart);
        }
      }

      const transcriptText = transcriptParts.join('\n\n').trim();
      const pureTranscript = pureParts.join(' ').trim();
      if (!transcriptText) throw new Error('پیاده‌سازی صدا ناموفق بود.');

      const marker = '📝 متن پیاده‌شده از ویدیو:';
      setNewsInput((prev) => {
        const existing = prev.trim();
        if (existing.includes(marker)) {
          const prefix = existing.split(marker)[0].trim();
          return prefix ? `${prefix}\n\n${marker}\n${transcriptText}` : transcriptText;
        }
        return existing ? `${existing}\n\n${marker}\n${transcriptText}` : transcriptText;
      });

      lastTranscribedFpRef.current = `${newsVideoFile.name}::${newsVideoFile.size}::${newsVideoFile.lastModified}`;
      lastTranscriptTextRef.current = pureTranscript;
      setNewsVideoStatus(
        `✅ متن کامل کلیپ "${newsVideoFile.name}" (${chunks.length} بخش) با املای دقیق پیاده‌سازی و در کادر ورودی قرار گرفت.`
      );
      return pureTranscript;
    } catch (err: any) {
      setNewsVideoStatus(`❌ خطا در پیاده‌سازی متن کلیپ: ${err?.message || 'نامشخص'}`);
      if (!silentMode) notify(`خطا در پیاده‌سازی متن کلیپ: ${err?.message || 'نامشخص'}`);
      throw err;
    } finally {
      setIsTranscribing(false);
    }
  };

  const transcribeKaraokeVideoToInput = async (silentMode = false): Promise<string> => {
    if (!karaokeVideoFile) {
      if (!silentMode) notify('لطفاً ابتدا در همین پنل یک فایل ویدیویی آپلود کنید.');
      return '';
    }
    setIsTranscribingKaraoke(true);
    setKaraokeVideoStatus('🎙️ در حال استخراج و فشرده‌سازی صدای کلیپ به بخش‌های ۱ دقیقه‌ای...');

    try {
      const chunks = await extractMono16kWavChunksFromVideoFile(karaokeVideoFile);
      if (!chunks.length) throw new Error('مسیر صوتی قابل استخراج در این ویدیو یافت نشد.');

      const transcriptParts: string[] = [];
      const pureParts: string[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const rangeLabel = `${formatSecondsAsMinSec(chunk.startSec)} تا ${formatSecondsAsMinSec(chunk.endSec)}`;
        setKaraokeVideoStatus(`🎙️ در حال پیاده‌سازی دقیق متن بخش ${i + 1} از ${chunks.length} (${rangeLabel})...`);

        const prompt = `Listen strictly to the spoken audio in this clip and write ONLY the exact spoken words in Persian (فارسی) word-for-word.
STRICT VERBATIM RULES (NO EXCEPTIONS):
1. Rely 100% ONLY on the actual spoken audio. If the speaker speaks Persian, transcribe EVERY word verbatim EXACTLY as pronounced. NEVER rephrase, paraphrase, "correct", normalize, or substitute any spoken word, month, date, slogan, name, or historical event (for instance, NEVER replace one month/event name with another from background knowledge).
2. If the spoken audio is NOT Persian (e.g. English, French, Arabic, German, etc.), translate EVERY spoken phrase literally and faithfully into pure grammatical Persian without altering names, dates, months, numbers, or adding/omitting anything. NEVER output raw English words or phonetic Pinglish transliteration.
3. Return ONLY the clean Persian transcript text without any intro, labels, or commentary.`;

        const res = await callAiTranscribe({
          wavBase64: chunk.wavBase64,
          mimeType: chunk.mimeType,
          prompt,
        });
        if (res.text.trim()) {
          recordUsage(
            1,
            res.usage ? { ...res.usage, provider: 'gemini', modelUsed: res.modelUsed } : 600,
            'gemini'
          );
          const cleanPart = res.text.trim();
          pureParts.push(cleanPart);
          transcriptParts.push(chunks.length > 1 ? `[بخش ${i + 1} • ${rangeLabel}]\n${cleanPart}` : cleanPart);
        }
      }

      const transcriptText = transcriptParts.join('\n\n').trim();
      const pureTranscript = pureParts.join(' ').trim();
      if (!transcriptText) throw new Error('پیاده‌سازی صدا ناموفق بود.');

      const marker = '📝 متن پیاده‌شده از ویدیو:';
      setNewsInput((prev) => {
        const existing = prev.trim();
        if (existing.includes(marker)) {
          const prefix = existing.split(marker)[0].trim();
          return prefix ? `${prefix}\n\n${marker}\n${transcriptText}` : transcriptText;
        }
        return existing ? `${existing}\n\n${marker}\n${transcriptText}` : transcriptText;
      });

      lastKaraokeTranscribedFpRef.current = `${karaokeVideoFile.name}::${karaokeVideoFile.size}::${karaokeVideoFile.lastModified}`;
      lastKaraokeTranscriptTextRef.current = pureTranscript;
      setKaraokeVideoStatus(
        `✅ متن کامل کلیپ "${karaokeVideoFile.name}" (${chunks.length} بخش) پیاده‌سازی و در کادر ورودی خبر قرار گرفت.`
      );
      if (!silentMode) notify('متن کلیپ با موفقیت در کادر ورودی قرار گرفت.');
      return pureTranscript;
    } catch (err: any) {
      setKaraokeVideoStatus(`❌ خطا در پیاده‌سازی متن کلیپ: ${err?.message || 'نامشخص'}`);
      if (!silentMode) notify(`خطا در پیاده‌سازی متن کلیپ: ${err?.message || 'نامشخص'}`);
      throw err;
    } finally {
      setIsTranscribingKaraoke(false);
    }
  };

  const generateKaraokeSrtSubtitles = async () => {
    if (!karaokeVideoFile) {
      notify('لطفاً ابتدا در همین پنل یک فایل ویدیویی آپلود کنید.');
      return;
    }
    setIsGeneratingKaraokeSrt(true);

    try {
      setKaraokeVideoStatus('🎙️ مرحله ۱ از ۲: در حال تحلیل موج صدا و برش بخش‌های هم‌تراز با سکوت...');
      const { chunks, speechSegments } = await extractSilenceAwareWavChunksFromVideoFile(
        karaokeVideoFile,
        14,
        22
      );
      if (!chunks.length) throw new Error('مسیر صوتی قابل استخراج در این ویدیو یافت نشد.');

      const srtParts: string[] = [];
      const collectedTexts: string[] = [];
      let nextCueIndex = 1;
      let failedChunks = 0;
      let lastChunkErrorMsg = '';

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const rangeLabel = `${formatSecondsAsMinSec(chunk.startSec)} تا ${formatSecondsAsMinSec(chunk.endSec)}`;

        // Skip only pure dead digital silence
        if (!chunk.speechWindowsInChunk.length && chunk.maxRmsInChunk < 0.001) {
          continue;
        }

        setKaraokeVideoStatus(
          `🎞️ مرحله ۲ از ۲: تشخیص گفتار، ترجمه خالص فارسی و زمان‌بندی بخش ${i + 1} از ${chunks.length} (${rangeLabel})...`
        );

        const chunkDurSec = Math.max(0.5, chunk.endSec - chunk.startSec);
        const windowsSummary = chunk.speechWindowsInChunk.length
          ? chunk.speechWindowsInChunk
              .map((w) => `[${w.startSec.toFixed(2)}s - ${w.endSec.toFixed(2)}s]`)
              .join(', ')
          : `[0.00s - ${chunkDurSec.toFixed(2)}s]`;

        let built: { srt: string; nextIndex: number } | null = null;
        let subResUsage: any = null;
        let subModelUsed = 'gemini-3.5-flash-lite';

        try {
          const subRes = await callAiSubtitleChunk({
            wavBase64: chunk.wavBase64,
            mimeType: chunk.mimeType,
            chunkDurationSec: chunkDurSec,
            speechHints: windowsSummary,
          });
          subResUsage = subRes.usage;
          subModelUsed = subRes.modelUsed;

          const parsedSegs = (subRes.cues || [])
            .map((c) => {
              const s = Math.max(0, Math.min(chunkDurSec - 0.25, Number(c.start) || 0));
              const e = Math.min(chunkDurSec - 0.01, Math.max(s + 0.28, Number(c.end) || s + 1.5));
              return {
                start: s,
                end: e,
                text: sanitizeSubtitleText(c.text || ''),
              };
            })
            .filter((s) => Number.isFinite(s.start) && s.text.length > 0);

          if (parsedSegs.length > 0) {
            collectedTexts.push(...parsedSegs.map((s) => s.text));
            built = buildSrtFromSegments(
              parsedSegs,
              chunk.startSec,
              nextCueIndex,
              chunk.endSec - 0.01,
              speechSegments,
              true
            );
          }
        } catch (err: any) {
          lastChunkErrorMsg = err?.message || 'خطا در تحلیل زیرنویس';
        }

        // Plain-text fallback ONLY if primary two-stage endpoint yielded zero cues
        if (!built?.srt) {
          try {
            const fallbackPlainRes = await callAiTranscribe({
              wavBase64: chunk.wavBase64,
              mimeType: chunk.mimeType,
              prompt: `Listen strictly from 0.00s to ${chunkDurSec.toFixed(2)}s and transcribe WORD-FOR-WORD (کلمه به کلمه) EVERY spoken word in Persian if spoken in Persian (NEVER replace any noun, month, date, or event), or translate literally into pure grammatical Persian if non-Persian (ZERO English/Latin words, ZERO Pinglish). Return ONLY the spoken Persian sentences.`,
            });
            const plainChunkText = sanitizeSubtitleText(fallbackPlainRes.text || '');
            if (plainChunkText) {
              collectedTexts.push(plainChunkText);
              subResUsage = fallbackPlainRes.usage;
              subModelUsed = fallbackPlainRes.modelUsed;
              built = distributeTextAcrossSpeechSegments(
                plainChunkText,
                speechSegments,
                chunk.startSec,
                chunk.endSec - 0.01,
                nextCueIndex
              );
            }
          } catch (fbErr: any) {
            lastChunkErrorMsg = fbErr?.message || lastChunkErrorMsg;
          }
        }

        if (built?.srt) {
          recordUsage(
            1,
            subResUsage
              ? { ...subResUsage, provider: 'gemini', modelUsed: subModelUsed }
              : 700,
            'gemini'
          );
          srtParts.push(built.srt);
          nextCueIndex = built.nextIndex;
        } else {
          failedChunks++;
        }
      }

      const finalSrt = srtParts.join('\n\n').trim();
      if (!finalSrt) {
        throw new Error(lastChunkErrorMsg || 'تولید زیرنویس SRT ناموفق بود.');
      }

      if (collectedTexts.length > 0) {
        lastKaraokeTranscribedFpRef.current = `${karaokeVideoFile.name}::${karaokeVideoFile.size}::${karaokeVideoFile.lastModified}`;
        lastKaraokeTranscriptTextRef.current = collectedTexts.join(' ').trim();
      }

      setKaraokeSrtText(finalSrt);
      openPanel('karaoke_studio');
      setKaraokeVideoStatus(
        failedChunks > 0
          ? `⚠️ زیرنویس شبرنگ (${nextCueIndex - 1} خط) آماده شد، اما ${failedChunks} بخش به دلیل خطای موقت رد شد${lastChunkErrorMsg ? `: ${lastChunkErrorMsg}` : ''}`
          : `✅ زیرنویس شبرنگ (${nextCueIndex - 1} خط) با فارسی خالص و زمان‌بندی دقیق روی صدای "${karaokeVideoFile.name}" آماده شد.`
      );
    } catch (err: any) {
      setKaraokeVideoStatus(`❌ خطا در تولید زیرنویس شبرنگ: ${err?.message || 'نامشخص'}`);
      notify(`خطا در تولید زیرنویس شبرنگ: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsGeneratingKaraokeSrt(false);
    }
  };

  // Generation Engine
  const getPreviousSectionContent = (sectionKey: SectionKey): string => {
    if (sectionKey === 'posts') return posts.join(' || ').slice(0, 600);
    if (sectionKey === 'quotes') return quotes.join(' || ').slice(0, 600);
    if (sectionKey === 'comments') return comments.join(' || ').slice(0, 600);
    if (sectionKey === 'overlays') return overlays.join(' || ').slice(0, 600);
    if (sectionKey === 'hashtags') return hashtags.slice(0, 600);
    if (sectionKey === 'emojis') return emojis.slice(0, 600);
    if (sectionKey === 'ai_suggestions') return aiSuggestions.slice(0, 600);
    if (sectionKey === 'schedule') return schedule.slice(0, 600);
    if (sectionKey === 'image_prompt') return [masterPrompt, imagePromptReport].filter(Boolean).join(' | ').slice(0, 600);
    return '';
  };

  const collectDashboardData = (overrides?: Partial<DashboardData>): DashboardData => ({
    posts: overrides?.posts ?? posts,
    quotes: overrides?.quotes ?? quotes,
    comments: overrides?.comments ?? comments,
    overlays: overrides?.overlays ?? overlays,
    hashtags: overrides?.hashtags ?? hashtags,
    emojis: overrides?.emojis ?? emojis,
    ai_suggestions: overrides?.ai_suggestions ?? aiSuggestions,
    schedule: overrides?.schedule ?? schedule,
    image_prompt: overrides?.image_prompt ?? {
      image_prompt_report: imagePromptReport,
      image_master_prompt: masterPrompt,
      variants,
    },
    top_overlay_text: overrides?.top_overlay_text ?? overlayText,
  });

  const applyDashboardData = (data: DashboardData) => {
    if (Array.isArray(data.posts)) setPosts(data.posts);
    if (Array.isArray(data.quotes)) setQuotes(data.quotes);
    if (Array.isArray(data.comments)) setComments(data.comments);
    if (Array.isArray(data.overlays)) setOverlays(data.overlays);
    if (typeof data.hashtags === 'string') setHashtags(data.hashtags);
    if (typeof data.emojis === 'string') setEmojis(data.emojis);
    if (typeof data.ai_suggestions === 'string') setAiSuggestions(data.ai_suggestions);
    if (typeof data.schedule === 'string') setSchedule(data.schedule);
    if (data.image_prompt) {
      setMasterPrompt(data.image_prompt.image_master_prompt || '');
      setImagePromptReport(data.image_prompt.image_prompt_report || '');
      if (data.image_prompt.variants) setVariants(data.image_prompt.variants);
    }
    const topOverlay =
      data.top_overlay_text || (Array.isArray(data.overlays) && data.overlays.length > 0 ? data.overlays[0] : '');
    if (topOverlay) setOverlayText(topOverlay);
  };

  const saveToHistory = (snippet: string, data: DashboardData) => {
    const entry: HistoryEntry = {
      id: Date.now(),
      time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
      snippet: snippet.substring(0, 65) + (snippet.length > 65 ? '...' : ''),
      account: currentAccount,
      data,
    };
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 10);
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(next));
      return next;
    });
  };

  const executeGeneration = async (
    mode: 'full' | 'single',
    sectionKey: SectionKey | null = null,
    isRewrite = false,
    autoOpen = true
  ) => {
    const rawNews = newsInput.trim();
    const hasVideo = newsVideoFrames.length > 0;
    if (!rawNews && !newsImageBase64 && !hasVideo) {
      notify('لطفاً ابتدا متن خبر، لینک، تصویر یا ویدیوی منبع خبر را وارد کنید.');
      return;
    }

    if (mode === 'single' && sectionKey) {
      if (autoOpen) {
        if (sectionKey === 'image_prompt') {
          openPanel('visual_director');
        } else if (sectionKey !== 'schedule') {
          openPanel('x_text');
        }
      }
      const loadingMsg = isRewrite ? 'در حال بازنویسی...' : 'در حال تولید اختصاصی...';
      setSectionStatus((prev) => ({ ...prev, [sectionKey]: loadingMsg }));
      if (sectionKey === 'hashtags') setHashtags(loadingMsg);
      if (sectionKey === 'emojis') setEmojis(loadingMsg);
      if (sectionKey === 'ai_suggestions') setAiSuggestions(loadingMsg);
      if (sectionKey === 'schedule') setSchedule(loadingMsg);
      if (sectionKey === 'image_prompt') {
        setMasterPrompt(isRewrite ? 'در حال بازنویسی...' : 'در حال تحلیل و ساخت پرامپت اصلی...');
        setImagePromptReport(isRewrite ? 'در حال بازنویسی گزارش...' : 'در حال تحلیل و کارگردانی بصری ۶ لایه‌ای...');
      }
    } else {
      if (autoOpen) {
        openPanel('x_text');
      }
      setIsGeneratingAll(true);
      setSectionStatus({
        posts: 'در حال پردازش...',
        quotes: 'در حال پردازش...',
        comments: 'در حال پردازش...',
        overlays: 'در حال پردازش...',
      });
      setHashtags('در حال استخراج...');
      setEmojis('در حال انتخاب ایموجی‌ها...');
      setAiSuggestions('در حال انتخاب ترکیب برنده...');
      setSchedule('در حال زمان‌بندی...');
    }

    try {
      let processedNews = rawNews ? await resolveInputContent(rawNews) : '';
      if (hasVideo && newsVideoMeta) {
        const videoNote = `[منبع ویدیویی ضمیمه: فایل "${newsVideoMeta.name}" به مدت ${newsVideoMeta.durationSec} ثانیه - فریم‌های کلیدی متوالی از ابتدا تا انتهای ویدیو ضمیمه شده‌اند. رویدادها، افراد، متن‌های روی صفحه و فضای بصری ویدیو را دقیق تحلیل کرده و در تولید محتوا لحاظ کن.]`;
        processedNews = processedNews ? `${processedNews}\n\n${videoNote}` : videoNote;
      } else if (!processedNews) {
        processedNews = 'تصویر ضمیمه شده به عنوان منبع خبر';
      }

      const selectedLang = mode === 'single' && sectionKey === 'schedule' ? 'Persian (فارسی)' : language;
      const activePersona = personas[currentAccount] || DEFAULT_PERSONAS[currentAccount];
      const currentHandle = accountHandles[currentAccount] || `@Account${currentAccount}`;
      const previousOutput = mode === 'single' && isRewrite && sectionKey ? getPreviousSectionContent(sectionKey) : '';

      const promptText = buildPromptForMode(mode, sectionKey, {
        processedNews,
        selectedLang,
        customPrompt,
        dateCtx: getCurrentDateContext(),
        aspectVal: promptAspectRatio,
        strategyVal: promptStrategy,
        styleVal: promptStyle,
        activePersona,
        currentHandle,
        projectMemory,
        activeProvider,
        isRewrite,
        previousOutput,
      });

      const partsArray: GeneratePart[] = [{ text: promptText }];
      if (newsImageBase64) {
        partsArray.push({ inlineData: { mimeType: newsImageMime, data: newsImageBase64 } });
      }
      if (hasVideo) {
        newsVideoFrames.forEach((b64) => {
          partsArray.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
        });
      }

      const sysInstruction = buildSystemInstruction(selectedLang, activeProvider, activePersona);

      const res = await callAiGenerate({
        provider: activeProvider,
        model: activeModel,
        systemInstruction: sysInstruction,
        parts: partsArray,
        responseMimeType: 'application/json',
      });

      const usedProv: AiProvider = res.fallbackToGemini ? 'gemini' : activeProvider;
      recordUsage(
        1,
        res.usage
          ? { ...res.usage, provider: usedProv, modelUsed: res.modelUsed }
          : (mode === 'single' ? 850 : 2100),
        usedProv
      );

      if (res.fallbackToGemini) {
        setStatusLevel('warning');
        setStatusMessage('انتقال خودکار به سرور Gemini انجام شد');
      } else {
        setStatusLevel('ok');
        setStatusMessage(null);
      }

      const parsed = JSON.parse(cleanJsonResponseText(res.text));

      if (mode === 'single' && sectionKey) {
        const resultData = parsed.data;
        const overrides: Partial<DashboardData> = {};
        if (sectionKey === 'posts' && Array.isArray(resultData)) {
          setPosts(resultData);
          overrides.posts = resultData;
        } else if (sectionKey === 'quotes' && Array.isArray(resultData)) {
          setQuotes(resultData);
          overrides.quotes = resultData;
        } else if (sectionKey === 'comments' && Array.isArray(resultData)) {
          setComments(resultData);
          overrides.comments = resultData;
        } else if (sectionKey === 'overlays' && Array.isArray(resultData)) {
          setOverlays(resultData);
          overrides.overlays = resultData;
          if (resultData.length > 0) {
            setOverlayText(resultData[0]);
            overrides.top_overlay_text = resultData[0];
          }
        } else if (sectionKey === 'hashtags') {
          setHashtags(String(resultData || ''));
          overrides.hashtags = String(resultData || '');
        } else if (sectionKey === 'emojis') {
          setEmojis(String(resultData || ''));
          overrides.emojis = String(resultData || '');
        } else if (sectionKey === 'ai_suggestions') {
          setAiSuggestions(String(resultData || ''));
          overrides.ai_suggestions = String(resultData || '');
        } else if (sectionKey === 'schedule') {
          setSchedule(String(resultData || ''));
          overrides.schedule = String(resultData || '');
        } else if (sectionKey === 'image_prompt' && resultData && typeof resultData === 'object') {
          setMasterPrompt(resultData.image_master_prompt || '');
          setImagePromptReport(resultData.image_prompt_report || '');
          if (resultData.variants) setVariants(resultData.variants);
          setBgOnlyChecked(false);
          setOriginalMasterBeforeBgOnly(null);
          overrides.image_prompt = resultData;
        }
        setSectionStatus((prev) => ({ ...prev, [sectionKey]: undefined }));
        saveToHistory(rawNews || 'تولید تکی: ' + sectionKey, collectDashboardData(overrides));
      } else {
        applyDashboardData(parsed as DashboardData);
        setSectionStatus({});
        saveToHistory(rawNews || 'تصویر خبر', parsed as DashboardData);
      }
    } catch (err: any) {
      setStatusLevel('error');
      setStatusMessage(`خطا در اتصال به سرویس: ${err?.message || 'نامشخص'}`);
      notify(`خطا در پردازش: ${err?.message || 'نامشخص'}`);
      if (mode === 'single' && sectionKey) {
        setSectionStatus((prev) => ({ ...prev, [sectionKey]: 'خطا در پردازش' }));
      } else {
        setSectionStatus({});
      }
    } finally {
      setIsGeneratingAll(false);
    }
  };

  const translateTextSection = async (sourceText: string, boxKey: string) => {
    const clean = (sourceText || '').trim();
    if (!clean || clean.includes('منتظر اجرا...') || clean.includes('در حال')) {
      notify('متن معتبری برای ترجمه وجود ندارد.');
      return;
    }
    setTranslations((prev) => ({
      ...prev,
      [boxKey]: { visible: true, text: 'در حال ترجمه روان به فارسی...' },
    }));
    try {
      const res = await callAiGenerate({
        provider: activeProvider,
        model: activeModel,
        parts: [
          {
            text: `Translate the following text accurately and fluently into natural Persian (فارسی). Preserve numbering and formatting. Return ONLY the Persian translation without any intro or extra explanation:\n\n${clean}`,
          },
        ],
      });
      const usedProv: AiProvider = res.fallbackToGemini ? 'gemini' : activeProvider;
      recordUsage(
        1,
        res.usage ? { ...res.usage, provider: usedProv, modelUsed: res.modelUsed } : 300,
        usedProv
      );
      setTranslations((prev) => ({
        ...prev,
        [boxKey]: { visible: true, text: res.text.trim() },
      }));
    } catch (err: any) {
      setTranslations((prev) => ({
        ...prev,
        [boxKey]: { visible: true, text: `خطا در ترجمه: ${err?.message || 'نامشخص'}` },
      }));
    }
  };

  const resetAllOutputs = () => {
    askConfirm('آیا مطمئن هستید که می‌خواهید تمام خروجی‌ها، ورودی‌ها و وضعیت همه پنل‌ها را پاک و ریست کنید؟', () => {
      setPosts([]);
      setQuotes([]);
      setComments([]);
      setOverlays([]);
      setHashtags('منتظر اجرا...');
      setEmojis('منتظر اجرا...');
      setAiSuggestions('منتظر اجرا...');
      setSchedule('منتظر اجرا...');
      setMasterPrompt('');
      setImagePromptReport('');
      setVariants({
        A: 'Prompt A (Breaking News): منتظر اجرا...',
        B: 'Prompt B (Human Story): منتظر اجرا...',
        C: 'Prompt C (Editorial Magazine): منتظر اجرا...',
        D: 'Prompt D (Viral X): منتظر اجرا...',
      });
      setPromptStrategy('News / Breaking News');
      setPromptStyle('photorealistic');
      setPromptAspectRatio('16:9');
      setOverlayText('');
      setNewsInput('');
      setCustomPrompt('');
      setTranslations({});
      setSectionStatus({});
      setCopiedId(null);
      setStatusMessage(null);
      setStatusLevel('ok');
      setBgOnlyChecked(false);
      setOriginalMasterBeforeBgOnly(null);
      clearNewsImage();
      clearNewsVideo();
      clearKaraokeVideo();
      setSlideGraphicDraft(null);
      setAttachedSlideImages({});
      setStudioResetSignal((s) => s + 1);
      notify('تمام پنل‌ها و خروجی‌ها با موفقیت ریست شدند.');
    });
  };

  const resetXTextPanel = () => {
    setPosts([]);
    setQuotes([]);
    setComments([]);
    setOverlays([]);
    setHashtags('منتظر اجرا...');
    setEmojis('منتظر اجرا...');
    setAiSuggestions('منتظر اجرا...');
    setSectionStatus((prev) => {
      const next = { ...prev };
      delete next.posts;
      delete next.quotes;
      delete next.comments;
      delete next.overlays;
      delete next.hashtags;
      delete next.emojis;
      delete next.ai_suggestions;
      return next;
    });
    setTranslations((prev) => {
      const next = { ...prev };
      delete next.transPosts;
      delete next.transQuotes;
      delete next.transComments;
      delete next.transOverlays;
      delete next.transHashtags;
      delete next.transEmojis;
      delete next.transAiSuggestions;
      return next;
    });
    setCopiedId(null);
    notify('خروجی‌های پنل تولید محتوای متنی ایکس ریست شد.');
  };

  const resetNewsInputBox = () => {
    setNewsInput('');
    setTranslations((prev) => {
      const next = { ...prev };
      delete next.transNewsInput;
      return next;
    });
    notify('باکس ورودی خبر پاک شد.');
  };

  const resetXTextPanelAndNewsInput = () => {
    setPosts([]);
    setQuotes([]);
    setComments([]);
    setOverlays([]);
    setHashtags('منتظر اجرا...');
    setEmojis('منتظر اجرا...');
    setAiSuggestions('منتظر اجرا...');
    setSectionStatus((prev) => {
      const next = { ...prev };
      delete next.posts;
      delete next.quotes;
      delete next.comments;
      delete next.overlays;
      delete next.hashtags;
      delete next.emojis;
      delete next.ai_suggestions;
      return next;
    });
    setTranslations((prev) => {
      const next = { ...prev };
      delete next.transPosts;
      delete next.transQuotes;
      delete next.transComments;
      delete next.transOverlays;
      delete next.transHashtags;
      delete next.transEmojis;
      delete next.transAiSuggestions;
      delete next.transNewsInput;
      return next;
    });
    setNewsInput('');
    setCopiedId(null);
    notify('باکس‌های پنل تولید محتوای متنی ایکس و متن ورودی خبر با هم ریست شدند.');
  };

  const extractUrlToPersianInInput = async () => {
    const urlMatch = newsInput.match(/https?:\/\/[^\s<>"']+/i);
    const rawMatch = urlMatch?.[0] || '';
    const targetUrl = rawMatch.replace(/[),.;:،؛!?]+$/, '');
    if (!targetUrl) {
      notify('لطفاً ابتدا یک لینک معتبر (http یا https) در کادر ورودی خبر وارد کنید.');
      return;
    }

    setIsFetchingUrlPersian(true);
    try {
      const res = await fetchUrlAsPersianText(targetUrl);
      const usedProv: AiProvider = res.fallbackToGroq ? 'groq' : 'gemini';
      recordUsage(
        1,
        res.usage ? { ...res.usage, provider: usedProv, modelUsed: res.modelUsed } : 450,
        usedProv
      );
      setNewsInput((prev) => {
        const trimmedPrev = prev.trim();
        if (trimmedPrev === targetUrl || trimmedPrev === rawMatch) {
          return res.persianText;
        }
        return prev.replace(targetUrl, res.persianText).trim();
      });
      notify('محتوای لینک با موفقیت به فارسی تبدیل و در کادر ورودی خبر قرار گرفت.');
    } catch (err: any) {
      notify(`خطا در تبدیل لینک به متن فارسی: ${err?.message || 'نامشخص'}`);
    } finally {
      setIsFetchingUrlPersian(false);
    }
  };

  const renderTranslationBox = (boxKey: string, title = '🌐 ترجمه فارسی') => {
    const entry = translations[boxKey];
    if (!entry || !entry.visible) return null;
    return (
      <div className="translation-box">
        <div className="translation-header">
          <span>{title}</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="btn-copy" onClick={() => copyText(entry.text, `tr_${boxKey}`)}>
              {copiedId === `tr_${boxKey}` ? '✅ کپی شد' : '📋 کپی'}
            </button>
            <button
              type="button"
              className="btn-copy"
              onClick={() => setTranslations((prev) => ({ ...prev, [boxKey]: { ...prev[boxKey], visible: false } }))}
            >
              ❌ بستن
            </button>
          </div>
        </div>
        <div className="translation-body">{entry.text}</div>
      </div>
    );
  };

  const renderScoredListCard = (
    title: string,
    sectionKey: SectionKey,
    items: string[],
    limitLabel: string,
    transKey: string
  ) => {
    const activePersona = personas[currentAccount] || DEFAULT_PERSONAS[currentAccount];
    const scored = items.map((item) => {
      const text = typeof item === 'string' ? item.trim() : String(item);
      return { text, scores: calculateItemScores(text, newsInput, activePersona) };
    });
    const maxScore = scored.length ? Math.max(...scored.map((s) => s.scores.total)) : 0;
    let bestMarked = false;
    const statusText = sectionStatus[sectionKey];

    return (
      <div className="card">
        <div className="card-header-flex">
          <h4 className="card-title">{title}</h4>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="btn-single-run" onClick={() => executeGeneration('single', sectionKey, false)}>
              🔄 ساخت
            </button>
            <button type="button" className="btn-rewrite" onClick={() => executeGeneration('single', sectionKey, true)}>
              ✍️ بازنویسی
            </button>
            <button
              type="button"
              className="btn-translate"
              onClick={() =>
                translateTextSection(
                  items.map((it, i) => `${i + 1}. ${it}`).join('\n\n'),
                  transKey
                )
              }
            >
              🌐 ترجمه
            </button>
          </div>
        </div>

        <div className="content-box">
          {statusText ? (
            statusText
          ) : scored.length === 0 ? (
            'منتظر اجرا...'
          ) : (
            scored.map(({ text, scores }, idx) => {
              const isBest = !bestMarked && scores.total === maxScore;
              if (isBest) bestMarked = true;
              const copyKey = `${sectionKey}_${idx}`;
              return (
                <div key={idx} className={`item-row ${isBest ? 'best-result' : ''}`}>
                  <div className="item-top-flex">
                    <div className="item-text">{text}</div>
                    <button type="button" className="btn-copy" onClick={() => copyText(text, copyKey)}>
                      {copiedId === copyKey ? '✅ کپی شد' : '📋 کپی'}
                    </button>
                  </div>
                  <div className="item-meta-bar">
                    <div className="char-count">
                      {text.length} کاراکتر (سقف: {limitLabel})
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {renderTranslationBox(transKey)}
      </div>
    );
  };

  const toggleProvider = () => {
    const nextProv: AiProvider = activeProvider === 'gemini' ? 'groq' : 'gemini';
    setActiveProvider(nextProv);
    localStorage.setItem(STORAGE_KEYS.ACTIVE_PROVIDER, nextProv);
    setStatusMessage(null);
    setStatusLevel('ok');
  };

  const handleModelChange = (modelVal: string) => {
    setModelByProvider((prev) => {
      const next = { ...prev, [activeProvider]: modelVal };
      localStorage.setItem(STORAGE_KEYS.ACTIVE_MODEL_BY_PROVIDER, JSON.stringify(next));
      return next;
    });
  };

  const toggleBgOnly = (checked: boolean) => {
    setBgOnlyChecked(checked);
    if (!masterPrompt.trim() || masterPrompt.includes('منتظر اجرا...')) return;
    if (checked) {
      setOriginalMasterBeforeBgOnly(masterPrompt);
      if (!masterPrompt.includes('clean background only')) {
        setMasterPrompt(`${masterPrompt}, clean background only, no text, no typography, no letters, no captions`);
      }
    } else if (originalMasterBeforeBgOnly) {
      setMasterPrompt(originalMasterBeforeBgOnly);
      setOriginalMasterBeforeBgOnly(null);
    }
  };

  const activePersona = personas[currentAccount] || DEFAULT_PERSONAS[currentAccount];
  const currentHandle = accountHandles[currentAccount] || `@Account${currentAccount}`;
  const providerDisplayTitle = activeProvider === 'groq' ? 'Groq' : 'Gemini';

  return (
    <div>
      {/* Toast notification */}
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: 20,
            left: 20,
            zIndex: 9999,
            background: '#0f172a',
            color: '#f8fafc',
            border: '1px solid #38bdf8',
            borderRadius: 8,
            padding: '10px 16px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            fontSize: '0.84rem',
            maxWidth: 420,
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmState && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.72)',
            zIndex: 9998,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid #334155',
              borderRadius: 10,
              padding: 18,
              maxWidth: 420,
              width: '100%',
              color: '#f8fafc',
              boxShadow: '0 12px 32px rgba(0,0,0,0.55)',
            }}
          >
            <div style={{ fontSize: '0.92rem', lineHeight: 1.6, marginBottom: 14 }}>{confirmState.message}</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-studio-danger"
                onClick={() => {
                  const fn = confirmState.onYes;
                  setConfirmState(null);
                  fn();
                }}
              >
                بله، تایید
              </button>
              <button type="button" className="btn-studio-secondary" onClick={() => setConfirmState(null)}>
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="header">
        <h2 className="app-brand-title">🎯 سامانه تولید محتوا و استودیو ایکس</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn-header-global-reset" onClick={resetAllOutputs}>
            🗑️ ریست کل خروجی‌ها
          </button>
          <button type="button" className="btn-api-toggle" onClick={toggleSidebar}>
            {sidebarHidden ? '👁️ نمایش ستون چپ' : '👁️ پنهان کردن ستون چپ'}
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <label style={{ fontSize: '0.85rem', color: '#94a3b8' }}>👁️ تم:</label>
            <select className="select-style" value={theme} onChange={(e) => setTheme(e.target.value as ThemeName)}>
              <option value="theme-dark">پیش‌فرض (تاریک)</option>
              <option value="theme-light">روشن (سفید)</option>
              <option value="theme-navy">سرمه‌ای (Navy)</option>
              <option value="theme-gray">خاکستری تیره</option>
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <label style={{ fontSize: '0.85rem', color: '#94a3b8' }}>🌐 زبان خروجی:</label>
            <select className="select-style" value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="Persian (فارسی)">فارسی (پیش‌فرض)</option>
              <option value="English">English (انگلیسی)</option>
              <option value="French (Français)">Français (فرانسوی)</option>
              <option value="Arabic (العربية)">العربية (عربی)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Top Service & Model Bar */}
      <div className="api-bar">
        <div className="api-bar-top">
          <div className="api-controls">
            <button
              type="button"
              className={`btn-provider-switch ${activeProvider === 'groq' ? 'groq-active' : ''}`}
              onClick={toggleProvider}
            >
              {activeProvider === 'groq' ? '🔀 Groq ⇄ Gemini' : '🔀 Gemini ⇄ Groq'}
            </button>

            <span style={{ fontWeight: 'bold', fontSize: '0.82rem', color: '#94a3b8' }}>🤖 مدل:</span>
            <select className="select-style" value={activeModel} onChange={(e) => handleModelChange(e.target.value)}>
              {PROVIDER_MODELS[activeProvider].map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className={`api-status ${statusLevel === 'warning' ? 'warning' : statusLevel === 'error' ? 'error' : ''}`}>
            {statusLevel === 'error' ? '🔴 ' : statusLevel === 'warning' ? '🟡 ' : '🟢 '}
            {statusMessage || `${providerDisplayTitle} • ${activeModelLabel} • متصل به سرور AI Studio`}
          </div>
        </div>
      </div>

      {/* 6 Account Tabs */}
      <div className="tabs">
        {[1, 2, 3, 4, 5, 6].map((accNum) => (
          <div
            key={accNum}
            className={`tab-card ${currentAccount === accNum ? 'active' : ''}`}
            onClick={() => setCurrentAccount(accNum)}
          >
            <input
              type="text"
              className="account-input"
              value={accountHandles[accNum] || ''}
              placeholder="نام اکانت ایکس..."
              onFocus={() => setCurrentAccount(accNum)}
              onChange={(e) => updateHandle(accNum, e.target.value)}
            />
            <button type="button" className="tab-btn">
              {ACCOUNT_TAB_LABELS[accNum]}
            </button>
          </div>
        ))}
      </div>

      <div className={`main-container ${sidebarHidden ? 'sidebar-hidden' : ''}`}>
        <div className="main-content">
          {/* System Prompt Helper */}
          <details className="custom-prompt-container">
            <summary>⚙️ دستورات تکمیلی و سفارشی‌سازی لحظه‌ای (System Prompt Helper)</summary>
            <div style={{ marginTop: 10 }}>
              <textarea
                style={{ height: 55 }}
                placeholder="درخواست یا دستور خاص این خبر را اینجا بنویسید..."
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
              />
            </div>
          </details>

          {/* News Input Card */}
          <div className="card news-input-card">
            <div className="card-header-flex">
              <h4 className="card-title">✏️ ورودی خبر / سوژه اصلی یا لینک (وب‌سایت یا پلتفرم X)</h4>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-single-run"
                  disabled={isFetchingUrlPersian}
                  style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                  onClick={extractUrlToPersianInInput}
                  title="استخراج متن صفحه یا پست لینک داخل کادر و تبدیل آن به فارسی"
                >
                  {isFetchingUrlPersian ? '⏳ در حال استخراج لینک...' : '🔗 تبدیل لینک به متن فارسی'}
                </button>
                <button
                  type="button"
                  className="btn-global-reset"
                  onClick={resetNewsInputBox}
                  title="پاک کردن متن باکس ورودی خبر"
                >
                  🧹 ریست باکس خبر
                </button>
                <button
                  type="button"
                  className="btn-translate"
                  onClick={() => translateTextSection(newsInput, 'transNewsInput')}
                >
                  🌐 ترجمه
                </button>
              </div>
            </div>
            <textarea
              id="newsInput"
              placeholder="متن خبر، اطلاعیه، سوژه یا لینک خبر / پست X را وارد کنید..."
              value={newsInput}
              onChange={(e) => setNewsInput(e.target.value)}
            />

            {/* Optional News Image */}
            <div className="news-media-box is-image">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: '0.8rem', color: '#38bdf8' }}>🖼️ تصویر منبع خبر (اختیاری):</span>
                <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{newsImageStatus}</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={newsImageInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleNewsImageUpload}
                />
                <button type="button" className="btn-single-run" onClick={() => newsImageInputRef.current?.click()}>
                  📁 آپلود عکس خبر
                </button>
                {newsImagePreviewUrl && (
                  <>
                    <button
                      type="button"
                      className="btn-single-run"
                      disabled={isExtractingImageText || isAnalyzingImage}
                      style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                      onClick={extractNewsImageTextToInput}
                    >
                      {isExtractingImageText ? '⏳ در حال استخراج متن...' : '📝 استخراج متن عکس به فارسی در ورودی'}
                    </button>
                    <button
                      type="button"
                      className="btn-single-run"
                      disabled={isAnalyzingImage || isExtractingImageText}
                      style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                      onClick={analyzeNewsImageToInput}
                    >
                      {isAnalyzingImage ? '⏳ در حال استخراج خبر...' : '📰 تحلیل کامل تصویر به فارسی در ورودی'}
                    </button>
                    <button type="button" className="btn-copy" style={{ background: '#ef4444' }} onClick={clearNewsImage}>
                      ❌ حذف عکس
                    </button>
                  </>
                )}
              </div>
            </div>
            {newsImagePreviewUrl && (
              <div style={{ marginTop: 8, textAlign: 'center' }}>
                <img
                  src={newsImagePreviewUrl}
                  alt="News Image Preview"
                  style={{ maxHeight: 120, borderRadius: 4, border: '1px solid #374151' }}
                />
              </div>
            )}

            {/* Optional News Video */}
            <div className="news-media-box is-video">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: '0.8rem', color: '#c084fc' }}>🎬 ویدیوی منبع خبر (اختیاری):</span>
                <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{newsVideoStatus}</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={newsVideoInputRef}
                  type="file"
                  accept="video/*"
                  style={{ display: 'none' }}
                  onChange={handleNewsVideoUpload}
                />
                <button
                  type="button"
                  className="btn-single-run"
                  style={{ borderColor: '#9333ea', color: '#d8b4fe' }}
                  onClick={() => newsVideoInputRef.current?.click()}
                >
                  🎥 آپلود ویدیو خبر
                </button>
                {newsVideoFile && (
                  <>
                    <button
                      type="button"
                      className="btn-single-run"
                      disabled={isTranscribing}
                      style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                      onClick={() => transcribeUploadedVideoToInput(false)}
                    >
                      🎙️ پیاده‌سازی متن کلیپ در ورودی
                    </button>
                    <button type="button" className="btn-copy" style={{ background: '#ef4444' }} onClick={clearNewsVideo}>
                      ❌ حذف ویدیو
                    </button>
                  </>
                )}
              </div>
            </div>

            {newsVideoPreviewUrl && (
              <div style={{ marginTop: 8, textAlign: 'center' }}>
                <video
                  src={newsVideoPreviewUrl}
                  controls
                  style={{ maxHeight: 170, maxWidth: '100%', borderRadius: 6, border: '1px solid #4c1d95' }}
                />
              </div>
            )}

            {renderTranslationBox('transNewsInput')}
          </div>

          {/* Compact Collapsible Content Panels Toolbar */}
          <div className="panels-toolbar">
            <div className="panels-toolbar-title">
              <span>🧩 پنل‌های تولید محتوا</span>
              <span className="panels-toolbar-hint">
                روی عنوان یا آیکان هر پنل کلیک کنید تا امکانات آن باز شود
              </span>
            </div>
            <div className="panels-toolbar-actions">
              <button
                type="button"
                className="btn-copy"
                onClick={() => (allPanelsOpen ? collapseAllPanels() : expandAllPanels())}
                title={allPanelsOpen ? 'بستن همه پنل‌های تولید محتوا' : 'باز کردن همه پنل‌های تولید محتوا'}
              >
                {allPanelsOpen ? '📁 بستن همه' : '📂 باز کردن همه'}
              </button>
            </div>
          </div>

          <div className="collapsible-panels-stack">
            {/* 1. X Social Text Content Panel */}
            <div
              id="panel_x_text"
              className={`card collapsible-panel-card ${openPanels.x_text ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.x_text}
                onClick={() => togglePanel('x_text')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('x_text');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">📱</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">تولید محتوای متنی ایکس</span>
                    <span className="collapsible-panel-sub">
                      پست، کوت، کامنت، متنواره روی تصویر، هشتگ، ایموجی و پیشنهاد ترکیب برنده AI
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span
                    className={`collapsible-panel-status ${
                      posts.length > 0 || quotes.length > 0 || overlays.length > 0 ? 'has-data' : ''
                    }`}
                  >
                    {isGeneratingAll
                      ? '⏳ در حال تولید...'
                      : posts.length > 0 || quotes.length > 0
                        ? `${posts.length} پست · ${quotes.length} کوت · ${comments.length} کامنت`
                        : 'آماده اجرا'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.x_text ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('x_text');
                    }}
                  >
                    {openPanels.x_text ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.x_text ? 'block' : 'none' }}>
                <div className="action-bar" style={{ marginTop: 0, marginBottom: 14 }}>
                  <button
                    type="button"
                    className="btn-run"
                    disabled={isGeneratingAll}
                    onClick={() => executeGeneration('full')}
                  >
                    🚀 اجرای پردازش کامل همه بخش‌ها
                  </button>
                  <button type="button" className="btn-reset" onClick={resetXTextPanel}>
                    🔄 ریست این پنل
                  </button>
                  <button
                    type="button"
                    className="btn-reset"
                    style={{ background: '#b91c1c' }}
                    onClick={resetXTextPanelAndNewsInput}
                    title="ریست همزمان تمام باکس‌های این پنل و متن باکس ورودی خبر"
                  >
                    🧹 ریست پنل و ورودی خبر
                  </button>
                </div>

                <div className="grid-outputs">
                  {renderScoredListCard('📑 گزینه‌های پست', 'posts', posts, '۲۵۰ کاراکتر', 'transPosts')}
                  {renderScoredListCard('💬 گزینه‌های کوت', 'quotes', quotes, '۱۸۰ کاراکتر', 'transQuotes')}
                  {renderScoredListCard('💭 کامنت‌ها', 'comments', comments, '۱۲۰ کاراکتر', 'transComments')}
                  {renderScoredListCard('🖼️ متنواره روی تصویر', 'overlays', overlays, '۷ کلمه', 'transOverlays')}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
                  <div className="card" style={{ marginBottom: 0 }}>
                    <div className="card-header-flex">
                      <h4 className="card-title">🏷️ هشتگ‌ها و کلیدواژه‌ها</h4>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" className="btn-single-run" onClick={() => executeGeneration('single', 'hashtags', false)}>
                          🔄 ساخت
                        </button>
                        <button type="button" className="btn-rewrite" onClick={() => executeGeneration('single', 'hashtags', true)}>
                          ✍️ بازنویسی
                        </button>
                        <button type="button" className="btn-translate" onClick={() => translateTextSection(hashtags, 'transHashtags')}>
                          🌐 ترجمه
                        </button>
                        <button type="button" className="btn-copy" onClick={() => copyText(hashtags, 'hashtags')}>
                          {copiedId === 'hashtags' ? '✅ کپی شد' : '📋 کپی'}
                        </button>
                      </div>
                    </div>
                    <div className="content-box" style={{ height: 65, maxHeight: 65, whiteSpace: 'pre-wrap' }}>
                      {hashtags}
                    </div>
                    {renderTranslationBox('transHashtags')}
                  </div>

                  <div className="card" style={{ marginBottom: 0 }}>
                    <div className="card-header-flex">
                      <h4 className="card-title">😀 ایموجی‌ها</h4>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" className="btn-single-run" onClick={() => executeGeneration('single', 'emojis', false)}>
                          🔄 ساخت
                        </button>
                        <button type="button" className="btn-rewrite" onClick={() => executeGeneration('single', 'emojis', true)}>
                          ✍️ بازنویسی
                        </button>
                        <button type="button" className="btn-translate" onClick={() => translateTextSection(emojis, 'transEmojis')}>
                          🌐 ترجمه
                        </button>
                        <button type="button" className="btn-copy" onClick={() => copyText(emojis, 'emojis')}>
                          {copiedId === 'emojis' ? '✅ کپی شد' : '📋 کپی'}
                        </button>
                      </div>
                    </div>
                    <div className="content-box" style={{ height: 65, maxHeight: 65, whiteSpace: 'pre-wrap', fontSize: '1.1rem' }}>
                      {emojis}
                    </div>
                    {renderTranslationBox('transEmojis', '🌐 ترجمه / توضیحات')}
                  </div>
                </div>

                <div className="card-ai" style={{ marginBottom: 0 }}>
                  <div className="card-header-flex">
                    <h4 className="card-title-ai">🎯 پیشنهادات AI (ترکیب برنده)</h4>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button type="button" className="btn-single-run" onClick={() => executeGeneration('single', 'ai_suggestions', false)}>
                        🔄 ساخت
                      </button>
                      <button type="button" className="btn-rewrite" onClick={() => executeGeneration('single', 'ai_suggestions', true)}>
                        ✍️ بازنویسی
                      </button>
                      <button type="button" className="btn-translate" onClick={() => translateTextSection(aiSuggestions, 'transAiSuggestions')}>
                        🌐 ترجمه
                      </button>
                      <button type="button" className="btn-copy" onClick={() => copyText(aiSuggestions, 'aiSuggestions')}>
                        {copiedId === 'aiSuggestions' ? '✅ کپی شد' : '📋 کپی'}
                      </button>
                    </div>
                  </div>
                  <div className="content-box-ai">{aiSuggestions}</div>
                  {renderTranslationBox('transAiSuggestions')}
                </div>

                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('x_text')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 2. Visual Director Pro Panel */}
            <div
              id="panel_visual_director"
              className={`card collapsible-panel-card ${openPanels.visual_director ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.visual_director}
                onClick={() => togglePanel('visual_director')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('visual_director');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">🎬</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">تولید پرامپت و متنواره تامبنیل</span>
                    <span className="collapsible-panel-sub">
                      پرامپت اصلی تصویر، تحلیل ۶ لایه‌ای، ۴ واریانت و ارسال سریع به ابزارهای تصویرساز
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span
                    className={`collapsible-panel-status ${
                      masterPrompt.trim() && !masterPrompt.includes('منتظر') ? 'has-data' : ''
                    }`}
                  >
                    {sectionStatus.image_prompt
                      ? sectionStatus.image_prompt
                      : masterPrompt.trim() && !masterPrompt.includes('منتظر')
                        ? `پرامپت آماده · ${promptAspectRatio}`
                        : 'آماده کارگردانی'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.visual_director ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('visual_director');
                    }}
                  >
                    {openPanels.visual_director ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.visual_director ? 'block' : 'none' }}>
                <div className="card-header-flex">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 'bold' }}>
                      تنظیمات کارگردانی:
                    </span>
                    <select className="select-mini" value={promptStrategy} onChange={(e) => setPromptStrategy(e.target.value)}>
                      <option value="News / Breaking News">خبر داغ (News / Breaking)</option>
                      <option value="Campaign / Movement">کمپین / جنبش</option>
                      <option value="Human Story">روایت انسانی</option>
                      <option value="Political Focus">سیاسی / تحلیلی</option>
                      <option value="Victory / Resistance">پیروزی / مقاومت</option>
                      <option value="Crisis / Emergency">بحران / اضطراری</option>
                      <option value="Comparison / Contrast">مقایسه‌ای (Comparison)</option>
                      <option value="Quote Card Focus">کارتی با نقل‌قول (Quote Card)</option>
                    </select>
                    <select className="select-mini" value={promptStyle} onChange={(e) => setPromptStyle(e.target.value)}>
                      <option value="photorealistic">واقعی / رئال</option>
                      <option value="cinematic">سینمایی</option>
                      <option value="documentary">مستند خبری</option>
                      <option value="illustration">تصویرسازی</option>
                      <option value="cyberpunk">مفهومی تاریک</option>
                    </select>
                    <select
                      className="select-mini"
                      value={promptAspectRatio}
                      onChange={(e) => {
                        const nextAr = e.target.value;
                        setPromptAspectRatio(nextAr);
                        if (masterPrompt.trim()) {
                          setMasterPrompt((prev) => prev.replace(/--ar\s+\d+:\d+/g, '').trim() + ` --ar ${nextAr}`);
                        }
                      }}
                    >
                      <option value="16:9">16:9 (X)</option>
                      <option value="1:1">1:1 (مربعی)</option>
                      <option value="9:16">9:16 (استوری)</option>
                      <option value="4:3">4:3</option>
                    </select>
                  </div>
                </div>

                <div style={{ background: '#090d16', border: '1px solid #2563eb', borderRadius: 8, padding: 12, marginBottom: 15 }}>
                  <div className="card-header-flex" style={{ marginBottom: 8 }}>
                    <span style={{ fontWeight: 'bold', color: '#38bdf8', fontSize: '0.9rem' }}>
                      ⚡ پرامپت اصلی و نهایی ساخت تصویر (Master Prompt):
                    </span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button type="button" className="btn-single-run" onClick={() => executeGeneration('single', 'image_prompt', false)}>
                        🔄 ساخت
                      </button>
                      <button type="button" className="btn-rewrite" onClick={() => executeGeneration('single', 'image_prompt', true)}>
                        ✍️ بازنویسی
                      </button>
                      <button type="button" className="btn-translate" onClick={() => translateTextSection(masterPrompt, 'transMasterPrompt')}>
                        🌐 ترجمه
                      </button>
                      <button type="button" className="btn-copy" onClick={() => copyText(masterPrompt, 'masterPrompt')}>
                        {copiedId === 'masterPrompt' ? '✅ کپی شد' : '📋 کپی'}
                      </button>
                    </div>
                  </div>
                  <textarea
                    style={{
                      height: 120,
                      fontFamily: "'Vazirmatn', monospace",
                      fontSize: '0.88rem',
                      lineHeight: 1.5,
                      color: '#f1f5f9',
                      background: '#020617',
                    }}
                    placeholder="پرامپت اصلی انگلیسی برای ابزارهای هوش مصنوعی در اینجا قرار می‌گیرد و قابل ویرایش است..."
                    value={masterPrompt}
                    onChange={(e) => setMasterPrompt(e.target.value)}
                  />
                  {renderTranslationBox('transMasterPrompt', '🌐 ترجمه فارسی پرامپت اصلی')}
                </div>

                <details className="custom-prompt-container" style={{ marginBottom: 12 }}>
                  <summary>📊 مشاهده گزارش کامل و تفصیلی تحلیل و کارگردانی بصری (۶ لایه شامل ۴ واریانت پرامپت)</summary>
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <textarea
                      style={{
                        height: 180,
                        fontFamily: "'Vazirmatn', sans-serif",
                        fontSize: '0.85rem',
                        lineHeight: 1.5,
                        color: '#cbd5e1',
                        background: '#0b0f19',
                      }}
                      placeholder="جزئیات تحلیل ۶ لایه‌ای در اینجا نمایش داده می‌شود..."
                      value={imagePromptReport}
                      onChange={(e) => setImagePromptReport(e.target.value)}
                    />
                    <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 6, padding: 10 }}>
                      <div style={{ fontWeight: 'bold', color: '#38bdf8', fontSize: '0.85rem', marginBottom: 8 }}>
                        🎭 ۴ واریانت پرامپت (قابل کپی جداگانه):
                      </div>
                      {(['A', 'B', 'C', 'D'] as const).map((k) => (
                        <div key={k} className="item-row" style={{ marginBottom: k === 'D' ? 0 : 6 }}>
                          <div className="item-top-flex">
                            <div className="item-text" style={{ fontSize: '0.8rem', fontFamily: 'monospace' }}>
                              {variants[k]}
                            </div>
                            <button type="button" className="btn-copy" onClick={() => copyText(variants[k], `var_${k}`)}>
                              {copiedId === `var_${k}` ? '✅ کپی شد' : `📋 کپی ${k}`}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>

                <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    id="bgOnlyCheckbox"
                    checked={bgOnlyChecked}
                    style={{ cursor: 'pointer', width: 16, height: 16 }}
                    onChange={(e) => toggleBgOnly(e.target.checked)}
                  />
                  <label htmlFor="bgOnlyCheckbox" style={{ fontSize: '0.85rem', color: '#38bdf8', cursor: 'pointer', fontWeight: 'bold' }}>
                    🎨 پرامپت فقط پس‌زمینه (بدون متن روی عکس برای اضافه کردن متن توسط کاربر)
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginTop: 10 }}>
                  {[
                    { label: '📋 کپی + Gemini', url: 'https://gemini.google.com/app', cls: 'btn-external-ai' },
                    { label: '🎨 کپی + Bing', url: 'https://www.bing.com/images/create', cls: 'btn-bing-ai' },
                    { label: '🤖 کپی + ChatGPT', url: 'https://chatgpt.com/', cls: 'btn-chatgpt-ai' },
                    { label: '✨ کپی + Meta AI', url: 'https://imagine.meta.com/', cls: 'btn-meta-ai' },
                    { label: '⚡ کپی + Grok', url: 'https://grok.com/imagine', cls: 'btn-grok-ai' },
                    { label: '🚀 کپی + Manus', url: 'https://manus.im/app', cls: 'btn-grok-ai' },
                  ].map((ext) => (
                    <a
                      key={ext.url}
                      href={ext.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={ext.cls}
                      onClick={() => {
                        if (masterPrompt.trim()) {
                          navigator.clipboard.writeText(masterPrompt).catch(() => {});
                          notify('پرامپت اصلی در حافظه کپی شد.');
                        }
                      }}
                    >
                      {ext.label}
                    </a>
                  ))}
                </div>
                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('visual_director')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Image Studio Panel */}
            <div
              id="panel_image_studio"
              className={`card collapsible-panel-card ${openPanels.image_studio ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.image_studio}
                onClick={() => togglePanel('image_studio')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('image_studio');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">🖼️</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">استودیو تصویر</span>
                    <span className="collapsible-panel-sub">
                      تیتر و زیرتیتر فارسی، اشکال خبری، استیکر و لوگو، شیب نوری و دانلود PNG
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span className={`collapsible-panel-status ${overlayText.trim() ? 'has-data' : ''}`}>
                    {overlayText.trim() ? 'متنواره آماده اعمال' : 'بوم طراحی'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.image_studio ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('image_studio');
                    }}
                  >
                    {openPanels.image_studio ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.image_studio ? 'block' : 'none' }}>
                <ImageStudio
                  overlayText={overlayText}
                  onOverlayTextChange={setOverlayText}
                  sidebarHidden={sidebarHidden}
                  onToggleSidebar={toggleSidebar}
                  resetSignal={studioResetSignal}
                  embedded
                  panelOpen={openPanels.image_studio}
                  incomingSlideDraft={slideGraphicDraft}
                  onExportCanvasToSlide={(slideNum, dataUrl) => {
                    setAttachedSlideImages((prev) => ({ ...prev, [slideNum]: dataUrl }));
                    openPanel('gemini_lab');
                    requestAnimationFrame(() => {
                      document.getElementById('panel_gemini_lab')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                    notify(`طرح گرافیکی روی اسلاید ${slideNum} ثبت شد و در خروجی پاورپوینت (.pptx) قرار می‌گیرد.`);
                  }}
                  onNotify={notify}
                  onConfirm={askConfirm}
                />
                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('image_studio')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Karaoke & Clip Editing Studio Panel (Independent Video & Controls) */}
            <div
              id="panel_karaoke_studio"
              className={`card collapsible-panel-card ${openPanels.karaoke_studio ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.karaoke_studio}
                onClick={() => togglePanel('karaoke_studio')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('karaoke_studio');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">🎞️</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">استودیو تدوین کلیپ و زیرنویس</span>
                    <span className="collapsible-panel-sub">
                      آپلود مستقل ویدیو یا فایل صوتی، پیاده‌سازی متن در ورودی، تولید خودکار زیرنویس شبرنگ، برش و خروجی کلیپ
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span
                    className={`collapsible-panel-status ${
                      karaokeSrtText.trim() || karaokeVideoFile ? 'has-data' : ''
                    }`}
                  >
                    {isGeneratingKaraokeSrt
                      ? '⏳ در حال تولید زیرنویس...'
                      : isTranscribingKaraoke
                        ? '⏳ در حال پیاده‌سازی متن...'
                        : karaokeSrtText.trim()
                          ? 'زیرنویس آماده تدوین'
                          : karaokeVideoFile
                            ? karaokeVideoFile.name
                            : 'در انتظار ویدیو یا صوت'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.karaoke_studio ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('karaoke_studio');
                    }}
                  >
                    {openPanels.karaoke_studio ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.karaoke_studio ? 'block' : 'none' }}>
                <input
                  ref={karaokeVideoInputRef}
                  type="file"
                  accept="video/*"
                  style={{ display: 'none' }}
                  onChange={handleKaraokeVideoUpload}
                />
                <input
                  ref={karaokeAudioInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac,.opus"
                  style={{ display: 'none' }}
                  onChange={handleKaraokeVideoUpload}
                />
                {karaokeVideoPreviewUrl && (
                  <video
                    ref={karaokeVideoPreviewRef}
                    src={karaokeVideoPreviewUrl}
                    preload="auto"
                    playsInline
                    style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                  />
                )}

                <div className="karaoke-panel-top-bar">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn-single-run"
                      style={{ borderColor: '#9333ea', color: '#d8b4fe' }}
                      onClick={() => karaokeVideoInputRef.current?.click()}
                    >
                      {karaokeVideoFile && !isKaraokeAudioFile(karaokeVideoFile) ? '🎥 تغییر ویدیو' : '🎥 آپلود ویدیو'}
                    </button>
                    <button
                      type="button"
                      className="btn-single-run"
                      style={{ borderColor: '#06b6d4', color: '#67e8f9' }}
                      onClick={() => karaokeAudioInputRef.current?.click()}
                    >
                      {karaokeVideoFile && isKaraokeAudioFile(karaokeVideoFile) ? '🎧 تغییر صوت' : '🎧 آپلود صوت'}
                    </button>
                    {newsVideoFile && !karaokeVideoFile && (
                      <button
                        type="button"
                        className="btn-single-run"
                        style={{ borderColor: '#38bdf8', color: '#7dd3fc' }}
                        onClick={() => loadVideoIntoKaraokeStudio(newsVideoFile)}
                      >
                        📥 استفاده از ویدیوی باکس خبر
                      </button>
                    )}
                    {karaokeVideoFile && (
                      <>
                        <button
                          type="button"
                          className="btn-single-run"
                          disabled={isTranscribingKaraoke || isGeneratingKaraokeSrt}
                          style={{ borderColor: '#10b981', color: '#6ee7b7' }}
                          onClick={() => transcribeKaraokeVideoToInput(false)}
                        >
                          {isTranscribingKaraoke
                            ? '⏳ در حال پیاده‌سازی...'
                            : isKaraokeAudioFile(karaokeVideoFile)
                              ? '🎙️ پیاده‌سازی متن صوت در ورودی'
                              : '🎙️ پیاده‌سازی متن کلیپ در ورودی'}
                        </button>
                        <button
                          type="button"
                          className="btn-single-run"
                          disabled={isGeneratingKaraokeSrt || isTranscribingKaraoke}
                          style={{ borderColor: '#10b981', color: '#34d399', fontWeight: 'bold' }}
                          onClick={generateKaraokeSrtSubtitles}
                        >
                          {isGeneratingKaraokeSrt
                            ? '⏳ در حال ساخت زیرنویس شبرنگ...'
                            : '✨ زیرنویس شبرنگ (کارائوکه) و خروجی کلیپ'}
                        </button>
                        <button
                          type="button"
                          className="btn-copy"
                          style={{ background: '#ef4444', color: '#fff' }}
                          onClick={clearKaraokeVideo}
                        >
                          {isKaraokeAudioFile(karaokeVideoFile) ? '❌ حذف صوت' : '❌ حذف ویدیو'}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn-reset"
                      style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                      onClick={resetKaraokePanel}
                    >
                      🔄 ریست این پنل
                    </button>
                  </div>
                  <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{karaokeVideoStatus}</span>
                </div>

                <KaraokeStudio
                  embedded
                  visible
                  panelOpen={openPanels.karaoke_studio}
                  videoFile={karaokeVideoFile}
                  videoMeta={karaokeVideoMeta}
                  videoPreviewRef={karaokeVideoPreviewRef}
                  srtText={karaokeSrtText}
                  onSrtTextChange={setKaraokeSrtText}
                  onSendToTts={(text) => {
                    setTtsIncomingText({ id: Date.now(), text });
                    openPanel('persian_tts');
                    requestAnimationFrame(() => {
                      document.getElementById('panel_persian_tts')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                    notify('متن زیرنویس به استودیوی تبدیل متن به گفتار فارسی ارسال شد.');
                  }}
                  resetSignal={studioResetSignal + karaokeResetSignal}
                  sidebarHidden={sidebarHidden}
                  onToggleSidebar={toggleSidebar}
                  onClose={() => togglePanel('karaoke_studio')}
                  onNotify={notify}
                />

                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('karaoke_studio')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 5. Persian TTS Studio Panel */}
            <div
              id="panel_persian_tts"
              className={`card tts-studio-card collapsible-panel-card ${openPanels.persian_tts ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.persian_tts}
                onClick={() => togglePanel('persian_tts')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('persian_tts');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">🎙️</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">
                      استودیوی تبدیل متن به گفتار فارسی
                    </span>
                    <span className="collapsible-panel-sub">
                      ۶ گوینده طبیعی فارسی، تنظیم لحن، برش چندبخشی موج صوتی و خروجی MP3 / WAV
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span className={`collapsible-panel-status ${ttsIncomingText ? 'has-data' : ''}`}>
                    {ttsIncomingText ? 'متن آماده گویندگی' : 'تولید و تدوین صدا'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.persian_tts ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('persian_tts');
                    }}
                  >
                    {openPanels.persian_tts ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.persian_tts ? 'block' : 'none' }}>
                <PersianTtsStudio
                  newsInput={newsInput}
                  incomingText={ttsIncomingText}
                  resetSignal={studioResetSignal}
                  embedded
                  onRecordUsage={(p, u) => recordUsage(p, u, 'gemini')}
                  onNotify={notify}
                />
                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('persian_tts')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 6. Gemini Content & Podcast Lab Panel */}
            <div
              id="panel_gemini_lab"
              className={`card gemini-lab-card collapsible-panel-card ${openPanels.gemini_lab ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.gemini_lab}
                onClick={() => togglePanel('gemini_lab')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('gemini_lab');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">🌐</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">استودیو هوشمند (برای تولید پادکست یا...)</span>
                    <span className="collapsible-panel-sub">
                      پادکست یک و دو‌نفره، نقد، مناظره، گویندگی خبر، پاورپوینت کوپایلوت، سناریو ویدیو و کاروسل
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span className="collapsible-panel-status">۲ استودیو · ۱۱ فرمت</span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.gemini_lab ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('gemini_lab');
                    }}
                  >
                    {openPanels.gemini_lab ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.gemini_lab ? 'block' : 'none' }}>
                <GeminiContentLab
                  newsInput={newsInput}
                  newsImageBase64={newsImageBase64}
                  newsImageMime={newsImageMime}
                  newsVideoFrames={newsVideoFrames}
                  activePersona={activePersona}
                  projectMemory={projectMemory}
                  activeGeminiModel={activeProvider === 'gemini' ? activeModel : 'gemini-4-hydrogen'}
                  todayEstimatedTokens={userStats.todayEstimatedTokens}
                  dailyTokenLimit={userStats.geminiLimits?.tpdLimit || 1000000}
                  resetSignal={studioResetSignal}
                  embedded
                  onSendToTts={(text) => {
                    setTtsIncomingText({ id: Date.now(), text });
                    openPanel('persian_tts');
                    requestAnimationFrame(() => {
                      document.getElementById('panel_persian_tts')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                  }}
                  onSendSlideToImageTools={(draft) => {
                    if (draft.imagePrompt) {
                      setMasterPrompt(draft.imagePrompt);
                    }
                    setOverlayText(draft.title);
                    setSlideGraphicDraft(draft);
                    openPanel('image_studio');
                    requestAnimationFrame(() => {
                      document.getElementById('panel_image_studio')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                    notify(`اسلاید ${draft.slideNumber} به استودیوی تصویر منتقل شد و پرامپت عکس آن در «کارگردان بصری» قرار گرفت.`);
                  }}
                  attachedSlideImages={attachedSlideImages}
                  onAttachSlideImage={(slideNum, dataUrl) =>
                    setAttachedSlideImages((prev) => ({ ...prev, [slideNum]: dataUrl }))
                  }
                  onClearSlideImage={(slideNum) =>
                    setAttachedSlideImages((prev) => {
                      const next = { ...prev };
                      delete next[slideNum];
                      return next;
                    })
                  }
                  onRecordUsage={(p, u, prov) => recordUsage(p, u, prov)}
                  onNotify={notify}
                />
                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('gemini_lab')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>

            {/* 7. Independent AI Chat & Research Assistant Panel */}
            <div
              id="panel_ai_chat"
              className={`card ai-chat-card collapsible-panel-card ${openPanels.ai_chat ? 'is-open' : ''}`}
            >
              <div
                role="button"
                tabIndex={0}
                className="collapsible-panel-header"
                aria-expanded={openPanels.ai_chat}
                onClick={() => togglePanel('ai_chat')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('ai_chat');
                  }
                }}
              >
                <div className="collapsible-panel-main">
                  <span className="panel-icon-box" aria-hidden="true">💬</span>
                  <div className="collapsible-panel-titles">
                    <span className="collapsible-panel-title">چت با دستیار هوشمند</span>
                    <span className="collapsible-panel-sub">
                      پرسش‌وپاسخ چندنوبتی درباره هر موضوعی، جستجوی زنده وب، تحلیل تصویر و انتخاب موتور هوش مصنوعی
                    </span>
                  </div>
                </div>
                <div className="collapsible-panel-meta">
                  <span className={`collapsible-panel-status ${aiChatMsgCount > 0 ? 'has-data' : ''}`}>
                    {aiChatMsgCount > 0 ? `${aiChatMsgCount.toLocaleString('fa-IR')} پیام` : 'آماده گفت‌وگو'}
                  </span>
                  <button
                    type="button"
                    className={`btn-panel-collapse ${openPanels.ai_chat ? 'is-open' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePanel('ai_chat');
                    }}
                  >
                    {openPanels.ai_chat ? '🔼 بستن پنل' : '◀ باز کردن'}
                  </button>
                </div>
              </div>

              <div className="collapsible-panel-body" style={{ display: openPanels.ai_chat ? 'block' : 'none' }}>
                <AiChatPanel
                  newsInput={newsInput}
                  activePersona={activePersona}
                  activeProvider={activeProvider}
                  activeModel={activeModel}
                  resetSignal={studioResetSignal}
                  onSendToNewsInput={(text) => {
                    setNewsInput(text);
                    notify('متن پاسخ با موفقیت در کادر ورودی خبر قرار گرفت.');
                    requestAnimationFrame(() => {
                      document.getElementById('newsInput')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    });
                  }}
                  onSendToTts={(text) => {
                    setTtsIncomingText({ id: Date.now(), text });
                    openPanel('persian_tts');
                    requestAnimationFrame(() => {
                      document.getElementById('panel_persian_tts')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                  }}
                  onRecordUsage={(p, u, prov) => recordUsage(p, u, prov)}
                  onNotify={notify}
                  onMessagesCountChange={setAiChatMsgCount}
                />
                <div className="panel-body-footer">
                  <button
                    type="button"
                    className="btn-panel-collapse is-open"
                    onClick={() => togglePanel('ai_chat')}
                  >
                    🔼 بستن این پنل
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Left Sidebar */}
        <LeftSidebar
          currentAccount={currentAccount}
          currentHandle={currentHandle}
          activePersona={activePersona}
          onSavePersona={(updated) => {
            setPersonas((prev) => {
              const next = { ...prev, [currentAccount]: updated };
              localStorage.setItem(STORAGE_KEYS.PERSONAS, JSON.stringify(next));
              return next;
            });
          }}
          onResetPersona={() => {
            setPersonas((prev) => {
              const next = {
                ...prev,
                [currentAccount]: JSON.parse(JSON.stringify(DEFAULT_PERSONAS[currentAccount])),
              };
              localStorage.setItem(STORAGE_KEYS.PERSONAS, JSON.stringify(next));
              return next;
            });
          }}
          scheduleText={schedule}
          projectMemory={projectMemory}
          onUpdateMemoryField={updateMemoryField}
          onRunSection={(sec, isRew) => executeGeneration('single', sec, isRew)}
          history={history}
          onSelectHistory={(entry) => {
            setCurrentAccount(entry.account || 1);
            if (entry.data) applyDashboardData(entry.data);
          }}
          onClearHistory={() => {
            askConfirm('آیا تاریخچه پاک شود؟', () => {
              localStorage.removeItem(STORAGE_KEYS.HISTORY);
              setHistory([]);
            });
          }}
          userStats={userStats}
          onResetStats={() => {
            askConfirm('آیا مطمئن هستید که می‌خواهید آمار مصرف را صفر کنید؟', () => {
              const fresh = createInitialStats();
              localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(fresh));
              setUserStats(fresh);
            });
          }}
          onUpdateGeminiLimits={(nextLimits: GeminiQuotaLimits) => {
            setUserStats((prev) => {
              const next = { ...prev, geminiLimits: nextLimits };
              localStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(next));
              return next;
            });
          }}
          resetSignal={studioResetSignal}
        />
      </div>
    </div>
  );
}
