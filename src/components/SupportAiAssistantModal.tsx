import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Send,
  Bot,
  User,
  BookOpen,
  RefreshCw,
  ChevronRight,
  ShieldCheck,
  Cpu,
  CheckCircle2,
  Sparkles,
  Trash2
} from 'lucide-react';
import Markdown from 'react-markdown';
import { UserProfile } from '../services/firebase';
import {
  chatWithSupportAssistant,
  AssistantModelOverride
} from '../services/geminiService';
import {
  getCachedOpenRouterModels,
  getOpenRouterKey,
  getSelectedModel,
  OpenRouterModel
} from '../services/openRouterService';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  modelUsed?: string;
  updatedChapterTitles?: string[];
  deletedChapterTitles?: string[];
  renamedChapterSummary?: string[];
  newBookTitle?: string;
}

interface SupportAiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile | null;
  bookCount?: number;
  bookTitle?: string;
  language?: string;
  outline?: string;
  chapters?: Array<{ id: string; title: string; content: string }>;
  activeChapterId?: string;
  customApiKey?: string;
  onApplyChapterEdits?: (updates: Record<string, string>, label: string) => void;
  onDeleteChapters?: (ids: string[], titles: string[]) => void;
  onRenameChapters?: (renames: Record<string, string>) => void;
  onSetBookTitle?: (title: string) => void;
  onOpenHumanizer?: () => void;
  importReviewTrigger?: number;
}

const ASSISTANT_MODEL_STORAGE_KEY = 'manus_assistant_model_override';

const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Fast & High Quota)' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview (Deep Literary Reasoning)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Balanced)' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Flagship)' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (Ultra-Fast)' }
];

function parseModelOverride(value: string): AssistantModelOverride {
  if (!value || value === 'auto') {
    return { provider: 'auto' };
  }
  if (value.startsWith('openrouter:')) {
    return { provider: 'openrouter', modelId: value.slice('openrouter:'.length) };
  }
  if (value.startsWith('gemini:')) {
    return { provider: 'gemini', modelId: value.slice('gemini:'.length) };
  }
  return { provider: 'auto' };
}

