import React, { useEffect, useState } from 'react';
import {
  GeminiQuotaLimits,
  HistoryEntry,
  PersonaConfig,
  ProjectMemory,
  SectionKey,
  UserStats,
} from '../types/appTypes';
import { getMondayBasedDayIndex } from '../utils/apiClient';

interface LeftSidebarProps {
  currentAccount: number;
  currentHandle: string;
  activePersona: PersonaConfig;
  onSavePersona: (updated: PersonaConfig) => void;
  onResetPersona: () => void;
  projectMemory: ProjectMemory;
  onUpdateMemoryField: (field: keyof ProjectMemory, val: string) => void;
  scheduleText: string;
  onRunSection: (section: SectionKey, isRewrite: boolean) => void;
  history: HistoryEntry[];
  onSelectHistory: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
  userStats: UserStats;
  onResetStats: () => void;
  onUpdateGeminiLimits?: (limits: GeminiQuotaLimits) => void;
  resetSignal?: number;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  currentHandle,
  activePersona,
  onSavePersona,
  onResetPersona,
  projectMemory,
  onUpdateMemoryField,
  scheduleText,
  onRunSection,
  history,
  onSelectHistory,
  onClearHistory,
  userStats,
  onResetStats,
  onUpdateGeminiLimits,
  resetSignal = 0,
}) => {
  const [isEditingPersona, setIsEditingPersona] = useState<boolean>(false);
  const [draftPersona, setDraftPersona] = useState<PersonaConfig>(activePersona);

  const [isEditingQuotaCaps, setIsEditingQuotaCaps] = useState<boolean>(false);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [openCards, setOpenCards] = useState<{
    memory: boolean;
    persona: boolean;
    schedule: boolean;
    history: boolean;
    stats: boolean;
  }>({
    memory: false,
    persona: false,
    schedule: false,
    history: false,
    stats: false,
  });

  const activeMemoryCount = [
    projectMemory.preferredWords,
    projectMemory.forbiddenWords,
    projectMemory.preferredHashtags,
    projectMemory.keyPeople,
    projectMemory.permanentInstructions,
  ].filter((v) => v && v.trim().length > 0).length;

  const allSideCardsOpen = Object.values(openCards).every(Boolean);

  const toggleCard = (key: keyof typeof openCards) => {
    setOpenCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 10000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (resetSignal > 0) {
      setIsEditingPersona(false);
    }
  }, [resetSignal]);

  const handleToggleEditPersona = () => {
    if (!isEditingPersona) {
      setDraftPersona(activePersona);
      setIsEditingPersona(true);
    } else {
      onSavePersona(draftPersona);
      setIsEditingPersona(false);
    }
  };

  const nowObj = new Date(nowTick);
  const currentDateStr = nowObj.toLocaleDateString('fa-IR');
  const currentHourNum = nowObj.getHours();
  const currentMinKey = `${nowObj.getFullYear()}-${nowObj.getMonth()}-${nowObj.getDate()}-${nowObj.getHours()}-${nowObj.getMinutes()}`;

  const isSameDay = userStats.lastDate === currentDateStr;
  const isSameHour = isSameDay && userStats.lastHour === currentHourNum;
  const isSameMinute = isSameDay && userStats.lastMinuteKey === currentMinKey;

  const liveTodayPrompts = isSameDay ? userStats.todayPrompts : 0;
  const liveTodayApiRequests = isSameDay ? userStats.todayApiRequests : 0;
  const liveTodayTokens = isSameDay ? userStats.todayEstimatedTokens : 0;
  const liveTodayPromptTokens = isSameDay ? (userStats.todayPromptTokens || 0) : 0;
  const liveTodayCompletionTokens = isSameDay ? (userStats.todayCompletionTokens || 0) : 0;
  const liveHourTokens = isSameHour ? userStats.hourTokens : 0;
  const liveHourRequests = isSameHour ? userStats.hourRequests : 0;
  const liveMinTokens = isSameMinute ? (userStats.minTokens || 0) : 0;
  const liveMinRequests = isSameMinute ? (userStats.minRequests || 0) : 0;

  const isGroqSameDay = userStats.groqUsage.lastDate === currentDateStr;
  const isGroqSameMin = isGroqSameDay && userStats.groqUsage.lastMinuteKey === currentMinKey;
  const liveGroqMinTokens = isGroqSameMin ? userStats.groqUsage.minTokens : 0;
  const liveGroqDayTokens = isGroqSameDay ? userStats.groqUsage.dayTokens : 0;
  const liveGroqMinRequests = isGroqSameMin ? userStats.groqUsage.minRequests : 0;
  const liveGroqDayRequests = isGroqSameDay ? userStats.groqUsage.dayRequests : 0;

  const limits: GeminiQuotaLimits = {
    tpmLimit: userStats.geminiLimits?.tpmLimit || 250000,
    hourTokensLimit: userStats.geminiLimits?.hourTokensLimit || 1000000,
    tpdLimit: userStats.geminiLimits?.tpdLimit || 5000000,
    rpmLimit: userStats.geminiLimits?.rpmLimit || 30,
    hourRequestsLimit: userStats.geminiLimits?.hourRequestsLimit || 250,
    rpdLimit: userStats.geminiLimits?.rpdLimit || 1500,
  };

  const totalWeekly = userStats.weeklyData.reduce((a, b) => a + b, 0);
  const maxWeekly = Math.max(10, ...userStats.weeklyData);
  const days = ['د', 'س', 'چ', 'پ', 'ج', 'ش', 'ی'];
  const todayIdx = getMondayBasedDayIndex(nowObj);

  const renderQuotaBar = (
    title: string,
    current: number,
    max: number,
    defaultColor: string,
    unitLabel: string,
    ltrSuffix?: string,
    remainingColorClass: string = 'quota-remaining-green'
  ) => {
    const safeMax = Math.max(1, max);
    const remaining = Math.max(0, safeMax - current);
    const pctUsed = Math.min(100, Math.round((current / safeMax) * 1000) / 10);
    const pctRemaining = Math.max(0, Math.round((remaining / safeMax) * 1000) / 10);
    const fillCol = pctUsed > 85 ? '#ef4444' : pctUsed > 60 ? '#f59e0b' : defaultColor;
    return (
      <div className="quota-item">
        <div className="quota-head">
          <span className="quota-title">
            {title}{' '}
            {ltrSuffix && <span dir="ltr">{ltrSuffix}</span>}
          </span>
          <span className="quota-val" dir="ltr" style={{ fontSize: '0.72rem' }}>
            {current.toLocaleString('en-US')} / {safeMax.toLocaleString('en-US')}
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.68rem', marginBottom: 3, gap: 4 }}>
          <span className={remainingColorClass} style={{ fontWeight: 'bold' }}>
            باقیمانده: <span dir="ltr">{remaining.toLocaleString('en-US')}</span> {unitLabel} (
            <span dir="ltr">{pctRemaining.toLocaleString('en-US')}%</span>)
          </span>
          <span style={{ color: '#94a3b8' }}>
            مصرف: <span dir="ltr">{pctUsed.toLocaleString('en-US')}%</span>
          </span>
        </div>
        <div className="quota-bar-bg">
          <div className="quota-bar-fill" style={{ width: `${Math.min(100, pctUsed)}%`, background: fillCol }} />
        </div>
      </div>
    );
  };

  return (
    <div className="side-bar" id="leftSidebar">
      <div className="sidebar-toolbar">
        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#cbd5e1' }}>📌 پنل‌های کناری</span>
        <button
          type="button"
          className="btn-copy"
          style={{ fontSize: '0.7rem' }}
          onClick={() =>
            setOpenCards(
              allSideCardsOpen
                ? { memory: false, persona: false, schedule: false, history: false, stats: false }
                : { memory: true, persona: true, schedule: true, history: true, stats: true }
            )
          }
          title={allSideCardsOpen ? 'بستن همه پنل‌های کناری' : 'باز کردن همه پنل‌های کناری'}
        >
          {allSideCardsOpen ? '📁 بستن همه' : '📂 باز کردن همه'}
        </button>
      </div>

      {/* حافظه دائمی پروژه (Project Memory) */}
      <div className={`card sidebar-collapsible-card sidebar-card-memory ${openCards.memory ? 'is-open' : ''}`}>
        <div
          className="sidebar-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={openCards.memory}
          onClick={() => toggleCard('memory')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCard('memory');
            }
          }}
        >
          <div className="sidebar-card-title-wrap">
            <span className="sidebar-card-title">🧠 حافظه دائمی پروژه (Project Memory)</span>
            <span className="sidebar-card-sub">
              تزریق خودکار در تمام درخواست‌ها
              {activeMemoryCount > 0 ? ` · ${activeMemoryCount.toLocaleString('fa-IR')} مورد فعال` : ''}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <span className="panel-chevron sidebar-chevron" onClick={() => toggleCard('memory')} aria-hidden="true">
              {openCards.memory ? '▼' : '◀'}
            </span>
          </div>
        </div>
        <div className="sidebar-card-body" style={{ display: openCards.memory ? 'block' : 'none' }}>
          <div className="memory-grid">
            <div className="memory-field">
              <label>✅ واژگان پیشنهادی / کلیدی (Preferred Words):</label>
              <input
                type="text"
                placeholder="مثال: آزادی، مقاومت، حقوق بشر..."
                value={projectMemory.preferredWords}
                onChange={(e) => onUpdateMemoryField('preferredWords', e.target.value)}
              />
            </div>
            <div className="memory-field">
              <label>🚫 واژگان ممنوعه (Forbidden Words):</label>
              <input
                type="text"
                placeholder="مثال: واژه‌های کلیشه‌ای یا نامطلوب..."
                value={projectMemory.forbiddenWords}
                onChange={(e) => onUpdateMemoryField('forbiddenWords', e.target.value)}
              />
            </div>
            <div className="memory-field">
              <label>🏷️ هشتگ‌های دائمی (Preferred Hashtags):</label>
              <input
                type="text"
                placeholder="مثال: #Iran #FreeIran..."
                value={projectMemory.preferredHashtags}
                onChange={(e) => onUpdateMemoryField('preferredHashtags', e.target.value)}
              />
            </div>
            <div className="memory-field">
              <label>👤 افراد کلیدی / منشن‌ها (Key People):</label>
              <input
                type="text"
                placeholder="مثال: نام شخصیت‌ها یا اکانت‌های مرجع..."
                value={projectMemory.keyPeople}
                onChange={(e) => onUpdateMemoryField('keyPeople', e.target.value)}
              />
            </div>
            <div className="memory-field">
              <label>📌 دستورالعمل‌های دائمی پروژه (Permanent Project Instructions):</label>
              <textarea
                style={{ height: 60 }}
                placeholder="قواعد ثابت و دائمی که باید در تمام تولیدات رعایت شوند..."
                value={projectMemory.permanentInstructions}
                onChange={(e) => onUpdateMemoryField('permanentInstructions', e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* معماری شخصیت اکانت فعال */}
      <div className={`card sidebar-collapsible-card sidebar-card-persona ${openCards.persona ? 'is-open' : ''}`}>
        <div
          className="sidebar-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={openCards.persona}
          onClick={() => toggleCard('persona')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCard('persona');
            }
          }}
        >
          <div className="sidebar-card-title-wrap">
            <span className="sidebar-card-title">🎭 معماری شخصیت اکانت</span>
            <span className="sidebar-card-sub">
              {currentHandle} · {activePersona.name}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn-edit"
              style={{ background: isEditingPersona ? '#10b981' : '#0284c7' }}
              onClick={() => {
                if (!openCards.persona) setOpenCards((p) => ({ ...p, persona: true }));
                handleToggleEditPersona();
              }}
            >
              {isEditingPersona ? '💾 ذخیره' : '✏️ ویرایش'}
            </button>
            <button
              type="button"
              className="btn-copy"
              onClick={() => {
                setIsEditingPersona(false);
                onResetPersona();
              }}
            >
              🔄 ریست
            </button>
            <span className="panel-chevron sidebar-chevron" onClick={() => toggleCard('persona')} aria-hidden="true">
              {openCards.persona ? '▼' : '◀'}
            </span>
          </div>
        </div>

        <div className="sidebar-card-body" style={{ display: openCards.persona ? 'block' : 'none', fontSize: '0.85rem', lineHeight: 1.5 }}>
          {isEditingPersona ? (
            <>
              <div style={{ marginBottom: 6, color: '#38bdf8', fontWeight: 900 }}>
                {currentHandle} — {draftPersona.name}
              </div>
              <div className="persona-field">
                <label>🎯 مخاطب هدف (Audience):</label>
                <input
                  value={draftPersona.audience}
                  onChange={(e) => setDraftPersona({ ...draftPersona, audience: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>🎙️ لحن (Tone):</label>
                <input
                  value={draftPersona.tone}
                  onChange={(e) => setDraftPersona({ ...draftPersona, tone: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>📚 سبک واژگان (Vocabulary):</label>
                <input
                  value={draftPersona.vocabularyStyle}
                  onChange={(e) => setDraftPersona({ ...draftPersona, vocabularyStyle: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>💓 سطح احساسی (Emotional Level):</label>
                <input
                  value={draftPersona.emotionalLevel}
                  onChange={(e) => setDraftPersona({ ...draftPersona, emotionalLevel: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>🧲 استراتژی تعامل (Engagement):</label>
                <input
                  value={draftPersona.engagementStrategy}
                  onChange={(e) => setDraftPersona({ ...draftPersona, engagementStrategy: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>🪝 سبک قلاب (Hook Style):</label>
                <input
                  value={draftPersona.hookStyle}
                  onChange={(e) => setDraftPersona({ ...draftPersona, hookStyle: e.target.value })}
                />
              </div>
              <div className="persona-field">
                <label>🚫 الگوهای ممنوعه (Forbidden):</label>
                <input
                  value={draftPersona.forbiddenPatterns}
                  onChange={(e) => setDraftPersona({ ...draftPersona, forbiddenPatterns: e.target.value })}
                />
              </div>
            </>
          ) : (
            <>
              <div style={{ marginBottom: 6 }}>
                <span style={{ color: '#38bdf8', fontWeight: 900, fontSize: '0.95rem' }}>{currentHandle}</span> —{' '}
                <b>{activePersona.name}</b>
              </div>
              <div style={{ fontSize: '0.78rem', lineHeight: 1.55, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div>
                  <b>🎯 مخاطب:</b> {activePersona.audience}
                </div>
                <div>
                  <b>🎙️ لحن:</b> {activePersona.tone}
                </div>
                <div>
                  <b>📚 واژگان:</b> {activePersona.vocabularyStyle}
                </div>
                <div>
                  <b>💓 احساس:</b> {activePersona.emotionalLevel}
                </div>
                <div>
                  <b>🧲 تعامل:</b> {activePersona.engagementStrategy}
                </div>
                <div>
                  <b>🪝 قلاب:</b> {activePersona.hookStyle}
                </div>
                <div style={{ color: '#fca5a5' }}>
                  <b>🚫 ممنوعه:</b> {activePersona.forbiddenPatterns}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* زمان‌بندی انتشار */}
      <div className={`card sidebar-collapsible-card sidebar-card-schedule ${openCards.schedule ? 'is-open' : ''}`}>
        <div
          className="sidebar-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={openCards.schedule}
          onClick={() => toggleCard('schedule')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCard('schedule');
            }
          }}
        >
          <div className="sidebar-card-title-wrap">
            <span className="sidebar-card-title">🗓️ زمان‌بندی انتشار</span>
            <span className="sidebar-card-sub">
              به وقت آلمان · {scheduleText && !scheduleText.includes('منتظر') ? 'آماده' : 'منتظر اجرا'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn-single-run"
              onClick={() => {
                setOpenCards((p) => ({ ...p, schedule: true }));
                onRunSection('schedule', false);
              }}
            >
              🔄 ساخت
            </button>
            <button
              type="button"
              className="btn-rewrite"
              onClick={() => {
                setOpenCards((p) => ({ ...p, schedule: true }));
                onRunSection('schedule', true);
              }}
            >
              ✍️ بازنویسی
            </button>
            <span className="panel-chevron sidebar-chevron" onClick={() => toggleCard('schedule')} aria-hidden="true">
              {openCards.schedule ? '▼' : '◀'}
            </span>
          </div>
        </div>
        <div className="sidebar-card-body" style={{ display: openCards.schedule ? 'block' : 'none' }}>
          <div className="content-box" style={{ height: 180, maxHeight: 180 }}>
            {scheduleText}
          </div>
        </div>
      </div>

      {/* تاریخچه */}
      <div className={`card sidebar-collapsible-card sidebar-card-history ${openCards.history ? 'is-open' : ''}`}>
        <div
          className="sidebar-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={openCards.history}
          onClick={() => toggleCard('history')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCard('history');
            }
          }}
        >
          <div className="sidebar-card-title-wrap">
            <span className="sidebar-card-title">📜 تاریخچه (۱۰ اخیر)</span>
            <span className="sidebar-card-sub">{history.length.toLocaleString('fa-IR')} مورد ثبت‌شده</span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="btn-copy" onClick={onClearHistory}>
              حذف
            </button>
            <span className="panel-chevron sidebar-chevron" onClick={() => toggleCard('history')} aria-hidden="true">
              {openCards.history ? '▼' : '◀'}
            </span>
          </div>
        </div>
        <div className="sidebar-card-body" style={{ display: openCards.history ? 'block' : 'none' }}>
          <div className="history-list" style={{ marginTop: 0 }}>
            {history.length === 0 ? (
              <span style={{ fontSize: '0.75rem', color: '#64748b' }}>تاریخچه‌ای یافت نشد.</span>
            ) : (
              history.map((item) => (
                <div key={item.id} className="history-item" onClick={() => onSelectHistory(item)}>
                  <div className="time">
                    🕒 {item.time} • اکانت {item.account}
                  </div>
                  <div className="history-text" style={{ marginTop: 3 }}>
                    {item.snippet}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* آمار و مصرف کلیدی */}
      <div className={`card sidebar-collapsible-card sidebar-card-stats ${openCards.stats ? 'is-open' : ''}`}>
        <div
          className="sidebar-card-header"
          role="button"
          tabIndex={0}
          aria-expanded={openCards.stats}
          onClick={() => toggleCard('stats')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleCard('stats');
            }
          }}
        >
          <div className="sidebar-card-title-wrap">
            <span className="sidebar-card-title">📊 آمار و مصرف کلیدی</span>
            <span className="sidebar-card-sub">
              امروز: {liveTodayApiRequests.toLocaleString('fa-IR')} درخواست · {liveTodayTokens.toLocaleString('fa-IR')} توکن
            </span>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="btn-copy" onClick={onResetStats}>
              ریست
            </button>
            <span className="panel-chevron sidebar-chevron" onClick={() => toggleCard('stats')} aria-hidden="true">
              {openCards.stats ? '▼' : '◀'}
            </span>
          </div>
        </div>

        <div className="sidebar-card-body" style={{ display: openCards.stats ? 'block' : 'none' }}>

        <div className="stats-grid-4">
          <div className="stat-card-item">
            <div className="stat-card-title">کل پرامپت‌های هفته</div>
            <div className="stat-card-num">{totalWeekly.toLocaleString('fa-IR')}</div>
          </div>
          <div className="stat-card-item">
            <div className="stat-card-title">درخواست / پرامپت امروز</div>
            <div className="stat-card-num">
              {liveTodayApiRequests.toLocaleString('fa-IR')} / {liveTodayPrompts.toLocaleString('fa-IR')}
            </div>
          </div>
          <div className="stat-card-item">
            <div className="stat-card-title">کل توکن مصرفی امروز</div>
            <div className="stat-card-num" style={{ fontSize: '1.02rem' }}>
              {liveTodayTokens.toLocaleString('fa-IR')}
            </div>
            <div style={{ fontSize: '0.62rem', color: '#94a3b8', marginTop: 2 }}>
              ورودی {liveTodayPromptTokens.toLocaleString('fa-IR')} • خروجی {liveTodayCompletionTokens.toLocaleString('fa-IR')}
            </div>
          </div>
          <div className="stat-card-item">
            <div className="stat-card-title">توکن آخرین عملیات</div>
            <div className="stat-card-num" style={{ fontSize: '1.02rem', color: '#34d399' }}>
              {userStats.lastRequestTokens
                ? userStats.lastRequestTokens.total.toLocaleString('fa-IR')
                : '۰'}
            </div>
            <div style={{ fontSize: '0.62rem', color: '#94a3b8', marginTop: 2 }}>
              {userStats.lastRequestTokens
                ? `${userStats.lastRequestTokens.prompt.toLocaleString('fa-IR')} + ${userStats.lastRequestTokens.completion.toLocaleString('fa-IR')} (${userStats.lastRequestTokens.isExact ? 'دقیق' : 'تخمین'})`
                : 'در انتظار اجرا'}
            </div>
          </div>
        </div>

        {userStats.lastRequestTokens && (
          <div
            style={{
              marginTop: 8,
              padding: '6px 9px',
              borderRadius: 6,
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.3)',
              fontSize: '0.69rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 4,
            }}
          >
            <span style={{ color: '#6ee7b7' }}>
              آخرین مدل: <b dir="ltr">{userStats.lastRequestTokens.model}</b>
            </span>
            <span style={{ color: '#94a3b8' }}>ساعت {userStats.lastRequestTokens.time}</span>
          </div>
        )}

        <div className="quota-box gemini-quota-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#38bdf8' }}>
              ⚡ مصرف و سهمیه باقیمانده (Gemini):
            </span>
            {onUpdateGeminiLimits && (
              <button
                type="button"
                className="btn-copy"
                style={{ fontSize: '0.66rem', padding: '2px 6px' }}
                onClick={() => setIsEditingQuotaCaps((v) => !v)}
              >
                {isEditingQuotaCaps ? 'بستن تنظیمات' : '⚙️ تنظیم سقف'}
              </button>
            )}
          </div>

          {isEditingQuotaCaps && onUpdateGeminiLimits && (
            <div
              style={{
                background: 'rgba(15, 23, 42, 0.75)',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: 8,
                marginBottom: 10,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 6,
                fontSize: '0.68rem',
              }}
            >
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: '#94a3b8' }}>سقف توکن در دقیقه:</span>
                <input
                  type="number"
                  dir="ltr"
                  value={limits.tpmLimit}
                  onChange={(e) => onUpdateGeminiLimits({ ...limits, tpmLimit: Math.max(1000, parseInt(e.target.value, 10) || 250000) })}
                  style={{ padding: '3px 5px', borderRadius: 4, fontSize: '0.72rem' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: '#94a3b8' }}>سقف توکن روزانه:</span>
                <input
                  type="number"
                  dir="ltr"
                  value={limits.tpdLimit}
                  onChange={(e) => onUpdateGeminiLimits({ ...limits, tpdLimit: Math.max(10000, parseInt(e.target.value, 10) || 5000000) })}
                  style={{ padding: '3px 5px', borderRadius: 4, fontSize: '0.72rem' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: '#94a3b8' }}>سقف درخواست ساعتی:</span>
                <input
                  type="number"
                  dir="ltr"
                  value={limits.hourRequestsLimit}
                  onChange={(e) => onUpdateGeminiLimits({ ...limits, hourRequestsLimit: Math.max(5, parseInt(e.target.value, 10) || 250) })}
                  style={{ padding: '3px 5px', borderRadius: 4, fontSize: '0.72rem' }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: '#94a3b8' }}>سقف درخواست روزانه:</span>
                <input
                  type="number"
                  dir="ltr"
                  value={limits.rpdLimit}
                  onChange={(e) => onUpdateGeminiLimits({ ...limits, rpdLimit: Math.max(10, parseInt(e.target.value, 10) || 1500) })}
                  style={{ padding: '3px 5px', borderRadius: 4, fontSize: '0.72rem' }}
                />
              </label>
            </div>
          )}

          {renderQuotaBar('سهمیه دقیقه‌ای توکن', liveMinTokens, limits.tpmLimit, '#0ea5e9', 'توکن', '(TPM)', 'quota-remaining-blue')}
          {renderQuotaBar('سهمیه ساعتی توکن', liveHourTokens, limits.hourTokensLimit, '#0284c7', 'توکن', undefined, 'quota-remaining-blue')}
          {renderQuotaBar('سهمیه روزانه توکن', liveTodayTokens, limits.tpdLimit, '#0284c7', 'توکن', '(TPD)', 'quota-remaining-blue')}
          {renderQuotaBar('درخواست دقیقه‌ای', liveMinRequests, limits.rpmLimit, '#38bdf8', 'درخواست', '(RPM)', 'quota-remaining-blue')}
          {renderQuotaBar('درخواست ساعتی', liveHourRequests, limits.hourRequestsLimit, '#0284c7', 'درخواست', undefined, 'quota-remaining-blue')}
          {renderQuotaBar('درخواست روزانه', liveTodayApiRequests, limits.rpdLimit, '#0284c7', 'درخواست', '(RPD)', 'quota-remaining-blue')}
        </div>

        <div className="quota-box groq-quota-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#2dd4bf' }}>⚡ مصرف و باقیمانده (Groq):</span>
            <span style={{ fontSize: '0.7rem', color: '#99f6e4' }}>پشتیبان خودکار سرور</span>
          </div>
          {renderQuotaBar('سهمیه دقیقه‌ای توکن', liveGroqMinTokens, 8000, '#14b8a6', 'توکن', '(TPM)')}
          {renderQuotaBar('سهمیه روزانه توکن', liveGroqDayTokens, 200000, '#14b8a6', 'توکن', '(TPD)')}
          {renderQuotaBar('سهمیه دقیقه‌ای درخواست', liveGroqMinRequests, 30, '#14b8a6', 'درخواست', '(RPM)')}
          {renderQuotaBar('سهمیه روزانه درخواست', liveGroqDayRequests, 1000, '#14b8a6', 'درخواست', '(RPD)')}
        </div>

        <div className="chart-box">
          <div style={{ fontSize: '0.78rem', fontWeight: 'bold' }}>📈 فعالیت هفته اخیر:</div>
          <div className="chart-bars-flex">
            {userStats.weeklyData.map((val, idx) => {
              const heightPct = Math.round((val / maxWeekly) * 100);
              return (
                <div key={idx} className="chart-col">
                  <span className="chart-val">{val}</span>
                  <div
                    className={`chart-bar-fill ${idx === todayIdx ? 'active' : ''}`}
                    style={{ height: `${Math.max(4, heightPct)}%` }}
                  />
                  <span className="chart-day">{days[idx]}</span>
                </div>
              );
            })}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
