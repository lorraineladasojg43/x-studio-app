import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function resolveGeminiModelAndConfig(requestedModel?: string) {
  switch (requestedModel) {
    case 'gemini-3.5-flash':
      return { model: 'gemini-3.5-flash', thinkingLevel: undefined, disableThinking: true };
    case 'gemini-3.5-flash-lite':
      return { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, disableThinking: false };
    case 'gemini-3.1-flash-lite':
      return { model: 'gemini-3.1-flash-lite', thinkingLevel: undefined, disableThinking: false };
    case 'gemini-4-hydrogen-low':
      return { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, disableThinking: false };
    case 'gemini-4-hydrogen-high':
      return { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, disableThinking: false };
    case 'gemini-4-hydrogen':
    default:
      return { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, disableThinking: false };
  }
}

const modelCooldownUntil = new Map<string, number>();

function isModelOnCooldown(modelName: string): boolean {
  const until = modelCooldownUntil.get(modelName) || 0;
  return Date.now() < until;
}

function markModelCooldown(modelName: string, err: any) {
  const rawMsg = String(err?.message || '');
  if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.toLowerCase().includes('quota')) {
    modelCooldownUntil.set(modelName, Date.now() + 5 * 60 * 1000);
  } else if (rawMsg.includes('404') || rawMsg.includes('NOT_FOUND')) {
    modelCooldownUntil.set(modelName, Date.now() + 60 * 60 * 1000);
  } else if (
    rawMsg.includes('503') ||
    rawMsg.includes('UNAVAILABLE') ||
    rawMsg.toLowerCase().includes('high demand') ||
    rawMsg.includes('مهلت زمانی')
  ) {
    modelCooldownUntil.set(modelName, Date.now() + 12 * 1000);
  }
}