export const SupportAiAssistantModal: React.FC<SupportAiAssistantModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  bookCount = 0,
  bookTitle,
  language,
  outline,
  chapters = [],
  activeChapterId,
  customApiKey,
  onApplyChapterEdits,
  onDeleteChapters,
  onRenameChapters,
  onSetBookTitle,
  onOpenHumanizer,
  importReviewTrigger = 0
}) => {
  const [selectedModelValue, setSelectedModelValue] = useState<string>(() => {
    try {
      return localStorage.getItem(ASSISTANT_MODEL_STORAGE_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [openRouterKeyActive, setOpenRouterKeyActive] = useState<boolean>(false);
  const [openRouterActiveModel, setOpenRouterActiveModel] = useState<string>('');
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterModel[]>([]);

  const hasOpenBook = chapters.length > 0 || !!(outline && outline.trim().length > 0);
  const totalWords = useMemo(
    () =>
      chapters.reduce((sum, ch) => {
        const w = (ch.content || '').trim().split(/\s+/).filter(Boolean).length;
        return sum + w;
      }, 0),
    [chapters]
  );

  const buildWelcomeMessage = (): Message => ({
    id: 'welcome',
    role: 'assistant',
    text: hasOpenBook
      ? `👋 **Hei! Jeg er din AI-redaktør og manus-ekspert.**\n\nJeg har direkte tilgang til boken **«${bookTitle || 'Aktivt manus'}»** (${chapters.length} kapitler, ~${totalWords.toLocaleString()} ord).\n\n- **Lektoratmelding / analyse**: Be meg vurdere hele manuset eller spesifikke kapitler — du trenger **ikke** lime inn teksten.\n- **Direkte redigering & struktur**: Be meg f.eks. *«Stram opp kapittel 3»*, *«Slett innholdsfortegnelsen»*, *«Fjern kapittelnavn»* eller *«Bytt tittel til ...»*, så utfører jeg det direkte i manuset (med full Angre-støtte).`
      : `👋 **Hei! Jeg er din manus AI-redaktør og publiseringsassistent.**\n\nÅpne en bok så kan jeg lese og redigere kapitlene dine direkte, eller spør meg om funksjoner, KDP-publisering og arbeidsflyt.`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  });

  const [messages, setMessages] = useState<Message[]>([buildWelcomeMessage()]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  const lastHandledImportTriggerRef = useRef<number>(0);

  // Sync OpenRouter key + imported models whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const key = getOpenRouterKey();
    setOpenRouterKeyActive(!!key);
    setOpenRouterActiveModel(getSelectedModel());
    setOpenRouterModels(getCachedOpenRouterModels());
  }, [isOpen]);

  // Auto-launch editorial review right after importing a full book (.md/.pdf/.docx/.epub)
  useEffect(() => {
    if (!isOpen || !importReviewTrigger || importReviewTrigger === lastHandledImportTriggerRef.current) return;
    if (chapters.length === 0) return;
    lastHandledImportTriggerRef.current = importReviewTrigger;

    const suspectFrontMatter = chapters.filter((ch) =>
      /^(innhold|innholdsfortegnelse|table of contents|toc|opphavsrett|copyright|forside|tittel|kolofon|om forfatteren)/i.test(
        (ch.title || '').trim()
      )
    );
    const hasSubtitles = chapters.some((ch) => /^kapittel\s+\d+\s*[:–—-]\s*\S+/i.test((ch.title || '').trim()));
    const fmList = suspectFrontMatter.map((c) => `«${c.title}»`).join(', ');

    const introMsg: Message = {
      id: `import_welcome_${Date.now()}`,
      role: 'assistant',
      text:
        `📥 **Nytt manus importert: «${bookTitle || 'Aktivt manus'}»** (${chapters.length} kapitler, ~${totalWords.toLocaleString()} ord).\n\n` +
        `Jeg har koblet meg på som AI-redaktør og starter nå en **rask førstekontroll** av struktur, kontinuitet, språk/AI-mønstre og neste steg mot **Humanizer Studio**.` +
        (suspectFrontMatter.length > 0
          ? `\n\n⚠️ **Oppdaget mulig forside/innholdsfortegnelse:** ${fmList} — si fra hvis du vil at jeg skal slette den direkte.`
          : '') +
        (hasSubtitles
          ? `\n\nℹ️ **Kapittelnavn oppdaget** (f.eks. *«${chapters.find((c) => /^kapittel\s+\d+\s*[:–—-]/i.test((c.title || '').trim()))?.title}»*). Be meg fjerne dem hvis du bare vil ha *Kapittel 1, Kapittel 2...*`
          : ''),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages([introMsg]);

    const autoPrompt =
      `Jeg har nettopp importert hele boken «${bookTitle || 'Aktivt manus'}» (${chapters.length} kapitler, ca. ${totalWords.toLocaleString()} ord). ` +
      `IKKE endre eller slett noen kapitler ennå — gi meg først en kort, skarp førstekontroll av:\n` +
      `1. **Struktur og importstøy** (finnes det innholdsfortegnelse, forside/kolofon, duplikate kapitteltitler eller redaksjonsnotater som bør fjernes?)\n` +
      `2. **De 3–5 viktigste redaktør- og kontinuitetsfunnene** (konkrete kapittelnumre).\n` +
      `3. **Språk & AI-preg (Humanizer-vurdering)**: hvilke kapitler har mest gjentakelser, klisjeer eller stivt/AI-preget språk og bør sendes gjennom Anti-AI Humanizer Studio?\n` +
      `4. **Anbefalt neste steg** (konkret sjekkliste jeg kan be deg utføre direkte i appen).`;

    void handleSendMessage(autoPrompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, importReviewTrigger, chapters.length]);

  // Keep welcome message fresh when no user messages have been sent yet and book changes
  useEffect(() => {
    if (messages.length === 1 && messages[0].id === 'welcome') {
      setMessages([buildWelcomeMessage()]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookTitle, chapters.length]);

  useEffect(() => {
    if (isOpen) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages, loading]);

  if (!isOpen) return null;

  const handleModelChange = (val: string) => {
    setSelectedModelValue(val);
    try {
      localStorage.setItem(ASSISTANT_MODEL_STORAGE_KEY, val);
    } catch {
      // ignore storage errors
    }
  };

  // Determine human-readable active model label
  const activeModelDisplay = (() => {
    if (selectedModelValue.startsWith('openrouter:')) {
      return `OpenRouter · ${selectedModelValue.slice('openrouter:'.length)}`;
    }
    if (selectedModelValue.startsWith('gemini:')) {
      return selectedModelValue.slice('gemini:'.length);
    }
    if (openRouterKeyActive && openRouterActiveModel) {
      return `Auto (OpenRouter: ${openRouterActiveModel})`;
    }
    const prefGemini =
      localStorage.getItem('user_preferred_gemini_model') ||
      localStorage.getItem('preferred_gemini_model') ||
      'gemini-3.5-flash-lite';
    return `Auto (${prefGemini})`;
  })();

  const quickPrompts = hasOpenBook
    ? [
        'Gi en grundig lektoratmelding på manuset med konkrete kapittelreferanser',
        'Sjekk kontinuitet, logikk og karakterstemmer på tvers av kapitlene',
        'Stram opp åpningen og dialogen i kapittel 1 direkte i manuset',
        'Hvilke kapitler har svakest spenningskurve og hvordan bør de forbedres?'
      ]
    : [
        'Hvordan lager jeg 300 DPI omslag og bokrygg for KDP?',
        'Hvordan fungerer Anti-AI Humanizer Studio?',
        'Hvordan eksporterer jeg til PDF, EPUB og Flipbook?',
        'Hvordan velger og bruker jeg OpenRouter-modeller?'
      ];

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputText).trim();
    if (!text || loading) return;

    const userMsg: Message = {
      id: `usr_${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputText('');
    setLoading(true);

    try {
      const historyForApi = [...messages, userMsg]
        .filter((m) => m.id !== 'welcome')
        .map((m) => ({
          role: m.role,
          text: m.text
        }));

      const override = parseModelOverride(selectedModelValue);

      const result = await chatWithSupportAssistant(
        historyForApi,
        {
          email: userProfile?.email || 'Guest User',
          plan: 'BYOK',
          bookCount
        },
        customApiKey,
        {
          bookTitle,
          language,
          outline,
          activeChapterId,
          chapters
        },
        override
      );

      // Apply any direct chapter edits returned by the AI Editor right into the manuscript!
      const updatedCount = Object.keys(result.chapterUpdates || {}).length;
      if (updatedCount > 0 && onApplyChapterEdits) {
        const label =
          result.updatedChapterTitles.length === 1
            ? result.updatedChapterTitles[0]
            : `${result.updatedChapterTitles.length} kapitler`;
        onApplyChapterEdits(result.chapterUpdates, label);
      }

      // Apply structural edits: delete chapters (e.g. TOC/front-matter), rename chapters, set book title
      const deletedCount = (result.deletedChapterIds || []).length;
      if (deletedCount > 0 && onDeleteChapters) {
        onDeleteChapters(result.deletedChapterIds, result.deletedChapterTitles);
      }

      const renameEntries = Object.entries(result.renamedChapters || {});
      if (renameEntries.length > 0 && onRenameChapters) {
        onRenameChapters(result.renamedChapters);
      }

      if (result.newBookTitle && onSetBookTitle) {
        onSetBookTitle(result.newBookTitle);
      }

      const renamedChapterSummary = renameEntries.map(([, newTitle]) => newTitle);

      const botMsg: Message = {
        id: `bot_${Date.now()}`,
        role: 'assistant',
        text:
          result.replyText ||
          'Jeg er klar! Fortell meg hvilke kapitler du vil analysere eller redigere.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        modelUsed: result.modelUsed,
        updatedChapterTitles: result.updatedChapterTitles,
        deletedChapterTitles: result.deletedChapterTitles,
        renamedChapterSummary,
        newBookTitle: result.newBookTitle
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: `⚠️ **Tilkoblingsfeil**: ${err.message || 'Kunne ikke kontakte valgt AI-modell akkurat nå. Prøv igjen eller bytt modell øverst i vinduet.'}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end p-0 sm:p-4 bg-zinc-950/70 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-2xl h-full sm:h-[94vh] bg-white sm:rounded-3xl shadow-2xl border border-zinc-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-950 via-zinc-900 to-slate-900 text-white px-5 py-4 flex items-center justify-between shrink-0 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="p-2.5 bg-blue-500/20 border border-blue-400/30 rounded-2xl text-blue-300">
                <Bot className="w-6 h-6" />
              </div>
              <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-emerald-500 border-2 border-zinc-900 rounded-full" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold tracking-tight">manus AI Redaktør & Assistent</h2>
                <span className="text-[9px] font-black uppercase bg-emerald-500/20 text-emerald-300 px-2 py-0.5 rounded-full border border-emerald-400/30 truncate max-w-[220px]">
                  {activeModelDisplay}
                </span>
              </div>
              <p className="text-xs text-zinc-300 truncate">
                Direkte manus-lesing, kapittelredigering & publiseringsstøtte
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 1 && (
              <button
                onClick={() => setMessages([buildWelcomeMessage()])}
                title="Nullstill samtale"
                className="p-2 text-zinc-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-zinc-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* AI Model Picker Bar */}
        <div className="bg-slate-900/95 text-white px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-300 shrink-0">
            <Cpu className="w-3.5 h-3.5 text-blue-400" />
            <span>AI-modell:</span>
          </label>
          <select
            value={selectedModelValue}
            onChange={(e) => handleModelChange(e.target.value)}
            disabled={loading}
            className="flex-1 min-w-[220px] bg-slate-800 hover:bg-slate-750 text-white text-xs font-medium px-3 py-1.5 rounded-xl border border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="auto">
              ⚡ Auto — Aktiv modell fra Innstillinger (
              {openRouterKeyActive && openRouterActiveModel
                ? `OpenRouter: ${openRouterActiveModel}`
                : localStorage.getItem('user_preferred_gemini_model') ||
                  localStorage.getItem('preferred_gemini_model') ||
                  'gemini-3.5-flash-lite'}
              )
            </option>

            {openRouterKeyActive && (
              <optgroup label={`OpenRouter (${openRouterModels.length || (openRouterActiveModel ? 1 : 0)} importerte modeller)`}>
                {openRouterActiveModel &&
                  !openRouterModels.some((m) => m.id === openRouterActiveModel) && (
                    <option value={`openrouter:${openRouterActiveModel}`}>
                      ★ {openRouterActiveModel} (Aktiv)
                    </option>
                  )}
                {openRouterModels.map((m) => (
                  <option key={m.id} value={`openrouter:${m.id}`}>
                    {m.id === openRouterActiveModel ? '★ ' : ''}
                    {m.name || m.id} ({m.id})
                  </option>
                ))}
              </optgroup>
            )}

            <optgroup label="Google Gemini (Direkte BYOK)">
              {GEMINI_MODELS.map((gm) => (
                <option key={gm.id} value={`gemini:${gm.id}`}>
                  {gm.label}
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        {/* Live Manuscript & Editor Context Banner */}
        <div className="bg-blue-50/90 px-4 py-2 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950 shrink-0">
          {hasOpenBook ? (
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="font-bold truncate max-w-[260px]">
                «{bookTitle || 'Aktivt manus'}»
              </span>
              <span className="text-[11px] text-blue-700 shrink-0">
                ({chapters.length} kap · ~{totalWords.toLocaleString()} ord)
              </span>
            </div>
          ) : (
            <span className="font-semibold flex items-center gap-1.5 text-blue-900">
              <User className="w-3.5 h-3.5 text-blue-600" />
              {userProfile?.email || 'Author Workspace'} · {bookCount} bøker
            </span>
          )}

          {hasOpenBook && onApplyChapterEdits ? (
            <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold px-2.5 py-0.5 rounded-full text-[10px] shrink-0">
              <Sparkles className="w-3 h-3" />
              Redaktør-tilgang AKTIV
            </span>
          ) : (
            <span className="bg-blue-200/80 text-blue-900 font-bold px-2 py-0.5 rounded-full uppercase text-[9px] shrink-0">
              {userProfile?.plan || 'BYOK'}
            </span>
          )}
        </div>

        {/* Messages Scroll Area */}
        <div className="flex-1 p-4 space-y-4 overflow-y-auto bg-zinc-50/50">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <div className="w-8 h-8 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[88%] rounded-2xl p-4 text-xs leading-relaxed shadow-sm ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white rounded-tr-none font-medium'
                    : 'bg-white border border-zinc-200/80 text-zinc-800 rounded-tl-none space-y-2'
                }`}
              >
                {msg.role === 'assistant' &&
                  ((msg.updatedChapterTitles && msg.updatedChapterTitles.length > 0) ||
                    (msg.deletedChapterTitles && msg.deletedChapterTitles.length > 0) ||
                    (msg.renamedChapterSummary && msg.renamedChapterSummary.length > 0) ||
                    Boolean(msg.newBookTitle)) && (
                    <div className="mb-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="text-[11px] space-y-0.5">
                        <span className="font-extrabold block">
                          Endret direkte i manuset (Angre er tilgjengelig):
                        </span>
                        {msg.updatedChapterTitles && msg.updatedChapterTitles.length > 0 && (
                          <span className="text-emerald-800 block">
                            Redigert: {msg.updatedChapterTitles.join(', ')}
                          </span>
                        )}
                        {msg.deletedChapterTitles && msg.deletedChapterTitles.length > 0 && (
                          <span className="text-emerald-800 block">
                            Slettet: {msg.deletedChapterTitles.join(', ')}
                          </span>
                        )}
                        {msg.renamedChapterSummary && msg.renamedChapterSummary.length > 0 && (
                          <span className="text-emerald-800 block">
                            Omdøpt ({msg.renamedChapterSummary.length}): {msg.renamedChapterSummary.slice(0, 4).join(', ')}
                            {msg.renamedChapterSummary.length > 4 ? '...' : ''}
                          </span>
                        )}
                        {msg.newBookTitle && (
                          <span className="text-emerald-800 block">
                            Ny boktittel: «{msg.newBookTitle}»
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                ) : (
                  <div className="markdown-body">
                    <Markdown>{msg.text}</Markdown>
                  </div>
                )}

                <div
                  className={`flex items-center justify-between gap-3 text-[9px] mt-1.5 font-sans ${
                    msg.role === 'user' ? 'text-blue-200 justify-end' : 'text-zinc-400'
                  }`}
                >
                  <span>{msg.timestamp}</span>
                  {msg.role === 'assistant' && msg.modelUsed && (
                    <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 font-semibold truncate max-w-[220px]">
                      {msg.modelUsed}
                    </span>
                  )}
                </div>
              </div>

              {msg.role === 'user' && (
                <div className="w-8 h-8 rounded-2xl bg-zinc-900 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-3 text-xs text-zinc-500">
              <div className="w-8 h-8 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Bot className="w-4 h-4 animate-pulse" />
              </div>
              <div className="bg-white px-4 py-3 rounded-2xl border border-zinc-200 flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                <span className="font-semibold text-zinc-600">
                  {hasOpenBook
                    ? `Leser manuset og tenker med ${activeModelDisplay}...`
                    : `Tenker med ${activeModelDisplay}...`}
                </span>
              </div>
            </div>
          )}

          <div ref={chatBottomRef} />
        </div>

        {/* Quick Prompts + Humanizer Shortcut */}
        {messages.length < 4 && (
          <div className="px-4 py-2 bg-white border-t border-zinc-100 shrink-0">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-[10px] font-extrabold uppercase text-zinc-400 tracking-wider">
                {hasOpenBook ? 'Hurtigvalg for aktivt manus' : 'Forslag til spørsmål'}
              </p>
              {hasOpenBook && onOpenHumanizer && (
                <button
                  onClick={() => {
                    onClose();
                    onOpenHumanizer();
                  }}
                  className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                >
                  <Sparkles className="w-3 h-3" />
                  Åpne Humanizer Studio
                </button>
              )}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              {quickPrompts.map((prompt, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSendMessage(prompt)}
                  disabled={loading}
                  className="px-3 py-1.5 bg-zinc-100 hover:bg-blue-50 hover:text-blue-700 text-zinc-700 rounded-xl text-[11px] font-medium shrink-0 transition-all border border-zinc-200/60 flex items-center gap-1 cursor-pointer"
                >
                  <span>{prompt}</span>
                  <ChevronRight className="w-3 h-3 text-zinc-400" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Input Bar */}
        <div className="p-4 bg-white border-t border-zinc-200 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="flex items-end gap-2"
          >
            <textarea
              rows={2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={
                hasOpenBook
                  ? 'Skriv hvilke kapitler som skal analyseres eller endres (f.eks. «Forbedre dialogen i kap 4 og stram opp slutten av kap 6»)...'
                  : 'Spør om hva som helst i manus...'
              }
              className="flex-1 px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-2xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 text-zinc-900 placeholder:text-zinc-400 resize-none leading-relaxed"
              disabled={loading}
            />
            <button
              type="submit"
              disabled={loading || !inputText.trim()}
              className="p-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-2xl transition-all shadow-md shrink-0 cursor-pointer"
              title="Send (Enter)"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
          <div className="flex items-center justify-between text-[10px] text-zinc-400 mt-2 px-1">
            <span className="flex items-center gap-1 truncate max-w-[70%]">
              <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
              <span className="truncate">Aktiv motor: {activeModelDisplay}</span>
            </span>
            <span className="shrink-0">Enter = send · Shift+Enter = linjeskift</span>
          </div>
        </div>
      </div>
    </div>
  );
};
