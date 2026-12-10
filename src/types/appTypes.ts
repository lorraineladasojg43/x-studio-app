export type AiProvider = 'gemini' | 'groq';

export type ChatEngineProvider = 'gemini' | 'groq' | 'openai' | 'anthropic' | 'xai' | 'deepseek';

export type ThemeName = 'theme-dark' | 'theme-light' | 'theme-navy' | 'theme-gray';

export type SectionKey =
  | 'posts'
  | 'quotes'
  | 'comments'
  | 'overlays'
  | 'hashtags'
  | 'emojis'
  | 'ai_suggestions'
  | 'schedule'
  | 'image_prompt';

export interface PersonaConfig {
  name: string;
  audience: string;
  tone: string;
  vocabularyStyle: string;
  emotionalLevel: string;
  engagementStrategy: string;
  hookStyle: string;
  forbiddenPatterns: string;
}

export interface ProjectMemory {
  preferredWords: string;
  forbiddenWords: string;
  preferredHashtags: string;
  keyPeople: string;
  permanentInstructions: string;
}

export interface ImagePromptData {
  image_prompt_report: string;
  image_master_prompt: string;
  variants: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
}

export interface DashboardData {
  posts: string[];
  quotes: string[];
  comments: string[];
  overlays: string[];
  hashtags: string;
  emojis: string;
  ai_suggestions: string;
  schedule: string;
  image_prompt?: ImagePromptData;
  top_overlay_text?: string;
}

export interface HistoryEntry {
  id: number;
  time: string;
  snippet: string;
  account: number;
  data: DashboardData;
}

export interface TokenUsagePayload {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens: number;
  isExact?: boolean;
  provider?: AiProvider;
  modelUsed?: string;
}

export interface GeminiQuotaLimits {
  tpmLimit: number;
  hourTokensLimit: number;
  tpdLimit: number;
  rpmLimit: number;
  hourRequestsLimit: number;
  rpdLimit: number;
}

export interface UserStats {
  totalPromptsWeek: number;
  todayPrompts: number;
  todayApiRequests: number;
  todayEstimatedTokens: number;
  todayPromptTokens?: number;
  todayCompletionTokens?: number;
  hourTokens: number;
  hourRequests: number;
  minTokens?: number;
  minRequests?: number;
  lastMinuteKey?: string;
  lastRequestTokens?: {
    prompt: number;
    completion: number;
    total: number;
    isExact: boolean;
    model: string;
    provider: AiProvider;
    time: string;
  } | null;
  geminiLimits?: GeminiQuotaLimits;
  lastDate: string;
  lastHour: number;
  weeklyData: number[];
  groqUsage: {
    minTokens: number;
    dayTokens: number;
    minRequests: number;
    dayRequests: number;
    lastDate: string;
    lastMinuteKey: string;
  };
}

export interface KaraokeCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface KaraokeTimelineSegment {
  id: string;
  start: number;
  end: number;
  kept: boolean;
}

