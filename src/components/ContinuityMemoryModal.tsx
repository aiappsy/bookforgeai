import React, { useState } from 'react';
import {
  Sparkles,
  Brain,
  Plus,
  Trash2,
  CheckCircle2,
  ShieldCheck,
  ArrowRight,
  BookOpen,
  Layers,
  X,
  RotateCw,
  Wand2,
  AlertTriangle,
  Check
} from 'lucide-react';
import {
  LearnedRule,
  summarizeChapterForContinuity,
  EditorialAutoFix,
  auditManuscriptForAutoFixes
} from '../services/geminiService';

interface ChapterItem {
  id: string;
  title: string;
  content: string;
  status: 'idle' | 'generating' | 'done';
}

interface ContinuityMemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  learnedRules: LearnedRule[];
  chapterSummaries: Record<string, string>;
  chapters: ChapterItem[];
  bookTitle?: string;
  language?: string;
  onUpdateLearnedRules: (rules: LearnedRule[]) => void;
  onUpdateChapterSummary: (chapterId: string, summary: string) => void;
  onApplyChapterFixes?: (updatedChapterContents: Record<string, string>, label: string) => void;
  customApiKey?: string;
}

export const ContinuityMemoryModal: React.FC<ContinuityMemoryModalProps> = ({
  isOpen,
  onClose,
  learnedRules,
  chapterSummaries,
  chapters,
  bookTitle = 'Manuscript',
  language = 'Norwegian (Bokmål)',
  onUpdateLearnedRules,
  onUpdateChapterSummary,
  onApplyChapterFixes,
  customApiKey
}) => {
  const [activeTab, setActiveTab] = useState<'autofix' | 'memory'>('autofix');
  const [newRuleText, setNewRuleText] = useState('');
  const [newRuleCategory, setNewRuleCategory] = useState<'style' | 'tone' | 'character' | 'plot' | 'formatting'>('style');
  const [isSummarizingMap, setIsSummarizingMap] = useState<Record<string, boolean>>({});

  // AI Editorial Auto-Fixer state
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditFixes, setAuditFixes] = useState<EditorialAutoFix[]>([]);
  const [hasAuditedOnce, setHasAuditedOnce] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditNotice, setAuditNotice] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleRunEditorialAudit = async () => {
    setIsAuditing(true);
    setAuditError(null);
    setAuditNotice(null);
    try {
      const results = await auditManuscriptForAutoFixes(chapters, bookTitle, language, customApiKey);
      setAuditFixes(results);
      setHasAuditedOnce(true);
      if (results.length === 0) {
        setAuditNotice('Ingen logikk-, kontinuitets- eller språkfeil funnet! Manuset ser knallsterkt ut.');
      }
    } catch (e: any) {
      console.error('Editorial audit error:', e);
      setAuditError(e?.message || 'Kunne ikke skanne manuset. Sjekk API-nøkkelen din og prøv igjen.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleApplySingleFix = (fix: EditorialAutoFix) => {
    if (!onApplyChapterFixes || fix.applied) return;
    const targetChapter = chapters.find(c => c.id === fix.chapterId);
    if (!targetChapter || !targetChapter.content.includes(fix.exactTarget)) {
      setAuditError(`Teksten i "${fix.chapterTitle}" har allerede blitt endret. Skann på nytt for oppdaterte forslag.`);
      return;
    }
    const newContent = targetChapter.content.replace(fix.exactTarget, fix.replacement);
    onApplyChapterFixes({ [fix.chapterId]: newContent }, `AI Redaktør: ${fix.issueSummary.slice(0, 50)}`);
    setAuditFixes(prev => prev.map(item => item.id === fix.id ? { ...item, applied: true } : item));
    setAuditNotice(`✓ Rettet direkte i "${fix.chapterTitle}"!`);
    setTimeout(() => setAuditNotice(null), 3500);
  };

  const handleApplyAllFixes = () => {
    if (!onApplyChapterFixes) return;
    const pending = auditFixes.filter(f => !f.applied);
    if (pending.length === 0) return;

    const workingContents: Record<string, string> = {};
    chapters.forEach(c => { workingContents[c.id] = c.content; });

    const appliedIds = new Set<string>();
    const changedChapters: Record<string, string> = {};

    for (const fix of pending) {
      const current = workingContents[fix.chapterId];
      if (current && current.includes(fix.exactTarget)) {
        workingContents[fix.chapterId] = current.replace(fix.exactTarget, fix.replacement);
        changedChapters[fix.chapterId] = workingContents[fix.chapterId];
        appliedIds.add(fix.id);
      }
    }

    if (appliedIds.size > 0) {
      onApplyChapterFixes(changedChapters, `AI Redaktør: Brukte ${appliedIds.size} automatiske rettelser`);
      setAuditFixes(prev => prev.map(item => appliedIds.has(item.id) ? { ...item, applied: true } : item));
      setAuditNotice(`⚡ Brukte ${appliedIds.size} rettelse(r) direkte i ${Object.keys(changedChapters).length} kapittel! Alle illustrasjoner er urørt.`);
      setTimeout(() => setAuditNotice(null), 5000);
    }
  };

  const handleDismissFix = (id: string) => {
    setAuditFixes(prev => prev.filter(f => f.id !== id));
  };

  const pendingFixesCount = auditFixes.filter(f => !f.applied).length;

  const handleAddRule = () => {
    if (!newRuleText.trim()) return;
    const ruleObj: LearnedRule = {
      id: 'rule_manual_' + Date.now(),
      rule: newRuleText.trim(),
      category: newRuleCategory,
      learnedFromChapterTitle: 'Author Direct Input',
      createdAt: Date.now()
    };
    onUpdateLearnedRules([...learnedRules, ruleObj]);
    setNewRuleText('');
  };

  const handleDeleteRule = (id: string) => {
    onUpdateLearnedRules(learnedRules.filter(r => r.id !== id));
  };

  const handleClearAll = () => {
    if (window.confirm("Are you sure you want to clear all learned editorial rules?")) {
      onUpdateLearnedRules([]);
    }
  };

  const handleResummarize = async (ch: ChapterItem) => {
    if (!ch.content || ch.content.trim().length < 30) return;
    setIsSummarizingMap(prev => ({ ...prev, [ch.id]: true }));
    try {
      const summary = await summarizeChapterForContinuity(ch.title, ch.content, customApiKey);
      if (summary) {
        onUpdateChapterSummary(ch.id, summary);
      }
    } catch (e) {
      console.warn("Failed to summarize chapter:", e);
    } finally {
      setIsSummarizingMap(prev => ({ ...prev, [ch.id]: false }));
    }
  };

  const getCategoryBadgeClass = (cat: string) => {
    switch (cat) {
      case 'character': return 'bg-purple-100 text-purple-800 border-purple-200';
      case 'tone': return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'plot': return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'formatting': return 'bg-blue-100 text-blue-800 border-blue-200';
      default: return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    }
  };

  const getAuditBadge = (cat: EditorialAutoFix['category'], sev: EditorialAutoFix['severity']) => {
    const catLabels: Record<string, string> = {
      logic: 'Logikk',
      consistency: 'Kontinuitet',
      language: 'Språk',
      formatting: 'Formatering'
    };
    const sevClass =
      sev === 'high'
        ? 'bg-red-100 text-red-800 border-red-200'
        : sev === 'medium'
          ? 'bg-amber-100 text-amber-800 border-amber-200'
          : 'bg-sky-100 text-sky-800 border-sky-200';
    return { label: catLabels[cat] || cat, sevClass };
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-zinc-200 animate-in fade-in zoom-in-95 duration-200">

        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-zinc-900 via-indigo-950 to-zinc-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-600/30 rounded-xl border border-indigo-400/30 text-amber-300">
              <Brain className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                AI Redaktør, Kontinuitet &amp; Auto-Fiks
              </h2>
              <p className="text-xs text-indigo-200">
                Skann hele boka på tvers av kapitler for logikkbrister, klær/årstid-feil og språk — og rett direkte med 1 klikk.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="px-6 pt-3 pb-0 bg-zinc-50 border-b border-zinc-200 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('autofix')}
            className={`px-4 py-2.5 text-xs font-bold rounded-t-xl border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'autofix'
                ? 'border-indigo-600 text-indigo-900 bg-white'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5 text-indigo-600" />
            <span>AI Redaktør &amp; Auto-Fiks</span>
            {pendingFixesCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-900 font-extrabold">
                {pendingFixesCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('memory')}
            className={`px-4 py-2.5 text-xs font-bold rounded-t-xl border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'memory'
                ? 'border-indigo-600 text-indigo-900 bg-white'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
            <span>Regler &amp; Kapittelminne ({learnedRules.length})</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">

          {activeTab === 'autofix' ? (
            <div className="space-y-5">
              {/* Top Action Banner */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-indigo-50 via-white to-amber-50/70 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-extrabold text-indigo-950 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    Helhetlig Redaktør-skann ({chapters.length} kapitler)
                  </h3>
                  <p className="text-xs text-zinc-600 leading-relaxed max-w-xl">
                    Leser hele boka fra Kapittel 1 til siste kapittel og finner logikkfeil, inkonsistente klær/sko/årstider, skrivefeil og formateringsrester. Alle illustrasjoner forblir 100 % urørt.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRunEditorialAudit}
                    disabled={isAuditing || chapters.length === 0}
                    className="px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-xs font-extrabold rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCw className={`w-4 h-4 ${isAuditing ? 'animate-spin' : ''}`} />
                    <span>{isAuditing ? 'Skanner hele boka...' : hasAuditedOnce ? 'Skann på nytt' : '✨ Skann hele manuset'}</span>
                  </button>
                </div>
              </div>

              {auditError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{auditError}</span>
                </div>
              )}

              {auditNotice && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{auditNotice}</span>
                </div>
              )}

              {/* Master Apply All Bar */}
              {auditFixes.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-zinc-900 text-white px-4 py-3 rounded-xl">
                  <div className="text-xs font-semibold">
                    Fant <strong className="text-amber-300">{auditFixes.length}</strong> forbedringsforslag ({pendingFixesCount} gjenstår)
                  </div>
                  {pendingFixesCount > 0 && onApplyChapterFixes && (
                    <button
                      type="button"
                      onClick={handleApplyAllFixes}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>⚡ Bruk alle fikser ({pendingFixesCount})</span>
                    </button>
                  )}
                </div>
              )}

              {/* Fixes List */}
              {auditFixes.length > 0 ? (
                <div className="space-y-3">
                  {auditFixes.map((fix) => {
                    const badge = getAuditBadge(fix.category, fix.severity);
                    return (
                      <div
                        key={fix.id}
                        className={`p-4 rounded-xl border transition-all space-y-2.5 ${
                          fix.applied
                            ? 'bg-emerald-50/40 border-emerald-200 opacity-75'
                            : 'bg-white border-zinc-200 hover:border-indigo-300 shadow-2xs'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-md border ${badge.sevClass}`}>
                              {badge.label}
                            </span>
                            <span className="text-xs font-bold text-zinc-900">
                              {fix.chapterTitle}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {fix.applied ? (
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-bold flex items-center gap-1">
                                <Check className="w-3.5 h-3.5" /> Rettet
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApplySingleFix(fix)}
                                  className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" /> Bruk fiks
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDismissFix(fix.id)}
                                  className="p-1 text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 rounded-lg cursor-pointer"
                                  title="Ignorer forslag"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <p className="text-xs font-medium text-zinc-700 leading-relaxed">
                          {fix.issueSummary}
                        </p>

                        {/* Diff Preview */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
                          <div className="p-2.5 rounded-lg bg-red-50/80 border border-red-100 text-red-900">
                            <span className="block text-[9px] font-sans font-extrabold uppercase text-red-500 mb-1">Før</span>
                            <span className="line-through opacity-85 whitespace-pre-wrap">{fix.exactTarget}</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-emerald-50/80 border border-emerald-100 text-emerald-950">
                            <span className="block text-[9px] font-sans font-extrabold uppercase text-emerald-600 mb-1">Etter</span>
                            <span className="font-semibold whitespace-pre-wrap">{fix.replacement}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : !isAuditing && !hasAuditedOnce ? (
                <div className="p-8 bg-zinc-50 rounded-2xl border border-dashed border-zinc-200 text-center space-y-2">
                  <Wand2 className="w-8 h-8 text-indigo-400 mx-auto" />
                  <p className="text-sm font-bold text-zinc-800">Klar til å kvalitetssikre hele boka</p>
                  <p className="text-xs text-zinc-500 max-w-md mx-auto">
                    Klikk <strong>«✨ Skann hele manuset»</strong> over — AI-redaktøren leser alle kapitlene i sammenheng og foreslår eksakte rettelser du kan godkjenne enkeltvis eller med ett klikk.
                  </p>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-8">
              {/* Section 1: Learned Editorial Rules */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-indigo-600" /> Learned Style &amp; Editorial Rules ({learnedRules.length})
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Rules extracted from your chapter critiques and chat edits. Enforced automatically when writing new chapters.
                    </p>
                  </div>
                  {learnedRules.length > 0 && (
                    <button
                      onClick={handleClearAll}
                      className="text-xs text-rose-600 hover:text-rose-700 font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Clear All Rules
                    </button>
                  )}
                </div>

                {/* Rules List */}
                {learnedRules.length === 0 ? (
                  <div className="p-6 bg-zinc-50 rounded-xl border border-dashed border-zinc-200 text-center space-y-2">
                    <Sparkles className="w-8 h-8 text-indigo-400 mx-auto" />
                    <p className="text-sm font-semibold text-zinc-700">No Learned Rules Yet</p>
                    <p className="text-xs text-zinc-500 max-w-md mx-auto">
                      As you give feedback in chapter chat or request AI edits, the ghostwriter will automatically learn your preferences and list them here! You can also manually add rules below.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {learnedRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="p-3.5 bg-zinc-50 hover:bg-indigo-50/40 rounded-xl border border-zinc-200 flex items-start justify-between gap-3 transition-colors"
                      >
                        <div className="space-y-1 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-md border ${getCategoryBadgeClass(rule.category)}`}>
                              {rule.category}
                            </span>
                            {rule.learnedFromChapterTitle && (
                              <span className="text-[11px] text-zinc-400">
                                Learned from: <strong className="text-zinc-600 font-medium">{rule.learnedFromChapterTitle}</strong>
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-zinc-800 leading-relaxed">
                            "{rule.rule}"
                          </p>
                        </div>
                        <button
                          onClick={() => handleDeleteRule(rule.id)}
                          className="p-1.5 text-zinc-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                          title="Remove rule"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Add Custom Rule Form */}
                <div className="p-4 bg-gradient-to-r from-indigo-50/50 via-purple-50/50 to-pink-50/50 rounded-xl border border-indigo-100 space-y-3">
                  <span className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-indigo-600" /> Add Custom Rule / Style Directive Manually
                  </span>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={newRuleCategory}
                      onChange={(e) => setNewRuleCategory(e.target.value as any)}
                      className="px-3 py-2 text-xs bg-white border border-zinc-300 rounded-xl font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="style">Style</option>
                      <option value="tone">Tone</option>
                      <option value="character">Character</option>
                      <option value="plot">Plot</option>
                      <option value="formatting">Formatting</option>
                    </select>
                    <input
                      type="text"
                      value={newRuleText}
                      onChange={(e) => setNewRuleText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddRule()}
                      placeholder="e.g., Protagonist always wears sneakers and speaks in playful rhymes..."
                      className="flex-1 px-3 py-2 text-xs bg-white border border-zinc-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      onClick={handleAddRule}
                      disabled={!newRuleText.trim()}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer shrink-0"
                    >
                      Add Rule
                    </button>
                  </div>
                </div>
              </div>

              <hr className="border-zinc-200" />

              {/* Section 2: Chapter Continuity & Narrative Progression Map */}
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                    <Layers className="w-5 h-5 text-indigo-600" /> Manuscript Continuity &amp; Narrative Bridge Map
                  </h3>
                  <p className="text-xs text-zinc-500">
                    The AI maintains a continuous memory of events, decisions, and endings across all completed chapters.
                  </p>
                </div>

                <div className="space-y-3">
                  {chapters.map((ch, idx) => {
                    const summary = chapterSummaries[ch.id];
                    const isGenerated = ch.status === 'done' && ch.content && ch.content.trim().length > 50;
                    const isLoading = !!isSummarizingMap[ch.id];

                    return (
                      <div key={ch.id} className="relative pl-6 pb-2 border-l-2 border-indigo-200 last:border-l-transparent">
                        <div className="absolute -left-[9px] top-1 w-4 h-4 rounded-full bg-indigo-600 border-2 border-white shadow-sm flex items-center justify-center">
                          <div className="w-1.5 h-1.5 bg-white rounded-full" />
                        </div>

                        <div className="p-4 bg-white rounded-xl border border-zinc-200 shadow-sm hover:border-indigo-200 transition-colors space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-zinc-900 flex items-center gap-2">
                              <BookOpen className="w-4 h-4 text-indigo-500" />
                              Chapter {idx + 1}: {ch.title}
                            </span>
                            {isGenerated ? (
                              <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded-full flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Generated ({ch.content.split(/\s+/).length} words)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] font-bold bg-zinc-100 text-zinc-500 rounded-full">
                                Not Generated Yet
                              </span>
                            )}
                          </div>

                          {summary ? (
                            <p className="text-xs text-zinc-600 leading-relaxed bg-zinc-50 p-2.5 rounded-lg border border-zinc-100 italic">
                              "{summary}"
                            </p>
                          ) : isGenerated ? (
                            <div className="flex items-center justify-between text-xs text-zinc-400">
                              <span>Continuity snapshot available.</span>
                              <button
                                onClick={() => handleResummarize(ch)}
                                disabled={isLoading}
                                className="text-indigo-600 hover:text-indigo-800 font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
                                {isLoading ? 'Generating Summary...' : 'Generate Summary'}
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-zinc-400 italic">
                              Will automatically link continuity when this chapter is generated.
                            </p>
                          )}

                          {idx < chapters.length - 1 && isGenerated && (
                            <div className="pt-1 flex items-center gap-1.5 text-[11px] text-indigo-600 font-bold">
                              <ArrowRight className="w-3.5 h-3.5" /> Bridges smoothly into Chapter {idx + 2}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between">
          <span className="text-xs text-zinc-500 flex items-center gap-1.5 font-medium">
            <Sparkles className="w-4 h-4 text-amber-500" />
            Alle automatiske rettelser støtter Regret / Undo og beskytter illustrasjonene.
          </span>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-zinc-900 hover:bg-black text-white font-bold text-xs rounded-xl shadow-sm transition-colors cursor-pointer"
          >
            Lukk
          </button>
        </div>

      </div>
    </div>
  );
};
