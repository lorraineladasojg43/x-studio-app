import React, { useEffect, useRef, useState } from 'react';
import {
  AiProvider,
  ChatEngineProvider,
  PersonaConfig,
  TokenUsagePayload,
} from '../types/appTypes';
import {
  AiCapabilities,
  ChatSourceLink,
  ChatTurnPayload,
  callAiChat,
  fetchAiCapabilities,
} from '../utils/apiClient';

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  providerUsed?: ChatEngineProvider;
  modelUsed?: string;
  imagePreviewUrl?: string;
  imageBase64?: string;
  imageMime?: string;
  sources?: ChatSourceLink[];
  notice?: string;
  isError?: boolean;
  retryPromptText?: string;
}

type ChatRolePreset =
  | 'general'
  | 'news_analyst'
  | 'active_persona'
  | 'translator'
  | 'creative'
  | 'tech_code';

interface ChatModelOption {
  id: string;
  provider: ChatEngineProvider;
  groupLabel: string;
  model: string;
  label: string;
  supportsVision: boolean;
}

const CHAT_MODEL_OPTIONS: ChatModelOption[] = [
  {
    id: 'gemini:gemini-4-hydrogen',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (جمینای هوشمند - پیش‌فرض)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-4-hydrogen-low',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen-low',
    label: 'Gemini 4 Hydrogen Fast (سریع و سبک)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-4-hydrogen-high',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen-high',
    label: 'Gemini 4 Hydrogen Deep (تحلیل عمیق و استدلال)',
    supportsVision: true,
  },
  {
    id: 'gemini:gemini-3.1-flash-lite',
    provider: 'gemini',
    groupLabel: 'Google Gemini',
    model: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash-Lite (پاسخ فوق‌سریع)',
    supportsVision: true,
  },
];

const EXTERNAL_AI_ENGINES: Array<{
  id: string;
  label: string;
  url: string;
  accentClass: string;
}> = [
  {
    id: 'copilot',
    label: '🪟 Copilot',
    url: 'https://copilot.microsoft.com/',
    accentClass: 'is-copilot',
  },
  {
    id: 'chatgpt',
    label: '🤖 ChatGPT',
    url: 'https://chatgpt.com/',
    accentClass: 'is-chatgpt',
  },
  {
    id: 'grok',
    label: '⚡ Grok',
    url: 'https://grok.com/',
    accentClass: 'is-grok',
  },
  {
    id: 'perplexity',
    label: '🔎 Perplexity',
    url: 'https://www.perplexity.ai/',
    accentClass: 'is-perplexity',
  },
];

const CHAT_ROLE_PRESETS: Array<{ value: ChatRolePreset; label: string }> = [
  { value: 'general', label: '🌐 دستیار آزاد همه‌کاره (هر موضوعی)' },
  { value: 'news_analyst', label: '📰 سردبیر، پژوهشگر و تحلیلگر خبر' },
  { value: 'active_persona', label: '🎭 همسو با پرسونای اکانت فعال' },
  { value: 'translator', label: '🌍 مترجم و ویراستار حرفه‌ای فارسی' },
  { value: 'creative', label: '✍️ نویسنده، ایده‌پرداز و فیلم‌نامه‌نویس' },
  { value: 'tech_code', label: '💻 دستیار فنی، برنامه‌نویسی و فناوری' },
];

const STARTER_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: '💡 توضیح ساده یک موضوع',
    prompt: 'این موضوع را به زبان ساده، دقیق و ساختاریافته برای من توضیح بده: ',
  },
  {
    label: '🔍 تحلیل جامع یک رویداد',
    prompt: 'ابعاد، دلایل، پیامدها و سناریوهای پیش‌روی این موضوع را بی‌طرفانه و دقیق تحلیل کن: ',
  },
  {
    label: '✍️ ویرایش و ارتقای متن',
    prompt: 'متن زیر را از نظر نگارشی، وضوح و جذابیت بازنویسی حرفه‌ای کن:\n\n',
  },
  {
    label: '🎯 ایده‌پردازی محتوا',
    prompt: 'برای موضوع زیر ۵ ایده خلاقانه، زاویه دید تازه و تیتر جذاب پیشنهاد بده:\n\n',
  },
];

