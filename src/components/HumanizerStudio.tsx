import React, { useState, useMemo, useEffect } from 'react';
import {
  Wand2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ArrowRight,
  FileText,
  Layers,
  Check,
  Copy,
  Cpu,
  ScanSearch,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  BookOpenCheck,
  MessageSquareQuote,
  ClipboardCheck,
  Lock
} from 'lucide-react';
import {
  analyzeAiScore,
  humanizeManuscript,
  humanizeManuscriptIdiotProof,
  runEditorialCraftAudit,
  runManuscriptHygieneScan,
  scrubPublishArtifactsDeterministic,
  runDeepArtifactSweep,
  isFrontOrBackMatterChapter,
  AiScoreReport,
  EditorialCraftAuditResult,
  EditorialStrategyMode,
  ManuscriptHygieneReport,
  DeepArtifactFinding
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
  // Default to the first actual story chapter (skip front matter if possible)
  const firstStoryChapter = useMemo(() => {
    const story = chapters.find(c => !isFrontOrBackMatterChapter(c.title, c.content).isMeta);
    return story || (chapters.length > 0 ? chapters[0] : null);
  }, [chapters]);

  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    activeChapterId || firstStoryChapter?.id || ''
  );
  const [scope, setScope] = useState<'single' | 'all'>('single');
  const [mode, setMode] = useState<EditorialStrategyMode>('editorial_cleanup');
  const [intensity, setIntensity] = useState<'light' | 'moderate' | 'deep'>('moderate');
  const [genre, setGenre] = useState<'narrative' | 'business' | 'memoir' | 'academic' | 'general' | 'sales_copy' | 'white_paper' | 'web_copy' | 'children_stories'>('narrative');
  const [verifiedSecondPass, setVerifiedSecondPass] = useState<boolean>(true);
  const [protectFrontBackMatter, setProtectFrontBackMatter] = useState<boolean>(true);
  const [modelOverride, setModelOverride] = useState<string>('auto');
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterModel[]>([]);
  const [hasOpenRouterKey, setHasOpenRouterKey] = useState<boolean>(false);
  const [activeOpenRouterModel, setActiveOpenRouterModel] = useState<string>('');

  const [autoApply, setAutoApply] = useState<boolean>(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editProgress, setEditProgress] = useState<string>('');
  const [editedResult, setEditedResult] = useState<string | null>(null);
  const [lastOriginalText, setLastOriginalText] = useState<string>('');
  const [lastPassLog, setLastPassLog] = useState<string[]>([]);
  const [lastModelUsed, setLastModelUsed] = useState<string>('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [justAppliedNotice, setJustAppliedNotice] = useState<boolean>(false);
  const [viewTab, setViewTab] = useState<'output' | 'diff'>('output');

  // Senior Editorial Craft Audit
  const [isRunningAudit, setIsRunningAudit] = useState(false);
  const [editorialAudit, setEditorialAudit] = useState<EditorialCraftAuditResult | null>(null);
  const [selectedFixes, setSelectedFixes] = useState<Record<number, boolean>>({});
  const [showParagraphNotes, setShowParagraphNotes] = useState<boolean>(false);

  // Deep Publish-Readiness Page-by-Page Artifact Sweep
  const [isSweepingArtifacts, setIsSweepingArtifacts] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<string>('');
  const [sweepCompletedCount, setSweepCompletedCount] = useState<number>(0);
  const [deepArtifacts, setDeepArtifacts] = useState<Array<{ chapterId: string; chapterNum: number; chapterTitle: string; finding: DeepArtifactFinding }>>([]);
  const [cleanAllNotice, setCleanAllNotice] = useState<string>('');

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
    return chapters.find(c => c.id === selectedChapterId) || firstStoryChapter || null;
  }, [chapters, selectedChapterId, firstStoryChapter]);

  // Pre-flight Manuscript Hygiene & Front/Back Matter scan
  const chapterMetaMap = useMemo(() => {
    const map: Record<string, { isMeta: boolean; reason?: string }> = {};
    chapters.forEach(c => {
      map[c.id] = isFrontOrBackMatterChapter(c.title, c.content);
    });
    return map;
  }, [chapters]);

  const hygieneReport: ManuscriptHygieneReport & { issueChapterMap: Record<string, string> } = useMemo(() => {
    const issueChapterMap: Record<string, string> = {};
    if (scope === 'single' && selectedChapter) {
      const rep = runManuscriptHygieneScan(selectedChapter.title, selectedChapter.content);
      rep.issues.forEach(iss => {
        issueChapterMap[iss.id] = selectedChapter.id;
      });
      return { ...rep, issueChapterMap };
    }
    // Aggregate across all story chapters
    const allIssues: ManuscriptHygieneReport['issues'] = [];
    chapters.forEach((ch, idx) => {
      if (protectFrontBackMatter && chapterMetaMap[ch.id]?.isMeta) return;
      const rep = runManuscriptHygieneScan(ch.title, ch.content);
      rep.issues.forEach(iss => {
        const scopedId = `${ch.id}-${iss.id}`;
        issueChapterMap[scopedId] = ch.id;
        allIssues.push({
          ...iss,
          id: scopedId,
          title: `Ch ${idx + 1} (${ch.title.slice(0, 28)}): ${iss.title}`
        });
      });
    });
    const errorCount = allIssues.filter(i => i.severity === 'error').length;
    const warningCount = allIssues.filter(i => i.severity === 'warning').length;
    return {
      isFrontOrBackMatter: false,
      issues: allIssues,
      errorCount,
      warningCount,
      readinessScore: Math.max(25, Math.min(100, 100 - errorCount * 12 - warningCount * 4)),
      issueChapterMap
    };
  }, [scope, selectedChapter, chapters, protectFrontBackMatter, chapterMetaMap]);

  const handleQuickFixHygieneIssue = (issue: ManuscriptHygieneReport['issues'][number]) => {
    const targetChapterId = hygieneReport.issueChapterMap[issue.id];
    const ch = chapters.find(c => c.id === targetChapterId);
    if (!ch || !issue.paragraphIndex) return;

    const paragraphs = ch.content.split(/\n{2,}/);
    const idx = issue.paragraphIndex - 1;
    if (idx < 0 || idx >= paragraphs.length) return;

    if (issue.category === 'meta_note' || issue.category === 'import_artifact' || issue.category === 'placeholder') {
      if (issue.category === 'placeholder') {
        const stripped = paragraphs[idx]
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/\[(?:todo|tbd|insert|note(?:\s+to\s+self)?|placeholder|edit|check|fix|add\s+scene|verify)[^\]]*\]/gi, '')
          .replace(/<<[^>]{2,80}>>/g, '')
          .trim();
        if (stripped) {
          paragraphs[idx] = stripped;
        } else {
          paragraphs.splice(idx, 1);
        }
      } else {
        paragraphs.splice(idx, 1);
      }
      onUpdateChapterContent(ch.id, paragraphs.join('\n\n').trim());
    } else if (issue.category === 'cutoff_sentence') {
      const cur = paragraphs[idx].trim();
      if (!/[.!?…"”»'’)\]:—–-]$/.test(cur)) {
        paragraphs[idx] = cur + '.';
        onUpdateChapterContent(ch.id, paragraphs.join('\n\n').trim());
      }
    } else if (issue.category === 'double_word') {
      paragraphs[idx] = paragraphs[idx].replace(/\b([A-Za-zÆØÅæøå]{2,})\s+\1\b/i, '$1');
      onUpdateChapterContent(ch.id, paragraphs.join('\n\n').trim());
    }
  };

  const handleCleanAllPublishBlockers = () => {
    const targetChapters = scope === 'single' && selectedChapter ? [selectedChapter] : chapters;
    const updates: { id: string; content: string }[] = [];
    let totalCleaned = 0;

    targetChapters.forEach((ch) => {
      const res = scrubPublishArtifactsDeterministic(ch.title, ch.content);
      if (res.removedCount > 0 && res.cleaned !== ch.content) {
        updates.push({ id: ch.id, content: res.cleaned });
        totalCleaned += res.removedCount;
      }
    });

    if (updates.length === 0) {
      setCleanAllNotice('Zero instant QA blockers found — manuscript is clean.');
      return;
    }

    if (updates.length === 1) {
      onUpdateChapterContent(updates[0].id, updates[0].content);
    } else {
      onUpdateAllChaptersContent(updates);
    }
    setCleanAllNotice(`Cleaned ${totalCleaned} publishing blocker${totalCleaned > 1 ? 's' : ''} across ${updates.length} chapter${updates.length > 1 ? 's' : ''} (saved to Revision History).`);
  };

  const handleRunDeepPublishSweep = async () => {
    const targetChapters =
      scope === 'single' && selectedChapter
        ? [selectedChapter]
        : chapters.filter(c => c.content.trim().length > 0);
    if (targetChapters.length === 0) return;

    setIsSweepingArtifacts(true);
    setDeepArtifacts([]);
    setSweepCompletedCount(0);
    setCleanAllNotice('');

    const allFound: Array<{ chapterId: string; chapterNum: number; chapterTitle: string; finding: DeepArtifactFinding }> = [];

    try {
      for (let i = 0; i < targetChapters.length; i++) {
        const ch = targetChapters[i];
        const chIdx = chapters.findIndex(c => c.id === ch.id) + 1;
        setSweepProgress(`Sweeping ${i + 1}/${targetChapters.length}: "${ch.title}" for any AI/draft traces...`);

        try {
          const { findings } = await runDeepArtifactSweep(ch.title, ch.content, language, customApiKey, modelOverride);
          findings.forEach(f => {
            // Only keep findings that actually exist in the chapter text
            if (ch.content.includes(f.exactText) || ch.content.toLowerCase().includes(f.exactText.toLowerCase().slice(0, 40))) {
              allFound.push({ chapterId: ch.id, chapterNum: chIdx, chapterTitle: ch.title, finding: f });
            }
          });
          setDeepArtifacts([...allFound]);
          setSweepCompletedCount(i + 1);
        } catch (err: any) {
          console.error(`Sweep error on chapter ${chIdx}:`, err);
          if (err.message?.includes('429') || err.message?.includes('RESOURCE_EXHAUSTED')) {
            alert(`Rate limit reached at chapter ${i + 1}/${targetChapters.length}. Showing findings gathered so far.`);
            break;
          }
        }

        if (i < targetChapters.length - 1) {
          await new Promise(r => setTimeout(r, 600));
        }
      }
    } finally {
      setIsSweepingArtifacts(false);
      setSweepProgress('');
    }
  };

  const handleRemoveDeepArtifact = (item: { chapterId: string; finding: DeepArtifactFinding }) => {
    const ch = chapters.find(c => c.id === item.chapterId);
    if (!ch) return;
    const target = item.finding.exactText.trim();
    let updated = ch.content;
    if (updated.includes(target)) {
      updated = updated.replace(target, '').replace(/\n{3,}/g, '\n\n').trim();
    } else {
      // Fallback: remove paragraph containing the first 50 chars
      const needle = target.slice(0, 50).toLowerCase();
      updated = ch.content
        .split(/\n{2,}/)
        .filter(p => !p.toLowerCase().includes(needle))
        .join('\n\n')
        .trim();
    }
    onUpdateChapterContent(ch.id, updated);
    setDeepArtifacts(prev => prev.filter(x => !(x.chapterId === item.chapterId && x.finding.exactText === item.finding.exactText)));
  };

  const handleRemoveAllDeepArtifacts = () => {
    if (deepArtifacts.length === 0) return;
    const byChapter = new Map<string, string>();
    deepArtifacts.forEach(item => {
      const base = byChapter.get(item.chapterId) ?? chapters.find(c => c.id === item.chapterId)?.content ?? '';
      const target = item.finding.exactText.trim();
      let next = base;
      if (next.includes(target)) {
        next = next.replace(target, '').replace(/\n{3,}/g, '\n\n').trim();
      } else {
        const needle = target.slice(0, 50).toLowerCase();
        next = next
          .split(/\n{2,}/)
          .filter(p => !p.toLowerCase().includes(needle))
          .join('\n\n')
          .trim();
      }
      byChapter.set(item.chapterId, next);
    });
    const updates = Array.from(byChapter.entries()).map(([id, content]) => ({ id, content }));
    if (updates.length === 1) {
      onUpdateChapterContent(updates[0].id, updates[0].content);
    } else if (updates.length > 1) {
      onUpdateAllChaptersContent(updates);
    }
    setCleanAllNotice(`Removed all ${deepArtifacts.length} non-publishable artifact${deepArtifacts.length > 1 ? 's' : ''} across ${updates.length} chapter${updates.length > 1 ? 's' : ''}.`);
    setDeepArtifacts([]);
  };

  const sourceTextToAnalyze = useMemo(() => {
    if (scope === 'single') {
      return selectedChapter?.content || '';
    }
    return chapters
      .filter(c => (c.status === 'done' || c.content.trim().length > 0) && (!protectFrontBackMatter || !chapterMetaMap[c.id]?.isMeta))
      .map(c => `# ${c.title}\n\n${c.content}`)
      .join('\n\n');
  }, [scope, selectedChapter, chapters, protectFrontBackMatter, chapterMetaMap]);

  // Craft & Naturalness heuristics (reframed constructively)
  const originalReport: AiScoreReport = useMemo(() => {
    return analyzeAiScore(sourceTextToAnalyze);
  }, [sourceTextToAnalyze]);

  // Snapshot report from before the last run so Before -> After stays accurate even when auto-apply is enabled
  const baselineReport: AiScoreReport = useMemo(() => {
    return lastOriginalText ? analyzeAiScore(lastOriginalText) : originalReport;
  }, [lastOriginalText, originalReport]);

  const resultReport: AiScoreReport | null = useMemo(() => {
    if (!editedResult) return null;
    return analyzeAiScore(editedResult);
  }, [editedResult]);

  const resultHygiene: ManuscriptHygieneReport | null = useMemo(() => {
    if (!editedResult) return null;
    return runManuscriptHygieneScan(selectedChapter?.title || 'Chapter', editedResult);
  }, [editedResult, selectedChapter]);

  const originalNaturalness = Math.max(0, Math.min(100, 100 - originalReport.aiProbability));
  const baselineNaturalness = Math.max(0, Math.min(100, 100 - baselineReport.aiProbability));
  const resultNaturalness = resultReport ? Math.max(0, Math.min(100, 100 - resultReport.aiProbability)) : null;

  const stiffParagraphs = useMemo(() => {
    return originalReport.paragraphRisks
      .filter(p => p.aiProbability >= 45)
      .sort((a, b) => b.aiProbability - a.aiProbability);
  }, [originalReport]);

  const activeEditorialBrief = useMemo(() => {
    if (!editorialAudit) return [];
    return editorialAudit.actionableFixes.filter((_, idx) => selectedFixes[idx] !== false);
  }, [editorialAudit, selectedFixes]);

  const handleRunEditorialAudit = async () => {
    if (!sourceTextToAnalyze.trim()) return;
    setIsRunningAudit(true);
    setEditorialAudit(null);
    try {
      const res = await runEditorialCraftAudit(sourceTextToAnalyze, language, genre, customApiKey, modelOverride);
      setEditorialAudit(res);
      const initialChecked: Record<number, boolean> = {};
      res.actionableFixes.forEach((_, idx) => {
        initialChecked[idx] = true;
      });
      setSelectedFixes(initialChecked);
    } catch (e: any) {
      alert('Editorial Craft Audit failed: ' + (e.message || 'API Error'));
    } finally {
      setIsRunningAudit(false);
    }
  };

  const handleRunEditorialPolish = async () => {
    if (!sourceTextToAnalyze.trim()) return;

    if (scope === 'single' && selectedChapter && hygieneReport.isFrontOrBackMatter) {
      const proceed = confirm(
        `"${selectedChapter.title}" looks like Front/Back Matter (${hygieneReport.frontBackMatterReason}).\n\n` +
        `Rewriting copyright or metadata pages can alter your ISBN or legal text. Continue anyway?`
      );
      if (!proceed) return;
    }

    setIsEditing(true);
    setLastOriginalText(sourceTextToAnalyze);
    setEditedResult(null);
    setJustAppliedNotice(false);
    setLastPassLog([]);
    setLastModelUsed('');

    const modeLabels: Record<EditorialStrategyMode, string> = {
      editorial_cleanup: 'Editorial Cleanup & Line Polish',
      dialogue: 'Dialogue Punch-Up',
      natural: 'Natural Voice & Flow',
      authorial: 'Literary Polish',
      bypass: 'Editorial Cleanup'
    };
    const modeLabel = modeLabels[mode] || 'Editorial Polish';

    // Combine checked audit directives + any hygiene errors into the editorial brief
    const combinedBrief = [...activeEditorialBrief];
    hygieneReport.issues
      .filter(i => i.severity === 'error')
      .slice(0, 4)
      .forEach(i => {
        if (i.category === 'meta_note') {
          combinedBrief.push(`Remove stray draft/meta-commentary paragraph #${i.paragraphIndex}: "${i.snippet.slice(0, 80)}..."`);
        } else if (i.category === 'cutoff_sentence') {
          combinedBrief.push(`Fix truncated sentence at paragraph #${i.paragraphIndex} so it ends cleanly with proper punctuation.`);
        }
      });

    try {
      if (scope === 'single' && selectedChapter) {
        if (verifiedSecondPass) {
          const res = await humanizeManuscriptIdiotProof(selectedChapter.content, {
            mode,
            apiKey: customApiKey,
            language,
            intensity,
            genre,
            modelOverride,
            targetMaxAi: 22,
            maxPasses: 2,
            editorialBrief: combinedBrief,
            onProgress: (msg) => setEditProgress(msg)
          });
          setEditedResult(res.content);
          setLastPassLog(res.passLog);
          setLastModelUsed(res.modelUsed);

          if (autoApply) {
            onUpdateChapterContent(selectedChapter.id, res.content);
            setJustAppliedNotice(true);
          }
        } else {
          setEditProgress(`Running ${modeLabel} (${intensity} edit)...`);
          const res = await humanizeManuscript(
            selectedChapter.content,
            mode,
            customApiKey,
            language,
            intensity,
            genre,
            modelOverride,
            originalReport,
            combinedBrief
          );
          setEditedResult(res);
          const afterScore = 100 - analyzeAiScore(res).aiProbability;
          setLastPassLog([`${modeLabel} complete: ${originalNaturalness}/100 → ${afterScore}/100 Naturalness`]);
          if (autoApply) {
            onUpdateChapterContent(selectedChapter.id, res);
            setJustAppliedNotice(true);
          }
        }
      } else {
        const allPopulated = chapters.filter(c => c.status === 'done' || c.content.trim().length > 0);
        const results: { id: string; content: string }[] = [];
        const logs: string[] = [];
        let combined = '';

        for (let i = 0; i < allPopulated.length; i++) {
          const ch = allPopulated[i];

          // Protect Front/Back Matter automatically!
          if (protectFrontBackMatter && chapterMetaMap[ch.id]?.isMeta) {
            logs.push(`Ch ${i + 1} (${ch.title.slice(0, 22)}): Skipped (Front/Back Matter protected)`);
            setLastPassLog([...logs]);
            continue;
          }

          const chHygiene = runManuscriptHygieneScan(ch.title, ch.content);
          const chBrief = [...activeEditorialBrief];
          chHygiene.issues
            .filter(iss => iss.severity === 'error')
            .slice(0, 3)
            .forEach(iss => {
              if (iss.category === 'meta_note') {
                chBrief.push(`Remove stray draft/meta-commentary note in paragraph #${iss.paragraphIndex}.`);
              } else if (iss.category === 'cutoff_sentence') {
                chBrief.push(`Complete or cleanly punctuate the cut-off sentence at paragraph #${iss.paragraphIndex}.`);
              }
            });

          setEditProgress(`Editing ${i + 1}/${allPopulated.length}: "${ch.title}" (${modeLabel})...`);

          try {
            let finalChContent = ch.content;
            if (verifiedSecondPass) {
              const res = await humanizeManuscriptIdiotProof(ch.content, {
                mode,
                apiKey: customApiKey,
                language,
                intensity,
                genre,
                modelOverride,
                targetMaxAi: 22,
                maxPasses: 2,
                editorialBrief: chBrief,
                onProgress: (msg) => setEditProgress(`Ch ${i + 1}/${allPopulated.length}: ${msg}`)
              });
              finalChContent = res.content;
              setLastModelUsed(res.modelUsed);
              logs.push(
                `Ch ${i + 1}: ${100 - res.initialReport.aiProbability} → ${100 - res.finalReport.aiProbability}/100 Naturalness (${res.passesRun} pass${res.passesRun > 1 ? 'es' : ''})`
              );
            } else {
              finalChContent = await humanizeManuscript(ch.content, mode, customApiKey, language, intensity, genre, modelOverride, undefined, chBrief);
              logs.push(`Ch ${i + 1}: ${100 - analyzeAiScore(finalChContent).aiProbability}/100 Naturalness`);
            }

            results.push({ id: ch.id, content: finalChContent });
            combined += `# ${ch.title}\n\n${finalChContent}\n\n`;
            setEditedResult(combined);
            setLastPassLog([...logs]);
          } catch (err: any) {
            console.error(`Error on chapter ${i + 1}:`, err);
            if (err.message?.includes('429') || err.message?.includes('RESOURCE_EXHAUSTED')) {
              alert(
                `Rate limit reached on Chapter ${i + 1} of ${allPopulated.length}.\n\n` +
                `Completed chapters have been saved in the output panel below.\n\n` +
                `Tip: Select an OpenRouter model above or wait 1 minute and continue.`
              );
              break;
            } else {
              throw err;
            }
          }

          if (i < allPopulated.length - 1) {
            await new Promise(r => setTimeout(r, 1200));
          }
        }

        if (autoApply && results.length > 0) {
          onUpdateAllChaptersContent(results);
          setJustAppliedNotice(true);
        }
      }
    } catch (e: any) {
      console.error('Editorial Polish error:', e);
      alert('Editorial polish failed: ' + (e.message || 'API Error'));
    } finally {
      setIsEditing(false);
      setEditProgress('');
    }
  };

  const handleApplyResultToManuscript = () => {
    if (!editedResult) return;

    if (scope === 'single' && selectedChapter) {
      onUpdateChapterContent(selectedChapter.id, editedResult);
      setJustAppliedNotice(true);
      alert(`Applied polished text to "${selectedChapter.title}"!`);
    } else {
      const editableChapters = chapters.filter(
        c => (c.status === 'done' || c.content.trim().length > 0) && (!protectFrontBackMatter || !chapterMetaMap[c.id]?.isMeta)
      );
      const updated: { id: string; content: string }[] = [];
      const sections = editedResult.split(/(?=\n#\s+)/);

      editableChapters.forEach((ch, idx) => {
        if (idx < sections.length) {
          const sec = sections[idx].replace(/^#\s+.*?\n/, '').trim();
          updated.push({ id: ch.id, content: sec || sections[idx] });
        }
      });

      if (updated.length > 0) {
        onUpdateAllChaptersContent(updated);
        setJustAppliedNotice(true);
        alert(`Applied polished prose across ${updated.length} story chapters (Front/Back Matter untouched)!`);
      }
    }
  };

  const origWordCount = useMemo(() => (lastOriginalText || sourceTextToAnalyze).split(/\s+/).filter(Boolean).length, [lastOriginalText, sourceTextToAnalyze]);
  const newWordCount = useMemo(() => (editedResult || '').split(/\s+/).filter(Boolean).length, [editedResult]);

  const craftMetrics = [
    { label: 'Sentence Rhythm & Flow', score: 100 - originalReport.breakdown.rhythmRisk, tip: 'Measures natural mix of short beats and flowing sentences' },
    { label: 'Paragraph Balance', score: 100 - originalReport.breakdown.paragraphUniformityRisk, tip: 'Flags overly choppy 1–2 sentence narration streaks' },
    { label: 'Opener Variety', score: 100 - originalReport.breakdown.openerRepetitionRisk, tip: 'Flags repetitive He/She/The/Han/Hun sentence openings' },
    { label: 'Contrast & Cadence Freshness', score: 100 - originalReport.breakdown.syntacticSymmetryRisk, tip: 'Flags overused "Not X, but Y" contrasts & neat triads' },
    { label: 'Cliché-Free Prose', score: 100 - originalReport.breakdown.buzzwordRisk, tip: 'Spots thriller clichés, filler phrases, and translationese' },
    { label: 'Vocabulary Richness (MATTR)', score: originalReport.perplexityScore, tip: 'Sliding-window lexical diversity (fair for any book length)' }
  ];

  const protectedMetaCount = useMemo(
    () => chapters.filter(c => chapterMetaMap[c.id]?.isMeta).length,
    [chapters, chapterMetaMap]
  );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-950 via-zinc-900 to-emerald-950 text-white p-6 sm:p-8 rounded-3xl shadow-xl relative overflow-hidden border border-emerald-800/40">
        <div className="absolute top-0 right-0 -mt-8 -mr-8 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-xs font-bold tracking-wide uppercase">
              <BookOpenCheck className="w-3.5 h-3.5" /> Publication-Grade Editorial Cleanup &amp; Line Polish
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Editorial Polish &amp; Manuscript Cleanup Studio
            </h2>
            <p className="text-zinc-300 text-xs sm:text-sm leading-relaxed">
              Focuses on real book-craft improvements: catches stray draft notes &amp; cut-off sentences, protects your copyright/front matter, sharpens dialogue, cuts narrator over-explaining, and gives you actionable senior-editor notes wired directly into surgical passes.
            </p>
          </div>

          <div className="flex flex-col items-center sm:items-end justify-center bg-white/10 backdrop-blur-md p-4 rounded-2xl border border-white/15 shrink-0 text-center sm:text-right w-full sm:w-auto gap-1">
            <div className="text-[10px] text-zinc-300 uppercase tracking-wider font-bold">
              {editorialAudit ? 'Editorial Readiness' : 'Prose Naturalness'}
            </div>
            <div className={`text-3xl font-black ${
              (editorialAudit ? editorialAudit.readinessScore : originalNaturalness) >= 75 ? 'text-emerald-400' :
              (editorialAudit ? editorialAudit.readinessScore : originalNaturalness) >= 55 ? 'text-amber-400' : 'text-red-400'
            }`}>
              {editorialAudit ? editorialAudit.readinessScore : originalNaturalness}/100
            </div>
            <div className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
              hygieneReport.errorCount > 0
                ? 'bg-red-500/25 text-red-200 border border-red-400/30'
                : hygieneReport.warningCount > 0
                ? 'bg-amber-500/25 text-amber-200 border border-amber-400/30'
                : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/30'
            }`}>
              {hygieneReport.errorCount > 0
                ? `${hygieneReport.errorCount} QA Blocker${hygieneReport.errorCount > 1 ? 's' : ''} Found`
                : hygieneReport.warningCount > 0
                ? `${hygieneReport.warningCount} Craft Suggestion${hygieneReport.warningCount > 1 ? 's' : ''}`
                : 'Manuscript Hygiene Clean'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Column 1 & 2: Controls, Hygiene QA, Editorial Audit & Craft Metrics */}
        <div className="lg:col-span-2 space-y-6">

          {/* Target Selection & Editorial Controls */}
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
                    <span>All Story Chapters</span>
                  </button>
                </div>
              </div>

              {/* Chapter Select */}
              {scope === 'single' && (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider block">
                    Select Chapter to Edit
                  </label>
                  <select
                    value={selectedChapterId}
                    onChange={(e) => {
                      setSelectedChapterId(e.target.value);
                      setEditorialAudit(null);
                    }}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {chapters.map((ch, idx) => {
                      const isMeta = chapterMetaMap[ch.id]?.isMeta;
                      return (
                        <option key={ch.id} value={ch.id}>
                          {isMeta ? '[Protected Meta] ' : ''}{idx + 1}. {ch.title} ({ch.content.split(/\s+/).filter(Boolean).length} words)
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>

            {/* Front / Back Matter Protection Banner */}
            {scope === 'single' && hygieneReport.isFrontOrBackMatter && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block">Front/Back Matter Detected ({hygieneReport.frontBackMatterReason})</strong>
                  <span className="text-amber-800">
                    Select an actual story chapter above so you don't accidentally rewrite your copyright notice, ISBN, or author bio.
                  </span>
                </div>
              </div>
            )}

            {/* Editorial AI Model Selector */}
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200/80 rounded-xl space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-indigo-600" />
                  <span>Editorial AI Model</span>
                </label>
                <span className="text-[10px] font-semibold text-indigo-700">
                  Tip: Frontier models (Claude Sonnet/Opus, Grok, Gemini Pro) give the strongest literary edits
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

            {/* Editorial Strategy Selection (4 focused modes, clean non-overlapping badges) */}
            <div className="space-y-3 pt-2 border-t border-zinc-100">
              <label className="text-xs font-bold text-zinc-700 uppercase tracking-wider flex items-center justify-between">
                <span>2. Editorial Focus &amp; Improvement Pass</span>
                <span className="text-[11px] font-semibold text-zinc-500 normal-case">
                  Focus:{' '}
                  <strong className="text-zinc-900">
                    {mode === 'dialogue'
                      ? 'Dialogue Punch-Up'
                      : mode === 'natural'
                      ? 'Natural Flow'
                      : mode === 'authorial'
                      ? 'Literary Polish'
                      : 'Editorial Cleanup'}
                  </strong>
                </span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMode('editorial_cleanup')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    mode === 'editorial_cleanup' || mode === 'bypass'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950 ring-2 ring-emerald-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 font-bold text-xs text-emerald-950">
                      <BookOpenCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Editorial Cleanup</span>
                    </div>
                    <span className="px-2 py-0.5 bg-emerald-600 text-white text-[9px] font-extrabold uppercase rounded-full shrink-0">
                      Recommended
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Trims narrator over-explaining (Show vs. Tell), kills clichés &amp; "X, not Y" crutches, cleans stray notes, and sharpens chapter endings.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('dialogue')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    mode === 'dialogue'
                      ? 'bg-amber-50 border-amber-400 text-amber-950 ring-2 ring-amber-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 font-bold text-xs text-amber-950">
                      <MessageSquareQuote className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Dialogue Punch-Up</span>
                    </div>
                    {mode === 'dialogue' && (
                      <span className="px-2 py-0.5 bg-amber-600 text-white text-[9px] font-extrabold uppercase rounded-full shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Makes spoken lines sharp, naturalistic, and character-distinct—cutting stiff/essayistic speech while keeping narration steady.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('natural')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    mode === 'natural'
                      ? 'bg-indigo-50 border-indigo-400 text-indigo-950 ring-2 ring-indigo-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 font-bold text-xs text-indigo-950">
                      <Wand2 className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Natural Flow</span>
                    </div>
                    {mode === 'natural' && (
                      <span className="px-2 py-0.5 bg-indigo-600 text-white text-[9px] font-extrabold uppercase rounded-full shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Smooths stiff transitions, breaks repetitive sentence openers, and restores a relaxed, lived-in human voice.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('authorial')}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    mode === 'authorial'
                      ? 'bg-purple-50 border-purple-400 text-purple-950 ring-2 ring-purple-500/20 shadow-xs'
                      : 'bg-white border-zinc-200 hover:bg-zinc-50 text-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 font-bold text-xs text-purple-950">
                      <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
                      <span>Literary Polish</span>
                    </div>
                    {mode === 'authorial' && (
                      <span className="px-2 py-0.5 bg-purple-600 text-white text-[9px] font-extrabold uppercase rounded-full shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    Publication-house line edit that upgrades flat metaphors into vivid, concrete sensory prose.
                  </p>
                </button>
              </div>

              {/* Intensity + Genre */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-zinc-100">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider block">
                    3. Editing Intensity
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 bg-zinc-100 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setIntensity('light')}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center cursor-pointer ${
                        intensity === 'light' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Light Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => setIntensity('moderate')}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all text-center cursor-pointer ${
                        intensity === 'moderate' ? 'bg-white text-emerald-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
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
                      Deep Line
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

            {/* Safety & Workflow Checkboxes */}
            <div className="space-y-2 pt-2 border-t border-zinc-100 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer font-semibold text-emerald-950 select-none bg-emerald-50/70 p-3 rounded-xl border border-emerald-200/80">
                <input
                  type="checkbox"
                  checked={protectFrontBackMatter}
                  onChange={(e) => setProtectFrontBackMatter(e.target.checked)}
                  className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-emerald-400 focus:ring-emerald-500 cursor-pointer"
                />
                <div>
                  <span className="flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-600" />
                    Protect Front/Back Matter &amp; Copyright Pages ({protectedMetaCount} detected)
                  </span>
                  <span className="block text-[11px] font-normal text-emerald-800 mt-0.5">
                    Automatically skips title pages, copyright/ISBN notices, and author bios during full-book editorial runs so legal metadata is never altered.
                  </span>
                </div>
              </label>

              <label className="flex items-center gap-2 cursor-pointer font-medium text-zinc-700 select-none px-1">
                <input
                  type="checkbox"
                  checked={verifiedSecondPass}
                  onChange={(e) => setVerifiedSecondPass(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 rounded border-zinc-300 focus:ring-emerald-500 cursor-pointer"
                />
                <span>Run optional verification pass if stiff paragraphs remain (preserves 100% of plot &amp; facts)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer font-medium text-zinc-700 select-none px-1">
                <input
                  type="checkbox"
                  checked={autoApply}
                  onChange={(e) => setAutoApply(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 rounded border-zinc-300 focus:ring-emerald-500 cursor-pointer"
                />
                <span>Automatically apply edits to manuscript when finished (leave unchecked to review Side-by-Side Diff first)</span>
              </label>
            </div>

            {/* Action Buttons: Editorial Audit + Run Polish */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={handleRunEditorialAudit}
                disabled={isRunningAudit || !sourceTextToAnalyze.trim()}
                className="py-3.5 px-4 rounded-xl font-bold text-xs bg-slate-900 hover:bg-slate-800 text-white shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                title="Runs a Senior Publishing House Editorial Audit with actionable craft fixes"
              >
                {isRunningAudit ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Reviewing Craft...</span>
                  </>
                ) : (
                  <>
                    <ScanSearch className="w-4 h-4 text-amber-400" />
                    <span>1. Editorial Craft Audit</span>
                  </>
                )}
              </button>

              <button
                onClick={handleRunEditorialPolish}
                disabled={isEditing || !sourceTextToAnalyze.trim()}
                className={`sm:col-span-2 py-3.5 px-4 rounded-xl font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer ${
                  mode === 'dialogue'
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : mode === 'natural'
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    : mode === 'authorial'
                    ? 'bg-purple-600 hover:bg-purple-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isEditing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="truncate">{editProgress || 'Running Editorial Polish...'}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      2. Run Editorial Polish ({scope === 'single' ? 'Selected Chapter' : 'All Story Chapters'})
                      {activeEditorialBrief.length > 0 ? ` • ${activeEditorialBrief.length} Brief Fixes` : ''}
                    </span>
                  </>
                )}
              </button>
            </div>

            {justAppliedNotice && (
              <div className="p-3 rounded-xl text-xs font-bold border bg-emerald-50 border-emerald-300 text-emerald-900 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Polished prose applied to workspace (saved to Revision History)!</span>
                </div>
                {resultNaturalness !== null && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-mono font-bold bg-emerald-100 text-emerald-800">
                    {resultNaturalness}/100 Naturalness
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Pre-Flight Publish-Ready Hygiene & Artifact Scrubber */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                  Publish-Ready Pre-Flight Scrubber (Zero AI / Draft Traces)
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Checks every page for AI notes, assistant chatter, placeholders, leftover page numbers, cut-off sentences, and formatting junk.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hygieneReport.errorCount > 0 && (
                  <button
                    type="button"
                    onClick={handleCleanAllPublishBlockers}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer transition-colors"
                  >
                    Clean All {hygieneReport.errorCount} Blockers (Instant)
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRunDeepPublishSweep}
                  disabled={isSweepingArtifacts || chapters.length === 0}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shadow-xs cursor-pointer transition-colors flex items-center gap-1.5 disabled:opacity-50"
                  title="AI proofreader sweeps every chapter ONLY to detect & delete hidden AI notes, outline text, or non-publishable traces (never rewrites story prose)"
                >
                  {isSweepingArtifacts ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Sweeping...</span>
                    </>
                  ) : (
                    <>
                      <ScanSearch className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Deep Page-by-Page Sweep</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {isSweepingArtifacts && sweepProgress && (
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-semibold text-indigo-900 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
                <span>{sweepProgress}</span>
              </div>
            )}

            {cleanAllNotice && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{cleanAllNotice}</span>
              </div>
            )}

            {/* Deep Sweep Results */}
            {!isSweepingArtifacts && sweepCompletedCount > 0 && (
              deepArtifacts.length === 0 ? (
                <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-xs font-bold text-emerald-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Deep Sweep Verified: 0 AI notes, draft comments, or non-publishable traces found across {sweepCompletedCount} chapter{sweepCompletedCount > 1 ? 's' : ''}!
                  </span>
                </div>
              ) : (
                <div className="p-4 bg-red-50 border border-red-200 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-red-950">
                      Deep Sweep Found {deepArtifacts.length} Hidden Non-Publishable Trace{deepArtifacts.length > 1 ? 's' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={handleRemoveAllDeepArtifacts}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                    >
                      Delete All {deepArtifacts.length} Traces
                    </button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {deepArtifacts.map((item, idx) => (
                      <div key={idx} className="p-2.5 bg-white rounded-lg border border-red-200 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 font-bold">
                          <span className="text-red-900">Ch {item.chapterNum}: {item.chapterTitle} — {item.finding.reason}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveDeepArtifact(item)}
                            className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                        <p className="text-[11px] font-mono text-zinc-700 bg-zinc-50 p-2 rounded border border-zinc-200">
                          "{item.finding.exactText.slice(0, 220)}{item.finding.exactText.length > 220 ? '…' : ''}"
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )
            )}

            {hygieneReport.issues.length === 0 ? (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Instant Scan Clear: no stray AI notes, placeholders, leftover page numbers, cut-off sentences, or double words detected.</span>
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {hygieneReport.issues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      issue.severity === 'error'
                        ? 'bg-red-50/80 border-red-200'
                        : 'bg-amber-50/80 border-amber-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-bold">
                      <span className={issue.severity === 'error' ? 'text-red-950' : 'text-amber-950'}>
                        {issue.title}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(issue.category === 'meta_note' || issue.category === 'import_artifact' || issue.category === 'placeholder' || issue.category === 'cutoff_sentence' || issue.category === 'double_word') && (
                          <button
                            type="button"
                            onClick={() => handleQuickFixHygieneIssue(issue)}
                            className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer transition-colors"
                          >
                            {issue.category === 'meta_note' || issue.category === 'import_artifact'
                              ? 'Delete'
                              : issue.category === 'placeholder'
                              ? 'Strip Tag'
                              : issue.category === 'cutoff_sentence'
                              ? 'Add Period'
                              : 'Fix Typo'}
                          </button>
                        )}
                        <span className={`px-2 py-0.5 rounded-full text-[10px] uppercase font-extrabold ${
                          issue.severity === 'error' ? 'bg-red-200 text-red-900' : 'bg-amber-200 text-amber-900'
                        }`}>
                          {issue.severity === 'error' ? 'Fix Before Publish' : 'Craft Note'}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-zinc-700">{issue.detail}</p>
                    <p className="text-[11px] font-mono text-zinc-600 bg-white/80 p-2 rounded border border-zinc-200/80">
                      {issue.snippet}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Senior Editorial Craft Audit Result Card (with Interactive Brief Checkboxes!) */}
          {editorialAudit && (
            <div className="bg-slate-950 text-white rounded-2xl border border-slate-800 p-6 shadow-md space-y-5">
              <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Senior Editorial Craft Audit ({editorialAudit.modelUsed})
                  </div>
                  <h3 className="text-base font-extrabold text-white mt-0.5">{editorialAudit.verdict}</h3>
                </div>
                <div className={`text-2xl font-black px-4 py-1.5 rounded-xl shrink-0 ${
                  editorialAudit.readinessScore >= 80 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
                  editorialAudit.readinessScore >= 60 ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                  'bg-red-500/20 text-red-300 border border-red-500/30'
                }`}>
                  {editorialAudit.readinessScore}/100
                </div>
              </div>

              {/* 5 Editorial Craft Dimensions */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: 'Show vs. Tell', val: editorialAudit.dimensions.showVsTell },
                  { label: 'Dialogue', val: editorialAudit.dimensions.dialogueNaturalness },
                  { label: 'Freshness', val: editorialAudit.dimensions.proseFreshness },
                  { label: 'Pacing & Hooks', val: editorialAudit.dimensions.pacingAndHooks },
                  { label: 'Hygiene', val: editorialAudit.dimensions.hygieneAndClarity }
                ].map((d, idx) => (
                  <div key={idx} className="bg-slate-900 border border-slate-800 rounded-xl p-2.5 text-center">
                    <div className="text-[10px] text-slate-400 font-semibold">{d.label}</div>
                    <div className={`text-lg font-black mt-0.5 ${
                      d.val >= 80 ? 'text-emerald-400' : d.val >= 60 ? 'text-amber-400' : 'text-red-400'
                    }`}>
                      {d.val}
                    </div>
                  </div>
                ))}
              </div>

              {editorialAudit.strengths.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">What's Working Well</div>
                  <ul className="space-y-1">
                    {editorialAudit.strengths.map((s, i) => (
                      <li key={i} className="text-xs text-slate-200 flex items-start gap-2">
                        <span className="text-emerald-400 font-bold">✓</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {editorialAudit.actionableFixes.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-bold text-amber-400 uppercase tracking-wider">
                      Editorial Brief (Checked items are auto-applied in Step 2)
                    </div>
                    <span className="text-[10px] text-slate-400">
                      {activeEditorialBrief.length}/{editorialAudit.actionableFixes.length} selected
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {editorialAudit.actionableFixes.map((fix, i) => (
                      <label
                        key={i}
                        className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-emerald-500/40 cursor-pointer text-xs text-slate-200"
                      >
                        <input
                          type="checkbox"
                          checked={selectedFixes[i] !== false}
                          onChange={(e) => setSelectedFixes(prev => ({ ...prev, [i]: e.target.checked }))}
                          className="w-3.5 h-3.5 mt-0.5 text-emerald-500 rounded border-slate-600 focus:ring-emerald-500 cursor-pointer"
                        />
                        <span>{fix}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {editorialAudit.flaggedPassages.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-bold text-sky-400 uppercase tracking-wider">Passages Worth Tightening</div>
                  <ul className="space-y-1.5">
                    {editorialAudit.flaggedPassages.map((note, i) => (
                      <li key={i} className="text-xs text-slate-300 bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                        {note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Prose Craft Signals Dashboard */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                Live Prose Craft Signals
              </h3>
              <span className="text-[11px] font-semibold text-zinc-500">
                Sentence Variety: <strong className="text-zinc-900">{originalReport.burstinessScore}/100</strong> • Vocabulary: <strong className="text-zinc-900">{originalReport.perplexityScore}/100</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {craftMetrics.map((m, idx) => (
                <div key={idx} className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80 space-y-1.5" title={m.tip}>
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-zinc-800">{m.label}</span>
                    <span className={
                      m.score >= 70 ? 'text-emerald-600' :
                      m.score >= 45 ? 'text-amber-600' : 'text-red-600'
                    }>
                      {m.score}/100
                    </span>
                  </div>
                  <div className="w-full h-2 bg-zinc-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        m.score >= 70 ? 'bg-emerald-500' :
                        m.score >= 45 ? 'bg-amber-500' : 'bg-red-500'
                      }`}
                      style={{ width: `${Math.max(4, m.score)}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-zinc-500 leading-tight">{m.tip}</p>
                </div>
              ))}
            </div>

            {originalReport.flaggedBuzzwords.length > 0 && (
              <div className="pt-3 border-t border-zinc-100 space-y-2">
                <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wider block">
                  Overused Clichés &amp; Crutch Phrases ({originalReport.flaggedBuzzwords.reduce((a, b) => a + b.count, 0)} hits)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {originalReport.flaggedBuzzwords.slice(0, 20).map((item, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-xs font-semibold"
                    >
                      <span>"{item.word}"</span>
                      <span className="w-4 h-4 bg-amber-200 text-amber-950 rounded-full flex items-center justify-center text-[10px] font-bold">
                        {item.count}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Stiff / Repetitive Paragraphs Accordion */}
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-4">
            <button
              type="button"
              onClick={() => setShowParagraphNotes(!showParagraphNotes)}
              className="w-full flex items-center justify-between text-left cursor-pointer"
            >
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>
                  Paragraphs Worth Polishing ({stiffParagraphs.length} of {originalReport.paragraphRisks.length} scanned)
                </span>
              </h3>
              {showParagraphNotes ? <ChevronUp className="w-4 h-4 text-zinc-500" /> : <ChevronDown className="w-4 h-4 text-zinc-500" />}
            </button>

            {showParagraphNotes && (
              stiffParagraphs.length === 0 ? (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Every scanned paragraph has clean, natural rhythm.</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {stiffParagraphs.slice(0, 20).map((p) => (
                    <div
                      key={p.index}
                      className="p-3 rounded-xl border border-amber-200 bg-amber-50/60 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-zinc-800">Paragraph #{p.index} ({p.wordCount} words)</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-200 text-amber-950">
                          {100 - p.aiProbability}/100 Flow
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

        {/* Column 3: Polished Output & Side-by-Side Review Panel */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm space-y-5 sticky top-6">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                Polished Manuscript Preview
              </h3>
              {resultNaturalness !== null && (
                <span className={`px-2.5 py-1 rounded-full text-xs font-extrabold border ${
                  resultNaturalness >= 75
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : 'bg-amber-100 text-amber-800 border-amber-200'
                }`}>
                  {resultNaturalness}/100
                </span>
              )}
            </div>

            {!editedResult ? (
              <div className="p-8 bg-zinc-50 rounded-2xl border border-dashed border-zinc-200 text-center space-y-3">
                <BookOpenCheck className="w-8 h-8 text-emerald-500 mx-auto" />
                <p className="text-xs text-zinc-600 font-medium leading-relaxed">
                  Run <strong>"1. Editorial Craft Audit"</strong> to get tailored senior-editor notes, check the fixes you want, then click <strong>"2. Run Editorial Polish"</strong> to review the revised chapter side-by-side before applying.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {resultReport && resultNaturalness !== null && (
                  <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-950">
                      <span>Prose Naturalness:</span>
                      <div>
                        <span className="text-zinc-500 mr-1">{baselineNaturalness}/100</span>
                        <ArrowRight className="w-3.5 h-3.5 text-emerald-600 inline" />
                        <span className="text-emerald-700 text-sm ml-1 font-extrabold">{resultNaturalness}/100</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Word Count:</span>
                      <span className="font-bold">
                        {origWordCount.toLocaleString()} → {newWordCount.toLocaleString()} ({newWordCount - origWordCount >= 0 ? '+' : ''}{newWordCount - origWordCount})
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-emerald-800">
                      <span>Clichés Remaining:</span>
                      <span className="font-bold">
                        {baselineReport.flaggedBuzzwords.reduce((a, b) => a + b.count, 0)} → {resultReport.flaggedBuzzwords.reduce((a, b) => a + b.count, 0)}
                      </span>
                    </div>
                    {resultHygiene && (
                      <div className="flex items-center justify-between text-[11px] text-emerald-800">
                        <span>QA Blockers:</span>
                        <span className="font-bold">
                          {hygieneReport.errorCount} → {resultHygiene.errorCount}
                        </span>
                      </div>
                    )}
                    {lastModelUsed && (
                      <div className="text-[10px] text-emerald-700 pt-1 border-t border-emerald-200/70 font-mono truncate">
                        Model: {lastModelUsed}
                      </div>
                    )}
                  </div>
                )}

                {lastPassLog.length > 0 && (
                  <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-1">
                    <div className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Editorial Log</div>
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
                    Polished Output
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
                      <span>Revised Chapter Text</span>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(editedResult);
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
                      value={editedResult}
                      onChange={(e) => setEditedResult(e.target.value)}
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
                      <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider block">Polished Draft</span>
                      <div className="h-44 overflow-y-auto bg-emerald-50/50 p-3 rounded-xl border border-emerald-200/60 font-mono text-[11px] text-zinc-800 whitespace-pre-wrap">
                        {editedResult}
                      </div>
                    </div>
                  </div>
                )}

                <button
                  onClick={handleApplyResultToManuscript}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Apply Polished Text to Workspace</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
