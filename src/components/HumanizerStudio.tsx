import React, { useState, useMemo, useEffect } from 'react';
import {
  ShieldAlert,
  Wand2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Zap,
  ArrowRight,
  FileText,
  Layers,
  Check,
  Copy,
  Cpu,
  ScanSearch,
  ChevronDown,
  ChevronUp,
  ShieldCheck
} from 'lucide-react';
import {
  analyzeAiScore,
  humanizeManuscript,
  humanizeManuscriptIdiotProof,
  runDeepNeuralAiAudit,
  AiScoreReport,
  DeepNeuralAuditResult
} from '../services/geminiService';
import {
  getCachedOpenRouterModels,
  getOpenRouterKey,
  getSelectedModel,
  OpenRouterModel
} from '../services/openRouterService';

interface ChapterItem {
  id: string;
  title: string;
  content: string;
  status: 'idle' | 'generating' | 'done';
}

interface HumanizerStudioProps {
  chapters: ChapterItem[];
  activeChapterId?: string | null;
  customApiKey?: string;
  language?: string;
  onUpdateChapterContent: (chapterId: string, newContent: string) => void;
  onUpdateAllChaptersContent: (updatedChapters: { id: string; content: string }[]) => void;
}

export function HumanizerStudio({
  chapters,
  activeChapterId,
  customApiKey,
  language = 'English',
  onUpdateChapterContent,
  onUpdateAllChaptersContent
}: HumanizerStudioProps) {
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    activeChapterId || (chapters.length > 0 ? chapters[0].id : '')
  );
  const [scope, setScope] = useState<'single' | 'all'>('single');
  const [mode, setMode] = useState<'bypass' | 'natural' | 'authorial'>('bypass');
  const [intensity, setIntensity] = useState<'light' | 'moderate' | 'deep'>('deep');
  const [genre, setGenre] = useState<'narrative' | 'business' | 'memoir' | 'academic' | 'general' | 'sales_copy' | 'white_paper' | 'web_copy' | 'children_stories'>('narrative');
  const [autoPilotMultiPass, setAutoPilotMultiPass] = useState<boolean>(true);
  const [modelOverride, setModelOverride] = useState<string>('auto');
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterModel[]>([]);
  const [hasOpenRouterKey, setHasOpenRouterKey] = useState<boolean>(false);
  const [activeOpenRouterModel, setActiveOpenRouterModel] = useState<string>('');

  const [lastAppliedMode, setLastAppliedMode] = useState<'bypass' | 'natural' | 'authorial' | null>(null);
  const [autoApply, setAutoApply] = useState<boolean>(true);
  const [isHumanizing, setIsHumanizing] = useState(false);
  const [humanizeProgress, setHumanizeProgress] = useState<string>('');
  const [humanizedResult, setHumanizedResult] = useState<string | null>(null);
  const [lastOriginalText, setLastOriginalText] = useState<string>('');
  const [lastPassLog, setLastPassLog] = useState<string[]>([]);
  const [lastModelUsed, setLastModelUsed] = useState<string>('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [justAppliedNotice, setJustAppliedNotice] = useState<boolean>(false);

  // Deep Neural Audit (GPTZero-style LLM forensic check)
  const [isRunningNeuralAudit, setIsRunningNeuralAudit] = useState(false);
  const [neuralAudit, setNeuralAudit] = useState<DeepNeuralAuditResult | null>(null);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);

  useEffect(() => {
    setHasOpenRouterKey(!!getOpenRouterKey());
    setActiveOpenRouterModel(getSelectedModel());
    setOpenRouterModels(getCachedOpenRouterModels());
  }, []);

  useEffect(() => {
    if (activeChapterId && chapters.some(c => c.id === activeChapterId)) {
      setSelectedChapterId(activeChapterId);
    }
  }, [activeChapterId, chapters]);

  const selectedChapter = useMemo(() => {
    return chapters.find(c => c.id === selectedChapterId) || (chapters.length > 0 ? chapters[0] : null);
  }, [chapters, selectedChapterId]);

  const sourceTextToAnalyze = useMemo(() => {
    if (scope === 'single') {
      return selectedChapter?.content || '';
    } else {
      return chapters
        .filter(c => c.status === 'done' || c.content.trim().length > 0)
        .map(c => `# ${c.title}\n\n${c.content}`)
        .join('\n\n');
    }
  }, [scope, selectedChapter, chapters]);

  // Strict 7-Signal Forensic Analysis (calibrated against third-party detectors)
  const originalAiReport: AiScoreReport = useMemo(() => {
    return analyzeAiScore(sourceTextToAnalyze);
  }, [sourceTextToAnalyze]);

  const resultAiReport: AiScoreReport | null = useMemo(() => {
    if (!humanizedResult) return null;
    return analyzeAiScore(humanizedResult);
  }, [humanizedResult]);

  const flaggedParagraphs = useMemo(() => {
    return originalAiReport.paragraphRisks
      .filter(p => p.aiProbability >= 45)
      .sort((a, b) => b.aiProbability - a.aiProbability);
  }, [originalAiReport]);

  const handleRunNeuralAudit = async () => {
    if (!sourceTextToAnalyze.trim()) return;
    setIsRunningNeuralAudit(true);
    setNeuralAudit(null);
    try {
      const res = await runDeepNeuralAiAudit(sourceTextToAnalyze, language, customApiKey, modelOverride);
      setNeuralAudit(res);
    } catch (e: any) {
      alert('Deep Neural AI Audit failed: ' + (e.message || 'API Error'));
    } finally {
      setIsRunningNeuralAudit(false);
    }
  };

  const handleRunHumanize = async () => {
    if (!sourceTextToAnalyze.trim()) return;

    setIsHumanizing(true);
    setLastOriginalText(sourceTextToAnalyze);
    setHumanizedResult(null);
    setJustAppliedNotice(false);
    setLastPassLog([]);
    setLastModelUsed('');
    setNeuralAudit(null);

    const modeLabel = mode === 'natural' ? 'Natural Flow' : mode === 'authorial' ? 'Authorial Polish' : 'Forensic AI Bypass';

    try {
      if (scope === 'single' && selectedChapter) {
        if (autoPilotMultiPass) {
          const res = await humanizeManuscriptIdiotProof(selectedChapter.content, {
            mode,
            apiKey: customApiKey,
            language,
            intensity,
            genre,
            modelOverride,
            targetMaxAi: 22,
            maxPasses: 3,
            onProgress: (msg) => setHumanizeProgress(msg)
          });
          setHumanizedResult(res.content);
          setLastAppliedMode(mode);
          setLastPassLog(res.passLog);
          setLastModelUsed(res.modelUsed);

          if (autoApply) {
            onUpdateChapterContent(selectedChapter.id, res.content);
            setJustAppliedNotice(true);
          }
        } else {
          setHumanizeProgress(`Applying single-pass ${modeLabel} (${intensity} edit)...`);
          const res = await humanizeManuscript(selectedChapter.content, mode, customApiKey, language, intensity, genre, modelOverride, originalAiReport);
          setHumanizedResult(res);
          setLastAppliedMode(mode);
          setLastPassLog([`Single Pass Complete: ${originalAiReport.aiProbability}% → ${analyzeAiScore(res).aiProbability}% AI Risk`]);
          if (autoApply) {
            onUpdateChapterContent(selectedChapter.id, res);
            setJustAppliedNotice(true);
          }
        }
      } else {
        const doneChapters = chapters.filter(c => c.status === 'done' || c.content.trim().length > 0);
        const results: { id: string; content: string }[] = [];
        const logs: string[] = [];
        let combined = '';

        for (let i = 0; i < doneChapters.length; i++) {
          const ch = doneChapters[i];
          setHumanizeProgress(
            `Chapter ${i + 1}/${doneChapters.length}: "${ch.title}" (${autoPilotMultiPass ? 'Auto-Pilot Multi-Pass' : 'Single Pass'})...`
          );

          try {
            let finalChContent = ch.content;
            if (autoPilotMultiPass) {
              const res = await humanizeManuscriptIdiotProof(ch.content, {
                mode,
                apiKey: customApiKey,
                language,
                intensity,
                genre,
                modelOverride,
                targetMaxAi: 22,
                maxPasses: 3,
                onProgress: (msg) => setHumanizeProgress(`Ch ${i + 1}/${doneChapters.length}: ${msg}`)
              });
              finalChContent = res.content;
              setLastModelUsed(res.modelUsed);
              logs.push(`Ch ${i + 1}: ${res.initialReport.aiProbability}% → ${res.finalReport.aiProbability}% (${res.passesRun} pass${res.passesRun > 1 ? 'es' : ''})`);
            } else {
              finalChContent = await humanizeManuscript(ch.content, mode, customApiKey, language, intensity, genre, modelOverride);
              logs.push(`Ch ${i + 1}: → ${analyzeAiScore(finalChContent).aiProbability}%`);
            }

            results.push({ id: ch.id, content: finalChContent });
            combined += `# ${ch.title}\n\n${finalChContent}\n\n`;
            setHumanizedResult(combined);
            setLastAppliedMode(mode);
            setLastPassLog([...logs]);
          } catch (err: any) {
            console.error(`Rate limit or error on chapter ${i + 1}:`, err);
            if (err.message?.includes('429') || err.message?.includes('RESOURCE_EXHAUSTED')) {
              alert(
                `Rate limit reached on Chapter ${i + 1} of ${doneChapters.length}.\n\n` +
                `Chapters 1 to ${i} have been saved in the output studio below.\n\n` +
                `Tip: Select an OpenRouter model above or wait 1 minute and continue.`
              );
              break;
            } else {
              throw err;
            }
          }

          if (i < doneChapters.length - 1) {
            await new Promise(r => setTimeout(r, 1200));
          }
        }

        if (autoApply && results.length > 0) {
          onUpdateAllChaptersContent(results);
          setJustAppliedNotice(true);
        }
      }
    } catch (e: any) {
      console.error('Humanizer error:', e);
      alert('Failed to humanize manuscript: ' + (e.message || 'API Error'));
    } finally {
      setIsHumanizing(false);
      setHumanizeProgress('');
    }
  };

  const handleApplyResultToManuscript = () => {
    if (!humanizedResult) return;

    if (scope === 'single' && selectedChapter) {
      onUpdateChapterContent(selectedChapter.id, humanizedResult);
      setJustAppliedNotice(true);
      alert(`Applied humanized manuscript to "${selectedChapter.title}"!`);
    } else {
      const doneChapters = chapters.filter(c => c.status === 'done' || c.content.trim().length > 0);
      const updated: { id: string; content: string }[] = [];
      const sections = humanizedResult.split(/(?=\n#\s+)/);

      doneChapters.forEach((ch, idx) => {
        if (idx < sections.length) {
          const sec = sections[idx].replace(/^#\s+.*?\n/, '').trim();
          updated.push({ id: ch.id, content: sec || sections[idx] });
        }
      });

      if (updated.length > 0) {
        onUpdateAllChaptersContent(updated);
        setJustAppliedNotice(true);
        alert(`Successfully applied humanized prose across all ${updated.length} chapters!`);
      }
    }
  };

  const [viewTab, setViewTab] = useState<'output' | 'diff'>('output');

  const signalBars = [
    { label: 'Sentence Cadence & Staccato', value: originalAiReport.breakdown.rhythmRisk, tip: 'Flags monotone rhythm AND LLM short-medium-short staccato' },
    { label: 'Micro-Paragraph Spam', value: originalAiReport.breakdown.paragraphUniformityRisk, tip: 'Flags consecutive 1–2 sentence narration paragraphs' },
    { label: 'Sentence-Opener Repetition', value: originalAiReport.breakdown.openerRepetitionRisk, tip: 'Flags repetitive Han/Hun/Det/The/He/She openings' },
    { label: 'Syntactic Symmetry & Triads', value: originalAiReport.breakdown.syntacticSymmetryRisk, tip: 'Flags "Ikke X, men Y" / "Not X, but Y", triads & em-dashes' },
    { label: 'AI Clichés & Translationese', value: originalAiReport.breakdown.buzzwordRisk, tip: 'English + Norwegian LLM tells & thriller clichés' },
    { label: 'Lexical Predictability (MATTR)', value: originalAiReport.breakdown.lexicalPredictabilityRisk, tip: 'Sliding-window vocabulary diversity (fair for any book length)' },
    { label: 'Repeated 3-Word Templates', value: originalAiReport.breakdown.ngramRepetitionRisk, tip: 'Recurring phrase templates across paragraphs' }
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-950 via-zinc-900 to-emerald-950 text-white p-6 sm:p-8 rounded-3xl shadow-xl relative overflow-hidden border border-emerald-800/40">
        <div className="absolute top-0 right-0 -mt-8 -mr-8 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-xs font-bold tracking-wide uppercase">
              <ShieldAlert className="w-3.5 h-3.5" /> Strict 7-Signal Forensic Detector & Multi-Pass Humanizer
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Anti-AI Prose & Cadence Studio
            </h2>
            <p className="text-zinc-300 text-xs sm:text-sm leading-relaxed">
              Calibrated to catch what GPTZero, Originality.ai, ZeroGPT &amp; Copyleaks actually flag — including micro-paragraph staccato, Norwegian &amp; English LLM tells, repetitive openers, and symmetrical phrasing — then automatically runs a 2-pass verified rewrite until it passes.
            </p>
          </div>

          <div className="flex flex-col items-center sm:items-end justify-center bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/15 shrink-0 text-center sm:text-right w-full sm:w-auto gap-1">
            <div className="text-[10px] text-zinc-300 uppercase tracking-wider font-bold">Strict Forensic AI Risk</div>
            <div className={`text-3xl font-black ${
              originalAiReport.aiProbability >= 60 ? 'text-red-400' :
              originalAiReport.aiProbability >= 32 ? 'text-amber-400' : 'text-emerald-400'
            }`}>
              {originalAiReport.aiProbability}%
            </div>
            <div className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              originalAiReport.aiProbability >= 60 ? 'bg-red-500/25 text-red-200 border border-red-400/30' :
              originalAiReport.aiProbability >= 32 ? 'bg-amber-500/25 text-amber-200 border border-amber-400/30' :
              'bg-emerald-500/25 text-emerald-200 border border-emerald-400/30'
            }`}>
              {originalAiReport.strictVerdict}
            </div>
            {neuralAudit && (
              <div className="text-[11px] text-amber-200 font-bold mt-1">
                Deep Neural Audit: {neuralAudit.neuralAiProbability}% AI
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Studio Controls & Analysis Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Column 1 & 2: Controls and Forensic Analysis Dashboard */}
        <div className="lg:col-span-2 space-y-6">

          {/* Target Selection & Idiot-Proof Controls */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Target Scope */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block">
                  1. Target Manuscript Scope
                </label>
                <div className="grid grid-cols-2 gap-2 bg-zinc-100 p-1 rounded-xl">
                  <button
                    onClick={() => setScope('single')}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      scope === 'single' ? 'bg-white text-emerald-950 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Single Chapter</span>
                  </button>
                  <button
                    onClick={() => setScope('all')}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      scope === 'all' ? 'bg-white text-emerald-950 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Entire Manuscript</span>
                  </button>
                </div>
              </div>

              {/* Chapter Select if Single Scope */}
              {scope === 'single' && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block">
                    Select Chapter to Humanize
                  </label>
                  <select
                    value={selectedChapterId}
                    onChange={(e) => setSelectedChapterId(e.target.value)}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {chapters.map((ch, idx) => (
                      <option key={ch.id} value={ch.id}>
                        Chapter {idx + 1}: {ch.title} ({ch.content.split(/\s+/).filter(Boolean).length} words)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Cross-Model Selector (Huge win against AI detectors!) */}
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200/80 rounded-xl space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-indigo-600" />
                  <span>Humanizer AI Model (Cross-Model Anti-Fingerprint)</span>
                </label>
                <span className="text-[10px] font-semibold text-indigo-700">
                  Tip: Rewriting with a different model family crushes GPTZero/Originality scores
                </span>
              </div>
              <select
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                className="w-full bg-white border border-indigo-200 rounded-lg px-3 py-2 text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="auto">
                  Auto — {hasOpenRouterKey && activeOpenRouterModel ? `Active OpenRouter (${activeOpenRouterModel})` : 'Active Gemini Model'}
                </option>
                <option value="gemini">Gemini Native (BYOK / Server)</option>
                {openRouterModels.length > 0 && (
                  <optgroup label={`Imported OpenRouter Models (${openRouterModels.length})`}>
                    {openRouterModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name || m.id} ({m.id})
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            {/* Humanization Mode Selection */}
            <div className="space-y-3 pt-2 border-t border-zinc-100">
              <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider flex items-center justify-between">
                <span>2. Transformation Strategy &amp; Editorial Objective</span>
                <span className="text-[11px] font-semibold text-zinc-500 normal-case">
                  Strategy: <strong className="text-zinc-900">{mode === 'natural' ? 'Natural Flow' : mode === 'authorial' ? 'Authorial Polish' : 'Forensic AI Bypass'}</strong>
                </span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setMode('bypass')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                    mode === 'bypass'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950 ring-2 ring-emerald-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  {mode === 'bypass' && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 bg-emerald-600 text-white text-[9px] font-extrabold uppercase rounded-full">
                      Recommended
                    </span>
                  )}
                  <div className="flex items-center gap-2 mb-1 font-bold text-xs text-emerald-950">
                    <Zap className="w-4 h-4 text-emerald-600" />
                    <span>Bypass AI Detectors</span>
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Dismantles micro-paragraphs, opener chains, symmetry &amp; LLM cadence for maximum detector pass rate.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('natural')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                    mode === 'natural'
                      ? 'bg-indigo-50 border-indigo-400 text-indigo-950 ring-2 ring-indigo-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  {mode === 'natural' && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 bg-indigo-600 text-white text-[9px] font-extrabold uppercase rounded-full">
                      Active
                    </span>
                  )}
                  <div className="flex items-center gap-2 mb-1 font-bold text-xs text-indigo-950">
                    <Wand2 className="w-4 h-4 text-indigo-600" />
                    <span>Natural Flow</span>
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Relaxed, lived-in human voice, asymmetrical paragraphs, zero robotic transitions.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('authorial')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                    mode === 'authorial'
                      ? 'bg-purple-50 border-purple-400 text-purple-950 ring-2 ring-purple-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  {mode === 'authorial' && (
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 bg-purple-600 text-white text-[9px] font-extrabold uppercase rounded-full">
                      Active
                    </span>
                  )}
                  <div className="flex items-center gap-2 mb-1 font-bold text-xs text-purple-950">
                    <Sparkles className="w-4 h-4 text-purple-600" />
                    <span>Authorial Polish</span>
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Publication-grade literary prose with rich organic cadence and zero synthetic clichés.
                  </p>
                </button>
              </div>

              {/* Intensity + Genre */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-100">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider block">
                    3. Editing Intensity Level
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 bg-zinc-100 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setIntensity('light')}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center cursor-pointer ${
                        intensity === 'light' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Light
                    </button>
                    <button
                      type="button"
                      onClick={() => setIntensity('moderate')}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center cursor-pointer ${
                        intensity === 'moderate' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Balanced
                    </button>
                    <button
                      type="button"
                      onClick={() => setIntensity('deep')}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center cursor-pointer ${
                        intensity === 'deep' ? 'bg-white text-emerald-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Deep (Best)
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider block">
                    4. Manuscript Genre Context
                  </label>
                  <select
                    value={genre}
                    onChange={(e: any) => setGenre(e.target.value)}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="narrative">Fiction &amp; Thriller / Novel</option>
                    <option value="children_stories">Children's Stories &amp; Picture Books</option>
                    <option value="general">General Trade &amp; Non-Fiction</option>
                    <option value="business">Thought Leadership &amp; Business</option>
                    <option value="sales_copy">Sales Copy &amp; Direct Response</option>
                    <option value="white_paper">White Paper &amp; Industry Report</option>
                    <option value="web_copy">Web Copy &amp; Landing Pages</option>
                    <option value="memoir">Memoir &amp; Personal Experience</option>
                    <option value="academic">Academic &amp; Analytical</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Idiot-Proof Checkboxes */}
            <div className="space-y-2 pt-2 border-t border-zinc-100 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer font-semibold text-emerald-950 select-none bg-emerald-50/70 p-3 rounded-xl border border-emerald-200/80">
                <input
                  type="checkbox"
                  checked={autoPilotMultiPass}
                  onChange={(e) => setAutoPilotMultiPass(e.target.checked)}
                  className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-emerald-400 focus:ring-emerald-500 cursor-pointer"
                />
                <div>
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    Idiot-Proof Auto-Pilot (3-Pass Verified Loop + Micro-Paragraph Merger)
                  </span>
                  <span className="block text-[11px] font-normal text-emerald-800 mt-0.5">
                    Pass 1 restructures prose using live forensic defects → automatically re-scans → if any paragraphs still flag ≥45% AI, Pass 2 surgically fixes them while preserving 100% of plot &amp; facts.
                  </span>
                </div>
              </label>

              <label className="flex items-center gap-2 cursor-pointer font-medium text-zinc-700 select-none px-1">
                <input
                  type="checkbox"
                  checked={autoApply}
                  onChange={(e) => setAutoApply(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 rounded border-zinc-300 focus:ring-emerald-500 cursor-pointer"
                />
                <span>Automatically update chapter manuscript text when humanization finishes (with Revision History backup)</span>
              </label>
            </div>

            {/* Action Buttons: Idiot-Proof Humanize + Deep Neural Audit */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                onClick={handleRunHumanize}
                disabled={isHumanizing || !sourceTextToAnalyze.trim()}
                className={`sm:col-span-2 py-3.5 px-4 rounded-xl font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${
                  mode === 'natural'
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    : mode === 'authorial'
                    ? 'bg-purple-600 hover:bg-purple-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isHumanizing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="truncate">{humanizeProgress || 'Running Multi-Pass Humanizer...'}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {autoPilotMultiPass ? 'Run Idiot-Proof Auto-Pilot' : 'Run Single-Pass Humanizer'} ({scope === 'single' ? 'Selected Chapter' : 'All Chapters'})
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRunNeuralAudit}
                disabled={isRunningNeuralAudit || !sourceTextToAnalyze.trim()}
                className="py-3.5 px-4 rounded-xl font-bold text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                title="Runs an adversarial GPTZero/Originality.ai-style LLM audit on this text"
              >
                {isRunningNeuralAudit ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Auditing...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="w-4 h-4 text-amber-400" />
                    <span>Deep Neural AI Audit</span>
                  </>
                )}
              </button>
            </div>

            {justAppliedNotice && (
              <div className="p-3 rounded-xl text-xs font-bold border bg-emerald-50 border-emerald-300 text-emerald-900 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Verified humanized prose applied to workspace!</span>
                </div>
                <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-100 text-emerald-800">
                  {resultAiReport ? `${resultAiReport.aiProbability}% Strict AI Risk` : 'Updated'}
                </span>
              </div>
            )}
          </div>

          {/* Deep Neural Audit Result Card (when triggered) */}
          {neuralAudit && (
            <div className="bg-slate-950 text-white rounded-2xl border border-slate-800 p-6 shadow-md space-y-4">
              <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                    Adversarial Deep Neural Audit ({neuralAudit.modelUsed})
                  </div>
                  <h3 className="text-base font-extrabold text-white mt-0.5">{neuralAudit.verdict}</h3>
                </div>
                <div className={`text-3xl font-black px-4 py-1.5 rounded-xl ${
                  neuralAudit.neuralAiProbability >= 60 ? 'bg-red-500/20 text-red-300 border border-red-500/30' :
                  neuralAudit.neuralAiProbability >= 35 ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                  'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                }`}>
                  {neuralAudit.neuralAiProbability}% AI
                </div>
              </div>
              {neuralAudit.topTells.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Why Third-Party Detectors Flag This Text</div>
                  <ul className="space-y-1">
                    {neuralAudit.topTells.map((tell, i) => (
                      <li key={i} className="text-xs text-slate-200 flex items-start gap-2">
                        <span className="text-amber-400 font-bold">•</span>
                        <span>{tell}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {neuralAudit.worstParagraphNotes.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-bold text-red-400 uppercase tracking-wider">Most Synthetic Snippets Caught</div>
                  <ul className="space-y-1.5">
                    {neuralAudit.worstParagraphNotes.map((note, i) => (
                      <li key={i} className="text-xs text-slate-300 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                        {note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* 7-Signal Forensic Breakdown Dashboard */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-emerald-600" />
                7-Signal Forensic AI Breakdown (Calibrated vs GPTZero / Originality)
              </h3>
              <span className="text-[11px] font-semibold text-zinc-500">
                Burstiness: <strong className="text-zinc-900">{originalAiReport.burstinessScore}/100</strong> • MATTR Lexical: <strong className="text-zinc-900">{originalAiReport.perplexityScore}/100</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {signalBars.map((sig, idx) => (
                <div key={idx} className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-1.5" title={sig.tip}>
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-zinc-800">{sig.label}</span>
                    <span className={
                      sig.value >= 55 ? 'text-red-600' :
                      sig.value >= 32 ? 'text-amber-600' : 'text-emerald-600'
                    }>
                      {sig.value}% risk
                    </span>
                  </div>
                  <div className="w-full h-2 bg-zinc-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        sig.value >= 55 ? 'bg-red-500' :
                        sig.value >= 32 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.max(4, sig.value)}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-zinc-500 leading-tight">{sig.tip}</p>
                </div>
              ))}
            </div>

            {/* Priority Fix Recommendations */}
            <div className="pt-3 border-t border-zinc-100 space-y-1.5">
              <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block">Forensic Fix Priorities (Auto-Fed Into Humanizer)</span>
              <ul className="space-y-1">
                {originalAiReport.suggestions.map((sug, i) => (
                  <li key={i} className="text-xs text-zinc-700 flex items-start gap-2">
                    <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full mt-1.5 shrink-0"></div>
                    <span>{sug}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Detected Clichés */}
            {originalAiReport.flaggedBuzzwords.length > 0 && (
              <div className="pt-3 border-t border-zinc-100 space-y-2">
                <span className="text-[11px] font-bold text-red-600 uppercase tracking-wider block">
                  Flagged AI Clichés &amp; Tells ({originalAiReport.flaggedBuzzwords.reduce((a, b) => a + b.count, 0)} hits)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {originalAiReport.flaggedBuzzwords.slice(0, 20).map((item, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-red-50 border border-red-200 text-red-800 rounded-lg text-xs font-semibold"
                    >
                      <span>"{item.word}"</span>
                      <span className="w-4 h-4 bg-red-200 text-red-900 rounded-full flex items-center justify-center text-[10px] font-bold">
                        {item.count}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Per-Paragraph AI Risk Heatmap */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-4">
            <button
              type="button"
              onClick={() => setShowHeatmap(!showHeatmap)}
              className="w-full flex items-center justify-between text-left cursor-pointer"
            >
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>
                  Per-Paragraph AI Risk Heatmap ({flaggedParagraphs.length} flagged of {originalAiReport.paragraphRisks.length} scanned)
                </span>
              </h3>
              {showHeatmap ? <ChevronUp className="w-4 h-4 text-zinc-500" /> : <ChevronDown className="w-4 h-4 text-zinc-500" />}
            </button>

            {showHeatmap && (
              flaggedParagraphs.length === 0 ? (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Zero high-risk paragraphs detected! Every scanned paragraph looks structurally human.</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {flaggedParagraphs.slice(0, 20).map((p) => (
                    <div
                      key={p.index}
                      className={`p-3 rounded-xl border text-xs space-y-1 ${
                        p.aiProbability >= 60
                          ? 'bg-red-50/70 border-red-200'
                          : 'bg-amber-50/70 border-amber-200'
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-zinc-800">Paragraph #{p.index} ({p.wordCount} words)</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          p.aiProbability >= 60 ? 'bg-red-200 text-red-900' : 'bg-amber-200 text-amber-900'
                        }`}>
                          {p.aiProbability}% AI Risk
                        </span>
                      </div>
                      <p className="text-zinc-700 italic text-[11px] leading-snug">"{p.preview}"</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {p.reasons.map((r, ri) => (
                          <span key={ri} className="text-[10px] px-2 py-0.5 bg-white/90 border border-zinc-200 rounded text-zinc-700 font-medium">
                            {r}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>

        </div>

        {/* Column 3: Comparison & Apply Result Panel */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-5 sticky top-6">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                Humanized Output Studio
              </h3>
              {resultAiReport && (
                <span className={`px-2.5 py-1 rounded-full text-xs font-extrabold border ${
                  resultAiReport.aiProbability < 32
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : resultAiReport.aiProbability < 60
                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                    : 'bg-red-100 text-red-800 border-red-200'
                }`}>
                  {resultAiReport.aiProbability}% Strict AI
                </span>
              )}
            </div>

            {!humanizedResult ? (
              <div className="p-8 bg-zinc-50 rounded-2xl border border-dashed border-zinc-200 text-center space-y-3">
                <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-xs text-zinc-600 font-medium leading-relaxed">
                  Click <strong>"Run Idiot-Proof Auto-Pilot"</strong> to automatically dismantle AI cadence, verify with our strict 7-signal detector, and surgically clean any remaining flagged paragraphs.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Score Comparison Summary */}
                {resultAiReport && (
                  <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-950">
                      <span>Strict AI Risk:</span>
                      <div>
                        <span className="line-through text-red-500 mr-1">{originalAiReport.aiProbability}%</span>
                        <ArrowRight className="w-3.5 h-3.5 text-emerald-600 inline" />
                        <span className="text-emerald-700 text-sm ml-1 font-extrabold">{resultAiReport.aiProbability}%</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Flagged Paragraphs:</span>
                      <span className="font-bold">
                        {originalAiReport.highRiskParagraphCount} → {resultAiReport.highRiskParagraphCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Micro-Paragraph Risk:</span>
                      <span className="font-bold">
                        {originalAiReport.breakdown.paragraphUniformityRisk}% → {resultAiReport.breakdown.paragraphUniformityRisk}%
                      </span>
                    </div>
                    {lastModelUsed && (
                      <div className="text-[10px] text-emerald-700 pt-1 border-t border-emerald-200/70 font-mono truncate">
                        Model: {lastModelUsed}
                      </div>
                    )}
                  </div>
                )}

                {/* Multi-Pass Log */}
                {lastPassLog.length > 0 && (
                  <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-1">
                    <div className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Verification Log</div>
                    {lastPassLog.slice(-6).map((line, idx) => (
                      <div key={idx} className="text-[11px] text-zinc-700 font-mono leading-snug">
                        {line}
                      </div>
                    ))}
                  </div>
                )}

                {/* View Mode Toggle: Output vs Diff */}
                <div className="flex items-center justify-between bg-zinc-100 p-1 rounded-xl text-xs font-semibold">
                  <button
                    onClick={() => setViewTab('output')}
                    className={`flex-1 py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                      viewTab === 'output' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    Humanized Output
                  </button>
                  <button
                    onClick={() => setViewTab('diff')}
                    className={`flex-1 py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                      viewTab === 'diff' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    Side-by-Side Diff
                  </button>
                </div>

                {viewTab === 'output' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold text-zinc-700">
                      <span>Revised Manuscript Text</span>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(humanizedResult);
                          setCopiedNotice(true);
                          setTimeout(() => setCopiedNotice(false), 2000);
                        }}
                        className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedNotice ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedNotice ? 'Copied!' : 'Copy Text'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={13}
                      value={humanizedResult}
                      onChange={(e) => setHumanizedResult(e.target.value)}
                      className="w-full bg-zinc-900 text-zinc-100 rounded-xl p-3.5 text-xs font-mono border border-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 text-xs">
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-red-500 uppercase tracking-wider block">Original Draft</span>
                      <div className="h-44 overflow-y-auto bg-red-50/50 p-3 rounded-xl border border-red-200/60 font-mono text-[11px] text-zinc-700 whitespace-pre-wrap">
                        {lastOriginalText || sourceTextToAnalyze}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">Humanized Draft</span>
                      <div className="h-44 overflow-y-auto bg-emerald-50/50 p-3 rounded-xl border border-emerald-200/60 font-mono text-[11px] text-zinc-800 whitespace-pre-wrap">
                        {humanizedResult}
                      </div>
                    </div>
                  </div>
                )}

                <button
                  onClick={handleApplyResultToManuscript}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Apply Humanized Text to Active Workspace</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