function buildGeminiCandidateList(requestedModel?: string) {
  const primary = resolveGeminiModelAndConfig(requestedModel);
  const all = [
    primary,
    { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, disableThinking: false },
    { model: 'gemini-3.5-flash', thinkingLevel: undefined, disableThinking: true },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: undefined, disableThinking: false },
  ];

  const deduped: Array<{
    model: string;
    thinkingLevel: ThinkingLevel | undefined;
    disableThinking: boolean;
  }> = [];
  const seen = new Set<string>();
  for (const c of all) {
    const key = `${c.model}:${c.thinkingLevel || 'default'}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
  }

  const healthy = deduped.filter((c) => !isModelOnCooldown(c.model));
  const cooling = deduped.filter((c) => isModelOnCooldown(c.model));
  return [...healthy, ...cooling];
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'درخواست'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`مهلت زمانی ${label} به پایان رسید.`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

interface ServerTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  isExact: boolean;
}

function extractGeminiUsage(
  response: any,
  fallbackPromptChars = 0,
  fallbackOutputChars = 0
): ServerTokenUsage {
  const meta = response?.usageMetadata;
  const promptTokens = Number(meta?.promptTokenCount || 0);
  const candidatesTokens = Number(meta?.candidatesTokenCount || 0);
  const thoughtsTokens = Number(meta?.thoughtsTokenCount || 0);
  const completionTokens = candidatesTokens + thoughtsTokens;
  const totalTokens = Number(meta?.totalTokenCount || 0) || promptTokens + completionTokens;

  if (totalTokens > 0) {
    return {
      promptTokens,
      completionTokens,
      totalTokens,
      isExact: true,
    };
  }

  const estIn = Math.max(1, Math.ceil(fallbackPromptChars / 4));
  const estOut = Math.max(1, Math.ceil(fallbackOutputChars / 4));
  return {
    promptTokens: estIn,
    completionTokens: estOut,
    totalTokens: estIn + estOut,
    isExact: false,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.get('/api/health', (_req, res) => {
    return res.json({ ok: true, ts: Date.now() });
  });

  const formatGeminiUpstreamError = (err: any, defaultMsg: string): string => {
    const rawMsg = String(err?.message || '');
    if (
      rawMsg.includes('503') ||
      rawMsg.includes('UNAVAILABLE') ||
      rawMsg.toLowerCase().includes('high demand')
    ) {
      return 'سرویس مدل هوش مصنوعی جمینای موقتاً با ترافیک بسیار بالا روبه‌روست (کد 503). لطفاً چند لحظه دیگر دوباره تلاش کنید.';
    }
    if (
      rawMsg.includes('429') ||
      rawMsg.includes('RESOURCE_EXHAUSTED') ||
      rawMsg.toLowerCase().includes('quota')
    ) {
      return 'سهمیه درخواست مدل‌های جمینای موقتاً تکمیل شده است (کد 429). لطفاً دقایقی دیگر تلاش کنید یا کلید دارای اعتبار را در Settings > Secrets بررسی نمایید.';
    }
    if (
      rawMsg.includes('API_KEY_INVALID') ||
      rawMsg.includes('PERMISSION_DENIED') ||
      rawMsg.includes('403')
    ) {
      return 'کلید API جمینای معتبر نیست یا دسترسی ندارد. لطفاً Settings > Secrets را بررسی کنید.';
    }
    if (rawMsg.includes('مهلت زمانی')) {
      return `${rawMsg} لطفاً دوباره تلاش کنید یا حجم ورودی را کمتر نمایید.`;
    }
    return rawMsg || defaultMsg;
  };

  app.post('/api/gemini/generate', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.' });
      }

      const { model, systemInstruction, parts, responseMimeType } = req.body || {};
      if (!Array.isArray(parts) || parts.length === 0) {
        return res.status(400).json({ error: 'ورودی پرامپت نامعتبر است.' });
      }

      const normalizedParts = parts.map((p: any) => {
        if (p?.inlineData?.data) {
          return {
            inlineData: {
              mimeType: p.inlineData.mimeType || 'image/jpeg',
              data: p.inlineData.data,
            },
          };
        }
        if (p?.inline_data?.data) {
          return {
            inlineData: {
              mimeType: p.inline_data.mime_type || 'image/jpeg',
              data: p.inline_data.data,
            },
          };
        }
        return { text: String(p?.text ?? '') };
      });

      const promptChars = normalizedParts.reduce(
        (acc: number, p: any) => acc + (typeof p.text === 'string' ? p.text.length : 500),
        0
      );

      const candidates = buildGeminiCandidateList(model);

      let lastErr: any = null;
      const startTimeMs = Date.now();
      const HARD_DEADLINE_MS = 24000;

      for (let idx = 0; idx < candidates.length; idx++) {
        const candidate = candidates[idx];
        const elapsedMs = Date.now() - startTimeMs;
        const remainingMs = HARD_DEADLINE_MS - elapsedMs;
        if (remainingMs < 3500) break;

        try {
          const config: Record<string, any> = {};
          if (systemInstruction) {
            config.systemInstruction = String(systemInstruction);
          }
          if (responseMimeType) {
            config.responseMimeType = String(responseMimeType);
          }
          if (candidate.thinkingLevel) {
            config.thinkingConfig = { thinkingLevel: candidate.thinkingLevel };
          } else if (candidate.disableThinking) {
            config.thinkingConfig = { thinkingBudget: 0 };
          }

          const stepTimeoutMs = Math.min(13500, remainingMs);
          const response = await withTimeout(
            ai.models.generateContent({
              model: candidate.model,
              contents: { parts: normalizedParts },
              config,
            }),
            stepTimeoutMs,
            candidate.model
          );

          const text = response.text ?? '';
          if (!text.trim()) {
            throw new Error('پاسخ خالی از مدل دریافت شد.');
          }
          const usage = extractGeminiUsage(response, promptChars, text.length);
          return res.json({ text, modelUsed: candidate.model, usage });
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(candidate.model, err);
        }
      }

      // Automatic server-side switch to Groq if GROQ_API_KEY is available and Gemini candidates exhausted
      const groqKey = process.env.GROQ_API_KEY;
      if (groqKey) {
        try {
          const messages: Array<{ role: string; content: string }> = [];
          if (systemInstruction) {
            messages.push({ role: 'system', content: String(systemInstruction) });
          }
          const textContent = normalizedParts
            .filter((p: any) => typeof p?.text === 'string' && p.text.trim())
            .map((p: any) => p.text)
            .join('\n\n');
          messages.push({ role: 'user', content: textContent || 'Please respond.' });

          const groqBody: Record<string, any> = {
            model: 'openai/gpt-oss-120b',
            messages,
            temperature: 0.7,
          };
          if (responseMimeType === 'application/json') {
            groqBody.response_format = { type: 'json_object' };
          }

          const groqResp = await withTimeout(
            fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${groqKey}`,
              },
              body: JSON.stringify(groqBody),
            }),
            20000,
            'Groq'
          );
          const groqData: any = await groqResp.json();
          const replyText = groqData?.choices?.[0]?.message?.content || '';
          if (groqResp.ok && replyText.trim()) {
            const gUsage = groqData?.usage;
            const usage: ServerTokenUsage = gUsage?.total_tokens
              ? {
                  promptTokens: Number(gUsage.prompt_tokens || 0),
                  completionTokens: Number(gUsage.completion_tokens || 0),
                  totalTokens: Number(gUsage.total_tokens || 0),
                  isExact: true,
                }
              : {
                  promptTokens: Math.max(1, Math.ceil((textContent || '').length / 4)),
                  completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
                  totalTokens: Math.max(2, Math.ceil(((textContent || '').length + replyText.length) / 4)),
                  isExact: false,
                };
            return res.json({
              text: replyText,
              modelUsed: 'openai/gpt-oss-120b',
              fallbackToGroq: true,
              usage,
            });
          }
        } catch {
          // keep original Gemini error
        }
      }

      return res.status(502).json({
        error: formatGeminiUpstreamError(lastErr, 'خطا در ارتباط با سرویس Gemini.'),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی سرور در پردازش Gemini.',
      });
    }
  });

  app.post('/api/gemini/transcribe', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.' });
      }

      const { wavBase64, mimeType, prompt, responseMimeType } = req.body || {};
      if (!wavBase64 || typeof wavBase64 !== 'string') {
        return res.status(400).json({ error: 'داده صوتی ارسال نشده است.' });
      }

      const audioPart = {
        inlineData: {
          mimeType: mimeType || 'audio/wav',
          data: wavBase64,
        },
      };
      const promptText = String(prompt || 'Transcribe this audio accurately in Persian.');
      const isPlainTranscriptMode = !responseMimeType;

      // Fast, verified multimodal models first (avoid multi-minute hangs from gemini-3.1-flash-lite / slow flash)
      const baseModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
      const modelsToTry = [
        ...baseModels.filter((m) => !isModelOnCooldown(m)),
        ...baseModels.filter((m) => isModelOnCooldown(m)),
      ];

      const strictVerbatimSystemRule =
        'You are a forensic audio transcriber and Iranian Persian translator. Follow these rules WITHOUT EXCEPTION:\n' +
        '1. If the spoken audio is Persian (فارسی): transcribe WORD-FOR-WORD (کلمه به کلمه) EXACTLY what is audibly spoken. NEVER paraphrase, reword, summarize, or replace ANY spoken word, month, date, slogan, name, or historical/political event (e.g., if spoken "قیام دی‌ماه", keep "قیام دی‌ماه" verbatim — NEVER substitute another event name).\n' +
        '2. If the spoken audio is in ANY non-Persian language (English, French, Arabic, German, etc.): extract the exact original spoken words accurately AND translate EVERY spoken sentence into fluent, grammatical Iranian Persian with ZERO Latin/English words and ZERO Pinglish phonetic spellings.\n' +
        '3. Output ONLY speech actually heard in the audio clip.';

      let lastErr: any = null;
      const tStart = Date.now();
      for (const m of modelsToTry) {
        const remaining = 23500 - (Date.now() - tStart);
        if (remaining < 3500) break;
        try {
          const config: Record<string, any> = {
            systemInstruction: strictVerbatimSystemRule,
          };
          if (!m.startsWith('gemini-4-')) {
            config.temperature = 0;
          }

          let stagePrompt = promptText;
          if (isPlainTranscriptMode) {
            config.responseMimeType = 'application/json';
            config.responseSchema = {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: { type: Type.STRING },
                spokenTranscript: { type: Type.STRING },
                persianTranscript: { type: Type.STRING },
              },
              required: ['detectedLanguage', 'spokenTranscript', 'persianTranscript'],
            };
            stagePrompt =
              `Listen strictly to EVERY spoken word in this audio clip from start to finish.\n` +
              `Return valid JSON with:\n` +
              `- "detectedLanguage": "fa" if Persian, "en" if English, or ISO language code ("ar","fr","de","mixed","other").\n` +
              `- "spokenTranscript": the EXACT verbatim transcript in the audio's original spoken language.\n` +
              `- "persianTranscript":\n` +
              `   * If "detectedLanguage" is "fa": exact word-for-word (کلمه به کلمه) verbatim Persian matching "spokenTranscript" without changing any name, month, date, or event.\n` +
              `   * If "detectedLanguage" is non-Persian: pure, fluent, accurate grammatical Iranian Persian translation of EVERY spoken sentence (ZERO Latin/English words, ZERO Pinglish phonetic spellings).`;
          } else {
            config.responseMimeType = String(responseMimeType);
            if (String(responseMimeType).toLowerCase() === 'application/json') {
              config.responseSchema = {
                type: Type.OBJECT,
                properties: {
                  cues: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        start: { type: Type.NUMBER },
                        end: { type: Type.NUMBER },
                        text: { type: Type.STRING },
                      },
                      required: ['start', 'end', 'text'],
                    },
                  },
                },
                required: ['cues'],
              };
            }
          }

          if (m === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: m,
              contents: { parts: [audioPart, { text: stagePrompt }] },
              config,
            }),
            Math.min(12500, remaining),
            m
          );

          const rawText = (response.text ?? '').trim();
          if (!rawText) continue;

          if (isPlainTranscriptMode) {
            let parsed: any = null;
            try {
              parsed = JSON.parse(
                rawText
                  .replace(/^```(?:json)?\s*/i, '')
                  .replace(/\s*```$/i, '')
                  .trim()
              );
            } catch {
              parsed = null;
            }

            if (parsed && (parsed.spokenTranscript || parsed.persianTranscript)) {
              const lang = String(parsed.detectedLanguage || '').trim().toLowerCase();
              const isPersianAudio = lang === 'fa' || lang === 'fas' || lang === 'persian' || lang === 'farsi';
              const spoken = String(parsed.spokenTranscript || '').trim();
              let persian = String(parsed.persianTranscript || '').trim();

              const needsFullTranslation =
                !isPersianAudio || (/[A-Za-z]{2,}/.test(spoken) && !/[\u0600-\u06FF]/.test(spoken));
              const hasLatinInPersian = /[A-Za-z]{2,}/.test(persian);

              if (needsFullTranslation && spoken) {
                try {
                  const transResp = await withTimeout(
                    ai.models.generateContent({
                      model: 'gemini-3.5-flash-lite',
                      contents:
                        `Translate the entire spoken transcript below accurately, completely, and faithfully into pure, fluent, grammatical Iranian Persian (فارسی).\n` +
                        `STRICT RULES:\n` +
                        `1. Translate EVERY single sentence without omitting or summarizing anything.\n` +
                        `2. Output ZERO English/Latin words ([A-Za-z]).\n` +
                        `3. Output ZERO phonetic Pinglish transliterations (e.g. NEVER write "مدیکال کیر" or "اوور کرود" or "د لارجست شیر"; use natural Persian meaning like "مراقبت‌های پزشکی", "ازدحام بیش از حد", "بیشترین سهم").\n` +
                        `4. Preserve exact numbers, dates, months, and proper names faithfully.\n` +
                        `5. Return ONLY the clean Persian translation text.\n\n` +
                        `Original transcript (${lang || 'non-Persian'}):\n${spoken}`,
                      config: { temperature: 0 },
                    }),
                    8500,
                    'transcript_translate'
                  );
                  const translated = (transResp.text ?? '').trim();
                  if (translated) {
                    persian = translated;
                  }
                } catch {
                  // Keep stage-1 Persian translation if Stage 2 fails
                }
              } else if (hasLatinInPersian) {
                try {
                  const repairResp = await withTimeout(
                    ai.models.generateContent({
                      model: 'gemini-3.5-flash-lite',
                      contents:
                        `Translate ONLY any leftover English/Latin words inside this Persian transcript into standard Persian while keeping ALL original Persian words, names, months, dates, and events 100% verbatim untouched:\n\n${persian}`,
                      config: { temperature: 0 },
                    }),
                    7000,
                    'transcript_repair_latin'
                  );
                  const repaired = (repairResp.text ?? '').trim();
                  if (repaired) persian = repaired;
                } catch {
                  // Keep original
                }
              }

              let finalOut =
                isPersianAudio && spoken && !/[A-Za-z]/.test(spoken) && /[\u0600-\u06FF]/.test(spoken)
                  ? spoken
                  : persian || spoken;

              if (/[A-Za-z]{2,}/.test(finalOut) && /[\u0600-\u06FF]/.test(finalOut)) {
                finalOut = finalOut.replace(/\b[A-Za-z]+\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
              }

              if (finalOut) {
                const usage = extractGeminiUsage(response, stagePrompt.length + 1200, finalOut.length);
                return res.json({ text: finalOut, modelUsed: m, usage });
              }
            }
          }

          const usage = extractGeminiUsage(response, stagePrompt.length + 1200, rawText.length);
          return res.json({ text: rawText, modelUsed: m, usage });
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(m, err);
        }
      }

      const rawMsg = String(lastErr?.message || '');
      let friendlyErr = rawMsg || 'خطا در پیاده‌سازی صدای ویدیو.';
      if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.toLowerCase().includes('quota')) {
        friendlyErr = 'سهمیه درخواست مدل‌های جمینای موقتاً تکمیل شده است (کد 429). لطفاً دقایقی دیگر تلاش کنید یا کلید دارای اعتبار را در Settings > Secrets بررسی کنید.';
      } else if (rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('403')) {
        friendlyErr = 'کلید API جمینای معتبر نیست یا دسترسی ندارد. لطفاً Settings > Secrets را بررسی کنید.';
      }

      return res.status(502).json({
        error: friendlyErr,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی در پیاده‌سازی صدا.',
      });
    }
  });

  app.post('/api/gemini/subtitle-chunk', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { wavBase64, mimeType, chunkDurationSec, speechHints } = req.body || {};
      if (!wavBase64 || typeof wavBase64 !== 'string') {
        return res.status(400).json({ error: 'داده صوتی بخش زیرنویس ارسال نشده است.' });
      }

      const durSec = Math.max(0.5, Number(chunkDurationSec) || 18);
      const audioPart = {
        inlineData: {
          mimeType: mimeType || 'audio/wav',
          data: wavBase64,
        },
      };

      const stage1Prompt =
        `Analyze this ${durSec.toFixed(2)}-second audio clip (from 0.00s to ${durSec.toFixed(2)}s).` +
        (speechHints ? ` Acoustic activity hints: ${String(speechHints)}.` : '') +
        `\nReturn strictly valid JSON with "detectedLanguage" ("fa" for Persian, "en" for English, or ISO code like "ar","fr","de","mixed") and "cues".\n` +
        `Break ALL spoken speech across the entire clip from 0.00s to ${durSec.toFixed(2)}s into tight, well-paced subtitle cues (ideally 1.2s–3.5s each, max ~9 words per cue, matching exact voice onset "start" and voice pause/end "end" in seconds).\n` +
        `For EACH cue return:\n` +
        `- "start": exact start time in seconds (number >= 0)\n` +
        `- "end": exact end time in seconds (number <= ${durSec.toFixed(2)})\n` +
        `- "spokenText": exact verbatim words heard in the audio in the ORIGINAL spoken language.\n` +
        `- "persianText":\n` +
        `   * If spoken in Persian ("fa"): 100% verbatim WORD-FOR-WORD Persian ("کلمه به کلمه") matching "spokenText" — NEVER paraphrase or swap any noun, month, date, slogan, name, or historical event (e.g., if spoken "قیام دی‌ماه", write "قیام دی‌ماه", NEVER substitute another event name).\n` +
        `   * If spoken in ANY non-Persian language: pure, fluent, idiomatic Iranian Persian translation with ZERO Latin/English letters and ZERO phonetic Pinglish spellings (never write English words like "medical care" phonetically as "مدیکال کیر" or leave English words like "and" / "subjecting them").`;

      const stage1SystemInstruction =
        'You are a precision audio-to-Persian subtitle engine.\n' +
        '1. Align "start" and "end" tightly to when each spoken clause actually begins and ends in the audio.\n' +
        '2. Never drop opening, soft, or closing spoken sentences.\n' +
        '3. If Persian speech: output strict word-for-word Persian without altering names, months, dates, or events.\n' +
        '4. If non-Persian speech: output ONLY authentic Iranian Persian in "persianText" (zero Latin words, zero Pinglish phonetic transliterations).';

      const baseModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
      const modelsToTry = [
        ...baseModels.filter((m) => !isModelOnCooldown(m)),
        ...baseModels.filter((m) => isModelOnCooldown(m)),
      ];

      let rawStage1: any = null;
      let modelUsed = 'gemini-3.5-flash-lite';
      let stage1Resp: any = null;
      let lastErr: any = null;
      const tStart = Date.now();

      for (const m of modelsToTry) {
        const remaining = 24000 - (Date.now() - tStart);
        if (remaining < 3500) break;
        try {
          const config: Record<string, any> = {
            systemInstruction: stage1SystemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: { type: Type.STRING },
                cues: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      start: { type: Type.NUMBER },
                      end: { type: Type.NUMBER },
                      spokenText: { type: Type.STRING },
                      persianText: { type: Type.STRING },
                    },
                    required: ['start', 'end', 'spokenText', 'persianText'],
                  },
                },
              },
              required: ['detectedLanguage', 'cues'],
            },
          };
          if (!m.startsWith('gemini-4-')) {
            config.temperature = 0;
          } else if (m === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: m,
              contents: { parts: [audioPart, { text: stage1Prompt }] },
              config,
            }),
            Math.min(12000, remaining),
            m
          );

          const rawTxt = (response.text ?? '').trim();
          if (!rawTxt) continue;
          const cleaned = rawTxt
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const parsed = JSON.parse(cleaned);
          if (parsed && Array.isArray(parsed.cues)) {
            rawStage1 = parsed;
            modelUsed = m;
            stage1Resp = response;
            break;
          }
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(m, err);
        }
      }

      if (!rawStage1) {
        const rawMsg = String(lastErr?.message || '');
        return res.status(502).json({ error: rawMsg || 'خطا در تحلیل صدای زیرنویس.' });
      }

      const detectedLang = String(rawStage1.detectedLanguage || '').trim().toLowerCase();
      const isPersianAudio =
        detectedLang === 'fa' || detectedLang === 'fas' || detectedLang === 'persian' || detectedLang === 'farsi';

      type RawCue = { idx: number; start: number; end: number; spokenText: string; persianText: string };
      const normalizedCues: RawCue[] = (rawStage1.cues || [])
        .map((c: any, idx: number) => {
          const s = Math.max(0, Math.min(durSec - 0.15, Number(c?.start) || 0));
          const eRaw = Number(c?.end);
          const e = Math.min(durSec, Math.max(s + 0.25, Number.isFinite(eRaw) ? eRaw : s + 1.5));
          return {
            idx,
            start: Number(s.toFixed(3)),
            end: Number(e.toFixed(3)),
            spokenText: String(c?.spokenText || '').trim(),
            persianText: String(c?.persianText || '').trim(),
          };
        })
        .filter((c: RawCue) => c.spokenText.length > 0 || c.persianText.length > 0);

      // Stage 2:
      // - For NON-PERSIAN audio: always run a fast full-chunk context translation & anti-Pinglish pass (~400ms)
      //   over spokenText so fragmented clauses translate cleanly into idiomatic Iranian Persian without Latin or Pinglish.
      // - For PERSIAN audio: keep spoken Persian 100% verbatim; only translate stray Latin tokens if any leaked in.
      const hasLatinInPersian = normalizedCues.some((c) => /[A-Za-z]{2,}/.test(c.persianText));
      const hasMissingPersian = normalizedCues.some((c) => !c.persianText && c.spokenText.length > 0);
      const nonPersianNeedsFullPolish =
        normalizedCues.length > 0 && (!isPersianAudio || normalizedCues.some((c) => /[A-Za-z]{2,}/.test(c.spokenText) && !/[\u0600-\u06FF]/.test(c.spokenText)));

      if (nonPersianNeedsFullPolish || hasLatinInPersian || hasMissingPersian) {
        try {
          const repairPrompt = nonPersianNeedsFullPolish
            ? `You are a master English/Foreign-to-Persian subtitle translator.
Below are consecutive timed subtitle cues from ONE continuous audio segment.
Read ALL cues together to understand the full sentence grammar, then produce a pure, fluent, idiomatic Iranian Persian translation for EACH cue "idx" matching its exact spoken meaning.
STRICT RULES:
1. Keep exact 1-to-1 cue count and "idx" alignment so every subtitle line still matches its spoken clause timing.
2. Output ZERO English/Latin letters ([A-Za-z]). Translate every English word (including "and", "or", acronyms, names/titles contextually into Persian script if needed).
3. Output ZERO phonetic Pinglish transliterations (NEVER write phrases like "مدیکال کیر", "اوور کرود", "د لارجست شیر", "سابجکتینگ" — always translate into real Persian meaning like "مراقبت‌های پزشکی", "ازدحام بیش از حد", "بیشترین سهم").
4. Preserve all factual numbers, months, dates, and names accurately without inventing anything.

Input cues JSON:
${JSON.stringify(normalizedCues.map((c) => ({ idx: c.idx, spokenText: c.spokenText, draftPersian: c.persianText })))}`
            : `Repair ONLY cues that contain untranslated Latin letters ([A-Za-z]) by translating just those foreign words into standard Persian while keeping ALL existing spoken Persian words, names, months, dates, and historical events 100% verbatim untouched:
${JSON.stringify(normalizedCues.map((c) => ({ idx: c.idx, persianText: c.persianText })))}`;

          const repairResp = await withTimeout(
            ai.models.generateContent({
              model: 'gemini-3.5-flash-lite',
              contents: repairPrompt,
              config: {
                temperature: 0,
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    cues: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          idx: { type: Type.INTEGER },
                          persianText: { type: Type.STRING },
                        },
                        required: ['idx', 'persianText'],
                      },
                    },
                  },
                  required: ['cues'],
                },
              },
            }),
            8000,
            'subtitle_repair'
          );

          const repRaw = (repairResp.text ?? '')
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const repJson = JSON.parse(repRaw);
          if (repJson && Array.isArray(repJson.cues)) {
            const byIdx = new Map<number, string>();
            for (const rc of repJson.cues) {
              const p = String(rc?.persianText || '').trim();
              if (typeof rc?.idx === 'number' && p) {
                byIdx.set(rc.idx, p);
              }
            }
            for (const c of normalizedCues) {
              const fixed = byIdx.get(c.idx);
              if (fixed) {
                c.persianText = fixed;
              }
            }
          }
        } catch {
          // Keep stage 1 cues if optional Stage 2 cleanup times out
        }
      }

      const finalCues = normalizedCues
        .map((c) => {
          // For clean Persian speech without Latin tokens, prefer exact spoken/persian Persian text
          let txt = (c.persianText || c.spokenText || '').trim();
          if (isPersianAudio && c.spokenText && !/[A-Za-z]/.test(c.spokenText) && /[\u0600-\u06FF]/.test(c.spokenText)) {
            txt = c.spokenText;
          }
          // Last-resort guard: remove isolated leftover Latin words if Persian text already exists alongside them
          if (/[A-Za-z]{2,}/.test(txt) && /[\u0600-\u06FF]/.test(txt)) {
            txt = txt.replace(/\b[A-Za-z]+\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
          }
          return {
            start: c.start,
            end: c.end,
            text: txt,
          };
        })
        .filter((c) => c.text.length > 0);

      const usage = extractGeminiUsage(
        stage1Resp,
        stage1Prompt.length + 1200,
        finalCues.map((c) => c.text).join(' ').length
      );

      return res.json({
        detectedLanguage: detectedLang || 'fa',
        cues: finalCues,
        modelUsed,
        usage,
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطای داخلی در تولید زیرنویس.',
      });
    }
  });

  app.post('/api/gemini/tts', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { text, voiceName, style } = req.body || {};
      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'متن گفتار خالی است.' });
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Zephyr']);
      const safeVoice = allowedVoices.has(voiceName) ? voiceName : 'Kore';

      const styleDescriptions: Record<string, string> = {
        natural: 'Natural, fluent, clear Iranian Persian speaker',
        news: 'Formal, authoritative, clear Iranian Persian broadcast news anchor',
        emotional: 'Warm, empathetic, heartfelt Iranian Persian storyteller',
        epic: 'Strong, determined, inspiring Iranian Persian narrator',
        calm: 'Calm, smooth, articulate Iranian Persian podcast host',
      };
      const speechStyle = styleDescriptions[String(style || 'natural')] || styleDescriptions.natural;

      const trimmedText = text.trim();
      const ttsBaseModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
      const ttsCandidates = [
        ...ttsBaseModels.filter((m) => !isModelOnCooldown(m)),
        ...ttsBaseModels.filter((m) => isModelOnCooldown(m)),
      ];

      let lastTtsErr: any = null;
      for (const ttsModel of ttsCandidates) {
        try {
          const response = await withTimeout(
            ttsAi.models.generateContent({
              model: ttsModel,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: trimmedText,
                      speechMetadata: {
                        style: speechStyle,
                      },
                    } as any,
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: safeVoice,
                    },
                  },
                },
              },
            }),
            20000,
            ttsModel
          );

          const parts = response.candidates?.[0]?.content?.parts || [];
          const audioPart = parts.find((p: any) => p?.inlineData?.data);
          if (!audioPart?.inlineData?.data) {
            lastTtsErr = new Error('خروجی صوتی از سرویس TTS دریافت نشد.');
            continue;
          }

          const usage = extractGeminiUsage(response, trimmedText.length, trimmedText.length * 3);
          return res.json({
            audioBase64: audioPart.inlineData.data,
            mimeType: audioPart.inlineData.mimeType || 'audio/wav',
            modelUsed: ttsModel,
            usage,
          });
        } catch (err: any) {
          lastTtsErr = err;
          markModelCooldown(ttsModel, err);
        }
      }

      return res.status(502).json({
        error: formatGeminiUpstreamError(lastTtsErr, 'خطا در سرویس تولید گفتار فارسی.'),
      });
    } catch (err: any) {
      return res.status(502).json({
        error: formatGeminiUpstreamError(err, 'خطا در سرویس تولید گفتار فارسی.'),
      });
    }
  });

  app.post('/api/gemini/podcast', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است.' });
      }

      const { turns, hostVoice, guestVoice, style, speakerMode, tone } = req.body || {};
      if (!Array.isArray(turns) || turns.length === 0) {
        return res.status(400).json({ error: 'دیالوگ‌های پادکست خالی است.' });
      }

      const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Aoede', 'Fenrir', 'Leda', 'Zephyr']);
      const safeHostVoice = allowedVoices.has(hostVoice) ? hostVoice : 'Puck';
      const safeGuestVoice = allowedVoices.has(guestVoice) ? guestVoice : 'Kore';

      const roleMap: Record<string, { host: string; guest: string }> = {
        deep_dive: {
          host: 'Iranian Persian podcast co-host unpacking key connections',
          guest: 'Iranian Persian co-host building on ideas conversationally',
        },
        brief: {
          host: 'Iranian Persian audio briefing narrator delivering core takeaways',
          guest: 'Iranian Persian co-briefing commentator',
        },
        critique: {
          host: 'Iranian Persian reviewer evaluating evidence thoughtfully',
          guest: 'Iranian Persian constructive critic offering perspective',
        },
        debate: {
          host: 'Iranian Persian debater presenting Perspective A',
          guest: 'Iranian Persian debater presenting counter-perspective B',
        },
        solo_analysis: {
          host: 'Iranian Persian senior analyst delivering a cohesive solo monologue',
          guest: 'Iranian Persian analyst',
        },
        news_solo: {
          host: 'Iranian Persian TV/radio broadcast news anchor',
          guest: 'Iranian Persian broadcast co-anchor',
        },
        news_duo: {
          host: 'Iranian Persian studio lead news anchor',
          guest: 'Iranian Persian studio co-anchor',
        },
        narrative_doc: {
          host: 'Iranian Persian documentary storyteller',
          guest: 'Iranian Persian documentary co-narrator',
        },
        news_analysis: {
          host: 'Iranian Persian news podcast co-host',
          guest: 'Iranian Persian analytical co-host',
        },
        documentary: {
          host: 'Iranian Persian documentary storyteller',
          guest: 'Iranian Persian narrator',
        },
        short_reel: {
          host: 'Iranian Persian social media host',
          guest: 'Iranian Persian co-host',
        },
      };

      const toneMap: Record<string, string> = {
        natural: 'Natural, fluent, clear and engaging vocal delivery',
        news: 'Formal, authoritative, serious and crisp broadcast vocal delivery',
        emotional: 'Warm, heartfelt, empathetic and expressive emotional vocal delivery',
        epic: 'Strong, dramatic, decisive and inspiring high-impact vocal delivery',
        calm: 'Calm, measured, unhurried and smooth podcast vocal delivery',
      };

      const rolePair = roleMap[String(style || 'deep_dive')] || roleMap.deep_dive;
      const defaultToneForStyle =
        style === 'news_solo' || style === 'news_duo' ? 'news' : 'natural';
      const toneDesc = toneMap[String(tone || defaultToneForStyle)] || toneMap.natural;
      const pairStyle = {
        host: `${toneDesc}, speaking as an ${rolePair.host}`,
        guest: `${toneDesc}, speaking as an ${rolePair.guest}`,
      };

      const cleanTurns = turns
        .filter((t: any) => typeof t?.text === 'string' && t.text.trim())
        .slice(0, 28);

      if (!cleanTurns.length) {
        return res.status(400).json({ error: 'متن معتبری برای ساخت صوت ارسال نشده است.' });
      }

      const totalChars = cleanTurns.reduce((acc: number, t: any) => acc + t.text.trim().length, 0);
      const hasGuestTurn = cleanTurns.some((t: any) => t.speaker === 'Guest');
      const hasHostTurn = cleanTurns.some((t: any) => t.speaker !== 'Guest');
      const useSolo = speakerMode === 'solo' || !(hasHostTurn && hasGuestTurn);

      let response: any;
      if (useSolo) {
        const soloParts = cleanTurns.map((t: any) => ({
          text: t.text.trim(),
          speechMetadata: {
            style: pairStyle.host,
          },
        })) as any[];

        response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts: soloParts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: safeHostVoice },
              },
            },
          },
        });
      } else {
        const dualParts = cleanTurns.map((t: any) => {
          const speakerId = t.speaker === 'Guest' ? 'Guest' : 'Host';
          return {
            text: `${speakerId}: ${t.text.trim()}`,
            speechMetadata: {
              speaker: speakerId,
              style: speakerId === 'Host' ? pairStyle.host : pairStyle.guest,
            },
          } as any;
        });

        response = await ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-tts',
          contents: [
            {
              role: 'user',
              parts: dualParts,
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: {
                speakerVoiceConfigs: [
                  {
                    speaker: 'Host',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: safeHostVoice },
                    },
                  },
                  {
                    speaker: 'Guest',
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: safeGuestVoice },
                    },
                  },
                ],
              },
            },
          },
        });
      }

      const respParts = response.candidates?.[0]?.content?.parts || [];
      const audioPart = respParts.find((p: any) => p?.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        return res.status(502).json({ error: 'خروجی صوتی پادکست از سرویس جمینای دریافت نشد.' });
      }

      const usage = extractGeminiUsage(response, totalChars, totalChars * 3);
      return res.json({
        audioBase64: audioPart.inlineData.data,
        mimeType: audioPart.inlineData.mimeType || 'audio/wav',
        modelUsed: 'gemini-3.8-flash-tts',
        usage,
      });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'خطا در تولید صوت با جمینای.',
      });
    }
  });

  app.post('/api/groq/generate', async (req, res) => {
    try {
      const groqKey = process.env.GROQ_API_KEY;
      const { model, systemInstruction, parts, responseMimeType } = req.body || {};

      if (!groqKey) {
        // Fallback seamlessly to server-side Gemini when GROQ_API_KEY is not configured
        if (!process.env.GEMINI_API_KEY) {
          return res.status(500).json({ error: 'کلید Groq یا Gemini روی سرور تنظیم نشده است.' });
        }
        const normalizedParts = (Array.isArray(parts) ? parts : []).map((p: any) => {
          if (p?.inlineData?.data) {
            return { inlineData: { mimeType: p.inlineData.mimeType || 'image/jpeg', data: p.inlineData.data } };
          }
          return { text: String(p?.text ?? '') };
        });
        const promptChars = normalizedParts.reduce(
          (acc: number, p: any) => acc + (typeof p.text === 'string' ? p.text.length : 500),
          0
        );
        const fallbackCandidates = buildGeminiCandidateList('gemini-3.5-flash');
        let lastFallbackErr: any = null;
        for (const cand of fallbackCandidates) {
          try {
            const response = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: { parts: normalizedParts },
                config: {
                  ...(systemInstruction ? { systemInstruction: String(systemInstruction) } : {}),
                  ...(responseMimeType ? { responseMimeType: String(responseMimeType) } : {}),
                },
              }),
              11000,
              cand.model
            );
            const text = response.text ?? '';
            if (text.trim()) {
              const usage = extractGeminiUsage(response, promptChars, text.length);
              return res.json({
                text,
                modelUsed: cand.model,
                fallbackToGemini: true,
                usage,
              });
            }
          } catch (err: any) {
            lastFallbackErr = err;
            markModelCooldown(cand.model, err);
          }
        }
        throw lastFallbackErr || new Error('پاسخی از مدل جمینای دریافت نشد.');
      }

      const messages: Array<{ role: string; content: string }> = [];
      if (systemInstruction) {
        messages.push({ role: 'system', content: String(systemInstruction) });
      }
      const textContent = (Array.isArray(parts) ? parts : [])
        .filter((p: any) => typeof p?.text === 'string' && p.text.trim())
        .map((p: any) => p.text)
        .join('\n\n');
      messages.push({ role: 'user', content: textContent || 'Please respond.' });

      const groqBody: Record<string, any> = {
        model: model || 'openai/gpt-oss-120b',
        messages,
        temperature: 0.7,
      };
      if (responseMimeType === 'application/json') {
        groqBody.response_format = { type: 'json_object' };
      }

      const groqResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify(groqBody),
      });

      const groqData: any = await groqResp.json();
      if (!groqResp.ok || groqData?.error) {
        throw new Error(groqData?.error?.message || 'خطای سرویس Groq');
      }
      const replyText = groqData?.choices?.[0]?.message?.content || '';
      const groqUsageRaw = groqData?.usage;
      const usage: ServerTokenUsage = groqUsageRaw?.total_tokens
        ? {
            promptTokens: Number(groqUsageRaw.prompt_tokens || 0),
            completionTokens: Number(groqUsageRaw.completion_tokens || 0),
            totalTokens: Number(groqUsageRaw.total_tokens || 0),
            isExact: true,
          }
        : {
            promptTokens: Math.max(1, Math.ceil((textContent || '').length / 4)),
            completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
            totalTokens: Math.max(2, Math.ceil(((textContent || '').length + replyText.length) / 4)),
            isExact: false,
          };
      return res.json({ text: replyText, modelUsed: groqBody.model, fallbackToGemini: false, usage });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'خطا در ارتباط با سرویس Groq.',
      });
    }
  });

  const extractRawTextFromUrl = async (rawUrl: string) => {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('پروتکل لینک معتبر نیست.');
    }
    if (isBlockedHostname(parsed.hostname)) {
      throw new Error('دسترسی به این آدرس مجاز نیست.');
    }

    const decodeEntities = (str: string) =>
      str
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&zwnj;/gi, '\u200c')
        .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec) || 32));

    // Special handling for X / Twitter status URLs (since x.com returns JS shell to plain fetch)
    const xMatch = parsed.href.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
    if (xMatch) {
      const [, handle, statusId] = xMatch;
      try {
        const fxResp = await withTimeout(
          fetch(`https://api.fxtwitter.com/${handle}/status/${statusId}`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; XContentStudio/1.0)', Accept: 'application/json' },
          }),
          7000,
          'fxtwitter'
        );
        if (fxResp.ok) {
          const fxJson: any = await fxResp.json();
          const tw = fxJson?.tweet;
          if (tw?.text || tw?.article?.preview_text) {
            const authorLabel = tw.author?.name ? `${tw.author.name} (@${tw.author.screen_name || handle})` : `@${handle}`;
            const quoteText = tw.quote?.text
              ? `\nQuoted Post (${tw.quote.author?.screen_name || ''}):\n${tw.quote.text}`
              : '';
            const articleText = tw.article?.title
              ? `\nArticle: ${tw.article.title}\n${tw.article.preview_text || ''}`
              : '';
            return {
              title: `پست ${authorLabel} در X`,
              description: tw.text || '',
              bodyText: `${authorLabel}:\n${tw.text || ''}${quoteText}${articleText}`.trim(),
            };
          }
        }
      } catch {
        // Fallback to oEmbed below
      }

      try {
        const oembedUrl = `https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(parsed.href)}`;
        const oeResp = await withTimeout(fetch(oembedUrl), 6000, 'oembed');
        if (oeResp.ok) {
          const oeJson: any = await oeResp.json();
          const strippedHtml = decodeEntities(String(oeJson?.html || '').replace(/<[^>]+>/g, ' '))
            .replace(/\s+/g, ' ')
            .trim();
          if (strippedHtml) {
            return {
              title: `پست ${oeJson?.author_name || `@${handle}`} در X`,
              description: strippedHtml,
              bodyText: `${oeJson?.author_name || handle}:\n${strippedHtml}`,
            };
          }
        }
      } catch {
        // Fall through to normal fetch / Gemini urlContext
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    clearTimeout(timer);

    const html = await resp.text();
    const titleMatch =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

    const descMatch =
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i) ||
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
    const description = descMatch ? decodeEntities(descMatch[1]).replace(/\s+/g, ' ').trim() : '';

    const articleBlockMatch =
      html.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ||
      html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    const targetHtml = articleBlockMatch ? articleBlockMatch[1] : html;

    const strippedText = decodeEntities(
      targetHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8500);

    return { title, description, bodyText: strippedText };
  };

  app.post('/api/fetch-url', async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ error: 'آدرس لینک ارسال نشده است.' });
      }
      const extracted = await extractRawTextFromUrl(rawUrl);
      return res.json(extracted);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('پروتکل')) return res.status(400).json({ error: msg });
      if (msg.includes('مجاز نیست')) return res.status(403).json({ error: msg });
      return res.status(502).json({ error: msg || 'خطا در دریافت محتوای لینک.' });
    }
  });

  app.post('/api/fetch-url-persian', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: 'کلید Gemini روی سرور تنظیم نشده است. لطفاً Settings > Secrets را بررسی کنید.' });
      }
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ error: 'آدرس لینک ارسال نشده است.' });
      }

      let extracted = { title: '', description: '', bodyText: '' };
      try {
        extracted = await extractRawTextFromUrl(rawUrl);
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg.includes('پروتکل')) return res.status(400).json({ error: msg });
        if (msg.includes('مجاز نیست')) return res.status(403).json({ error: msg });
        // Otherwise allow urlContext fallback below
      }

      const combinedRaw = [
        extracted.title ? `عنوان صفحه: ${extracted.title}` : '',
        extracted.description ? `چکیده: ${extracted.description}` : '',
        extracted.bodyText ? `متن صفحه:\n${extracted.bodyText}` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .trim();

      const hasUsableExtractedText =
        combinedRaw.length >= 60 &&
        !/javascript is not available|enable javascript|cloudflare|just a moment/i.test(combinedRaw.slice(0, 350));

      if (hasUsableExtractedText) {
        const extractPrompt = `You are a professional Iranian Persian news editor and translator.
Below is raw text extracted from the webpage (${rawUrl}).
Task:
1. Extract ONLY the main news article, post, or core content (headline + main body/facts/quotes). Ignore website navigation menus, cookie banners, ads, and footers.
2. If the content is already in Persian (فارسی), clean it up and return it accurately in Persian without inventing or omitting facts.
3. If the content is in ANY non-Persian language (English, Arabic, French, German, Turkish, etc.), translate the headline and ALL core content faithfully and fluently into natural Iranian Persian (فارسی).
4. Return ONLY the final clean Persian text ready to paste into a news editor—no intro, no markdown explanations, no commentary.

Raw Extracted Webpage Content:
${combinedRaw}`;

        let lastErr: any = null;
        for (const cand of buildGeminiCandidateList('gemini-3.5-flash')) {
          try {
            const cfg: Record<string, any> =
              cand.thinkingLevel ? { thinkingConfig: { thinkingLevel: cand.thinkingLevel } } : {};
            const response = await withTimeout(
              ai.models.generateContent({
                model: cand.model,
                contents: extractPrompt,
                config: cfg,
              }),
              11000,
              cand.model
            );
            const persianText = (response.text ?? '').trim();
            if (persianText) {
              const usage = extractGeminiUsage(response, extractPrompt.length, persianText.length);
              return res.json({ persianText, title: extracted.title, modelUsed: cand.model, usage });
            }
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(cand.model, err);
          }
        }

        if (process.env.GROQ_API_KEY) {
          try {
            const groqResp = await withTimeout(
              fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
                },
                body: JSON.stringify({
                  model: 'openai/gpt-oss-120b',
                  messages: [{ role: 'user', content: extractPrompt }],
                  temperature: 0.4,
                }),
              }),
              18000,
              'Groq'
            );
            const gData: any = await groqResp.json();
            const gText = (gData?.choices?.[0]?.message?.content || '').trim();
            if (groqResp.ok && gText) {
              return res.json({
                persianText: gText,
                title: extracted.title,
                modelUsed: 'openai/gpt-oss-120b',
                fallbackToGroq: true,
              });
            }
          } catch {
            // keep lastErr
          }
        }
        throw lastErr || new Error('خطا در تبدیل متن لینک به فارسی.');
      }

      // Fallback when site requires JS or blocked plain fetch: use Gemini built-in urlContext + googleSearch
      const urlContextPrompt = `Access and read the exact content of this URL: ${rawUrl}
Rules:
1. Extract the real headline and main article/post text from that exact page.
2. If the content is in Persian, return it cleanly formatted in Persian.
3. If the content is in any other language, translate ALL of the main article/post text faithfully into fluent Iranian Persian (فارسی).
4. NEVER fabricate or guess content if you cannot access the page; if completely inaccessible, explain clearly in one Persian sentence starting with "عدم دسترسی:".
5. Return ONLY the clean Persian news/post text without extra commentary.`;

      let urlText = '';
      let urlModelUsed = 'gemini-3.5-flash';
      let urlErr: any = null;
      for (const cand of buildGeminiCandidateList('gemini-3.5-flash')) {
        try {
          const urlResp = await withTimeout(
            ai.models.generateContent({
              model: cand.model,
              contents: urlContextPrompt,
              config: {
                tools: [{ urlContext: {} }, { googleSearch: {} }],
                ...(cand.thinkingLevel ? { thinkingConfig: { thinkingLevel: cand.thinkingLevel } } : {}),
              },
            }),
            13000,
            cand.model
          );
          const candidateTxt = (urlResp.text ?? '').trim();
          if (candidateTxt) {
            urlText = candidateTxt;
            urlModelUsed = cand.model;
            if (!urlText.startsWith('عدم دسترسی:')) {
              const usage = extractGeminiUsage(urlResp, urlContextPrompt.length, urlText.length);
              return res.json({ persianText: urlText, title: extracted.title, modelUsed: urlModelUsed, usage });
            }
            break;
          }
        } catch (err: any) {
          urlErr = err;
          markModelCooldown(cand.model, err);
        }
      }

      return res.status(502).json({
        error:
          urlText ||
          formatGeminiUpstreamError(
            urlErr,
            'محتوای این لینک قابل دریافت نبود (ممکن است سایت دسترسی خودکار را مسدود کرده باشد).'
          ),
      });
    } catch (err: any) {
      return res.status(502).json({
        error: err?.message || 'خطا در استخراج و ترجمه متن لینک به فارسی.',
      });
    }
  });

  app.get('/api/ai/capabilities', (_req, res) => {
    return res.json({
      geminiAvailable: Boolean(process.env.GEMINI_API_KEY),
      groqAvailable: Boolean(process.env.GROQ_API_KEY),
      openaiAvailable: Boolean(process.env.OPENAI_API_KEY),
      anthropicAvailable: Boolean(process.env.ANTHROPIC_API_KEY),
      xaiAvailable: Boolean(process.env.XAI_API_KEY),
      deepseekAvailable: Boolean(process.env.DEEPSEEK_API_KEY),
    });
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const {
        provider = 'gemini',
        model,
        systemInstruction,
        messages,
        useWebSearch = false,
      } = req.body || {};

      if (!Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({ error: 'پیامی برای گفت‌وگو ارسال نشده است.' });
      }

      const normalizedTurns = messages
        .slice(-24)
        .map((m: any) => ({
          role: m?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          text: String(m?.text || '').trim(),
          imageBase64: typeof m?.imageBase64 === 'string' && m.imageBase64 ? m.imageBase64 : undefined,
          imageMime: typeof m?.imageMime === 'string' && m.imageMime ? m.imageMime : 'image/jpeg',
        }))
        .filter((m: any) => m.text || m.imageBase64);

      if (normalizedTurns.length === 0) {
        return res.status(400).json({ error: 'متن پیام یا تصویر معتبر نیست.' });
      }

      const hasImageTurn = normalizedTurns.some((m: any) => Boolean(m.imageBase64));
      const totalChars = normalizedTurns.reduce(
        (acc: number, m: any) => acc + m.text.length + (m.imageBase64 ? 400 : 0),
        0
      );

      const runOpenAiCompatibleChat = async (opts: {
        providerId: 'groq' | 'openai' | 'xai' | 'deepseek';
        providerLabel: string;
        secretName: string;
        apiKey?: string;
        endpoint: string;
        defaultModel: string;
        supportsVision: boolean;
      }) => {
        if (!opts.apiKey) {
          const err: any = new Error(
            `کلید سرویس ${opts.providerLabel} (${opts.secretName}) روی سرور تنظیم نشده است. می‌توانید در بخش Settings > Secrets کلید ${opts.secretName} را اضافه کنید، یا از نوار ارسال مستقیم به نسخه وب ${opts.providerLabel} / Copilot در پایین کادر پیام استفاده نمایید.`
          );
          err.statusCode = 400;
          err.missingSecret = opts.secretName;
          throw err;
        }

        if (hasImageTurn && !opts.supportsVision) {
          const err: any = new Error(
            `موتور ${opts.providerLabel} در این بخش از ارسال تصویر پشتیبانی نمی‌کند. برای تحلیل تصویر از Gemini، ChatGPT (OpenAI) یا Claude استفاده کنید.`
          );
          err.statusCode = 400;
          throw err;
        }

        const targetModel = String(model || '').trim() || opts.defaultModel;
        const isReasoningModel =
          targetModel.startsWith('o1') ||
          targetModel.startsWith('o3') ||
          targetModel === 'deepseek-reasoner';

        const formattedMessages: Array<{ role: string; content: any }> = [];
        if (systemInstruction) {
          formattedMessages.push({
            role: isReasoningModel && opts.providerId === 'openai' ? 'developer' : 'system',
            content: String(systemInstruction),
          });
        }

        for (const t of normalizedTurns) {
          if (opts.supportsVision && t.imageBase64 && t.role === 'user') {
            formattedMessages.push({
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: t.text || 'این تصویر را بررسی و تحلیل کن.',
                },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${t.imageMime};base64,${t.imageBase64}`,
                  },
                },
              ],
            });
          } else {
            formattedMessages.push({
              role: t.role,
              content: t.text || 'تصویر پیوست شد.',
            });
          }
        }

        const bodyPayload: Record<string, any> = {
          model: targetModel,
          messages: formattedMessages,
        };
        if (!isReasoningModel) {
          bodyPayload.temperature = 0.7;
        }

        const resp = await withTimeout(
          fetch(opts.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${opts.apiKey}`,
            },
            body: JSON.stringify(bodyPayload),
          }),
          28000,
          `${opts.providerLabel} (${targetModel})`
        );

        const data: any = await resp.json().catch(() => ({}));
        const replyText = String(data?.choices?.[0]?.message?.content || '').trim();
        if (!resp.ok || !replyText) {
          throw new Error(
            data?.error?.message || `خطا در ارتباط با ${opts.providerLabel} (کد ${resp.status})`
          );
        }

        const rawUsage = data?.usage;
        const usage: ServerTokenUsage = rawUsage?.total_tokens
          ? {
              promptTokens: Number(rawUsage.prompt_tokens || 0),
              completionTokens: Number(rawUsage.completion_tokens || 0),
              totalTokens: Number(rawUsage.total_tokens || 0),
              isExact: true,
            }
          : {
              promptTokens: Math.max(1, Math.ceil(totalChars / 4)),
              completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
              totalTokens: Math.max(2, Math.ceil((totalChars + replyText.length) / 4)),
              isExact: false,
            };

        return {
          text: replyText,
          providerUsed: opts.providerId,
          modelUsed: targetModel,
          usage,
          sources: [] as Array<{ title: string; uri: string }>,
        };
      };

      const runAnthropicChat = async (targetModel?: string) => {
        const anthropicKey = process.env.ANTHROPIC_API_KEY;
        if (!anthropicKey) {
          const err: any = new Error(
            'کلید سرویس Claude / Anthropic (ANTHROPIC_API_KEY) روی سرور تنظیم نشده است. می‌توانید در Settings > Secrets کلید را وارد کنید یا از لینک مستقیم Claude در پایین کادر پیام استفاده نمایید.'
          );
          err.statusCode = 400;
          err.missingSecret = 'ANTHROPIC_API_KEY';
          throw err;
        }

        const claudeModel = String(targetModel || '').trim() || 'claude-sonnet-4-20250514';
        const anthropicMessages = normalizedTurns.map((t) => {
          const blocks: any[] = [];
          if (t.imageBase64 && t.role === 'user') {
            const safeMediaType = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(
              t.imageMime
            )
              ? t.imageMime
              : 'image/jpeg';
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: safeMediaType,
                data: t.imageBase64,
              },
            });
          }
          blocks.push({
            type: 'text',
            text: t.text || 'این تصویر را بررسی و تحلیل کن.',
          });
          return {
            role: t.role,
            content: blocks,
          };
        });

        const bodyPayload: Record<string, any> = {
          model: claudeModel,
          max_tokens: 4096,
          messages: anthropicMessages,
        };
        if (systemInstruction) {
          bodyPayload.system = String(systemInstruction);
        }

        const resp = await withTimeout(
          fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': anthropicKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(bodyPayload),
          }),
          28000,
          `Claude (${claudeModel})`
        );

        const data: any = await resp.json().catch(() => ({}));
        const replyText = Array.isArray(data?.content)
          ? data.content
              .filter((b: any) => b?.type === 'text' && b?.text)
              .map((b: any) => b.text)
              .join('\n')
              .trim()
          : '';

        if (!resp.ok || !replyText) {
          throw new Error(
            data?.error?.message || `خطا در ارتباط با Claude / Anthropic (کد ${resp.status})`
          );
        }

        const inTok = Number(data?.usage?.input_tokens || 0);
        const outTok = Number(data?.usage?.output_tokens || 0);
        const usage: ServerTokenUsage =
          inTok + outTok > 0
            ? {
                promptTokens: inTok,
                completionTokens: outTok,
                totalTokens: inTok + outTok,
                isExact: true,
              }
            : {
                promptTokens: Math.max(1, Math.ceil(totalChars / 4)),
                completionTokens: Math.max(1, Math.ceil(replyText.length / 4)),
                totalTokens: Math.max(2, Math.ceil((totalChars + replyText.length) / 4)),
                isExact: false,
              };

        return {
          text: replyText,
          providerUsed: 'anthropic' as const,
          modelUsed: claudeModel,
          usage,
          sources: [] as Array<{ title: string; uri: string }>,
        };
      };

      const runGeminiChat = async (targetModel?: string) => {
        if (!process.env.GEMINI_API_KEY) {
          const err: any = new Error(
            'کلید Gemini روی سرور تنظیم نشده است. لطفاً در Settings > Secrets مقدار GEMINI_API_KEY را بررسی کنید.'
          );
          err.statusCode = 400;
          throw err;
        }
        const geminiContents = normalizedTurns.map((t: any) => {
          const parts: any[] = [];
          if (t.imageBase64) {
            parts.push({
              inlineData: {
                mimeType: t.imageMime || 'image/jpeg',
                data: t.imageBase64,
              },
            });
          }
          if (t.text) {
            parts.push({ text: t.text });
          } else if (t.imageBase64) {
            parts.push({ text: 'این تصویر را بررسی و تحلیل کن.' });
          }
          return {
            role: t.role === 'assistant' ? 'model' : 'user',
            parts,
          };
        });

        const candidates = buildGeminiCandidateList(
          targetModel && String(targetModel).startsWith('gemini') ? targetModel : 'gemini-3.5-flash'
        );

        let lastErr: any = null;
        const chatStartMs = Date.now();

        for (const candidate of candidates) {
          const remainingMs = 23000 - (Date.now() - chatStartMs);
          if (remainingMs < 3500) break;

          try {
            const config: Record<string, any> = {};
            if (systemInstruction) {
              config.systemInstruction = String(systemInstruction);
            }
            if (candidate.thinkingLevel) {
              config.thinkingConfig = { thinkingLevel: candidate.thinkingLevel };
            }
            if (useWebSearch && candidate.model.startsWith('gemini-')) {
              config.tools = [{ googleSearch: {} }, { urlContext: {} }];
            }

            const response = await withTimeout(
              ai.models.generateContent({
                model: candidate.model,
                contents: geminiContents,
                config,
              }),
              Math.min(12000, remainingMs),
              candidate.model
            );

            const replyText = (response.text ?? '').trim();
            if (!replyText) {
              throw new Error('پاسخ خالی از مدل دریافت شد.');
            }

            const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const seenUri = new Set<string>();
            const sources: Array<{ title: string; uri: string }> = [];
            for (const ch of rawChunks) {
              const uri = ch?.web?.uri;
              if (uri && !seenUri.has(uri)) {
                seenUri.add(uri);
                sources.push({
                  title: String(ch?.web?.title || uri),
                  uri: String(uri),
                });
              }
            }

            const usage = extractGeminiUsage(response, totalChars, replyText.length);
            return {
              text: replyText,
              providerUsed: 'gemini' as const,
              modelUsed: candidate.model,
              usage,
              sources,
            };
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(candidate.model, err);
          }
        }
        throw new Error(formatGeminiUpstreamError(lastErr, 'خطا در ارتباط با سرویس Gemini.'));
      };

      switch (provider) {
        case 'openai': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'openai',
            providerLabel: 'ChatGPT / OpenAI',
            secretName: 'OPENAI_API_KEY',
            apiKey: process.env.OPENAI_API_KEY,
            endpoint: 'https://api.openai.com/v1/chat/completions',
            defaultModel: 'gpt-4o-mini',
            supportsVision: true,
          });
          return res.json(result);
        }
        case 'anthropic': {
          const result = await runAnthropicChat(model);
          return res.json(result);
        }
        case 'xai': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'xai',
            providerLabel: 'Grok / xAI',
            secretName: 'XAI_API_KEY',
            apiKey: process.env.XAI_API_KEY,
            endpoint: 'https://api.x.ai/v1/chat/completions',
            defaultModel: 'grok-3-mini',
            supportsVision: false,
          });
          return res.json(result);
        }
        case 'deepseek': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'deepseek',
            providerLabel: 'DeepSeek',
            secretName: 'DEEPSEEK_API_KEY',
            apiKey: process.env.DEEPSEEK_API_KEY,
            endpoint: 'https://api.deepseek.com/chat/completions',
            defaultModel: 'deepseek-chat',
            supportsVision: false,
          });
          return res.json(result);
        }
        case 'groq': {
          const result = await runOpenAiCompatibleChat({
            providerId: 'groq',
            providerLabel: 'Groq',
            secretName: 'GROQ_API_KEY',
            apiKey: process.env.GROQ_API_KEY,
            endpoint: 'https://api.groq.com/openai/v1/chat/completions',
            defaultModel: 'openai/gpt-oss-120b',
            supportsVision: false,
          });
          return res.json(result);
        }
        case 'gemini':
        default: {
          const result = await runGeminiChat(model);
          return res.json(result);
        }
      }
    } catch (err: any) {
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 502;
      return res.status(status).json({
        error: err?.message || 'خطا در گفت‌وگو با هوش مصنوعی.',
        missingSecret: err?.missingSecret,
      });
    }
  });

  app.post('/api/slide-web-images', async (req, res) => {
    try {
      const rawSlides = Array.isArray(req.body?.slides) ? req.body.slides : [];
      if (rawSlides.length === 0) {
        return res.status(400).json({ error: 'لیست اسلایدها ارسال نشده است.' });
      }

      const BROWSER_UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
      const WIKI_HEADERS = {
        'User-Agent': 'XContentStudio/1.0 (https://aistudio.google.com; editorial-slides)',
        Accept: 'application/json',
      };

      const sanitizeQuery = (raw: string): string => {
        return String(raw || '')
          .replace(
            /\b(photorealistic|ultra realistic|editorial|cinematic|lighting|mood|16:9|widescreen|no text|watermark|high quality|dramatic|studio|4k|8k|photography|photograph|illustration|aesthetic|concept|stylized|graphic|abstract|golden hour|aerial view)\b/gi,
            ' '
          )
          .replace(/[«»"'()[\]{}:؛،!؟?•\-–—|\/\\]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .split(' ')
          .filter(Boolean)
          .slice(0, 6)
          .join(' ');
      };

      const isGoodPhotoUrl = (url: string, mime?: string): boolean => {
        const lower = url.toLowerCase();
        if (
          lower.endsWith('.svg') ||
          lower.includes('.svg/') ||
          lower.endsWith('.pdf') ||
          lower.endsWith('.tif') ||
          lower.endsWith('.gif')
        ) {
          return false;
        }
        if (mime && mime.includes('svg')) return false;
        if (
          /shutterstock|istockphoto|alamy|gettyimages|123rf|depositphotos|dreamstime|vecteezy|freepik|stock\.adobe|megapixl|canstockphoto|bigstockphoto|dissolve\.com|pond5/i.test(
            lower
          )
        ) {
          return false;
        }
        if (/flag_of_|coat_of_arms|map_of_|blank_map|locator_map|favicon|sprite|spacer|placeholder|avatar-default/i.test(lower)) {
          return false;
        }
        return true;
      };

      const isGoodPhotoTitle = (title: string): boolean => {
        const lower = String(title || '').toLowerCase();
        if (
          /premium photo|stock vector|royalty[- ]?free|clipart|free vector|download vector|powerpoint template|presentation template|infographic template|mockup/i.test(
            lower
          )
        ) {
          return false;
        }
        return true;
      };

      interface PhotoCandidate {
        url: string;
        thumbUrl?: string;
        title: string;
        score: number;
      }

      const scoreTitleMatch = (title: string, query: string): number => {
        const tokens = query
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 2);
        if (!tokens.length) return 1;
        const lowerTitle = String(title || '').toLowerCase();
        let hits = 0;
        for (const t of tokens) {
          if (lowerTitle.includes(t)) hits += 1;
        }
        return hits;
      };

      const searchBingImages = async (query: string): Promise<PhotoCandidate[]> => {
        const hasPersian = /[\u0600-\u06FF]/.test(query);
        const mkt = hasPersian ? 'fa-IR' : 'en-US';
        const endpoint = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=18&adlt=moderate&mkt=${mkt}`;
        const resp = await withTimeout(
          fetch(endpoint, {
            headers: {
              'User-Agent': BROWSER_UA,
              'Accept-Language': hasPersian ? 'fa-IR,fa;q=0.9,en;q=0.8' : 'en-US,en;q=0.9',
            },
          }),
          4500,
          'bing-img'
        );
        if (!resp.ok) return [];
        const html = await resp.text();
        const cards: PhotoCandidate[] = [];
        const seen = new Set<string>();

        for (const match of html.matchAll(/\bm="(\{[^"]+\})"/g)) {
          const decoded = match[1]
            .replace(/&quot;/g, '"')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
          let parsed: any = null;
          try {
            parsed = JSON.parse(decoded);
          } catch {
            continue;
          }
          const murl = String(parsed?.murl || '').trim();
          const turl = String(parsed?.turl || '').trim();
          const title = String(parsed?.t || query).trim();
          if (!murl || !murl.startsWith('http') || seen.has(murl)) continue;
          if (!isGoodPhotoUrl(murl) || !isGoodPhotoTitle(title)) continue;
          seen.add(murl);
          cards.push({
            url: murl,
            thumbUrl: turl.startsWith('http') ? turl : undefined,
            title,
            score: scoreTitleMatch(title, query) + 2,
          });
          if (cards.length >= 12) break;
        }

        cards.sort((a, b) => b.score - a.score);
        return cards;
      };

      const searchDuckDuckGoImages = async (query: string): Promise<PhotoCandidate[]> => {
        try {
          const pageResp = await withTimeout(
            fetch(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`, {
              headers: { 'User-Agent': BROWSER_UA },
            }),
            3500,
            'ddg-init'
          );
          if (!pageResp.ok) return [];
          const html = await pageResp.text();
          const vqd =
            html.match(/vqd=["']?([^"'&]+)["']?/)?.[1] ||
            html.match(/vqd=([0-9-]+)/)?.[1];
          if (!vqd) return [];

          const hasPersian = /[\u0600-\u06FF]/.test(query);
          const apiResp = await withTimeout(
            fetch(
              `https://duckduckgo.com/i.js?l=${hasPersian ? 'ir-fa' : 'us-en'}&o=json&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqd)}&f=,,,,,&p=1`,
              {
                headers: {
                  'User-Agent': BROWSER_UA,
                  Referer: 'https://duckduckgo.com/',
                  Accept: 'application/json',
                },
              }
            ),
            4000,
            'ddg-json'
          );
          if (!apiResp.ok) return [];
          const data: any = await apiResp.json().catch(() => null);
          const results = Array.isArray(data?.results) ? data.results : [];
          const cards: PhotoCandidate[] = [];
          for (const r of results) {
            const imgUrl = String(r?.image || '').trim();
            const thumbUrl = String(r?.thumbnail || '').trim();
            const title = String(r?.title || query).trim();
            const w = Number(r?.width || 0);
            const h = Number(r?.height || 0);
            if (!imgUrl || !imgUrl.startsWith('http') || !isGoodPhotoUrl(imgUrl) || !isGoodPhotoTitle(title)) {
              continue;
            }
            if (w > 0 && w < 380) continue;
            if (w > 0 && h > 0 && (w / h > 3.2 || h / w > 2.2)) continue;
            cards.push({
              url: imgUrl,
              thumbUrl: thumbUrl.startsWith('http') ? thumbUrl : undefined,
              title,
              score: scoreTitleMatch(title, query) + 2,
            });
            if (cards.length >= 10) break;
          }
          cards.sort((a, b) => b.score - a.score);
          return cards;
        } catch {
          return [];
        }
      };

      const searchWikipedia = async (lang: 'en' | 'fa', query: string): Promise<PhotoCandidate[]> => {
        const endpoint = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          query
        )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=960&format=json`;
        const resp = await withTimeout(fetch(endpoint, { headers: WIKI_HEADERS }), 3500, `wiki-${lang}`);
        if (!resp.ok) return [];
        const data: any = await resp.json().catch(() => null);
        const pages = Object.values(data?.query?.pages || {}) as any[];
        pages.sort((a, b) => (a?.index || 99) - (b?.index || 99));
        return pages
          .filter((p) => p?.thumbnail?.source && isGoodPhotoUrl(p.thumbnail.source))
          .map((p) => ({
            url: String(p.thumbnail.source),
            title: String(p.title || query),
            score: scoreTitleMatch(String(p.title || ''), query),
          }));
      };

      const searchCommons = async (query: string): Promise<PhotoCandidate[]> => {
        const endpoint = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
          query
        )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1024&format=json`;
        const resp = await withTimeout(fetch(endpoint, { headers: WIKI_HEADERS }), 3500, 'commons');
        if (!resp.ok) return [];
        const data: any = await resp.json().catch(() => null);
        const pages = Object.values(data?.query?.pages || {}) as any[];
        pages.sort((a, b) => (a?.index || 99) - (b?.index || 99));
        const candidates: PhotoCandidate[] = [];
        for (const p of pages) {
          const info = Array.isArray(p?.imageinfo) ? p.imageinfo[0] : null;
          const imgUrl = info?.thumburl || info?.url;
          const mime = String(info?.mime || '');
          const w = Number(info?.thumbwidth || info?.width || 0);
          const h = Number(info?.thumbheight || info?.height || 0);
          if (!imgUrl || !isGoodPhotoUrl(imgUrl, mime)) continue;
          if (w > 0 && w < 380) continue;
          if (w > 0 && h > 0 && (w / h > 3.2 || h / w > 2.2)) continue;
          const title = String(p?.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
          candidates.push({
            url: String(imgUrl),
            title,
            score: scoreTitleMatch(title, query),
          });
        }
        return candidates;
      };

      const fetchImageAsDataUrl = async (imgUrl: string, timeoutMs = 4200): Promise<string | null> => {
        try {
          const imgResp = await withTimeout(
            fetch(imgUrl, {
              headers: {
                'User-Agent': BROWSER_UA,
                Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              },
            }),
            timeoutMs,
            'img-dl'
          );
          if (!imgResp.ok) return null;
          const ctype = (imgResp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          if (!ctype.startsWith('image/') || ctype.includes('svg')) return null;
          const arrBuf = await imgResp.arrayBuffer();
          if (arrBuf.byteLength < 3000 || arrBuf.byteLength > 5 * 1024 * 1024) return null;
          const b64 = Buffer.from(arrBuf).toString('base64');
          return `data:${ctype};base64,${b64}`;
        } catch {
          return null;
        }
      };

      const slidesQueue = rawSlides.slice(0, 14);
      const startWebMs = Date.now();
      const altLimit = Math.min(6, Math.max(2, Number(req.body?.candidateLimit) || 3));
      const poolBySlide = new Map<number, PhotoCandidate[]>();

      // Phase A: Gather candidate pools in parallel across slides
      const gatherForSlide = async (item: any) => {
        if (Date.now() - startWebMs > 9500) return;
        const slideNum = Number(item?.slideNumber);
        if (!slideNum) return;

        const queriesToTry = [
          sanitizeQuery(item?.query || ''),
          sanitizeQuery(item?.fallbackQuery || ''),
          sanitizeQuery(item?.deckQuery || ''),
        ].filter((q, idx, arr) => q.length >= 2 && arr.indexOf(q) === idx);

        if (queriesToTry.length === 0) return;

        const collected: PhotoCandidate[] = [];
        const seenPoolUrls = new Set<string>();

        for (const q of queriesToTry) {
          if (Date.now() - startWebMs > 9500) break;
          const hasPersian = /[\u0600-\u06FF]/.test(q);
          const [bingRes, ddgRes] = await Promise.all([
            searchBingImages(q).catch(() => []),
            searchDuckDuckGoImages(q).catch(() => []),
          ]);
          let merged = [...bingRes, ...ddgRes];
          if (merged.length < 3) {
            const wikiPool = hasPersian
              ? await searchWikipedia('fa', q).catch(() => [])
              : await Promise.all([
                  searchWikipedia('en', q).catch(() => []),
                  searchCommons(q).catch(() => []),
                ]).then(([w, c]) => [...w, ...c]);
            merged = [...merged, ...wikiPool];
          }
          for (const c of merged) {
            if (!seenPoolUrls.has(c.url)) {
              seenPoolUrls.add(c.url);
              collected.push(c);
            }
          }
          if (collected.length >= 7) break;
        }

        collected.sort((a, b) => b.score - a.score);
        if (collected.length > 0) {
          poolBySlide.set(slideNum, collected.slice(0, 8));
        }
      };

      let gatherCursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, slidesQueue.length) }, async () => {
          while (gatherCursor < slidesQueue.length && Date.now() - startWebMs < 9500) {
            const item = slidesQueue[gatherCursor++];
            await gatherForSlide(item);
          }
        })
      );

      // Phase B: Gemini Batch Semantic Reranking (match each slide's actual text to best candidate photo title)
      if (process.env.GEMINI_API_KEY && poolBySlide.size > 0 && Date.now() - startWebMs < 11500) {
        const slidesWithPools = slidesQueue
          .filter((item: any) => poolBySlide.has(Number(item?.slideNumber)))
          .map((item: any) => {
            const sNum = Number(item.slideNumber);
            const cands = poolBySlide.get(sNum) || [];
            const contextText = String(item?.slideText || item?.fallbackQuery || item?.query || '').slice(0, 180);
            return `Slide ${sNum}: "${contextText}"\nCandidates:\n${cands
              .map((c, idx) => `  [${idx}] ${c.title.slice(0, 90)}`)
              .join('\n')}`;
          });

        if (slidesWithPools.length > 0) {
          const rerankPrompt = `For each presentation slide, choose the candidate index [0..N] whose photo title MOST accurately represents the real-world subject of that slide's text (avoid memes, ads, unrelated people, or generic clip-art). Return ONLY JSON: {"picks":{"1":0,"2":1,...}}.

${slidesWithPools.join('\n\n')}`;

          for (const cand of buildGeminiCandidateList('gemini-3.5-flash-lite').slice(0, 2)) {
            if (Date.now() - startWebMs > 12500) break;
            try {
              const rr = await withTimeout(
                ai.models.generateContent({
                  model: cand.model,
                  contents: rerankPrompt,
                  config: { responseMimeType: 'application/json' },
                }),
                4800,
                `rerank-${cand.model}`
              );
              const parsed = JSON.parse(String(rr.text || '{}').replace(/^```json\s*/i, '').replace(/\s*```$/i, ''));
              const picks = parsed?.picks || {};
              for (const [sKey, idxRaw] of Object.entries(picks)) {
                const sNum = Number(sKey);
                const chosenIdx = Number(idxRaw);
                const list = poolBySlide.get(sNum);
                if (list && Number.isInteger(chosenIdx) && chosenIdx >= 0 && chosenIdx < list.length) {
                  const chosen = list[chosenIdx];
                  poolBySlide.set(sNum, [chosen, ...list.filter((_, i) => i !== chosenIdx)]);
                }
              }
              break;
            } catch (err: any) {
              markModelCooldown(cand.model, err);
            }
          }
        }
      }

      // Phase C: Download primary image (unique per slide) + fast thumbnail alternatives
      const usedPrimaryUrls = new Set<string>();
      const images: Record<
        number,
        {
          dataUrl: string;
          sourceTitle: string;
          alternatives: Array<{ dataUrl: string; sourceTitle: string }>;
        }
      > = {};

      const downloadForSlide = async (item: any) => {
        if (Date.now() - startWebMs > 19500) return;
        const slideNum = Number(item?.slideNumber);
        const list = poolBySlide.get(slideNum) || [];
        if (!list.length) return;

        let primaryUrlUsed = '';
        let primaryDataUrl: string | null = null;
        let primaryTitle = '';

        for (const cand of list) {
          if (Date.now() - startWebMs > 19500) break;
          if (usedPrimaryUrls.has(cand.url)) continue;
          usedPrimaryUrls.add(cand.url);
          let dUrl = await fetchImageAsDataUrl(cand.url, 4000);
          if (!dUrl && cand.thumbUrl) {
            dUrl = await fetchImageAsDataUrl(cand.thumbUrl, 3000);
          }
          if (dUrl) {
            primaryUrlUsed = cand.url;
            primaryDataUrl = dUrl;
            primaryTitle = cand.title;
            break;
          }
        }

        if (!primaryDataUrl) return;

        // Fetch fast thumbnail alternatives in parallel so user can 1-click swap in preview
        const altCands = list.filter((c) => c.url !== primaryUrlUsed).slice(0, altLimit);
        const altResults = await Promise.all(
          altCands.map(async (c) => {
            if (Date.now() - startWebMs > 20500) return null;
            const fastUrl = c.thumbUrl || c.url;
            const dUrl = await fetchImageAsDataUrl(fastUrl, 2600);
            return dUrl ? { dataUrl: dUrl, sourceTitle: c.title } : null;
          })
        );

        const alternatives = altResults.filter((x): x is { dataUrl: string; sourceTitle: string } => Boolean(x));
        images[slideNum] = {
          dataUrl: primaryDataUrl,
          sourceTitle: primaryTitle,
          alternatives,
        };
      };

      let dlCursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, slidesQueue.length) }, async () => {
          while (dlCursor < slidesQueue.length && Date.now() - startWebMs <= 19500) {
            const item = slidesQueue[dlCursor++];
            await downloadForSlide(item);
          }
        })
      );

      return res.json({ images });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'خطا در جستجو و دریافت تصاویر وب برای اسلایدها.',
      });
    }
  });

  // ==========================================================================
  // Karaoke Studio FFmpeg Export Engine (Standard Camtasia MP4 + Alpha Overlays)
  // ==========================================================================
  type KaraokeExportMode = 'mp4_burn' | 'mov_alpha' | 'webm_alpha' | 'mp4_chroma';

  interface KaraokeJobState {
    jobId: string;
    dir: string;
    mode: KaraokeExportMode;
    width: number;
    height: number;
    chromaHex: string;
    keptIntervals: Array<{ start: number; end: number }>;
    totalDurationSec: number;
    hasVideoFile: boolean;
    videoPath: string | null;
    framesDir: string;
    outputPath: string | null;
    outputFileName: string;
    outputMimeType: string;
    status: 'uploading' | 'processing' | 'done' | 'error';
    progress: number;
    error?: string;
    createdAt: number;
  }

  const KARAOKE_JOBS_ROOT = path.join(os.tmpdir(), 'karaoke_ffmpeg_jobs');
  const karaokeJobs = new Map<string, KaraokeJobState>();
  const SAFE_KARAOKE_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
  const SAFE_FRAME_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;

  const cleanupOldKaraokeJobs = async () => {
    const cutoff = Date.now() - 25 * 60 * 1000;
    for (const [id, job] of karaokeJobs.entries()) {
      if (job.createdAt < cutoff && job.status !== 'processing') {
        karaokeJobs.delete(id);
        fs.promises.rm(job.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
    try {
      if (fs.existsSync(KARAOKE_JOBS_ROOT)) {
        const entries = await fs.promises.readdir(KARAOKE_JOBS_ROOT, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isDirectory()) continue;
          if (!karaokeJobs.has(ent.name)) {
            const fullPath = path.join(KARAOKE_JOBS_ROOT, ent.name);
            const stat = await fs.promises.stat(fullPath).catch(() => null);
            if (stat && stat.mtimeMs < cutoff) {
              await fs.promises.rm(fullPath, { recursive: true, force: true }).catch(() => {});
            }
          }
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  const probeMediaStreams = (filePath: string): Promise<{ hasVideo: boolean; hasAudio: boolean; durationSec: number }> => {
    return new Promise((resolve) => {
      const proc = spawn('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type:format=duration',
        '-of',
        'json',
        filePath,
      ]);
      let out = '';
      proc.stdout.on('data', (d) => {
        out += d.toString();
      });
      proc.on('close', () => {
        try {
          const parsed = JSON.parse(out || '{}');
          const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
          const hasVideo = streams.some((s: any) => s?.codec_type === 'video');
          const hasAudio = streams.some((s: any) => s?.codec_type === 'audio');
          const durationSec = Number(parsed?.format?.duration) || 0;
          resolve({ hasVideo, hasAudio, durationSec });
        } catch {
          resolve({ hasVideo: true, hasAudio: false, durationSec: 0 });
        }
      });
      proc.on('error', () => {
        resolve({ hasVideo: true, hasAudio: false, durationSec: 0 });
      });
    });
  };

  const parseFfmpegTimeSeconds = (line: string): number | null => {
    const m = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  };

  app.post('/api/karaoke/job/start', async (req, res) => {
    try {
      await cleanupOldKaraokeJobs();
      const body = req.body || {};
      const allowedModes: KaraokeExportMode[] = ['mp4_burn', 'mov_alpha', 'webm_alpha', 'mp4_chroma'];
      const mode: KaraokeExportMode = allowedModes.includes(body.mode) ? body.mode : 'mp4_burn';
      const rawW = Math.max(320, Math.min(3840, Number(body.width) || 1280));
      const rawH = Math.max(240, Math.min(3840, Number(body.height) || 720));
      const width = Math.floor(rawW / 2) * 2;
      const height = Math.floor(rawH / 2) * 2;
      const chromaRaw = String(body.chromaHex || '00FF00').replace(/[^a-fA-F0-9]/g, '').slice(0, 6);
      const chromaHex = chromaRaw.length === 6 ? chromaRaw.toUpperCase() : '00FF00';
      const keptIntervals = Array.isArray(body.keptIntervals)
        ? body.keptIntervals
            .map((s: any) => ({
              start: Math.max(0, Number(s?.start) || 0),
              end: Math.max(0.05, Number(s?.end) || 0.05),
            }))
            .filter((s: { start: number; end: number }) => s.end > s.start + 0.03)
        : [];
      const totalDurationSec = Math.max(
        0.5,
        Number(body.totalDurationSec) ||
          keptIntervals.reduce((acc: number, s: { start: number; end: number }) => acc + (s.end - s.start), 0) ||
          5
      );
      const hasVideoFile = Boolean(body.hasVideoFile);
      const safeExt = String(body.videoExt || 'mp4')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 8) || 'mp4';

      const jobId = `kj_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const dir = path.join(KARAOKE_JOBS_ROOT, jobId);
      const framesDir = path.join(dir, 'frames');
      await fs.promises.mkdir(framesDir, { recursive: true });

      const videoPath = hasVideoFile ? path.join(dir, `input_video.${safeExt}`) : null;
      const job: KaraokeJobState = {
        jobId,
        dir,
        mode,
        width,
        height,
        chromaHex,
        keptIntervals,
        totalDurationSec,
        hasVideoFile,
        videoPath,
        framesDir,
        outputPath: null,
        outputFileName: 'export.mp4',
        outputMimeType: 'video/mp4',
        status: 'uploading',
        progress: 0,
        createdAt: Date.now(),
      };
      karaokeJobs.set(jobId, job);
      return res.json({ jobId, width, height });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در آغاز پروژه خروجی ویدیو' });
    }
  });

  app.post(
    '/api/karaoke/job/:jobId/video-chunk',
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    async (req, res) => {
      try {
        const { jobId } = req.params;
        if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
          return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
        }
        const job = karaokeJobs.get(jobId);
        if (!job || !job.videoPath) {
          return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          return res.status(400).json({ error: 'قطعه فایل خالی است.' });
        }
        await fs.promises.appendFile(job.videoPath, req.body);
        return res.json({ ok: true, bytes: req.body.length });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'خطا در ذخیره قطعه ویدیو' });
      }
    }
  );

  app.post('/api/karaoke/job/:jobId/overlay-batch', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = karaokeJobs.get(jobId);
      if (!job) {
        return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
      }
      const frames = Array.isArray(req.body?.frames) ? req.body.frames : [];
      for (const fr of frames) {
        const key = String(fr?.key || '');
        if (!SAFE_FRAME_KEY_RE.test(key)) continue;
        const b64 = String(fr?.base64Png || '').replace(/^data:image\/\w+;base64,/, '');
        if (!b64) continue;
        const outFile = path.join(job.framesDir, `${key}.png`);
        await fs.promises.writeFile(outFile, Buffer.from(b64, 'base64'));
      }
      return res.json({ ok: true, saved: frames.length });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در ذخیره فریم‌های زیرنویس' });
    }
  });

  app.post('/api/karaoke/job/:jobId/render', async (req, res) => {
    try {
      const { jobId } = req.params;
      if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
        return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
      }
      const job = karaokeJobs.get(jobId);
      if (!job) {
        return res.status(404).json({ error: 'پروژه خروجی یافت نشد.' });
      }

      const timeline = Array.isArray(req.body?.timeline) ? req.body.timeline : [];
      if (!timeline.length) {
        return res.status(400).json({ error: 'تایم‌لاین فریم‌های زیرنویس خالی است.' });
      }

      const baseFileName = String(req.body?.baseName || 'karaoke_video')
        .replace(/[^\p{L}\p{N}_-]+/gu, '_')
        .slice(0, 60) || 'karaoke_video';

      const concatLines: string[] = ['ffconcat version 1.0'];
      let lastValidFilePath = '';
      for (const item of timeline) {
        const key = String(item?.key || '');
        if (!SAFE_FRAME_KEY_RE.test(key)) continue;
        const pngPath = path.join(job.framesDir, `${key}.png`);
        if (!fs.existsSync(pngPath)) continue;
        const durSec = Math.max(0.01, Number(item?.durationSec) || 0.0333);
        const escapedPath = pngPath.replace(/'/g, "'\\''");
        concatLines.push(`file '${escapedPath}'`);
        concatLines.push(`duration ${durSec.toFixed(4)}`);
        lastValidFilePath = escapedPath;
      }
      if (!lastValidFilePath) {
        return res.status(400).json({ error: 'هیچ تصویر زیرنویسی برای رندر یافت نشد.' });
      }
      concatLines.push(`file '${lastValidFilePath}'`);

      const concatFilePath = path.join(job.dir, 'overlay_concat.txt');
      await fs.promises.writeFile(concatFilePath, concatLines.join('\n') + '\n', 'utf8');

      job.status = 'processing';
      job.progress = 4;

      // Run FFmpeg asynchronously so HTTP response returns immediately (zero proxy timeout)
      (async () => {
        try {
          let ffmpegArgs: string[] = [];
          const totalDur = Math.max(0.5, job.totalDurationSec);

          if (job.mode === 'mov_alpha') {
            job.outputFileName = `${baseFileName}_subtitle_transparent.mov`;
            job.outputMimeType = 'video/quicktime';
            job.outputPath = path.join(job.dir, 'output_overlay.mov');
            ffmpegArgs = [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-vf',
              'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=rgba',
              '-c:v',
              'png',
              '-pix_fmt',
              'rgba',
              '-r',
              '30',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else if (job.mode === 'webm_alpha') {
            job.outputFileName = `${baseFileName}_subtitle_transparent.webm`;
            job.outputMimeType = 'video/webm';
            job.outputPath = path.join(job.dir, 'output_overlay.webm');
            ffmpegArgs = [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-vf',
              'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuva420p',
              '-c:v',
              'libvpx-vp9',
              '-pix_fmt',
              'yuva420p',
              '-b:v',
              '2500k',
              '-deadline',
              'realtime',
              '-cpu-used',
              '4',
              '-auto-alt-ref',
              '0',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else if (job.mode === 'mp4_chroma') {
            job.outputFileName = `${baseFileName}_subtitle_chromakey.mp4`;
            job.outputMimeType = 'video/mp4';
            job.outputPath = path.join(job.dir, 'output_chroma.mp4');
            ffmpegArgs = [
              '-y',
              '-f',
              'lavfi',
              '-i',
              `color=c=0x${job.chromaHex}:s=${job.width}x${job.height}:r=30:d=${totalDur.toFixed(3)}`,
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFilePath,
              '-filter_complex',
              '[1:v]fps=30[ov_cfr];[ov_cfr][0:v]scale2ref[ov][bg];[bg][ov]overlay=0:0:eof_action=pass,fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vout]',
              '-map',
              '[vout]',
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-crf',
              '15',
              '-profile:v',
              'main',
              '-level',
              '4.0',
              '-bf',
              '0',
              '-pix_fmt',
              'yuv420p',
              '-r',
              '30',
              '-brand',
              'mp42',
              '-movflags',
              '+faststart',
              '-t',
              totalDur.toFixed(3),
              '-an',
              job.outputPath,
            ];
          } else {
            // mp4_burn: Universal H.264 Main@L4.0 (no B-frames) + AAC 44.1kHz MP4 compatible with Camtasia 8+ & all players
            if (!job.videoPath || !fs.existsSync(job.videoPath)) {
              throw new Error('فایل ویدیو یا صوت اصلی به سرور ارسال نشده است.');
            }
            const probe = await probeMediaStreams(job.videoPath);
            if (!probe.hasVideo && !probe.hasAudio) {
              throw new Error('مسیر ویدیویی یا صوتی معتبری در فایل یافت نشد.');
            }

            job.outputFileName = `${baseFileName}_karaoke_standard.mp4`;
            job.outputMimeType = 'video/mp4';
            job.outputPath = path.join(job.dir, 'output_standard.mp4');

            const intervals =
              job.keptIntervals.length > 0
                ? job.keptIntervals
                : [{ start: 0, end: Math.max(0.5, probe.durationSec || totalDur) }];

            const filterParts: string[] = [];
            const vLabels: string[] = [];
            const aLabels: string[] = [];

            if (!probe.hasVideo) {
              // Audio-only source: create clean studio dark canvas [2:v] synced to trimmed audio [0:a] and subtitle overlay [1:v]
              filterParts.push('[2:v]fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]');
              if (intervals.length === 1 && intervals[0].start <= 0.04 && probe.durationSec > 0 && intervals[0].end >= probe.durationSec - 0.08) {
                filterParts.push('[0:a]aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]');
              } else {
                intervals.forEach((seg, idx) => {
                  const s = Math.max(0, seg.start).toFixed(3);
                  const e = Math.max(seg.start + 0.05, seg.end).toFixed(3);
                  filterParts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${idx}]`);
                  aLabels.push(`[a${idx}]`);
                });
                if (intervals.length === 1) {
                  filterParts.push(`${aLabels[0]}aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                } else {
                  filterParts.push(`${aLabels.join('')}concat=n=${intervals.length}:v=0:a=1,aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                }
              }

              filterParts.push('[1:v]fps=30,setpts=PTS-STARTPTS[ov_cfr]');
              filterParts.push('[ov_cfr][vbase]scale2ref[ov][vref]');
              filterParts.push('[vref][ov]overlay=0:0:eof_action=pass,fps=30,format=yuv420p[vout]');

              ffmpegArgs = [
                '-y',
                '-i',
                job.videoPath,
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatFilePath,
                '-f',
                'lavfi',
                '-i',
                `color=c=0x0b1120:s=${job.width}x${job.height}:r=30:d=${totalDur.toFixed(3)}`,
                '-filter_complex',
                filterParts.join(';'),
                '-map',
                '[vout]',
                '-map',
                '[abase]',
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '18',
                '-profile:v',
                'main',
                '-level',
                '4.0',
                '-bf',
                '0',
                '-pix_fmt',
                'yuv420p',
                '-r',
                '30',
                '-brand',
                'mp42',
                '-c:a',
                'aac',
                '-b:a',
                '192k',
                '-ar',
                '44100',
                '-ac',
                '2',
                '-t',
                totalDur.toFixed(3),
                '-movflags',
                '+faststart',
                job.outputPath,
              ];
            } else {
              if (intervals.length === 1 && intervals[0].start <= 0.04 && probe.durationSec > 0 && intervals[0].end >= probe.durationSec - 0.08) {
                filterParts.push('[0:v]fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]');
                if (probe.hasAudio) {
                  filterParts.push('[0:a]aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]');
                }
              } else {
                intervals.forEach((seg, idx) => {
                  const s = Math.max(0, seg.start).toFixed(3);
                  const e = Math.max(seg.start + 0.05, seg.end).toFixed(3);
                  filterParts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${idx}]`);
                  vLabels.push(`[v${idx}]`);
                  if (probe.hasAudio) {
                    filterParts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${idx}]`);
                    aLabels.push(`[a${idx}]`);
                  }
                });
                if (intervals.length === 1) {
                  filterParts.push(`${vLabels[0]}fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]`);
                  if (probe.hasAudio) {
                    filterParts.push(`${aLabels[0]}aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                  }
                } else {
                  filterParts.push(
                    `${vLabels.join('')}concat=n=${intervals.length}:v=1:a=0,fps=30,setpts=PTS-STARTPTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,format=yuv420p[vbase]`
                  );
                  if (probe.hasAudio) {
                    filterParts.push(`${aLabels.join('')}concat=n=${intervals.length}:v=0:a=1,aresample=44100:async=1:first_pts=0,asetpts=PTS-STARTPTS[abase]`);
                  }
                }
              }

              filterParts.push('[1:v]fps=30,setpts=PTS-STARTPTS[ov_cfr]');
              filterParts.push('[ov_cfr][vbase]scale2ref[ov][vref]');
              filterParts.push('[vref][ov]overlay=0:0:eof_action=pass,fps=30,format=yuv420p[vout]');

              ffmpegArgs = [
                '-y',
                '-i',
                job.videoPath,
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatFilePath,
                '-filter_complex',
                filterParts.join(';'),
                '-map',
                '[vout]',
                ...(probe.hasAudio ? ['-map', '[abase]'] : []),
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-crf',
                '18',
                '-profile:v',
                'main',
                '-level',
                '4.0',
                '-bf',
                '0',
                '-pix_fmt',
                'yuv420p',
                '-r',
                '30',
                '-brand',
                'mp42',
                ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2'] : ['-an']),
                '-movflags',
                '+faststart',
                job.outputPath,
              ];
            }
          }

          await new Promise<void>((resolve, reject) => {
            const ff = spawn('ffmpeg', ffmpegArgs);
            let stderrTail = '';
            ff.stderr.on('data', (chunk) => {
              const txt = chunk.toString();
              stderrTail = (stderrTail + txt).slice(-1500);
              const t = parseFfmpegTimeSeconds(txt);
              if (t !== null && totalDur > 0) {
                const pct = Math.max(5, Math.min(97, Math.round((t / totalDur) * 95) + 4));
                job.progress = pct;
              }
            });
            ff.on('error', (err) => reject(err));
            ff.on('close', (code) => {
              if (code === 0 && job.outputPath && fs.existsSync(job.outputPath)) {
                resolve();
              } else {
                reject(new Error(`خطای موتور FFmpeg (کد ${code}): ${stderrTail.slice(-260)}`));
              }
            });
          });

          job.progress = 100;
          job.status = 'done';
        } catch (bgErr: any) {
          job.status = 'error';
          job.error = bgErr?.message || 'خطا در تبدیل ویدیو روی سرور';
        }
      })();

      return res.json({ ok: true, jobId });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'خطا در شروع رندر ویدیو' });
    }
  });

  app.get('/api/karaoke/job/:jobId/status', (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = karaokeJobs.get(jobId);
    if (!job) {
      return res.status(404).json({ error: 'پروژه خروجی یافت نشد یا منقضی شده است.' });
    }
    let fileSize = 0;
    if (job.status === 'done' && job.outputPath && fs.existsSync(job.outputPath)) {
      try {
        fileSize = fs.statSync(job.outputPath).size;
      } catch {
        fileSize = 0;
      }
    }
    return res.json({
      status: job.status,
      progress: job.progress,
      error: job.error,
      fileName: job.outputFileName,
      mimeType: job.outputMimeType,
      fileSize,
    });
  });

  app.get('/api/karaoke/job/:jobId/download', async (req, res) => {
    const { jobId } = req.params;
    if (!SAFE_KARAOKE_ID_RE.test(jobId)) {
      return res.status(400).json({ error: 'شناسه پروژه نامعتبر است.' });
    }
    const job = karaokeJobs.get(jobId);
    if (!job || job.status !== 'done' || !job.outputPath || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: 'فایل آماده دانلود یافت نشد.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    const stat = await fs.promises.stat(job.outputPath);

    // Chunked binary transfer mode via ?offset=&length= (immune to preview gateway HTML interception or response size limits)
    if (req.query.offset !== undefined || req.query.length !== undefined) {
      const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
      const maxChunk = 8 * 1024 * 1024;
      const requestedLen = Math.max(1, Math.min(maxChunk, Math.floor(Number(req.query.length) || maxChunk)));
      if (offset >= stat.size) {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Total-Size', String(stat.size));
        return res.status(200).send(Buffer.alloc(0));
      }
      const readLen = Math.min(requestedLen, stat.size - offset);
      const buf = Buffer.allocUnsafe(readLen);
      const fh = await fs.promises.open(job.outputPath, 'r');
      try {
        await fh.read(buf, 0, readLen, offset);
      } finally {
        await fh.close();
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Total-Size', String(stat.size));
      return res.status(200).send(buf);
    }

    res.setHeader('Content-Type', job.outputMimeType);
    return res.download(job.outputPath, job.outputFileName);
  });

  app.all('/api/*', (_req, res) => {
    return res.status(404).json({ error: 'آدرس سرویس درخواستی یافت نشد.' });
  });

  app.use('/api/*', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      error: err?.message || 'خطای داخلی سرور در پردازش درخواست.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