export const PROVIDER_MODELS: Record<AiProvider, Array<{ value: string; label: string }>> = {
  gemini: [
    { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (سریع و پایدار • پیشنهادی)' },
    { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (فوق‌سریع و سبک)' },
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { value: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
    { value: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen Fast (پاسخ فوری)' },
    { value: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen Deep (تحلیل عمیق)' },
  ],
  groq: [
    { value: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (پیش‌فرض / تحلیل دقیق)' },
    { value: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (سریع و سبک)' },
    { value: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (تحلیل و چندزبانه)' },
  ],
};

export const STORAGE_KEYS = {
  ACTIVE_PROVIDER: 'active_ai_provider_v3',
  ACTIVE_MODEL_BY_PROVIDER: 'active_ai_model_by_provider_v3',
  STATS: 'user_app_stats_v2',
  THEME: 'app_theme',
  PERSONAS: 'x_personas_v2',
  HANDLES: 'x_account_handles',
  HISTORY: 'workflow_history',
  MEMORY: 'x_project_memory',
  SIDEBAR_HIDDEN: 'x_sidebar_hidden',
};

export const DEFAULT_HANDLES: Record<number, string> = {
  1: '@JournalistAccount',
  2: '@ViralAccount',
  3: '@HumanStoryAccount',
  4: '@LiteraryAccount',
  5: '@StreetVoiceAccount',
  6: '@HumanRightsAccount',
};

export const ACCOUNT_TAB_LABELS: Record<number, string> = {
  1: '🔹 ۱. ژورنالیستی رسمی',
  2: '🔥 ۲. وایرال / جنجالی',
  3: '🌱 ۳. روایت انسانی / میدانی',
  4: '📜 ۴. ادبی / فاخر',
  5: '🗣️ ۵. عامیانه / محاوره‌ای',
  6: '✊ ۶. حقوق بشری / دادخواهی',
};

export const DEFAULT_PERSONAS: Record<number, PersonaConfig> = {
  1: {
    name: 'ژورنالیستی رسمی',
    audience: 'نخبگان سیاسی، خبرنگاران، تحلیلگران و مخاطبان جدی اخبار',
    tone: 'جدی، موثق، تحلیلی و متکی بر آمار و اخبار رسمی',
    vocabularyStyle: 'رسمی، استاندارد مطبوعاتی، دقیق و بدون اغراق',
    emotionalLevel: 'کم (کنترل‌شده و حرفه‌ای)',
    engagementStrategy: 'ارائه فکت، تحلیل پیامدها و پرسش‌های کلیدی تحلیلی',
    hookStyle: 'تیتر خبری قاطع، آمار تکان‌دهنده یا نقل‌قول کلیدی',
    forbiddenPatterns: 'شعارزدگی، ایموجی زیاد، لحن محاوره یا قضاوت‌های احساسی',
  },
  2: {
    name: 'وایرال / جنجالی',
    audience: 'کاربران فعال و پرشتاب شبکه‌های اجتماعی، نسل جوان و افکار عمومی',
    tone: 'جذاب، قاطع، تحریک‌کننده افکار و چالش‌برانگیز',
    vocabularyStyle: 'کوتاه، کوبنده، امروزی و پرانرژی',
    emotionalLevel: 'بالا (هیجانی و برانگیزاننده)',
    engagementStrategy: 'ایجاد دوقطبی فکری، پرسش‌های چالشی و دعوت به ریتوییت',
    hookStyle: 'قلاب شوکه‌کننده در خط اول، افشاگری یا تضاد آشکار',
    forbiddenPatterns: 'جملات طولانی و خسته‌کننده، مقدمه‌چینی، لحن خنثی',
  },
  3: {
    name: 'روایت انسانی / میدانی',
    audience: 'عموم مردم، فعالان مدنی و مخاطبان همدل با سرگذشت انسان‌ها',
    tone: 'داستانی، عاطفی، صمیمی و تمرکز بر بعد انسانی رویدادها',
    vocabularyStyle: 'توصیفی، ملموس، صمیمی و تصویرساز',
    emotionalLevel: 'بالا (همدلانه و عمیق)',
    engagementStrategy: 'همذات‌پنداری مخاطب با سوژه و برجسته‌سازی درد یا امید انسانی',
    hookStyle: 'شروع با یک صحنه عینی، نام یک انسان یا جزئیات ملموس میدانی',
    forbiddenPatterns: 'آمار خشک و بی‌روح، لحن اداری یا بی‌تفاوت',
  },
  4: {
    name: 'ادبی / فاخر',
    audience: 'فرهیختگان، نویسندگان، علاقه‌مندان به ادبیات و تاریخ',
    tone: 'استوار، فاخر، سنگین و عمیق با نگاه تاریخی و فلسفی',
    vocabularyStyle: 'واژگان نغز، استعاره‌های بلیغ و نثر ادبی و آهنگین',
    emotionalLevel: 'متوسط رو به بالا (حماسی و عمیق)',
    engagementStrategy: 'الهام‌بخشی، ماندگاری در ذهن و بازنشر به عنوان جمله قصار',
    hookStyle: 'جمله قصار، استعاره تاریخی یا تصویرسازی شاعرانه',
    forbiddenPatterns: 'عامیانه‌نویسی، واژگان سخیف یا روزمره، اختصارات بازاری',
  },
  5: {
    name: 'عامیانه / محاوره‌ای',
    audience: 'توده مردم، کاربران عادی توییتر و نسل جدید',
    tone: 'زبان روزمره مردم، ساده، صمیمی، بی‌پرده و روان',
    vocabularyStyle: 'محاوره‌ای معیار، اصطلاحات روزمره مردم کوچه و بازار',
    emotionalLevel: 'متوسط (صمیمی و خودمانی)',
    engagementStrategy: 'گفت‌وگوی مستقیم با مخاطب انگار با یک دوست صحبت می‌شود',
    hookStyle: 'سوال خودمانی، کنایه هوشمندانه یا واکنش طبیعی به خبر',
    forbiddenPatterns: 'کلمات کتابی و ثقیل، لحن از بالا به پایین یا سخنرانی رسمی',
  },
  6: {
    name: 'حقوق بشری / دادخواهی',
    audience: 'نهادهای بین‌المللی، فعالان حقوق بشر، خانواده‌های دادخواه و افکار عمومی جهانی',
    tone: 'مستند، مطالبه‌گر، قاطع و مبتنی بر اصول حقوق بشر',
    vocabularyStyle: 'حقوقی-مدنی، دقیق، مستند و دادخواهانه',
    emotionalLevel: 'متوسط (ترکیب استدلال حقوقی و وجدان انسانی)',
    engagementStrategy: 'مطالبه پاسخگویی، مستندسازی نقض حقوق و فراخوان همبستگی',
    hookStyle: 'نام قربانی/زندانی، ماده نقض‌شده حقوق بشر یا هشدار فوری',
    forbiddenPatterns: 'توجیه خشونت، ابهام در مسئولیت نقض حقوق، لحن طنز',
  },
};

export const SECTION_META: Record<
  SectionKey,
  { limit: string | null; isInput: boolean; spec: string }
> = {
  posts: { limit: '۲۵۰ کاراکتر', isInput: false, spec: '3 complete X post options (~250 chars max each)' },
  quotes: {
    limit: '۱۸۰ کاراکتر',
    isInput: false,
    spec: '3 quote-tweet captions (~180 chars max each) adding fresh angle, not repeating input',
  },
  comments: {
    limit: '۱۲۰ کاراکتر',
    isInput: false,
    spec: '3 insightful reply/comment options (~120 chars max each)',
  },
  overlays: { limit: '۷ کلمه', isInput: false, spec: '3 punchy image overlay phrases (max 7 words each)' },
  hashtags: {
    limit: null,
    isInput: false,
    spec: 'Top trending hashtags + MUST preserve ALL existing #hashtags from input + inject Project Memory preferred hashtags',
  },
  emojis: {
    limit: null,
    isInput: false,
    spec: '8-15 diverse, context-matched emojis (no repetitive icons)',
  },
  ai_suggestions: {
    limit: null,
    isInput: false,
    spec: 'ONLY full untruncated texts of best combination (no explanation): 📌 پست برنده: ...\n💬 کوت برنده: ...\n💭 کامنت برنده: ...\n🖼️ متنواره برنده: ...',
  },
  schedule: {
    limit: null,
    isInput: false,
    spec: 'STRICTLY PERSIAN. Germany CET/CEST base (NEVER write "به وقت آلمان"). Remaining peak hours today from current time & tomorrow peak hours formatted as:\n• امروز (DAY):\n  - ایران: ...\n  - اروپا: ...\n  - آمریکا شمالی: ...\n• فردا (NEXT_DAY):\n  - ایران: ...\n  - اروپا: ...\n  - آمریکا شمالی: ...',
  },
  image_prompt: {
    limit: null,
    isInput: true,
    spec: 'Visual Director Pro JSON: {"image_prompt_report": "Persian markdown report with ### 🔍 ۱. تحلیل محتوا, ### 🎨 ۲. استراتژی بصری و استایل, ### 🎬 ۳. کارگردانی بصری و ارجاع به تصویر ضمیمه, ### ✍️ ۴. متنواره و تیتر هوشمند", "image_master_prompt": "English prompt with Subject, Emotion, Camera, Lighting, Text on image: [Title from sec 4], Aspect ratio, Ultra realistic, No watermark", "variants": {"A":"Prompt A (Breaking News): ...","B":"Prompt B (Human Story): ...","C":"Prompt C (Editorial Magazine): ...","D":"Prompt D (Viral X): ..."}}',
  },
};

export const STRICT_GROUNDING_SYSTEM_PROMPT = `You are a factual, strictly grounded content assistant.
CRITICAL ANTI-HALLUCINATION & NON-CRITICAL RULES:
1. Ground every fact, claim, name, date, number, quote, or event strictly in the provided input/context. Never invent, guess, extrapolate, or fabricate facts, statistics, events, or quotes absent from the source input.
2. Do NOT adopt a critical, judgmental, scolding, or nitpicking tone unless explicitly requested by the user or persona. Keep outputs factual, objective, constructive, and aligned with the requested persona and input context.
3. If details are missing from the source input, do not invent specifics; stay faithful to what is given.`;

export type DeckThemeName = 'navy_gold' | 'editorial_dark' | 'clean_sky' | 'crimson_news';
export type SlideDeckFormat = 'detailed' | 'presenter';
export type SlideDeckLength = 'short' | 'default' | 'long';

export interface SlideOutlineItem {
  slideNumber: number;
  title: string;
  summary: string;
  layout: string;
}

export type SlideTextAlign = 'auto' | 'right' | 'center' | 'left';

export interface SlideTextStyle {
  fontFamily?: string;
  titleScale?: number;
  bodyScale?: number;
  titleColor?: string;
  bodyColor?: string;
  textAlign?: SlideTextAlign;
  titleBold?: boolean;
  bodyBold?: boolean;
}

export interface PowerPointSlideItem {
  slideNumber: number;
  title: string;
  layout: string;
  bullets: string[];
  imagePrompt: string;
  imageSearchQuery?: string;
  visualIdeaFa: string;
  speakerNotes: string;
  imageDataUrl?: string;
  imageSourceTitle?: string;
  imageCandidates?: Array<{ dataUrl: string; sourceTitle: string }>;
  visualCardDataUrl?: string;
  textStyle?: SlideTextStyle;
}

export interface PowerPointDeckData {
  deckTitle: string;
  deckSubtitle: string;
  themeName: DeckThemeName;
  copilotPrompt: string;
  defaultTextStyle?: SlideTextStyle;
  slides: PowerPointSlideItem[];
}

export interface SlideGraphicDraft {
  id: number;
  slideNumber: number;
  title: string;
  subtitle: string;
  visualIdeaFa: string;
  imagePrompt: string;
  accentColor: string;
  bgStartColor: string;
  bgEndColor: string;
}