const CHAT_STORAGE_KEY = 'ai_free_chat_history_v1';

const PROVIDER_CAPABILITY_KEY: Record<ChatEngineProvider, keyof AiCapabilities> = {
  gemini: 'geminiAvailable',
  groq: 'groqAvailable',
  openai: 'openaiAvailable',
  anthropic: 'anthropicAvailable',
  xai: 'xaiAvailable',
  deepseek: 'deepseekAvailable',
};

const PROVIDER_SECRET_LABEL: Record<ChatEngineProvider, string> = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  xai: 'XAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};

interface AiChatPanelProps {
  newsInput: string;
  activePersona: PersonaConfig;
  activeProvider: AiProvider;
  activeModel: string;
  resetSignal?: number;
  onSendToNewsInput: (text: string) => void;
  onSendToTts: (text: string) => void;
  onRecordUsage: (
    prompts: number,
    usageOrTokens: number | TokenUsagePayload,
    providerOverride?: AiProvider
  ) => void;
  onNotify: (msg: string) => void;
  onMessagesCountChange?: (count: number) => void;
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  newsInput,
  activePersona,
  activeProvider,
  activeModel,
  resetSignal = 0,
  onSendToNewsInput,
  onSendToTts,
  onRecordUsage,
  onNotify,
  onMessagesCountChange,
}) => {
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => {
    try {
      const raw = localStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore invalid storage
    }
    return [];
  });

  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    const candidate = `${activeProvider}:${activeModel}`;
    return CHAT_MODEL_OPTIONS.some((o) => o.id === candidate) ? candidate : 'gemini:gemini-4-hydrogen';
  });
  const [rolePreset, setRolePreset] = useState<ChatRolePreset>('general');
  const [customSystemPrompt, setCustomSystemPrompt] = useState<string>('');
  const [showCustomSystem, setShowCustomSystem] = useState<boolean>(false);
  const [useWebSearch, setUseWebSearch] = useState<boolean>(false);

  const [inputText, setInputText] = useState<string>('');
  const [pendingImage, setPendingImage] = useState<{
    base64: string;
    mime: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<AiCapabilities>({
    geminiAvailable: true,
    groqAvailable: false,
    openaiAvailable: false,
    anthropicAvailable: false,
    xaiAvailable: false,
    deepseekAvailable: false,
  });

  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchAiCapabilities()
      .then((cap) => setCapabilities(cap))
      .catch(() => {});
  }, []);

  useEffect(() => {
    onMessagesCountChange?.(messages.length);
    try {
      const serializable = messages.slice(-40).map((m) => ({
        ...m,
        imageBase64: undefined,
        imagePreviewUrl: undefined,
      }));
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, onMessagesCountChange]);

  useEffect(() => {
    const el = chatFeedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isSending]);

  useEffect(() => {
    if (resetSignal > 0) {
      setMessages([]);
      setInputText('');
      setPendingImage(null);
      localStorage.removeItem(CHAT_STORAGE_KEY);
    }
  }, [resetSignal]);

  const currentModelOpt =
    CHAT_MODEL_OPTIONS.find((m) => m.id === selectedModelId) || CHAT_MODEL_OPTIONS[0];
  const isSelectedEngineReady = capabilities[PROVIDER_CAPABILITY_KEY[currentModelOpt.provider]];

  const buildChatSystemInstruction = (): string => {
    const baseLang =
      'Respond clearly, accurately, and naturally in the user’s language (defaulting to fluent Iranian Persian / فارسی when the user writes in Persian). Be genuinely helpful on ANY topic asked.';
    let presetInstruction = '';
    switch (rolePreset) {
      case 'news_analyst':
        presetInstruction =
          'You are an experienced news editor, researcher, and factual analyst. Distinguish verified facts from speculation, structure insights cleanly, and keep a balanced journalistic tone.';
        break;
      case 'active_persona':
        presetInstruction = `Adopt the active account persona when crafting responses: Name="${activePersona.name}", Audience="${activePersona.audience}", Tone="${activePersona.tone}", Vocabulary="${activePersona.vocabularyStyle}", Emotional Level="${activePersona.emotionalLevel}".`;
        break;
      case 'translator':
        presetInstruction =
          'You are an expert literary and journalistic translator and Persian editor. Deliver accurate, natural, well-punctuated Persian translations and refinements.';
        break;
      case 'creative':
        presetInstruction =
          'You are a creative writer, scriptwriter, and strategist. Offer original angles, vivid hooks, and well-crafted writing.';
        break;
      case 'tech_code':
        presetInstruction =
          'You are a senior software engineer and technical mentor. Give practical, accurate technical explanations and clean code when relevant.';
        break;
      case 'general':
      default:
        presetInstruction =
          'You are a knowledgeable, versatile AI assistant capable of answering questions, brainstorming, explaining concepts, summarizing texts, analyzing images, and solving problems across every domain.';
        break;
    }

    const custom = customSystemPrompt.trim();
    return custom
      ? `${baseLang}\n${presetInstruction}\nAdditional user instructions:\n${custom}`
      : `${baseLang}\n${presetInstruction}`;
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = String(ev.target?.result || '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setPendingImage({
          base64: dataUrl.slice(commaIdx + 1),
          mime: file.type || 'image/jpeg',
          previewUrl: dataUrl,
          name: file.name,
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const sendMessageWithEngine = async (
    overrideText?: string,
    overrideModelOpt?: ChatModelOption
  ) => {
    const targetOpt = overrideModelOpt || currentModelOpt;
    const trimmed = (overrideText !== undefined ? overrideText : inputText).trim();
    const imgToSend = overrideText !== undefined ? null : pendingImage;

    if (!trimmed && !imgToSend) {
      onNotify('لطفاً پیام یا سوال خود را بنویسید (یا تصویری پیوست کنید).');
      return;
    }

    const nowTime = new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    const promptText = trimmed || 'این تصویر را بررسی و توضیح بده.';

    let nextHistory: ChatMessageItem[];
    if (overrideText !== undefined) {
      nextHistory = [
        ...messages.filter((m) => !m.isError),
        {
          id: `u_${Date.now()}`,
          role: 'user',
          text: promptText,
          time: nowTime,
        },
      ];
      setMessages(nextHistory);
    } else {
      const userMsg: ChatMessageItem = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: promptText,
        time: nowTime,
        imagePreviewUrl: imgToSend?.previewUrl,
        imageBase64: imgToSend?.base64,
        imageMime: imgToSend?.mime,
      };
      nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInputText('');
      setPendingImage(null);
    }

    setIsSending(true);

    try {
      const payloadMessages: ChatTurnPayload[] = nextHistory
        .filter((m) => !m.isError)
        .map((m) => ({
          role: m.role,
          text: m.text,
          imageBase64: m.imageBase64,
          imageMime: m.imageMime,
        }));

      const res = await callAiChat({
        provider: targetOpt.provider,
        model: targetOpt.model,
        systemInstruction: buildChatSystemInstruction(),
        messages: payloadMessages,
        useWebSearch: targetOpt.provider === 'gemini' ? useWebSearch : false,
      });

      if (res.providerUsed === 'gemini' || res.providerUsed === 'groq') {
        onRecordUsage(
          1,
          res.usage
            ? { ...res.usage, provider: res.providerUsed, modelUsed: res.modelUsed }
            : 350,
          res.providerUsed
        );
      }

      const assistantMsg: ChatMessageItem = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: res.text,
        time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        providerUsed: res.providerUsed,
        modelUsed: res.modelUsed,
        sources: res.sources,
        notice: res.fallbackNotice,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      const errMsg: ChatMessageItem = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: err?.message || 'خطا در دریافت پاسخ.',
        time: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        isError: true,
        retryPromptText: targetOpt.provider !== 'gemini' ? promptText : undefined,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsSending(false);
    }
  };

  const copySingleMsg = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId((cur) => (cur === id ? null : cur)), 1500);
    });
  };

  const copyEntireTranscript = () => {
    if (messages.length === 0) {
      onNotify('گفت‌وگویی برای کپی وجود ندارد.');
      return;
    }
    const formatted = messages
      .map((m) => `${m.role === 'user' ? '👤 کاربر' : `🤖 ${m.modelUsed || 'هوش مصنوعی'}`} (${m.time}):\n${m.text}`)
      .join('\n\n────────────────\n\n');
    navigator.clipboard.writeText(formatted).then(() => {
      onNotify('کل متن گفت‌وگو در حافظه کپی شد.');
    });
  };

  const clearChat = () => {
    setMessages([]);
    setPendingImage(null);
    localStorage.removeItem(CHAT_STORAGE_KEY);
    onNotify('تاریخچه چت پاک شد.');
  };

  const bringNewsToChat = () => {
    const clean = newsInput.trim();
    if (!clean) {
      onNotify('کادر ورودی خبر در بالا خالی است.');
      return;
    }
    setInputText((prev) =>
      prev.trim()
        ? `${prev.trim()}\n\nمتن خبر:\n${clean}`
        : `درباره این متن چه تحلیلی داری یا چطور می‌تونیم ازش استفاده کنیم؟\n\n${clean}`
    );
  };

  const handleExternalEngineLaunch = (engineLabel: string) => {
    const lastNonErrorMsg = [...messages].reverse().find((m) => !m.isError)?.text || '';
    const textToCopy = inputText.trim() || lastNonErrorMsg || newsInput.trim();
    if (textToCopy) {
      navigator.clipboard.writeText(textToCopy).then(
        () => onNotify(`متن پیام کپی شد و ${engineLabel} در تب جدید باز شد (فقط Paste کنید).`),
        () => onNotify(`${engineLabel} در تب جدید باز شد.`)
      );
    } else {
      onNotify(`${engineLabel} در تب جدید باز شد.`);
    }
  };

  const isOptionAvailable = (opt: ChatModelOption) =>
    capabilities[PROVIDER_CAPABILITY_KEY[opt.provider]];

  return (
    <div className="ai-chat-panel-wrap">
      {/* Controls Bar */}
      <div className="ai-chat-controls-bar">
        <div className="ai-chat-control-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <label className="ai-chat-label" htmlFor="aiChatModelSelect">
              🧠 موتور و مدل هوش مصنوعی:
            </label>
            <span
              className={`ai-chat-engine-status ${isSelectedEngineReady ? 'is-ready' : 'is-needs-key'}`}
              title={
                isSelectedEngineReady
                  ? 'این موتور به API متصل و آماده پاسخ‌گویی مستقیم است'
                  : `برای اتصال مستقیم این موتور، کلید ${PROVIDER_SECRET_LABEL[currentModelOpt.provider]} را در Settings > Secrets اضافه کنید`
              }
            >
              {isSelectedEngineReady
                ? '✅ آماده پاسخ مستقیم'
                : `🔑 نیازمند ${PROVIDER_SECRET_LABEL[currentModelOpt.provider]}`}
            </span>
          </div>
          <select
            id="aiChatModelSelect"
            className="select-style ai-chat-select"
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
          >
            {CHAT_MODEL_OPTIONS.map((opt) => {
              const ready = isOptionAvailable(opt);
              return (
                <option key={opt.id} value={opt.id}>
                  {ready ? `✅ ${opt.label}` : `🔑 ${opt.label} (نیازمند کلید API)`}
                </option>
              );
            })}
          </select>
        </div>

        <div className="ai-chat-control-group">
          <label className="ai-chat-label" htmlFor="aiChatRoleSelect">
            🎭 نقش و سبک پاسخ‌دهی:
          </label>
          <select
            id="aiChatRoleSelect"
            className="select-style ai-chat-select"
            value={rolePreset}
            onChange={(e) => setRolePreset(e.target.value as ChatRolePreset)}
          >
            {CHAT_ROLE_PRESETS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="ai-chat-toolbar-btns">
          {currentModelOpt.provider === 'gemini' && (
            <label className="ai-chat-web-toggle" title="استفاده از جستجوی زنده گوگل برای موضوعات روز و بررسی لینک‌ها">
              <input
                type="checkbox"
                checked={useWebSearch}
                onChange={(e) => setUseWebSearch(e.target.checked)}
              />
              <span>🔍 جستجوی زنده وب</span>
            </label>
          )}
          <button
            type="button"
            className="btn-copy"
            onClick={() => setShowCustomSystem((v) => !v)}
          >
            ⚙️ دستورالعمل دلخواه
          </button>
          <button
            type="button"
            className="btn-single-run"
            onClick={bringNewsToChat}
            title="آوردن متن فعلی کادر ورودی خبر به داخل کادر پیام چت"
          >
            📥 آوردن متن خبر
          </button>
          <button
            type="button"
            className="btn-copy"
            onClick={copyEntireTranscript}
            disabled={messages.length === 0}
          >
            📋 کپی کل چت
          </button>
          <button
            type="button"
            className="btn-copy"
            style={{ background: '#dc2626', color: '#fff' }}
            onClick={clearChat}
            disabled={messages.length === 0 && !pendingImage}
          >
            🗑️ پاک کردن چت
          </button>
        </div>
      </div>

      {showCustomSystem && (
        <div className="ai-chat-system-box">
          <label style={{ fontSize: '0.76rem', color: '#fdba74', fontWeight: 700, display: 'block', marginBottom: 4 }}>
            دستورالعمل اختصاصی برای هوش مصنوعی در این چت (اختیاری):
          </label>
          <textarea
            className="ai-chat-system-textarea"
            rows={2}
            placeholder="مثلاً: همیشه پاسخ‌ها را با مثال عملی و جمع‌بندی بولت‌پوینت بده..."
            value={customSystemPrompt}
            onChange={(e) => setCustomSystemPrompt(e.target.value)}
          />
        </div>
      )}

      {/* Messages Feed */}
      <div ref={chatFeedRef} className="ai-chat-messages">
        {messages.length === 0 ? (
          <div className="ai-chat-empty-state">
            <div className="ai-chat-empty-title">
              💬 محیط گفت‌وگوی آزاد با جمینای
            </div>
            <p className="ai-chat-empty-desc">
              درباره هر موضوعی بپرسید و مدل دلخواه جمینای را از منوی بالا انتخاب کنید؛ همچنین از نوار پایین می‌توانید پیام را با یک کلیک به Copilot، ChatGPT، Grok یا Perplexity بفرستید.
            </p>
            <div className="ai-chat-starters">
              {STARTER_PROMPTS.map((sp) => (
                <button
                  key={sp.label}
                  type="button"
                  className="ai-chat-starter-btn"
                  onClick={() => setInputText(sp.prompt)}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`ai-chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-assistant'} ${
                msg.isError ? 'is-error' : ''
              }`}
            >
              <div className="ai-chat-bubble-head">
                <span className="ai-chat-sender">
                  {msg.role === 'user' ? '👤 شما' : `🤖 ${msg.modelUsed || 'هوش مصنوعی'}`}
                </span>
                <span className="ai-chat-time">{msg.time}</span>
              </div>

              {msg.notice && <div className="ai-chat-notice">ℹ️ {msg.notice}</div>}

              {msg.imagePreviewUrl && (
                <div style={{ marginBottom: 8 }}>
                  <img
                    src={msg.imagePreviewUrl}
                    alt="تصویر پیوست‌شده"
                    style={{ maxHeight: 160, maxWidth: '100%', borderRadius: 6, border: '1px solid #334155' }}
                  />
                </div>
              )}

              <div className="ai-chat-bubble-body">{msg.text}</div>

              {msg.isError && msg.retryPromptText && (
                <div className="ai-chat-msg-actions">
                  <button
                    type="button"
                    className="btn-single-run"
                    disabled={isSending}
                    onClick={() => {
                      setSelectedModelId('gemini:gemini-4-hydrogen');
                      sendMessageWithEngine(msg.retryPromptText, CHAT_MODEL_OPTIONS[0]);
                    }}
                  >
                    ⚡ پرسیدن همین سوال با Gemini 4
                  </button>
                </div>
              )}

              {msg.sources && msg.sources.length > 0 && (
                <div className="ai-chat-sources">
                  <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 700 }}>🔗 منابع وب:</span>
                  {msg.sources.map((src, idx) => (
                    <a
                      key={`${msg.id}_src_${idx}`}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ai-chat-source-link"
                    >
                      {src.title || src.uri}
                    </a>
                  ))}
                </div>
              )}

              {msg.role === 'assistant' && !msg.isError && (
                <div className="ai-chat-msg-actions">
                  <button
                    type="button"
                    className="btn-copy"
                    onClick={() => copySingleMsg(msg.id, msg.text)}
                  >
                    {copiedMsgId === msg.id ? '✅ کپی شد' : '📋 کپی پاسخ'}
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    onClick={() => onSendToNewsInput(msg.text)}
                  >
                    📝 ارسال به ورودی خبر
                  </button>
                  <button
                    type="button"
                    className="btn-single-run"
                    style={{ borderColor: '#c084fc', color: '#d8b4fe' }}
                    onClick={() => onSendToTts(msg.text)}
                  >
                    🎙️ خوانش در استودیوی صدا
                  </button>
                </div>
              )}
            </div>
          ))
        )}

        {isSending && (
          <div className="ai-chat-bubble is-assistant ai-chat-loading">
            ⏳ در حال ارتباط با {currentModelOpt.label} و آماده‌سازی پاسخ...
          </div>
        )}
      </div>

      {/* Pending Image Preview */}
      {pendingImage && (
        <div className="ai-chat-attachment-preview">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <img
              src={pendingImage.previewUrl}
              alt={pendingImage.name}
              style={{ height: 42, width: 42, objectFit: 'cover', borderRadius: 4, border: '1px solid #475569' }}
            />
            <span style={{ fontSize: '0.76rem', color: '#cbd5e1' }}>
              🖼️ تصویر پیوست: {pendingImage.name}
            </span>
          </div>
          <button
            type="button"
            className="btn-copy"
            style={{ background: '#ef4444', color: '#fff' }}
            onClick={() => setPendingImage(null)}
          >
            ❌ حذف تصویر
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="ai-chat-composer">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleImagePick}
        />
        <textarea
          className="ai-chat-textarea"
          rows={2}
          placeholder="پیام یا سوال خود را درباره هر موضوعی بنویسید... (Enter برای ارسال · Shift+Enter برای خط جدید)"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!isSending) sendMessageWithEngine();
            }
          }}
        />
        <div className="ai-chat-composer-actions">
          <button
            type="button"
            className="btn-copy"
            onClick={() => imageInputRef.current?.click()}
            disabled={isSending || !currentModelOpt.supportsVision}
            title={
              currentModelOpt.supportsVision
                ? 'پیوست تصویر برای تحلیل با مدل انتخاب‌شده'
                : 'موتور انتخاب‌شده فعلی از تصویر پشتیبانی نمی‌کند (از Gemini یا ChatGPT یا Claude استفاده کنید)'
            }
          >
            🖼️ پیوست تصویر
          </button>
          <button
            type="button"
            className="btn-single-run ai-chat-send-btn"
            disabled={isSending}
            onClick={() => sendMessageWithEngine()}
          >
            {isSending ? '⏳ در حال ارسال...' : '🚀 ارسال پیام'}
          </button>
        </div>
      </div>

      {/* Quick External AI Web Engines Launch Bar (Copilot, ChatGPT, Claude, Grok, Perplexity, DeepSeek) */}
      <div className="ai-chat-external-bar">
        <span className="ai-chat-ext-title">
          🌐 کپی خودکار پیام و ادامه مستقیم در سایت هوش مصنوعی دیگر (رایگان / بدون کلید API):
        </span>
        <div className="ai-chat-ext-links">
          {EXTERNAL_AI_ENGINES.map((eng) => (
            <a
              key={eng.id}
              href={eng.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`ai-chat-ext-link ${eng.accentClass}`}
              onClick={() => handleExternalEngineLaunch(eng.label)}
              title={`کپی پیام فعلی و باز کردن ${eng.label} در تب جدید`}
            >
              {eng.label} ↗
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};
