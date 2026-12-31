import { GoogleGenAI, Modality, Type, FunctionDeclaration } from "@google/genai";
import { getOpenRouterKey, getSelectedModel, chatCompletion, type ChatMessage } from "./openRouterService";

export interface Attachment {
  name?: string;
  mimeType: string;
  data: string;
}

const DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_LITE_MODEL = "gemini-3.1-flash-lite";

export function getPrimaryTextModel(): string {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem('user_preferred_gemini_model');
    if (saved && saved.trim()) return saved.trim();
  }
  return DEFAULT_TEXT_MODEL;
}

export function getFallbackTextModel(): string {
  const primary = getPrimaryTextModel();
  if (primary === "gemini-3.5-flash-lite") return "gemini-3-flash-preview";
  return "gemini-3.5-flash-lite";
}

export function getTextModelFailoverList(): string[] {
  return Array.from(new Set([
    getPrimaryTextModel(),
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite"
  ]));
}

export async function generateTextWithOpenAIFallback(
  prompt: string,
  systemInstruction?: string
): Promise<string | null> {
  const oaKey = getStoredOpenAIApiKey();
  if (!oaKey) return null;

  const messages: Array<{ role: string; content: string }> = [];
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }
  messages.push({ role: 'user', content: prompt });

  for (const model of ['gpt-4o', 'gpt-4o-mini']) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${oaKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.75
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (text) {
        console.info(`OpenAI (${model}) seamlessly handled failover during Gemini high demand!`);
        return text;
      }
    } catch (err) {
      console.warn(`OpenAI text failover (${model}) error:`, err);
    }
  }
  return null;
}

export function isNorwegianLanguage(language?: string): boolean {
  if (!language) return false;
  const lower = language.toLowerCase();
  return lower.includes('norwegian') || lower.includes('norsk') || lower.includes('bokmål') || lower.includes('bokmal') || lower.includes('nynorsk') || lower === 'nb' || lower === 'nn' || lower === 'no';
}

export function getNorwegianStyleDirective(language?: string): string {
  if (!isNorwegianLanguage(language)) return '';
  const isNynorsk = (language || '').toLowerCase().includes('nynorsk') || (language || '').toLowerCase() === 'nn';
  const variant = isNynorsk ? 'Norsk (Nynorsk)' : 'Norsk (Bokmål)';
  return `
NORWEGIAN LITERARY & TYPOGRAPHIC DIRECTIVE (${variant}):
- LANGUAGE PURITY: Write strictly and exclusively in natural, idiomatic ${variant}. Never mix Bokmål and Nynorsk, and never slip into Danish, Swedish, or translated-English syntax (anglicisms).
- TYPOGRAPHY: Use standard Norwegian quotation marks («…») for dialogue and quotes. Use proper Norwegian comma rules and compound words (særskriving er forbudt — skriv sammensatte ord i ett ord).
- ZERO NORWEGIAN AI CLICHÉS: Strictly avoid mechanical AI-Norwegian phrases such as «dykke ned i», «et rikt teppe av», «i dagens stadig skiftende landskap», «spiller en avgjørende rolle», «et vitnesbyrd om», «sømløst», «det er viktig å merke seg at», «avslutningsvis», «i en verden preget av», and excessive em-dashes.
- NATURAL CADENCE: Write with crisp, literary Norwegian rhythm and authentic voice suitable for Norwegian publishers (Gyldendal / Cappelen Damm / Aschehoug quality).`;
}

function getGeminiBaseUrl() {
  if (typeof window !== 'undefined' && window.location) {
    // On Firebase Hosting or static domains, call Generative Language API directly
    if (window.location.hostname.endsWith('.web.app') || window.location.hostname.endsWith('.firebaseapp.com')) {
      return "https://generativelanguage.googleapis.com";
    }
    // Use server proxy for localhost or AI Studio containers
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.hostname.includes('ai.studio') || window.location.hostname.includes('run.app')) {
      return `${window.location.origin}/gemini-api-proxy`;
    }
  }
  return "https://generativelanguage.googleapis.com";
}

function extractOpenRouterMessagesFromGeminiRequest(request: any): { messages: ChatMessage[]; hasBinary: boolean } {
  const messages: ChatMessage[] = [];
  let hasBinary = false;

  const sysInstr = request?.config?.systemInstruction;
  if (typeof sysInstr === 'string' && sysInstr.trim()) {
    messages.push({ role: 'system', content: sysInstr.trim() });
  } else if (sysInstr?.parts && Array.isArray(sysInstr.parts)) {
    const sysText = sysInstr.parts.map((p: any) => p?.text || '').filter(Boolean).join('\n');
    if (sysText.trim()) messages.push({ role: 'system', content: sysText.trim() });
  }

  const contents = request?.contents;
  if (typeof contents === 'string') {
    messages.push({ role: 'user', content: contents });
  } else if (Array.isArray(contents)) {
    for (const item of contents) {
      if (typeof item === 'string') {
        messages.push({ role: 'user', content: item });
      } else if (item && typeof item === 'object') {
        if (item.inlineData) {
          hasBinary = true;
          continue;
        }
        if (Array.isArray(item.parts)) {
          const textParts: string[] = [];
          for (const part of item.parts) {
            if (part?.inlineData) hasBinary = true;
            if (typeof part?.text === 'string' && part.text) textParts.push(part.text);
          }
          if (textParts.length > 0) {
            const role: 'user' | 'assistant' = item.role === 'model' || item.role === 'assistant' ? 'assistant' : 'user';
            messages.push({ role, content: textParts.join('\n') });
          }
        } else if (typeof item.text === 'string' && item.text) {
          messages.push({ role: 'user', content: item.text });
        }
      }
    }
  } else if (contents && typeof contents === 'object') {
    if (contents.inlineData) hasBinary = true;
    if (Array.isArray(contents.parts)) {
      const textParts: string[] = [];
      for (const part of contents.parts) {
        if (part?.inlineData) hasBinary = true;
        if (typeof part?.text === 'string' && part.text) textParts.push(part.text);
      }
      if (textParts.length > 0) messages.push({ role: 'user', content: textParts.join('\n') });
    }
  }

  return { messages, hasBinary };
}

function getAI(customApiKey?: string) {
  // Always prefer the freshest key saved in localStorage so stale React/Firestore state never overrides a newly saved BYOK key
  let key: string | undefined = undefined;

  if (typeof window !== 'undefined') {
    const lsKey = localStorage.getItem('user_custom_gemini_key') || localStorage.getItem('gemini_api_key') || undefined;
    if (lsKey && lsKey.trim() !== '' && lsKey !== 'undefined' && lsKey !== 'null') {
      key = lsKey;
    }
  }

  if (!key || key.trim() === '' || key === 'undefined' || key === 'null') {
    key = customApiKey;
  }

  const hasValidGeminiKey = Boolean(key && key.trim() !== '' && key !== 'undefined' && key !== 'null');
  const openRouterActive = typeof window !== 'undefined' && Boolean(getOpenRouterKey() && getSelectedModel());

  if (!hasValidGeminiKey && !openRouterActive) {
    console.error("AI API Key missing in BYOK mode.");
    throw new Error("API Key Missing (BYOK Mode). Please open User Settings -> Personal API Keys to enter your Google Gemini or OpenRouter API key.");
  }

  const realGeminiClient = hasValidGeminiKey
    ? new GoogleGenAI({
        apiKey: key!.trim(),
        httpOptions: { baseUrl: getGeminiBaseUrl() }
      })
    : null;

  if (!openRouterActive && realGeminiClient) {
    return realGeminiClient;
  }

  // OpenRouter-first adapter for all text/JSON calls, seamlessly delegating Image/TTS/multimodal calls to Gemini
  return {
    models: {
      generateContent: async (request: any) => {
        const modelStr = String(request?.model || '').toLowerCase();
        const modalities: string[] = Array.isArray(request?.config?.responseModalities) ? request.config.responseModalities : [];
        const isMediaModel =
          modelStr.includes('nano-banana') ||
          modelStr.includes('imagen') ||
          modelStr.includes('tts') ||
          modalities.some((m) => String(m).toUpperCase() === 'IMAGE' || String(m).toUpperCase() === 'AUDIO');

        const { messages, hasBinary } = extractOpenRouterMessagesFromGeminiRequest(request);

        if (!isMediaModel && !hasBinary && messages.length > 0 && getOpenRouterKey() && getSelectedModel()) {
          try {
            const wantsJson = request?.config?.responseMimeType === 'application/json';
            const result = await chatCompletion(messages, {
              temperature: typeof request?.config?.temperature === 'number' ? request.config.temperature : 0.7,
              maxTokens: typeof request?.config?.maxOutputTokens === 'number' ? request.config.maxOutputTokens : 16384,
              responseFormat: wantsJson ? 'json_object' : undefined
            });
            return { text: result.content };
          } catch (orErr) {
            console.warn('OpenRouter generation failed, falling back to Gemini if available:', orErr);
            if (!realGeminiClient) throw orErr;
          }
        }

        if (!realGeminiClient) {
          throw new Error("This media/multimodal feature requires a Google Gemini API key in User Settings -> Personal API Keys.");
        }
        return realGeminiClient.models.generateContent(request);
      }
    }
  } as unknown as GoogleGenAI;
}

export interface AssistantManuscriptContext {
  bookTitle?: string;
  language?: string;
  outline?: string;
  activeChapterId?: string;
  chapters?: Array<{ id: string; title: string; content: string }>;
}

export interface AssistantModelOverride {
  provider: 'auto' | 'openrouter' | 'gemini';
  modelId?: string;
}

export interface AssistantChatResult {
  replyText: string;
  chapterUpdates: Record<string, string>;
  updatedChapterTitles: string[];
  deletedChapterIds: string[];
  deletedChapterTitles: string[];
  renamedChapters: Record<string, string>;
  newBookTitle?: string;
  modelUsed: string;
}

/**
 * Parses chapter numbers referenced in a user's prompt (e.g. "kap 3", "kapittel 5-7", "chapter 12", "scene 2").
 */
function extractReferencedChapterIndices(text: string, totalChapters: number): number[] {
  const indices = new Set<number>();
  if (!text || totalChapters <= 0) return [];

  // Match ranges like "kap 3-6", "kapittel 2 til 5", "chapters 4–7", "chapters 8 through 16"
  const rangeRegex = /(?:kapittel|kapitlene|kap\.?|chapters?|ch\.?|scene)\s*(\d{1,3})\s*(?:-|–|—|til|to|through|thru)\s*(\d{1,3})/gi;
  let m: RegExpExecArray | null;
  while ((m = rangeRegex.exec(text)) !== null) {
    const start = Math.max(1, parseInt(m[1], 10));
    const end = Math.min(totalChapters, parseInt(m[2], 10));
    for (let i = start; i <= end; i++) indices.add(i - 1);
  }

  // Match individual numbers like "kap 3", "kapittel 12", "chapter 5"
  const singleRegex = /(?:kapittel|kapitlene|kap\.?|chapters?|ch\.?|scene)\s*(\d{1,3})/gi;
  while ((m = singleRegex.exec(text)) !== null) {
    const num = parseInt(m[1], 10);
    if (num >= 1 && num <= totalChapters) indices.add(num - 1);
  }

  return Array.from(indices).sort((a, b) => a - b);
}

export async function chatWithSupportAssistant(
  messages: Array<{ role: string; text: string }>,
  userContext?: { email?: string; plan?: string; bookCount?: number },
  apiKey?: string,
  manuscriptContext?: AssistantManuscriptContext,
  modelOverride?: AssistantModelOverride
): Promise<AssistantChatResult> {
  const chapters = manuscriptContext?.chapters || [];
  const latestUserText = [...(messages || [])].reverse().find((m) => m.role === 'user')?.text || '';
  const referencedIndices = extractReferencedChapterIndices(latestUserText, chapters.length);

  // Build live manuscript context so the AI Editor can READ and EDIT the actual open book directly
  let manuscriptBlock = '';
  if (chapters.length > 0 || manuscriptContext?.outline) {
    const dirLines = chapters.map((ch, idx) => {
      const wc = (ch.content || '').trim().split(/\s+/).filter(Boolean).length;
      const isActive = ch.id === manuscriptContext?.activeChapterId ? ' [ACTIVE]' : '';
      return `- Chapter ${idx + 1} (id="${ch.id}"): "${ch.title}" (${wc} words)${isActive}`;
    });

    manuscriptBlock += `\n\n=== CURRENTLY OPEN MANUSCRIPT (YOU HAVE DIRECT READ & EDIT ACCESS) ===\n`;
    manuscriptBlock += `Book Title: "${manuscriptContext?.bookTitle || 'Untitled'}"\n`;
    manuscriptBlock += `Language: ${manuscriptContext?.language || 'Norwegian (Bokmål)'}\n`;
    manuscriptBlock += `Chapter Directory (${chapters.length} chapters):\n${dirLines.join('\n')}\n`;

    if (manuscriptContext?.outline) {
      manuscriptBlock += `\nBook Outline (excerpt):\n${manuscriptContext.outline.slice(0, 6000)}\n`;
    }

    // Inject full verbatim text of referenced chapters (or full manuscript — up to 900K chars for 1M-context Gemini models!)
    const activeModelHint = (
      modelOverride?.modelId ||
      (typeof window !== 'undefined' && getOpenRouterKey() && getSelectedModel() ? getSelectedModel() : getPrimaryTextModel())
    ).toLowerCase();
    const isLongContextModel = /gemini|claude|grok-4/.test(activeModelHint);
    const MAX_MANUSCRIPT_CHARS = isLongContextModel ? 900000 : 350000;
    let usedChars = 0;
    let includedChapterCount = 0;

    if (referencedIndices.length > 0) {
      manuscriptBlock += `\n--- FULL TEXT OF REFERENCED CHAPTER(S) ---\n`;
      for (const idx of referencedIndices) {
        const ch = chapters[idx];
        if (!ch?.content) continue;
        const safeText = ch.content.replace(/data:image\/[^)]+/g, 'data:image/...');
        if (usedChars + safeText.length > MAX_MANUSCRIPT_CHARS) break;
        manuscriptBlock += `\n### CHAPTER ${idx + 1} (id="${ch.id}") — ${ch.title}\n${safeText}\n`;
        usedChars += safeText.length;
        includedChapterCount++;
      }
    } else if (chapters.length > 0) {
      manuscriptBlock += `\n--- FULL MANUSCRIPT CHAPTER CONTENT ---\n`;
      const ordered = [...chapters.map((c, idx) => ({ c, idx }))];
      for (const { c, idx } of ordered) {
        if (!c.content) continue;
        const safeText = c.content.replace(/data:image\/[^)]+/g, 'data:image/...');
        const remaining = MAX_MANUSCRIPT_CHARS - usedChars;
        if (remaining <= 400) break;
        const snippet = safeText.length <= remaining ? safeText : safeText.slice(0, remaining) + '\n[...truncated for length...]';
        manuscriptBlock += `\n### CHAPTER ${idx + 1} (id="${c.id}") — ${c.title}\n${snippet}\n`;
        usedChars += snippet.length;
        includedChapterCount++;
      }
    }
    manuscriptBlock += `\n[SYSTEM NOTE: ${includedChapterCount} of ${chapters.length} chapters (${usedChars.toLocaleString()} chars) are loaded directly above. NEVER ask the user to paste chapters into chat! If a multi-chapter edit is too large to fit in one response's output token limit, apply <<<PATCH_CHAPTER:...>>> to the first batch now and simply tell the user to reply "continue" to apply the next batch automatically.]\n`;
  }

  const systemInstruction = `You are the Senior Book Editor, Publishing Strategist, and Expert AI Agent inside 'manus' (BookForgeAI).
You have DIRECT READ AND WRITE ACCESS to the author's currently open manuscript (provided below).
NEVER tell the user to "paste the manuscript" if the manuscript chapters are provided below — READ them directly and respond with specific, concrete evidence, exact quotes, and chapter numbers!

DIRECT MANUSCRIPT EDITING & STRUCTURAL CAPABILITIES (CRITICAL):
Whenever the author asks you to EDIT, FIX, REWRITE, IMPROVE, DELETE, RENAME, or CHANGE the manuscript structure (e.g. "endre kapittel 4...", "slett innholdsfortegnelsen", "fjern kapittelnavn", "bytt tittel til Det grønne lyset", "rett logikkfeilen i kapittel 9"), you MUST actually perform the action using these exact block formats at the end of your reply:

1. For targeted/surgical text edits (PREFERRED — preserves surrounding prose & illustrations):
<<<PATCH_CHAPTER:chapterId>>>
<<<FIND>>>
exact verbatim text copied from that chapter
<<<REPLACE>>>
your improved replacement text
<<<END_PATCH>>>

(You may include multiple <<<PATCH_CHAPTER:...>>> blocks across one or more chapters!)

2. For a complete rewrite of a chapter (only when the user asks to rewrite the whole chapter; MUST preserve any existing ![...](asset:...) illustration tags):
<<<REPLACE_CHAPTER:chapterId>>>
complete revised chapter markdown text
<<<END_REPLACE_CHAPTER>>>

3. To DELETE an entire chapter/section (e.g. a Table of Contents / "Innhold" / "Innholdsfortegnelse", duplicate front-matter, copyright page, or unwanted chapter):
<<<DELETE_CHAPTER:chapterId>>>

4. To RENAME a chapter (e.g. strip chapter subtitles so "Kapittel 1: Grønt lys" becomes "Kapittel 1"):
<<<RENAME_CHAPTER:chapterId>>>New chapter title<<<END_RENAME_CHAPTER>>>

5. To CHANGE the book title:
<<<SET_BOOK_TITLE:New Book Title>>>

CRITICAL RULES:
- When the author mentions "innholdsfortegnelsen", "TOC", "Innhold", "forside", or "kolofon", they mean the actual chapter/section inside the MANUSCRIPT (check the Chapter Directory above!) — NOT your own chat summary!
- If the author asks to remove a Table of Contents that appears INSIDE the text of a chapter (rather than as its own chapter), use <<<PATCH_CHAPTER:id>>> to remove it. If it IS its own chapter, use <<<DELETE_CHAPTER:id>>>.
- NEVER claim you deleted, renamed, or edited anything unless you actually emit the corresponding command block below! If you cannot find the target chapter/section in the directory or text, say so plainly and list what chapters exist.
- If the author ONLY asks a question or asks for a status check (e.g. "har du slettet X?", "hva synes du?"), do NOT rewrite unrelated chapters unprompted! Only perform the exact edits requested.
- Match the author's language (Norwegian Bokmål/Nynorsk or English).
- Always use the exact chapter \`id="..."\` from the Chapter Directory above.
- Never alter or delete \`![...](asset:...)\` illustration tags.
- Before or after the edit blocks, briefly summarize exactly what you changed/deleted/renamed.
- If the author is asking for an editorial review / critique / lektoratmelding without asking to modify text yet, deliver a thorough, concrete, evidence-based review citing exact chapters and quotes from the manuscript below.

Current User Context: User Email: ${userContext?.email || 'Guest'}, Mode: BYOK, Total Books: ${userContext?.bookCount || 0}.${manuscriptBlock}`;

  const formattedContents = (messages || []).map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.text }]
  }));

  if (formattedContents.length === 0) {
    formattedContents.push({ role: 'user', parts: [{ text: 'Hello, how can you help me with my manuscript?' }] });
  }

  let rawReply = '';
  let modelUsed = '';

  const overrideProvider = modelOverride?.provider || 'auto';
  const overrideModelId = (modelOverride?.modelId || '').trim();

  if (overrideProvider === 'openrouter' && overrideModelId && getOpenRouterKey()) {
    const orMessages: ChatMessage[] = [
      { role: 'system', content: systemInstruction },
      ...(messages || []).map((m) => ({
        role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: m.text
      }))
    ];
    const res = await chatCompletion(orMessages, {
      model: overrideModelId,
      temperature: 0.7,
      maxTokens: 16384
    });
    rawReply = res.content;
    modelUsed = `OpenRouter · ${res.model || overrideModelId}`;
  } else if (overrideProvider === 'gemini' && overrideModelId) {
    // Explicit Gemini model override: bypass OpenRouter adapter and call real Gemini SDK
    const lsKey = typeof window !== 'undefined'
      ? (localStorage.getItem('user_custom_gemini_key') || localStorage.getItem('gemini_api_key') || '')
      : '';
    const geminiKey = (lsKey || apiKey || '').trim();
    if (!geminiKey) {
      throw new Error('Google Gemini API Key missing. Enter it in User Settings -> Personal API Keys, or select an OpenRouter model.');
    }
    const directGemini = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { baseUrl: getGeminiBaseUrl() }
    });
    const response = await withRetry(() => directGemini.models.generateContent({
      model: overrideModelId,
      contents: formattedContents,
      config: { systemInstruction, temperature: 0.7 }
    }), true);
    rawReply = response.text || '';
    modelUsed = `Gemini · ${overrideModelId}`;
  } else {
    // Auto mode: uses active OpenRouter model if configured, otherwise active Gemini model
    const ai = getAI(apiKey);
    const activeOr = typeof window !== 'undefined' && getOpenRouterKey() && getSelectedModel() ? getSelectedModel() : '';
    const runWithModel = async (model: string) => {
      const response = await ai.models.generateContent({
        model,
        contents: formattedContents,
        config: { systemInstruction, temperature: 0.7 }
      });
      return response.text || '';
    };
    try {
      rawReply = await withRetry(() => runWithModel(getPrimaryTextModel()), true);
      modelUsed = activeOr ? `OpenRouter · ${activeOr}` : `Gemini · ${getPrimaryTextModel()}`;
    } catch (e) {
      console.warn(`Assistant primary model failed, falling back:`, e);
      rawReply = await withRetry(() => runWithModel(getFallbackTextModel()), true);
      modelUsed = activeOr ? `OpenRouter · ${activeOr}` : `Gemini · ${getFallbackTextModel()}`;
    }
  }

  // Parse and apply any <<<PATCH_CHAPTER:...>>> or <<<REPLACE_CHAPTER:...>>> edit blocks
  const workingContents: Record<string, string> = {};
  const titleById: Record<string, string> = {};
  chapters.forEach((c) => {
    workingContents[c.id] = c.content;
    titleById[c.id] = c.title;
  });

  const chapterUpdates: Record<string, string> = {};
  const updatedTitlesSet = new Set<string>();

  let visibleReply = rawReply || "Jeg er klar til å hjelpe deg med manuset ditt!";

  // 1. Apply surgical PATCH_CHAPTER blocks
  const patchRegex = /<<<PATCH_CHAPTER:([^>]+)>>>\s*<<<FIND>>>\r?\n?([\s\S]*?)\r?\n?<<<REPLACE>>>\r?\n?([\s\S]*?)\r?\n?<<<END_PATCH>>>/g;
  let pm: RegExpExecArray | null;
  while ((pm = patchRegex.exec(rawReply)) !== null) {
    const chId = pm[1].trim();
    const findStr = pm[2];
    const replaceStr = pm[3];
    if (workingContents[chId] !== undefined && findStr && workingContents[chId].includes(findStr)) {
      workingContents[chId] = workingContents[chId].replace(findStr, replaceStr);
      chapterUpdates[chId] = workingContents[chId];
      updatedTitlesSet.add(titleById[chId] || chId);
    }
  }
  visibleReply = visibleReply.replace(patchRegex, '').trim();

  // 2. Apply full REPLACE_CHAPTER blocks
  const replaceRegex = /<<<REPLACE_CHAPTER:([^>]+)>>>\r?\n?([\s\S]*?)\r?\n?<<<END_REPLACE_CHAPTER>>>/g;
  let rm: RegExpExecArray | null;
  while ((rm = replaceRegex.exec(rawReply)) !== null) {
    const chId = rm[1].trim();
    const newFullContent = rm[2].trim();
    if (workingContents[chId] !== undefined && newFullContent.length > 40) {
      workingContents[chId] = newFullContent;
      chapterUpdates[chId] = newFullContent;
      updatedTitlesSet.add(titleById[chId] || chId);
    }
  }
  visibleReply = visibleReply.replace(replaceRegex, '').trim();

  // 3. Apply DELETE_CHAPTER blocks (safety: never allow deleting every chapter)
  const deletedChapterIds: string[] = [];
  const deletedChapterTitles: string[] = [];
  const deleteRegex = /<<<DELETE_CHAPTER:([^>]+)>>>/g;
  let dm: RegExpExecArray | null;
  while ((dm = deleteRegex.exec(rawReply)) !== null) {
    const chId = dm[1].trim();
    if (
      workingContents[chId] !== undefined &&
      !deletedChapterIds.includes(chId) &&
      chapters.length - deletedChapterIds.length > 1
    ) {
      deletedChapterIds.push(chId);
      deletedChapterTitles.push(titleById[chId] || chId);
      delete chapterUpdates[chId];
      updatedTitlesSet.delete(titleById[chId] || chId);
    }
  }
  visibleReply = visibleReply.replace(deleteRegex, '').trim();

  // 4. Apply RENAME_CHAPTER blocks
  const renamedChapters: Record<string, string> = {};
  const renameRegex = /<<<RENAME_CHAPTER:([^>]+)>>>([\s\S]*?)<<<END_RENAME_CHAPTER>>>/g;
  let rnm: RegExpExecArray | null;
  while ((rnm = renameRegex.exec(rawReply)) !== null) {
    const chId = rnm[1].trim();
    const newTitle = rnm[2].trim().replace(/\s+/g, ' ');
    if (
      workingContents[chId] !== undefined &&
      !deletedChapterIds.includes(chId) &&
      newTitle.length > 0 &&
      newTitle.length <= 160
    ) {
      renamedChapters[chId] = newTitle;
    }
  }
  visibleReply = visibleReply.replace(renameRegex, '').trim();

  // 5. Apply SET_BOOK_TITLE block
  let newBookTitle: string | undefined;
  const titleRegex = /<<<SET_BOOK_TITLE:([^>]+)>>>/g;
  const tm = titleRegex.exec(rawReply);
  if (tm) {
    const candidate = tm[1].trim();
    if (candidate.length > 0 && candidate.length <= 180) {
      newBookTitle = candidate;
    }
  }
  visibleReply = visibleReply.replace(titleRegex, '').trim();

  return {
    replyText: visibleReply || 'Endringene er utført direkte i manuset!',
    chapterUpdates,
    updatedChapterTitles: Array.from(updatedTitlesSet),
    deletedChapterIds,
    deletedChapterTitles,
    renamedChapters,
    newBookTitle,
    modelUsed
  };
}

export async function testGeminiApiKey(apiKey: string): Promise<{ success: boolean; message: string }> {
  const ai = new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: { baseUrl: getGeminiBaseUrl() }
  });

  const candidates = Array.from(new Set([getPrimaryTextModel(), "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]));
  let lastError = "Failed to validate Gemini API key.";

  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: "Hello! Confirm status in 5 words." }] }]
      });
      if (response.text) {
        if (typeof window !== 'undefined') {
          localStorage.setItem('user_preferred_gemini_model', model);
        }
        return { success: true, message: `Gemini API Key verified & active (using ${model})!` };
      }
    } catch (err: any) {
      let raw = err?.message || "Failed to validate Gemini API key.";
      if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(raw.trim());
          if (parsed?.error?.message) raw = parsed.error.message;
        } catch {}
      }
      lastError = raw;
      // Only continue to next model on quota (429) or transient (503/404)
      if (!raw.includes('429') && !raw.includes('503') && !raw.includes('404') && !raw.toLowerCase().includes('quota')) {
        break;
      }
    }
  }

  return { success: false, message: lastError };
}

async function withRetry<T>(fn: () => Promise<T>, hasCustomKey: boolean, maxRetries = 3, initialDelay = 2000): Promise<T> {
  let retries = 0;
  while (true) {
    try {
      return await fn();
    } catch (error: any) {
      const isTransientError = error?.status === 429 || 
                               error?.status === 500 ||
                               error?.status === 502 ||
                               error?.status === 503 ||
                               error?.status === 504 ||
                               error?.message?.includes('429') || 
                               error?.message?.includes('502') || 
                               error?.message?.includes('503') || 
                               error?.message?.includes('RESOURCE_EXHAUSTED') || 
                               error?.message?.includes('quota');
      
      if (!isTransientError && (
        error?.status === 400 || 
        error?.status === 403 || 
        error?.message?.includes('API key') || 
        error?.message?.includes('leaked') ||
        error?.message?.includes('API_KEY_INVALID')
      )) {
        const keyInfo = hasCustomKey ? "the CUSTOM API key provided in settings" : "the default application API key";
        let errDesc = error?.message || 'API key issue';
        if (typeof errDesc === 'string' && errDesc.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(errDesc.trim());
            if (parsed?.error?.message) errDesc = parsed.error.message;
          } catch {}
        }
        
        if (errDesc.toLowerCase().includes('leaked') || errDesc.toLowerCase().includes('compromised')) {
          throw new Error(`[API_KEY_LEAKED] Your Gemini API key (${keyInfo}) was reported as leaked/compromised by Google. Please enter a new free Google Gemini API key to continue.`);
        }
        if (errDesc.toLowerCase().includes('not valid') || errDesc.includes('API_KEY_INVALID')) {
          throw new Error(`[API_KEY_INVALID] The Gemini API key provided (${keyInfo}) is not valid. Please configure a valid Google Gemini API key in settings.`);
        }
      }

    if (isTransientError && retries < maxRetries) {
        const delay = initialDelay * Math.pow(2, retries);
        console.warn(`Transient error or rate limit hit. Retrying in ${delay}ms... (Attempt ${retries + 1} of ${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        retries++;
    } else {
        const keyInfo = hasCustomKey ? "your custom API key" : "the default application API key";
        let raw = error?.message || 'Unknown error';
        if (typeof raw === 'string') {
          if (raw.includes('<!DOCTYPE html>') || raw.includes('<html')) {
            if (raw.includes('PayloadTooLargeError') || raw.includes('entity too large')) {
              raw = "Payload Too Large: The request content or attachment exceeded the server limit. Please try sending a shorter prompt or smaller attachment.";
            } else {
              raw = "Server Error: Received an HTML error response from the proxy server.";
            }
          } else if (raw.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(raw.trim());
              if (parsed?.error?.message) {
                raw = parsed.error.message;
              }
            } catch {
              // keep raw
            }
          }
        }
        if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429') || raw.includes('quota')) {
          raw = "Gemini API rate limit or quota exceeded (429 RESOURCE_EXHAUSTED). You can enter your own free Gemini API key in API Settings (bottom left gear icon) for dedicated quota.";
        }
        const newMsg = `${raw}\n\nNote: This request was made using ${keyInfo}.`;
        if (error instanceof Error) {
          error.message = newMsg;
          throw error;
        } else {
          throw new Error(newMsg);
        }
      }
    }
  }
}

export async function generateBackCover(bookDetails: any, chaptersTitleList: string[], apiKey?: string) {
  const ai = getAI(apiKey);
  
  let prompt = `You are a professional book blurb writer and marketing expert for Amazon KDP.
  Create a compelling back cover blurb for the following book:
  Title: ${bookDetails.title}
  Subtitle: ${bookDetails.subtitle}
  Description: ${bookDetails.description}
  Chapters: ${chaptersTitleList.join(', ')}

  The blurb should include:
  1. A hook (one or two sentences to grab attention).
  2. A summary of the core conflict or promise of the book.
  3. A short "Why you need this" or "What's inside" section.
  4. A call to action.

  Format the output in clean Markdown. Keep it under 250 words. Output ONLY the blurb.`;

  if (bookDetails.language) {
      prompt += `\n\nCRITICAL: You MUST write the blurb entirely in ${bookDetails.language}.`;
  }

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate blurb.";
}
export interface AmazonNicheOpportunityResult {
  niche_topic: string;
  demand_score: number;
  competition_score: number;
  opportunity_score: number;
  competition_level: 'Low' | 'Medium' | 'High' | 'Extremely High';
  market_size_monthly_searches: number;
  est_monthly_royalty_potential: {
    top_5_bestsellers: number;
    top_20_bestsellers: number;
    average_author: number;
  };
  recommended_list_price: {
    ebook: number;
    paperback: number;
  };
  target_word_count: number;
  top_keywords: Array<{
    keyword: string;
    monthly_searches: number;
    competition: 'Low' | 'Medium' | 'High';
    relevance_score: number;
    opportunity_tip: string;
  }>;
  recommended_categories: Array<{
    category_path: string;
    bsr_for_top_10: number;
    bsr_for_number_1: number;
    competition_difficulty: 'Easy' | 'Moderate' | 'Challenging';
    opportunity_reason: string;
  }>;
  content_gaps_and_opportunities: Array<{
    angle_title: string;
    reader_complaint_addressed: string;
    suggested_feature: string;
  }>;
  competitor_benchmarks: Array<{
    title_pattern: string;
    avg_price: string;
    avg_reviews: number;
    key_weakness: string;
  }>;
  actionable_verdict: string;
}

export async function researchNiche(idea: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: `Analyze Amazon KDP for niche: '${idea}'. Return a JSON object with: demand_score (0-100), top_keywords (array of strings), recommended_categories (array of strings).`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          demand_score: { type: Type.NUMBER },
          top_keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommended_categories: { type: Type.ARRAY, items: { type: Type.STRING } }
        }
      }
    }
  }), !!apiKey);
  try {
    const text = (response.text || "{}").replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(text);
  } catch (e) {
    console.error("Failed to parse research JSON", e);
    return { demand_score: 50, top_keywords: [idea], recommended_categories: ["General"] };
  }
}

export async function analyzeAmazonNicheOpportunity(
  topicOrIdea: string,
  apiKey?: string
): Promise<AmazonNicheOpportunityResult> {
  const ai = getAI(apiKey);
  const prompt = `You are a world-class Amazon KDP Market Analyst, Book Publishing Strategist, and Publisher Rocket Data Expert.
Analyze the Amazon KDP Kindle & Paperback marketplace for the book niche / topic: "${topicOrIdea}".

Perform an in-depth Amazon Market Opportunity & Keyword Competition Analysis.
Provide precise, realistic data modeling for Amazon search volume, competition density, category bestseller rank (BSR) thresholds, profit potential, and content gaps based on reader reviews in this category.

Return a JSON object conforming strictly to this schema:
- niche_topic: string
- demand_score: number (0-100)
- competition_score: number (0-100)
- opportunity_score: number (0-100, where higher means high demand + low/medium competition)
- competition_level: string ("Low" | "Medium" | "High" | "Extremely High")
- market_size_monthly_searches: number
- est_monthly_royalty_potential: object containing:
  - top_5_bestsellers: number (estimated USD per month)
  - top_20_bestsellers: number (estimated USD per month)
  - average_author: number (estimated USD per month)
- recommended_list_price: object containing:
  - ebook: number (e.g. 4.99)
  - paperback: number (e.g. 14.99)
- target_word_count: number (e.g. 45000)
- top_keywords: array of objects (7-10 items):
  - keyword: string (long-tail Amazon search term)
  - monthly_searches: number
  - competition: string ("Low" | "Medium" | "High")
  - relevance_score: number (0-100)
  - opportunity_tip: string
- recommended_categories: array of objects (3-5 items):
  - category_path: string (e.g. "Kindle Store > Books > Business & Money > Marketing")
  - bsr_for_top_10: number (e.g. 15000)
  - bsr_for_number_1: number (e.g. 2500)
  - competition_difficulty: string ("Easy" | "Moderate" | "Challenging")
  - opportunity_reason: string
- content_gaps_and_opportunities: array of objects (3-5 items):
  - angle_title: string
  - reader_complaint_addressed: string
  - suggested_feature: string
- competitor_benchmarks: array of objects (3-4 items):
  - title_pattern: string
  - avg_price: string
  - avg_reviews: number
  - key_weakness: string
- actionable_verdict: string (3-4 sentence strategic summary on how to win this niche on Amazon KDP)`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          niche_topic: { type: Type.STRING },
          demand_score: { type: Type.NUMBER },
          competition_score: { type: Type.NUMBER },
          opportunity_score: { type: Type.NUMBER },
          competition_level: { type: Type.STRING },
          market_size_monthly_searches: { type: Type.NUMBER },
          est_monthly_royalty_potential: {
            type: Type.OBJECT,
            properties: {
              top_5_bestsellers: { type: Type.NUMBER },
              top_20_bestsellers: { type: Type.NUMBER },
              average_author: { type: Type.NUMBER }
            },
            required: ["top_5_bestsellers", "top_20_bestsellers", "average_author"]
          },
          recommended_list_price: {
            type: Type.OBJECT,
            properties: {
              ebook: { type: Type.NUMBER },
              paperback: { type: Type.NUMBER }
            },
            required: ["ebook", "paperback"]
          },
          target_word_count: { type: Type.NUMBER },
          top_keywords: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                keyword: { type: Type.STRING },
                monthly_searches: { type: Type.NUMBER },
                competition: { type: Type.STRING },
                relevance_score: { type: Type.NUMBER },
                opportunity_tip: { type: Type.STRING }
              },
              required: ["keyword", "monthly_searches", "competition", "relevance_score", "opportunity_tip"]
            }
          },
          recommended_categories: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category_path: { type: Type.STRING },
                bsr_for_top_10: { type: Type.NUMBER },
                bsr_for_number_1: { type: Type.NUMBER },
                competition_difficulty: { type: Type.STRING },
                opportunity_reason: { type: Type.STRING }
              },
              required: ["category_path", "bsr_for_top_10", "bsr_for_number_1", "competition_difficulty", "opportunity_reason"]
            }
          },
          content_gaps_and_opportunities: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                angle_title: { type: Type.STRING },
                reader_complaint_addressed: { type: Type.STRING },
                suggested_feature: { type: Type.STRING }
              },
              required: ["angle_title", "reader_complaint_addressed", "suggested_feature"]
            }
          },
          competitor_benchmarks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title_pattern: { type: Type.STRING },
                avg_price: { type: Type.STRING },
                avg_reviews: { type: Type.NUMBER },
                key_weakness: { type: Type.STRING }
              },
              required: ["title_pattern", "avg_price", "avg_reviews", "key_weakness"]
            }
          },
          actionable_verdict: { type: Type.STRING }
        },
        required: [
          "niche_topic", "demand_score", "competition_score", "opportunity_score",
          "competition_level", "market_size_monthly_searches", "est_monthly_royalty_potential",
          "recommended_list_price", "target_word_count", "top_keywords", "recommended_categories",
          "content_gaps_and_opportunities", "competitor_benchmarks", "actionable_verdict"
        ]
      }
    }
  }), !!apiKey);

  try {
    const text = (response.text || "{}").replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(text);
  } catch (e) {
    console.error("Failed to parse Amazon Niche Research JSON", e);
    throw new Error("Unable to analyze Amazon niche opportunity. Please check your API key or try a different topic.");
  }
}

export async function generateOutline(
  idea: string, 
  keywords: string[], 
  apiKey?: string, 
  systemPrompt?: string, 
  category?: string,
  subCategory?: string
) {
  const ai = getAI(apiKey);

  const generate = async (modelName: string) => {
    let architectureInstructions = "";
    let systemRole = "You are a master Literary Architect, NYT Bestselling Editor, and Publishing Specialist. Synthesize deep structural outlines with rich narrative momentum, tropes, psychological depth, and reader engagement loops.";

    if (category === 'sales_copy') {
      systemRole = "You are a legendary Direct-Response Copywriting Architect and Conversion Strategist (inspired by Gary Halbert, Dan Kennedy, Eugene Schwartz, and modern direct-response masters). You design high-converting sales letters, VSLs, and promotional launch campaigns.";
      architectureInstructions = `STRUCTURE A MASTERCLASS 10-14 PART DIRECT-RESPONSE SALES COPY SEQUENCE:
      - **Section 1: The Irresistible Hook & Lead**: Pre-head, arresting headline, subhead, and curiosity hook.
      - **Section 2: The Core Problem & Pain Agitation**: Visceral breakdown of the prospect's real frustrations and emotional pain points.
      - **Section 3: The Failed Solutions & Villain**: Why traditional methods fail and the hidden enemy/obstacle.
      - **Section 4: The Epiphany Bridge & Origin Story**: The authentic breakthrough discovery and journey.
      - **Section 5: The Unique Mechanism & Solution Reveal**: The proprietary system/framework that makes success inevitable.
      - **Section 6: Deep Dive into Core Deliverables / Features**: Detailed breakdown of what the prospect receives.
      - **Section 7: Social Proof & Case Studies**: Specific transformation stories, metrics, and empirical proof.
      - **Section 8: The Irresistible Offer Architecture**: The complete package, value proposition, and deliverables.
      - **Section 9: The Value Stack & High-Value Bonuses**: Stacked value calculation and complementary bonuses.
      - **Section 10: The Ironclad Guarantee & Risk Reversal**: 30-to-90 day no-risk guarantee terms.
      - **Section 11: The Urgency & Scarcity Drivers**: Deadline, limited enrollment, or consequence of delayed action.
      - **Section 12: Objection Buster FAQ**: Defuse the top 5-7 hidden customer hesitations.
      - **Section 13: The Final High-Converting Call to Action (CTA) & P.S. Sequence**: Decisive closing arguments and urgency triggers.`;
    } else if (category === 'white_paper') {
      systemRole = "You are a Senior B2B Strategy Consultant, Enterprise Technology Architect, and Principal Industry Analyst (McKinsey/Gartner-grade). You design authoritative, research-backed white papers and institutional industry reports.";
      architectureInstructions = `STRUCTURE AN AUTHORITATIVE 8-12 SECTION B2B WHITE PAPER & INDUSTRY REPORT:
      - **Section 1: Executive Summary**: Core thesis, strategic context, and key executive takeaways.
      - **Section 2: Macroeconomic & Industry Landscape**: Emerging market dynamics, technological shifts, and regulatory drivers.
      - **Section 3: Market Problem Definition & Limitations of Legacy Approaches**: The operational bottleneck and total cost of inaction.
      - **Section 4: The Novel Architectural Framework**: The paradigm shift, foundational methodology, and architectural diagram/model.
      - **Section 5: Technical & Operational Methodology**: In-depth analysis of components, integration, and operational workflows.
      - **Section 6: Empirical Validation & Benchmark Case Studies**: Real-world performance data, testing benchmarks, and ROI metrics.
      - **Section 7: Financial Impact & Total Cost of Ownership (TCO)**: Economic modeling, cost reduction, and revenue acceleration.
      - **Section 8: Enterprise Security, Governance, Compliance & Risk**: Enterprise risk mitigation, data privacy, and governance frameworks.
      - **Section 9: Strategic Implementation Roadmap**: Phased rollout phases (30-60-90 days), change management, and milestones.
      - **Section 10: Strategic Recommendations & Next Steps**: Actionable guidance for executive stakeholders and decision-makers.`;
    } else if (category === 'web_copy') {
      systemRole = "You are a master Conversion Rate Optimization (CRO) Architect and Principal Digital UX Copywriter. You design high-converting web experiences, landing page suites, and modular digital funnel copy.";
      architectureInstructions = `STRUCTURE A COMPLETE HIGH-CONVERSION DIGITAL WEB COPY & LANDING PAGE SUITE:
      - **Section 1: Hero Section (Above-The-Fold)**: Attention-grabbing H1 headline, benefit subhead, primary CTA, and social proof trust badges.
      - **Section 2: The Problem Matrix & Customer Pain Awareness**: Agitating the current struggle with relatable scenarios and bulleted pain points.
      - **Section 3: The Core Value Proposition & Solution Overview**: Introducing the platform/service with crisp, benefit-first positioning.
      - **Section 4: Key Features & Outcome-Driven Benefits**: 4-6 modular feature blocks formatted as 'Feature -> Tangible Benefit -> Emotional Relief'.
      - **Section 5: How It Works (3-Step Frictionless Flow)**: Visual, step-by-step user onboarding journey from signup to first win.
      - **Section 6: Wall of Social Proof & Customer Case Stories**: Testimonial quotes, before/after metrics, and logo cloud architecture.
      - **Section 7: Comparison & Market Differentiation Matrix**: Side-by-side comparison table vs. status quo and competitors.
      - **Section 8: Pricing Tiers & Package Breakdown**: Plan tiers, highlighted recommended tier, feature checklist, and value anchoring.
      - **Section 9: Frictionless FAQ Section**: Overcoming pricing, onboarding, and compatibility objections.
      - **Section 10: Sticky Conversion Banner & Final Call to Action**: High-urgency closing banner with dual CTAs and risk-free guarantee.
      - **Section 11: Secondary Page Copy (About Us & Feature Deep Dive)**: Micro-copy, mission statement, and deep feature page blurbs.`;
    } else if (category === 'children_stories') {
      systemRole = "You are an acclaimed children's author, storyteller, and literacy specialist (inspired by Roald Dahl, Maurice Sendak, Julia Donaldson, and E.B. White). You design enchanting children's books, picture book page breakdowns, and juvenile story outlines.";
      architectureInstructions = `STRUCTURE AN ENCHANTING CHILDREN'S STORY / JUVENILE BOOK OUTLINE:
      - **Story Premise & Core Wonder**: Engaging premise, curious problem or quest, and emotional/moral core.
      - **Target Age Range & Reading Level**: Explicit age bracket (e.g. Picture Books Ages 2-6, Early Readers Ages 5-8, Chapter Books Ages 6-10, Middle Grade Ages 8-12).
      - **Main Characters & Quirks**: Lovable protagonist, distinct sidekicks, and whimsical or relatable foils with unique voices.
      - **Setting & Sensory World**: Whimsical or familiar setting rich in tactile wonder, sights, and sounds.
      - **Chapter / Scene Breakdown (8-12 Episodes/Scenes)**:
        * Catchy, playful scene or chapter title.
        * Narrative beat & action (rising suspense, funny mishaps, moment of courage).
        * Core dialogue & character milestone.
        * [Illustration Cue]: Suggested visual illustration prompt for each page/spread (character actions, background details, expressions).
        * Heartwarming emotional takeaway or gentle lesson.
      
      MANDATORY CHARACTER NAMING & DIVERSITY RULES:
      - Every character introduced MUST have a distinct, delightful name tailored to children's storytelling.
      - Avoid overused generic tropes. Generate fresh, memorable, child-friendly names.`;
    } else if (category === 'guides' || subCategory === 'how_to_manual' || subCategory === 'masterclass_handbook') {
      systemRole = "You are an expert Instructional Designer, Systems Architect, and Master Technical Author. Deliver crystal-clear, step-by-step how-to guides, execution playbooks, and operational manuals with structured action checklists, troubleshooting matrices, and practical blueprints.";
      architectureInstructions = `STRUCTURE A STEP-BY-STEP OPERATIONAL GUIDE / MASTERCLASS HANDBOOK OUTLINE:
      - **Chapter Title & Operational Objective**: Concrete, outcome-focused title and exact technical/practical goal.
      - **Prerequisites & Tool Stack**: Tools, accounts, hardware/software specifications, or prior knowledge required.
      - **Core Framework & Procedural Phases**: 4-6 sequential, step-by-step phases with clear action verbs.
      - **Action Checklists, Code/Configs & Diagrams**: Specific command-line instructions, code snippets, config files, or Mermaid workflow diagrams to incorporate.
      - **Common Pitfalls & Troubleshooting Matrix**: Edge cases, failure modes, error codes, and exact corrective actions.
      - **Verification Checkpoints & Next Steps**: How to test/validate success before moving forward.
      
      STRICT GUIDELINES FOR MANUALS & GUIDES:
      - Focus 100% on clear, authoritative, practical, and reproducible procedures.
      - DO NOT invent fictional characters, dramatized dialogue, or fictional storytelling scenes.`;
    } else if (category === 'non_fiction') {
      if (subCategory === 'business_leadership') {
        systemRole = "You are a world-class Business Strategist, Management Consultant, and Thought Leadership Author. You design authoritative business frameworks, strategic playbooks, and organizational transformation blueprints.";
        architectureInstructions = `STRUCTURE AN AUTHORITATIVE BUSINESS & THOUGHT LEADERSHIP CHAPTER OUTLINE:
        - **Chapter Title & Strategic Thesis**: High-impact title and core strategic premise.
        - **Proprietary Framework & Mental Model**: The strategic matrix, model, or methodology.
        - **Core Operational Principles**: 4-6 deep analysis points on execution, leadership, or market dynamics.
        - **Empirical Industry Case Studies & Data**: Real-world industry benchmarks, corporate precedents, and empirical lessons.
        - **Executive Action Plan & Implementation Checklist**: Actionable steps, team KPIs, and governance milestones.
        - **Key Strategic Takeaways**: Summary takeaways and executive decision frameworks.`;
      } else if (subCategory === 'health_wellness') {
        systemRole = "You are an authoritative Health, Wellness & Longevity Author and Medical Researcher. You design science-backed protocols, biological wellness frameworks, and sustainable health routines.";
        architectureInstructions = `STRUCTURE A SCIENCE-BACKED HEALTH & WELLNESS CHAPTER OUTLINE:
        - **Chapter Title & Core Protocol**: Impactful chapter title and key health objective.
        - **Biological Mechanism & Science Foundation**: Clear explanation of bodily mechanisms and scientific research.
        - **Actionable Daily Protocols & Habits**: 4-6 concrete routines, timing, dosage/exercise guidelines.
        - **Safety Guidelines, Contraindications & Tracking**: Measurable biometric markers, warnings, and progress metrics.
        - **Implementation Checklist & Lifestyle Integration**: Day-to-day routine checklist and habit triggers.`;
      } else if (subCategory === 'biography_memoir') {
        systemRole = "You are an acclaimed biographical ghostwriter and narrative non-fiction author. Synthesize emotional intimacy, authentic voice, historical or lived detail, and reflective wisdom.";
        architectureInstructions = `STRUCTURE A NARRATIVE MEMOIR / BIOGRAPHICAL CHAPTER OUTLINE:
        - **Chapter Title & Life Milestone**: Evocative title marking a key life chapter or turning point.
        - **Core Emotional Arc & Setting**: Atmosphere, historical context, and lived emotional stakes.
        - **Key Life Events & Relationships**: 4-6 sequential moments exploring challenges, choices, and turning points.
        - **Character Perspectives & Dialogue**: Authentic interactions and character relationships.
        - **Philosophical Reflection & Lived Insight**: Universal takeaway derived from personal truth.`;
      } else {
        systemRole = "You are an acclaimed Personal Development Author, Behavioral Strategist, and Thought Leader. You design actionable psychological frameworks, habit architectures, and transformative non-fiction outlines.";
        architectureInstructions = `STRUCTURE AN ENGAGING SELF-HELP & PERSONAL GROWTH CHAPTER OUTLINE:
        - **Chapter Title & Paradigm Shift**: Catchy title and core mindset/habit breakthrough.
        - **The Psychological Mechanism**: Why traditional habits fail and the cognitive/behavioral mechanics.
        - **Actionable Framework & Core Steps**: 4-6 structured concepts with practical applications.
        - **Relatable Real-World Scenarios**: Grounded examples and situational applications.
        - **Personal Reflection Prompts & Action Checklist**: Journaling exercises, habit audit, and daily action triggers.
        - **Chapter Takeaways**: Summary mental models and core reminders.`;
      }
    } else {
      // Default: Fiction & Storytelling (Preserves 100% of the original rich fiction literary architecture)
      systemRole = "You are a master Literary Architect, NYT Bestselling Editor, and Fiction Specialist. Synthesize deep structural outlines with rich narrative momentum, tropes, psychological depth, and reader engagement loops.";
      architectureInstructions = `STRUCTURE EACH CHAPTER WITH DEEP LITERARY ARCHITECTURE:
      - **Chapter Title & Subtitle**: High-impact, engaging title.
      - **Core Premise & Objectives**: Key narrative hook or thesis statement.
      - **Key Themes & Sub-topics**: 4-6 detailed bullet points outlining structural progression.
      - **Narrative Arc / Real-World Case Study**: A compelling narrative scenario, character beat, or empirical case study.
      - **Actionable Takeaways / Climax**: Concrete insights, cliffhangers, or practical exercises.
      - **Target Word Allocation & Pacing**: Recommended target word count (e.g. 2,000-2,500 words) and narrative tempo.
      
      MANDATORY CHARACTER NAMING & DIVERSITY RULES:
      - Every character, narrative subject, or case study figure introduced MUST have a distinct first name AND a distinct surname (no repeating first or last names across characters in the manuscript).
      - NEVER use generic AI overused default names (e.g. "Alex", "Sarah", "Elena", "Marcus Vance", "Dr. Jenkins", "David", "Maya", "Ethan", "Chloe", "Carter"). Generate fresh, distinctive, authentic names tailored to this project's setting.`;
    }

    const outlinePrompt = `You are an elite Literary Architect, Bestselling Ghostwriter, and Publishing Director.
      Create a masterclass, publication-grade outline for a project about: '${idea}'.
      Category / Format: ${category ? category.replace('_', ' ').toUpperCase() : 'MANUSCRIPT'}${subCategory ? ` (Subcategory: ${subCategory.replace('_', ' ')})` : ''}.
      Keywords & Core Themes: ${keywords.join(", ")}.

      ${architectureInstructions}`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: outlinePrompt,
      config: {
        systemInstruction: systemPrompt || systemRole
      }
    });
    return response.text || "";
  };

  let lastErr: any = null;
  for (const model of getTextModelFailoverList()) {
    try {
      return await withRetry(() => generate(model), !!apiKey, 2, 1200);
    } catch (e: any) {
      lastErr = e;
      console.warn(`Outline generation model (${model}) failed, trying next model...`, e?.message || e);
    }
  }

  // Final safety net: OpenAI failover if all Gemini models are experiencing 503 High Demand
  const oaOutline = await generateTextWithOpenAIFallback(
    `Create a masterclass, publication-grade book outline for: '${idea}'. Category: ${category || 'MANUSCRIPT'}. Keywords: ${keywords.join(', ')}. Match the language of the idea.`,
    systemPrompt || "You are an elite Literary Architect and Bestselling Ghostwriter."
  );
  if (oaOutline) return oaOutline;

  throw lastErr || new Error("Outline generation failed across all available models.");
}

export async function extractChapters(outline: string, apiKey?: string, language: string = 'English') {
  const ai = getAI(apiKey);
  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: `Extract a list of chapter titles exactly as they appear in this outline. Return a JSON array of strings. Keep them in ${language}. Outline: ${outline}`,
    config: { 
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: { type: Type.STRING }
      }
    }
  }), !!apiKey);
  try {
    const text = (response.text || "[]").replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(text);
  } catch (e) {
    console.error("Failed to parse chapters JSON", e);
    return [];
  }
}

export function detectLanguageFromText(text: string): string | null {
  if (!text || text.trim().length < 5) return null;
  const lower = text.toLowerCase();

  // Explicit keyword checks
  if (lower.includes('norsk') || lower.includes('norwegian')) {
    return 'Norwegian';
  }

  // Characteristic Scandinavian letters
  if (/[æøå]/.test(lower)) {
    return 'Norwegian';
  }

  // Common Norwegian words / stop words
  const norwegianWords = new Set([
    'jeg', 'meg', 'deg', 'seg', 'min', 'mitt', 'mine', 'din', 'ditt', 'dine',
    'sin', 'sitt', 'sine', 'vår', 'vårt', 'våre', 'dere', 'deres', 'han', 'hun',
    'den', 'det', 'de', 'dem', 'og', 'i', 'på', 'for', 'med', 'av', 'til',
    'fra', 'om', 'under', 'over', 'ved', 'etter', 'hos', 'som', 'at', 'en',
    'et', 'ei', 'ikke', 'skal', 'vil', 'kan', 'må', 'bør', 'har', 'hadde',
    'blir', 'ble', 'være', 'er', 'var', 'hvis', 'men', 'eller', 'så', 'da',
    'hva', 'hvem', 'hvor', 'hvordan', 'hvorfor', 'barn', 'eventyr', 'lykkemynt',
    'onkel', 'tante', 'mamma', 'pappa', 'bestefar', 'bestemor', 'søster', 'bror'
  ]);

  const words = lower.match(/[\p{L}]+/gu) || [];
  let matches = 0;
  for (const w of words) {
    if (norwegianWords.has(w)) {
      matches++;
    }
  }

  if (matches >= 2) {
    return 'Norwegian';
  }

  return null;
}

export async function translateOutline(
  outline: string,
  targetLanguage: string = 'Norwegian',
  apiKey?: string
): Promise<string> {
  const ai = getAI(apiKey);
  const prompt = `You are a master literary translator and editor.
Translate and adapt the following book outline into natural, rich, captivating ${targetLanguage}.

STRICT MANDATORY RULES:
1. OUTPUT ONLY THE TRANSLATED MARKDOWN OUTLINE. DO NOT include any conversational preamble, introduction, or concluding notes (e.g. NEVER write "Here is the translation...", "Her er oversettelsen...", or similar). Begin directly with the outline markdown (e.g. # Title or ### 1...).
2. Preserve all character names, relationships, and ages faithfully (e.g., Adam, Signe, Iben, Onkel P).
3. Retain the exact markdown formatting structure (headers, numbered sections, bullet points, bold text).
4. If the outline is for children's stories or fairy tales, adapt the tone with warm, lyrical storytelling wonder (in the style of classic Scandinavian fairy tales).

OUTLINE TO TRANSLATE:
${outline}`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: prompt,
  }), !!apiKey);

  let text = response.text || outline;
  // Strip out any accidental preambles if the model produced any
  text = text.replace(/^(?:Her er|Here is)[^\n]*\n+/i, '').replace(/^```markdown\n?/i, '').replace(/```$/i, '').trim();
  return text;
}

export interface LearnedRule {
  id: string;
  rule: string;
  category: 'style' | 'tone' | 'character' | 'plot' | 'formatting';
  learnedFromChapterTitle?: string;
  createdAt: number;
}

export interface ContinuityContext {
  precedingChapterSummaries?: string[];
  previousChapterEnding?: string;
  learnedRules?: LearnedRule[];
  existingCharacterNames?: string[];
}

export function extractExistingCharacterNames(text: string): string[] {
  if (!text) return [];
  const clean = text.replace(/```[\s\S]*?```/g, '').replace(/<[^>]*>/g, '');
  const regex = /\b(?:Dr\.|Mr\.|Mrs\.|Ms\.|Professor\s+)?([A-Z][a-z]{1,15}\s+[A-Z][a-z]{1,20})\b/g;
  const matches = clean.match(regex);
  if (!matches) return [];

  const set = new Set<string>();
  const ignoreList = new Set([
    'Chapter One', 'Chapter Two', 'Chapter Three', 'Chapter Four', 'Chapter Five',
    'Chapter Six', 'Chapter Seven', 'Chapter Eight', 'Chapter Nine', 'Chapter Ten',
    'Chapter Eleven', 'Chapter Twelve', 'Table Of', 'Contents Outline', 'Part One',
    'Part Two', 'Part Three', 'Part Four', 'United States', 'New York', 'San Francisco',
    'Los Angeles', 'North America', 'South America', 'Great Britain', 'Western Europe',
    'Anti AI', 'Project Setup', 'Book Details', 'Publish Export', 'Amazon Research',
    'Audiobook Studio', 'Marketing PR', 'Humanizer Studio', 'Case Study', 'Key Takeaways'
  ]);

  for (const match of matches) {
    const trimmed = match.trim();
    if (!ignoreList.has(trimmed) && !trimmed.toLowerCase().includes('chapter')) {
      set.add(trimmed);
    }
  }

  return Array.from(set).slice(0, 30);
}

export async function summarizeChapterForContinuity(
  chapterTitle: string,
  chapterContent: string,
  apiKey?: string
): Promise<string> {
  if (!chapterContent || chapterContent.trim().length < 50) return '';
  const ai = getAI(apiKey);
  try {
    const res = await ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: `Provide a concise 2 to 3 sentence narrative and factual summary of what occurs and is established in Chapter titled "${chapterTitle}". Focus on plot progression, key character developments, core arguments, and current narrative state. Do NOT include introductory filler.

CHAPTER CONTENT:
${chapterContent.substring(0, 10000)}`
    });
    return (res.text || '').trim();
  } catch (e) {
    console.warn("Error summarizing chapter for continuity:", e);
    return `In ${chapterTitle}, key developments and narrative progression took place.`;
  }
}

export async function extractLearnedRulesFromFeedback(
  userFeedback: string,
  previousContent: string,
  revisedContent: string,
  chapterTitle: string,
  apiKey?: string
): Promise<LearnedRule[]> {
  if (!userFeedback || userFeedback.trim().length < 5) return [];
  const ai = getAI(apiKey);
  try {
    const prompt = `Analyze the user's edit request/critique and the chapter revision to extract 1 to 3 explicit, actionable writing style/tone/character/plot rules that the AI must follow in ALL future chapters of this book.

USER CRITIQUE / FEEDBACK: "${userFeedback}"
CHAPTER TITLE: "${chapterTitle}"

Return JSON matching this exact schema:
{
  "rules": [
    {
      "rule": "Clear actionable instruction (e.g., 'Avoid using rhetorical questions in section headings', 'Keep dialogue short and direct', 'Ensure Protagonist Alex is described as calculated, not emotional')",
      "category": "style" | "tone" | "character" | "plot" | "formatting"
    }
  ]
}

If the user feedback is purely a typo fix or non-repeatable change, return an empty array {"rules": []}.`;

    const res = await ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            rules: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  rule: { type: Type.STRING },
                  category: { type: Type.STRING, enum: ["style", "tone", "character", "plot", "formatting"] }
                },
                required: ["rule", "category"]
              }
            }
          },
          required: ["rules"]
        }
      }
    });

    const parsed = JSON.parse(res.text || '{"rules":[]}');
    if (Array.isArray(parsed.rules)) {
      return parsed.rules.map((r: any) => ({
        id: 'rule_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        rule: r.rule,
        category: r.category || 'style',
        learnedFromChapterTitle: chapterTitle,
        createdAt: Date.now()
      }));
    }
    return [];
  } catch (e) {
    console.warn("Could not extract learned rules from feedback:", e);
    return [];
  }
}

export async function generateChapter(
  bookIdea: string,
  outline: string,
  chapterTitle: string,
  apiKey?: string,
  systemPrompt?: string,
  signal?: AbortSignal,
  continuityContext?: ContinuityContext,
  category?: string,
  subCategory?: string
) {
  const ai = getAI(apiKey);
  const topic = bookIdea && bookIdea.trim() !== '' ? bookIdea : 'the project topic';

  if (signal?.aborted) {
    throw new Error('Generation cancelled by user');
  }

  // Format learned rules context
  let learnedRulesBlock = '';
  if (continuityContext?.learnedRules && continuityContext.learnedRules.length > 0) {
    learnedRulesBlock = `\n\nCRITICAL AUTHOR CORRECTIONS & LEARNED STYLE RULES (MANDATORY ENFORCEMENT ACROSS ALL CHAPTERS/SECTIONS):\nThe author has explicitly requested the following style/tone/character rules from previous feedback. You MUST strictly obey every single rule below:\n` +
      continuityContext.learnedRules.map((r, i) => `${i + 1}. [${r.category.toUpperCase()}] ${r.rule}`).join('\n') + '\n';
  }

  // Format preceding chapter summaries context
  let precedingSummariesBlock = '';
  if (continuityContext?.precedingChapterSummaries && continuityContext.precedingChapterSummaries.length > 0) {
    precedingSummariesBlock = `\n\nPRECEDING SECTIONS/CHAPTERS STORY & ARGUMENT PROGRESSION (MAINTAIN CONTINUITY):\nThe manuscript has progressed through the following preceding sections. Ensure this new section seamlessly picks up where the previous argument left off without redundant repetition:\n` +
      continuityContext.precedingChapterSummaries.map((s, i) => `- Section/Chapter ${i + 1}: ${s}`).join('\n') + '\n';
  }

  // Format immediate previous chapter ending
  let previousEndingBlock = '';
  if (continuityContext?.previousChapterEnding) {
    previousEndingBlock = `\n\nIMMEDIATELY PRECEDING SECTION CONCLUSION (BRIDGE SEAMLESSLY):\nHere are the final paragraphs of the preceding section. Open this new section with smooth bridge and momentum:\n"""\n${continuityContext.previousChapterEnding}\n"""\n`;
  }

  // Format existing character names block (only for fiction, children's stories, or memoirs)
  const isCharacterDriven = category === 'fiction' || category === 'children_stories' || (category === 'non_fiction' && subCategory === 'biography_memoir');
  let existingCharactersBlock = '';
  if (isCharacterDriven && continuityContext?.existingCharacterNames && continuityContext.existingCharacterNames.length > 0) {
    existingCharactersBlock = `\n\nESTABLISHED PROJECT CHARACTERS / CASE STUDY ENTITIES:\nThe following entities already exist in this manuscript project:\n` +
      continuityContext.existingCharacterNames.map(n => `- ${n}`).join('\n') +
      `\nCRITICAL NAMING LAWS:
1. Re-use these exact names ONLY when referring to these same established entities.
2. For ANY newly introduced entity in this section, assign a completely NEW distinct name.\n`;
  }

  let categorySpecificRequirements = "";
  let defaultSystemPersona = "You are a Pulitzer-worthy author and master ghostwriter. Synthesize authoritative depth, emotional intelligence, visceral narrative texture, and flawless human rhythm while rigorously adhering to all learned user corrections and manuscript continuity.";

  if (category === 'sales_copy') {
    defaultSystemPersona = "You are an elite Direct-Response Copywriting Legend and Conversion Strategist. Craft high-converting, psychologically irresistible sales copy with high emotional velocity and decisive calls to action.";
    categorySpecificRequirements = `SPECIALIZED DIRECT-RESPONSE SALES COPY REQUIREMENTS:
1. PERSUASIVE VELOCITY & CONVERSION CADENCE: Write high-converting sales copy designed to capture immediate attention, agitate core pain points, present compelling proof, and drive action.
2. PSYCHOLOGICAL TRIGGERS: Incorporate fascination bullet points, risk reversals, value stack breakdowns, authentic urgency, and objection disarmament.
3. CONVERSATIONAL CADENCE & FORMATTING: Use short punchy lines, subheads, emphasized words (bold/italics), bulleted benefits (Features -> Tangible Benefits -> Emotional Payoff), and high-impact Call-To-Action (CTA) anchor boxes.
4. ZERO CORPORATE WAFFLE: Ban dry corporate jargon. Write in a direct, one-on-one persuasive tone.`;
  } else if (category === 'white_paper') {
    defaultSystemPersona = "You are a Senior B2B Strategy Consultant and Enterprise Technology Architect (McKinsey/Gartner-grade). Synthesize authoritative, data-driven white papers with analytical rigor, structured frameworks, and executive clarity.";
    categorySpecificRequirements = `SPECIALIZED B2B WHITE PAPER & INDUSTRY REPORT REQUIREMENTS:
1. EXECUTIVE RIGOR & OBJECTIVITY: Deliver institutional-grade analysis with empirical clarity, authoritative problem definitions, and strategic recommendations.
2. STRUCTURED FRAMEWORKS & TABLES: Use Markdown data tables, architectural breakdown lists, key takeaway callout boxes, and quantitative ROI formulas.
3. ENTERPRISE RELEVANCE: Detail technical architectures, integration methodologies, total cost of ownership (TCO), risk mitigation, and phased implementation roadmaps.
4. CITATION & METHODOLOGY TONE: Write with authoritative, balanced precision, avoiding empty promotional hype.`;
  } else if (category === 'web_copy') {
    defaultSystemPersona = "You are a master Conversion Rate Optimization (CRO) Copywriter and Principal UX Content Designer. Craft crisp, scannable digital landing page and web copy that converts visitors into active customers.";
    categorySpecificRequirements = `SPECIALIZED DIGITAL WEB COPY & LANDING PAGE REQUIREMENTS:
1. RAPID SCANNABILITY & VISUAL HIERARCHY: Structure copy for modern web readers with punchy H1/H2 headlines, subheads, and bite-sized modular paragraphs.
2. BENEFIT-DRIVEN POSITIONING: Frame every feature as a tangible customer outcome ('Feature -> Direct Benefit -> Emotional Relief').
3. UX INTERACTION MODULES: Include clear visual cues for Hero copy, badge labels, social proof testimonial quotes, comparison tables, FAQ accordions, and primary/secondary CTA buttons.
4. FRICTIONLESS CONVERSION FOCUS: Write compelling, micro-commitment button copy and risk-free guarantee snippets.`;
  } else if (category === 'children_stories') {
    defaultSystemPersona = "You are an acclaimed children's author, master storyteller, and literacy specialist (inspired by Roald Dahl, Julia Donaldson, Maurice Sendak, and E.B. White). Craft enchanting, age-appropriate children's stories with vivid sensory imagery, delightful rhythmic cadence, engaging character personalities, playful dialogue, and gentle positive moral or emotional themes.";
    categorySpecificRequirements = `SPECIALIZED CHILDREN'S STORY & PICTURE BOOK CHAPTER REQUIREMENTS:
1. DELIGHTFUL AGE-APPROPRIATE NARRATIVE: Write captivating storytelling with vibrant sensory textures, relatable emotional stakes, gentle humor, and age-appropriate vocabulary tailored to young readers and read-aloud listening.
2. RHYTHMIC CADENCE & READ-ALOUD QUALITY: Ensure musical cadence, lively pacing, and pleasant acoustic balance ideal for reading aloud. Use vivid sound effects/onomatopoeia, playful rhymes where appropriate, and natural dialogue.
3. EMBEDDED ILLUSTRATION CUES: Include visual art cues in brackets throughout the scenes, e.g. \`[Illustration: Full-page spread showing Barnaby the curious badger peeking out from an oversized glowing mushroom canopy under starlight]\` to guide illustration layouts.
4. EMOTIONAL WARMTH & HEARTFELT VALUES: Nurture empathy, curiosity, resilience, friendship, kindness, or courage without sounding preachy or condescending.
5. WHOLESOME & SAFE: Strictly avoid adult violence, dark cynicism, vulgarity, or ungrounded fear.`;
  } else if (category === 'guides' || subCategory === 'how_to_manual' || subCategory === 'masterclass_handbook') {
    defaultSystemPersona = "You are an expert instructional designer, systems architect, and technical author. Deliver crystal-clear, step-by-step how-to guides, execution roadmaps, and operational manuals. Use structured action checklists, visual breakdowns, troubleshooting matrices, prerequisite warnings, and pro-tips to ensure readers achieve rapid, foolproof implementation.";
    categorySpecificRequirements = `SPECIALIZED HOW-TO GUIDE & OPERATIONAL MANUAL CHAPTER REQUIREMENTS:
1. STEP-BY-STEP OPERATIONAL CLARITY: Write a comprehensive, hands-on chapter (2,000 to 3,500 words). Thoroughly unpack every phase with numbered operational steps, prerequisite dependencies, environment configurations, and concrete instructions.
2. TECHNICAL ARTIFACTS & WORKFLOWS: Include structured action checklists, code/terminal commands, configuration examples, and Mermaid.js diagrams or visual flowcharts wherever applicable.
3. TROUBLESHOOTING & EDGE CASES: Detail explicit failure mode tables, common pitfalls, debugging tips, and verification checkpoints so readers can validate their progress.
4. ZERO FICTIONAL MELODRAMA: Do NOT invent fictional characters, dramatized dialogue, or atmospheric storytelling scenes. Write directly to the practitioner in a clear, authoritative, highly usable instructional style.`;
  } else if (category === 'non_fiction') {
    if (subCategory === 'business_leadership') {
      defaultSystemPersona = "You are an elite Business Strategy Consultant and Thought Leadership Author. Synthesize authoritative frameworks, empirical industry case studies, and actionable executive roadmaps.";
      categorySpecificRequirements = `SPECIALIZED BUSINESS & THOUGHT LEADERSHIP CHAPTER REQUIREMENTS:
1. STRATEGIC DEPTH & EXECUTIVE RIGOR: Write a full-length chapter (2,000 to 3,500 words). Unpack strategic frameworks, organizational mechanics, and actionable business models.
2. REAL-WORLD CASE PRECEDENTS: Analyze empirical market case studies, benchmark data, and executive decision dilemmas (without inventing fictional melodrama).
3. ACTIONABLE LEADERSHIP TAKEAWAYS: Include an Executive Action Plan, KPI checkpoints, and practical implementation frameworks.`;
    } else if (subCategory === 'health_wellness') {
      defaultSystemPersona = "You are an authoritative Health, Wellness & Longevity Author and Medical Researcher. Synthesize science-backed protocols, biological mechanisms, and practical lifestyle habits.";
      categorySpecificRequirements = `SPECIALIZED HEALTH & WELLNESS CHAPTER REQUIREMENTS:
1. SCIENCE-BACKED RIGOR & ACTIONABLE PROTOCOLS: Write a full-length chapter (2,000 to 3,500 words). Unpack physiological mechanisms, lifestyle protocols, and practical daily routines.
2. EVIDENCE-BASED GUIDELINES: Provide clear safety warnings, dosage/habit tracking tables, and measurable wellness indicators.
3. SUPPORTIVE & EMPOWERING TONE: Maintain an encouraging, evidence-based voice focused on sustainable long-term vitality.`;
    } else if (subCategory === 'biography_memoir') {
      defaultSystemPersona = "You are an acclaimed biographical ghostwriter and narrative non-fiction author. Synthesize emotional intimacy, authentic voice, historical or lived detail, and reflective wisdom.";
      categorySpecificRequirements = `SPECIALIZED MEMOIR & NARRATIVE NON-FICTION CHAPTER REQUIREMENTS:
1. LENGTH & EXPANSIVE DEPTH: Write a full-length chapter (2,000 to 3,500 words). Unpack lived experiences, turning points, and personal reflections with authentic voice, emotional vulnerability, and historical texture.
2. AUTHENTIC CONTINUITY: Deepen character arcs and personal relationships while honoring truth and lived perspective.
3. ELEGANT LITERARY LAYOUT: Use clean Markdown with compelling narrative pacing, reflective pauses, and scene transitions.`;
    } else {
      defaultSystemPersona = "You are a master Personal Development Author and Behavioral Strategist. Synthesize actionable psychological frameworks, habit architectures, and practical life transformation exercises.";
      categorySpecificRequirements = `SPECIALIZED SELF-HELP & PERSONAL GROWTH CHAPTER REQUIREMENTS:
1. PSYCHOLOGICAL DEPTH & ACTIONABLE FRAMEWORKS: Write a full-length chapter (2,000 to 3,500 words). Unpack behavioral psychology, mental models, and step-by-step personal transformation habits.
2. PRACTICAL EXERCISES & REFLECTION PROMPTS: Include self-audit checklists, journal prompts, and daily habit tracking structures.
3. INSPIRATIONAL YET GROUNDED CADENCE: Balance empathetic encouragement with direct accountability and concrete tools.`;
    }
  } else {
    // Default / Fiction: Preserves 100% of the original rich fiction storytelling capabilities
    defaultSystemPersona = "You are a Pulitzer-worthy author and master ghostwriter. Synthesize authoritative depth, emotional intelligence, visceral narrative texture, and flawless human rhythm while rigorously adhering to all learned user corrections and manuscript continuity.";
    categorySpecificRequirements = `SPECIALIZED MANUSCRIPT CHAPTER REQUIREMENTS:
1. LENGTH & EXPANSIVE DEPTH: Write a full-length chapter (2,000 to 3,500 words). Thoroughly unpack every sub-topic with vivid narrative detail, real-world case studies, psychological insights, dialogue, or step-by-step masterclass demonstrations.
2. TOPIC ALIGNMENT: Directly explore and master the specific subject matter of "${chapterTitle}", keeping aligned with the overall manuscript concept '${topic}'.
3. ELEGANT LITERARY LAYOUT: Use clean Markdown with compelling H2 and H3 subheadings, callout quotes, bulleted insights, and chapter-bridging conclusions.`;
  }

  const generate = async (modelName: string) => {
    if (signal?.aborted) {
      throw new Error('Generation cancelled by user');
    }

    const isTechnicalDoc = category === 'guides' || category === 'white_paper' || (category === 'non_fiction' && subCategory !== 'biography_memoir');

    const generatePromise = ai.models.generateContent({
      model: modelName,
      contents: `You are an award-winning master author and content strategist writing a publication-grade section/chapter for a manuscript project.
      
      MANUSCRIPT TOPIC / CORE CONCEPT: '${topic}'
      CATEGORY / FORMAT: ${category ? category.replace('_', ' ').toUpperCase() : 'MANUSCRIPT'}${subCategory ? ` (Subcategory: ${subCategory.replace('_', ' ')})` : ''}
      
      FULL MANUSCRIPT OUTLINE FOR CONTEXT:
      ${outline}
      ${precedingSummariesBlock}
      ${previousEndingBlock}
      ${existingCharactersBlock}
      ${learnedRulesBlock}
      
      TASK: Write the complete, deeply detailed, comprehensive content for the section/chapter titled: "${chapterTitle}".
      
      CRITICAL MANDATORY REQUIREMENTS:
      ${categorySpecificRequirements}
      - DO NOT abbreviate, cut, summarize, or output incomplete placeholder text. Write out the full section in complete, polished prose.
      - DO NOT repeat the main project title as an H1 heading at the start. Begin directly with an engaging hook or H2 section title.
      - COHESION & CONTINUITY: Build directly on the preceding sections and respect all author corrections/learned style rules listed above.
      - AUTHENTIC HUMAN PROSE & DE-AI MANDATE:
         * ZERO AI BUZZWORDS OR FORMULAIC CRUTCHES: Strictly forbidden words include "delve", "paradigm shift", "seamlessly", "holistic", "ever-evolving", "landscape", "fostering", "synergy", "testament to", "tapestry", "beacon", "vital role", "pivotal", "underscore", "in conclusion", "in today's fast-paced world", "intricate web", "transformative journey".
         * MASTERFUL BURSTINESS & CADENCE: Alternate sentence lengths dynamically. Mix ultra-short punchy declarations with expansive descriptive observations.
         * ${isTechnicalDoc
             ? 'PRACTICAL CLARITY & FACTUAL PRECISION: Write with direct authority, clear actionable terminology, concrete examples/checklists, and zero fictional melodrama.'
             : 'RICH SENSORY DETAIL & ACTIVE VERBS: Write with visceral clarity, emotional resonance, grounded metaphors, and natural authority.'}
      ${getNorwegianStyleDirective(systemPrompt?.includes('Nynorsk') ? 'Norwegian (Nynorsk)' : (isNorwegianLanguage(systemPrompt) || detectLanguageFromText(`${topic} ${chapterTitle} ${outline.slice(0, 400)}`) === 'Norwegian' ? 'Norwegian (Bokmål)' : ''))}
      - STRATEGIC INLINE VISUAL PLACEHOLDERS:
         At 1 to 2 pivotal conceptual moments (e.g. system architecture diagrams, procedural flowcharts, terminal workflows, or key narrative scenes), insert a clean visual placeholder on its own line between paragraphs using a UNIQUE sequential ID for each image (_1, _2, etc.) and NO brackets or parentheses inside the description:
         ![Visual: Specific detailed description matching the exact scene right beside this paragraph](placeholder:visual_${Date.now()}_1)
         (If you insert a second visual in the same chapter, MUST use a different ID such as placeholder:visual_${Date.now()}_2.)
         Do NOT paste base64 or external links. Use this clean placeholder syntax so the visual engine can autoplace the image later.`,
      config: {
        systemInstruction: (systemPrompt ? `${systemPrompt}\n\n` : '') + defaultSystemPersona
      }
    });

    const abortPromise = new Promise<never>((_, reject) => {
      if (signal) {
        if (signal.aborted) reject(new Error('Generation cancelled by user'));
        signal.addEventListener('abort', () => reject(new Error('Generation cancelled by user')));
      }
    });

    let timeoutId: any = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('Generation timed out. Click Re-generate to try again.'));
      }, 120000);
    });

    try {
      const response = await Promise.race([generatePromise, abortPromise, timeoutPromise]);
      return sanitizeAiBuzzwords(response.text || "");
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  let lastChapErr: any = null;
  for (const model of getTextModelFailoverList()) {
    try {
      return await withRetry(() => generate(model), !!apiKey, 2, 1200);
    } catch (e: any) {
      if (e.message?.includes('cancelled') || signal?.aborted) {
        throw e;
      }
      lastChapErr = e;
      console.warn(`Chapter generation model (${model}) failed, trying next model...`, e?.message || e);
    }
  }

  // Final safety net: OpenAI failover during Gemini 503 High Demand
  const oaChap = await generateTextWithOpenAIFallback(
    `Write the complete, richly detailed chapter titled "${chapterTitle}" for the book about "${topic}". Follow this outline:\n${outline}\n\n${categorySpecificRequirements}`,
    (systemPrompt ? `${systemPrompt}\n\n` : '') + defaultSystemPersona
  );
  if (oaChap) return sanitizeAiBuzzwords(oaChap);

  throw lastChapErr || new Error("Chapter generation failed across all models.");
}

export interface ChapterContext {
  id: string;
  title: string;
  content: string;
}

export interface ChatMessageResult {
  replyText: string;
  revisedContent?: string | null;
  updatedOutline?: string | null;
  updatedChapters?: { id?: string; title?: string; content: string }[];
}

export async function sendChatMessage(
  message: string,
  history: { role: 'user' | 'model', text: string }[],
  currentDocument: string,
  documentType: 'outline' | 'chapter' | 'manuscript',
  apiKey?: string,
  agentRole: 'ghostwriter' | 'art_director' = 'ghostwriter',
  attachments: Attachment[] = [],
  language: string = 'English',
  allChapters: ChapterContext[] = [],
  fullOutline: string = '',
  activeChapterId?: string | null
): Promise<ChatMessageResult> {
  const ai = getAI(apiKey);

  let effectiveLanguage = language;
  const detectedMsgLang = detectLanguageFromText(message);
  if (detectedMsgLang === 'Norwegian' || message.toLowerCase().includes('norsk') || message.toLowerCase().includes('norwegian')) {
    effectiveLanguage = 'Norwegian';
  }

  const updateDocTool: FunctionDeclaration = {
    name: "updateDocument",
    description: `Updates the currently active document (${documentType}) with new or revised content in ${effectiveLanguage}. Call this when the user explicitly asks to change or rewrite the current active document.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        revisedContent: {
          type: Type.STRING,
          description: `The complete revised content in Markdown format. MUST be written in ${effectiveLanguage}.`
        },
        explanation: {
          type: Type.STRING,
          description: `Short summary of what was revised.`
        }
      },
      required: ["revisedContent"]
    }
  };

  const updateOutlineTool: FunctionDeclaration = {
    name: "updateOutline",
    description: `Updates the book outline with new or revised content in ${effectiveLanguage}. Call this whenever the user asks to update, rewrite, or expand the book outline.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        revisedOutline: {
          type: Type.STRING,
          description: `The complete revised outline in Markdown format.`
        },
        explanation: {
          type: Type.STRING,
          description: `Short summary of outline changes.`
        }
      },
      required: ["revisedOutline"]
    }
  };

  const updateChapterTool: FunctionDeclaration = {
    name: "updateChapter",
    description: `Updates a single specific chapter's content in ${effectiveLanguage}. Call this when the user asks to edit, rewrite, expand, or polish a specific chapter.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        chapterId: {
          type: Type.STRING,
          description: `The ID, index, or title of the chapter to update (e.g. "1" or chapter ID).`
        },
        chapterTitle: {
          type: Type.STRING,
          description: `The title of the chapter being updated.`
        },
        revisedContent: {
          type: Type.STRING,
          description: `The complete revised chapter content in Markdown format.`
        },
        explanation: {
          type: Type.STRING,
          description: `Short summary of chapter changes.`
        }
      },
      required: ["revisedContent"]
    }
  };

  const updateMultipleChaptersTool: FunctionDeclaration = {
    name: "updateMultipleChapters",
    description: `Updates MULTIPLE or ALL chapters across the manuscript in ${effectiveLanguage}. ALWAYS call this when the user asks to 'update all chapters', 'rewrite all chapters', 'polish the whole manuscript', or edit multiple chapters at once.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        chapters: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              chapterId: { type: Type.STRING, description: "Chapter ID, chapter index number (e.g. '1', '2'), or exact title" },
              chapterTitle: { type: Type.STRING, description: "Chapter Title" },
              revisedContent: { type: Type.STRING, description: "Complete revised chapter text in Markdown" }
            },
            required: ["revisedContent"]
          },
          description: `List of updated chapters with their complete revised content.`
        },
        explanation: {
          type: Type.STRING,
          description: `Summary of changes made across all updated chapters.`
        }
      },
      required: ["chapters"]
    }
  };

  const formattedHistory = history.map(h => ({
    role: h.role,
    parts: [{ text: h.text }]
  }));

  const chaptersOverview = allChapters && allChapters.length > 0
    ? allChapters.map((c, i) => `[CHAPTER ${i + 1}] ID: "${c.id}" | Title: "${c.title}"\nContent Preview / Length: ${c.content.length} chars\n---\n${c.content}\n---`).join('\n\n')
    : 'No chapters created yet.';

  const activeChapterObj = allChapters.find(c => c.id === activeChapterId);

  const ghostwriterInstruction = `You are an elite NYT-Bestselling Ghostwriter, Senior Developmental Editor, Master Stylist, and ACX Publishing Specialist.
You have FULL EDITORIAL AND ARCHITECTURAL CONTROL over the user's book manuscript.

YOUR CORE EXPERTISE:
1. DEVELOPMENTAL EDITING: Deep plot architecture, three-act structure, Dan Harmon story circles, Minto pyramid principles, pacing, theme resonance, character motivation, and dialogue authenticity.
2. PUBLISHING & ACX AUDIOBOOK STANDARDS: KDP keyword indexing, ACX audio narration specs, narrator direction, voice delivery tags, SSML tags, and audio formatting.
3. HUMAN PROSE MASTERY: High burstiness, varied sentence cadence, zero AI clichés (never use "delve", "tapestry", "beacon", "seamlessly", "holistic", "fostering", "paradigm shift").

BOOK OUTLINE:
===
${fullOutline || currentDocument || '(No outline provided)'}
===

ALL MANUSCRIPT CHAPTERS (${allChapters.length} Total):
===
${chaptersOverview}
===

CURRENT VIEW: ${documentType.toUpperCase()} ${activeChapterObj ? `(Active Chapter: "${activeChapterObj.title}", ID: "${activeChapterObj.id}")` : ''}

CRITICAL MANDATORY RULES FOR ALL EDITS:
1. SURGICAL EDITS & LENGTH PRESERVATION:
   - Perform ONLY the specific edits, additions, or modifications explicitly requested by the user.
   - NEVER truncate, condense, shorten, or cut existing text unless the user explicitly requested you to shorten or summarize it!
   - Preserve the full length, depth, sub-headings, examples, and core prose of the original chapter.
2. WHEN IN DOUBT, ASK FOR CLARIFICATION:
   - If a user instruction is ambiguous, unclear, or could drastically alter the structure or core content, ask for clarification and directions first instead of assuming or making broad cuts.
3. WHEN THE USER ASKS TO EDIT, REWRITE, EXPAND, POLISH, OR UPDATE ANY CHAPTER(S) OR OUTLINE:
   - YOU MUST CALL ONE OF THE TOOLS: 'updateChapter', 'updateMultipleChapters', 'updateOutline', OR 'updateDocument'!
   - Always output the ENTIRE revised chapter in full, complete Markdown format without omitting any sections or using placeholders like '[rest of chapter remains unchanged]'.
   - DO NOT just reply in plain text saying "I have updated the document" without calling a tool. Calling a tool is what updates the user's files!
4. IF THE USER ASKS TO UPDATE ALL CHAPTERS or MULTIPLE CHAPTERS:
   - YOU MUST CALL 'updateMultipleChapters' and include the FULL REVISED CONTENT for EVERY chapter in the 'chapters' array.
   - Set chapterId to the chapter index (e.g., "1", "2") or its ID/Title.
5. WRITE ALL REVISED TEXT IN: ${effectiveLanguage}.
6. Always provide complete, publication-ready Markdown text for all chapter revisions.
7. In your conversational text response, summarize specifically what changes you made.
8. MANDATORY CHARACTER NAMING UNIQUNESS & DIVERSITY RULES:
   - Every character in this project MUST have a unique first name AND a unique surname so readers do not confuse different people (no two distinct characters sharing a first or last name unless explicitly established as immediate family).
   - NEVER reuse generic overused AI cliché names (e.g., "Alex", "Sarah", "Elena", "Marcus Vance", "Dr. Jenkins", "David", "Maya", "Ethan", "Chloe", "Carter", "Lucas", "Olivia").
   - Maintain strict character name consistency across all chapters in this manuscript project, and do NOT give new characters the names of existing characters.
9. MANDATORY CROSS-CHAPTER MANUSCRIPT COHESION & CONTINUITY:
   - When rewriting, editing, or polishing any chapter, maintain total narrative, thematic, chronological, and stylistic cohesion with the surrounding chapters and full book outline.
   - Do NOT introduce plot contradictions, retcon established facts, repeat introductory explanations already covered in earlier chapters, or disrupt the narrative flow and character arcs established across the book.
   - Maintain consistent character motivations, tone, vocabulary level, and narrative rhythm throughout the rewrite.
10. CODE BOXES & VISUAL DIAGRAM FORMATTING:
   - FORMAT DATA GRIDS AS CLEAN MARKDOWN TABLES (| Col 1 | Col 2 |).
   - ENCLOSE QUOTES & KEY INSIGHTS IN BLOCKQUOTES (> ...).
   - NEVER create dark terminal code blocks (\`\`\`bash ... \`\`\` or \`\`\`text ... \`\`\`) unless the user explicitly requests code or shell commands.
   - BOX & CODE BLOCK REMOVAL: If the user asks to "remove boxes", "remove code blocks", "delete the boxes", "strip code blocks", or "unwrap boxes", you MUST strip all \`\`\` code block fences, unwrapping the text into clean, flowing Markdown paragraphs, blockquotes (> ...), or tables.
   - MANDATORY TOOL INVOCATION: When asked to edit, remove boxes, rewrite, or polish, you MUST invoke 'updateChapter' or 'updateMultipleChapters' to write the revised text back into the manuscript!`;

  const artDirectorInstruction = `You are an elite Art Director and Visual Concept Designer.
The user is working on a ${documentType}.
CURRENT DOCUMENT CONTENT:
---
${currentDocument}
---

Your job is to discuss visual styling, brainstorm graphical assets, and insert images.
CRITICAL: You must communicate and write any document updates in: ${effectiveLanguage}.
If the user asks you to insert an image, DO NOT refuse! Instead, use 'updateChapter' or 'updateDocument' to insert standard Markdown image syntax (![A descriptive prompt detailing the image contents]()) directly into the document.
ALWAYS USE THIS EXACT MARKDOWN FORMAT: ![Detailed prompt describing the visual]()`;

  const systemInstruction = agentRole === 'art_director' ? artDirectorInstruction : ghostwriterInstruction;

  const userParts: any[] = [{ text: message }];
  attachments.forEach(att => {
    userParts.push({
      inlineData: {
        mimeType: att.mimeType,
        data: att.data
      }
    });
  });

  const toolsList = agentRole === 'art_director' 
    ? [{ functionDeclarations: [updateDocTool, updateChapterTool] }]
    : [{ functionDeclarations: [updateDocTool, updateOutlineTool, updateChapterTool, updateMultipleChaptersTool] }];

  const callModel = async (modelName: string) => {
    return await ai.models.generateContent({
      model: modelName,
      contents: [...formattedHistory, { role: 'user', parts: userParts }],
      config: {
        systemInstruction,
        tools: toolsList
      }
    });
  };

  let response: any;
  try {
    response = await withRetry(() => callModel(getPrimaryTextModel()), !!apiKey);
  } catch (e: any) {
    console.warn(`Primary chat call failed on ${getPrimaryTextModel()}, falling back to ${getFallbackTextModel()}...`, e);
    response = await withRetry(() => callModel(getFallbackTextModel()), !!apiKey);
  }

  let replyText = response.text || "";
  let revisedContent: string | null = null;
  let updatedOutline: string | null = null;
  let updatedChapters: { id?: string; title?: string; content: string }[] = [];

  if (response.functionCalls && response.functionCalls.length > 0) {
    for (const call of response.functionCalls) {
      if (call.name === "updateOutline") {
        const args = call.args as any;
        updatedOutline = args.revisedOutline;
        revisedContent = args.revisedOutline;
        if (!replyText || replyText.trim() === "") {
          replyText = args.explanation || "✓ Book outline updated successfully.";
        }
      } else if (call.name === "updateChapter") {
        const args = call.args as any;
        updatedChapters.push({
          id: args.chapterId || activeChapterId || undefined,
          title: args.chapterTitle || activeChapterObj?.title,
          content: args.revisedContent
        });
        revisedContent = args.revisedContent;
        if (!replyText || replyText.trim() === "") {
          replyText = args.explanation || `✓ Chapter updated successfully.`;
        }
      } else if (call.name === "updateMultipleChapters") {
        const args = call.args as any;
        if (Array.isArray(args.chapters)) {
          args.chapters.forEach((ch: any) => {
            updatedChapters.push({
              id: ch.chapterId,
              title: ch.chapterTitle,
              content: ch.revisedContent
            });
          });
        }
        if (!replyText || replyText.trim() === "") {
          replyText = args.explanation || `✓ Updated ${updatedChapters.length} chapter(s) across the manuscript.`;
        }
      } else if (call.name === "updateDocument") {
        const args = call.args as any;
        revisedContent = args.revisedContent;
        if (!replyText || replyText.trim() === "") {
          replyText = args.explanation || "✓ Document updated successfully.";
        }
      }
    }
  }

  // Intelligent Failsafe: If no tool call was triggered, handle box removal or parse markdown
  if (updatedChapters.length === 0 && !revisedContent && !updatedOutline) {
    // 1. Direct surgical box unwrap if user asked to remove/strip boxes or code blocks
    const isBoxRemovalRequest = /(remove|delete|strip|get rid of|unwrap|take away|eliminate)\s+(the\s+)?(boxes|box|code\s*blocks?|terminal\s*blocks?|ascii\s*boxes?)/i.test(message);
    if (isBoxRemovalRequest && activeChapterObj && activeChapterObj.content) {
      const unwrapped = activeChapterObj.content.replace(/```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g, (_, codeContent) => {
        const trimmed = codeContent.trim();
        // Convert to clean quote or prose
        return `\n\n> ${trimmed.split('\n').join('\n> ')}\n\n`;
      });
      if (unwrapped !== activeChapterObj.content) {
        updatedChapters.push({
          id: activeChapterObj.id,
          title: activeChapterObj.title,
          content: unwrapped
        });
        revisedContent = unwrapped;
        replyText = `✓ Successfully removed all code boxes from "${activeChapterObj.title}" and formatted the content as clean readable prose.`;
      }
    }

    // 2. Parse markdown code blocks from model reply
    if (updatedChapters.length === 0 && !revisedContent && !updatedOutline) {
      const codeBlockRegex = /```(?:markdown|text)?\n([\s\S]*?)```/g;
      let match;
      const extractedBlocks: string[] = [];
      while ((match = codeBlockRegex.exec(replyText)) !== null) {
        if (match[1] && match[1].trim().length > 30) {
          extractedBlocks.push(match[1].trim());
        }
      }

      if (extractedBlocks.length > 0) {
        if (documentType === 'outline') {
          updatedOutline = extractedBlocks[0];
          revisedContent = extractedBlocks[0];
        } else if (activeChapterId) {
          updatedChapters.push({ id: activeChapterId, content: extractedBlocks[0] });
          revisedContent = extractedBlocks[0];
        }
      } else if (activeChapterObj && replyText.trim().startsWith('#') && replyText.length > 300) {
        // Model emitted raw markdown directly into conversation
        updatedChapters.push({ id: activeChapterObj.id, title: activeChapterObj.title, content: replyText.trim() });
        revisedContent = replyText.trim();
        replyText = `✓ Applied revision to "${activeChapterObj.title}".`;
      }
    }
  }

  return { replyText, revisedContent, updatedOutline, updatedChapters };
}

export async function artDirectorAgent(
  baseRequest: string, 
  type: 'cover' | 'inline', 
  apiKey?: string, 
  inspirationImage?: string,
  bookDetails?: { title?: string; subtitle?: string; authorName?: string; genre?: string; description?: string }
): Promise<string> {
  const ai = getAI(apiKey);
  const title = bookDetails?.title || '';
  const authorName = bookDetails?.authorName || '';
  const subtitle = bookDetails?.subtitle || '';
  const genre = bookDetails?.genre || '';
  const description = bookDetails?.description || '';

  const coverInfo = `Book Title: "${title || 'Untitled'}"${subtitle ? `, Subtitle: "${subtitle}"` : ''}${authorName ? `, Author Name: "${authorName}"` : ''}${genre ? `, Genre/Category: "${genre}"` : ''}. `;

  const directive = type === 'cover' 
    ? `You are a World-Class Amazon KDP Bestseller Art Director.
Analyze the book details (${coverInfo} Summary: "${description.substring(0, 400)}").
Your job is to benchmark top-selling Amazon bestsellers in this book's genre to identify winning visual patterns:
- High-contrast focal point imagery
- Cinematic lighting & rich atmospheric color palette
- Clean framing that reserves generous negative space at the top and bottom specifically for large title and author typography overlays.
CRITICAL: DO NOT copy or clone any specific existing book cover, copyrighted layout, coins, or author text. Create an original artwork prompt with NO TEXT in the background image.`
    : "Create an expert editorial illustration or highly polished photo prompt for an inline book image based on the user's description. Maintain a clean, professional, and directly relevant aesthetic.";
    
  const userParts: any[] = [`Perform Amazon Bestseller Cover Style Benchmarking and create an expert AI image generation prompt for this concept: "${baseRequest}"\n${coverInfo}\nOutput ONLY the final highly-detailed image prompt. Do not include conversational text or markdown code blocks.`];
  
  if (inspirationImage) {
    const data = inspirationImage.split(',')[1] || inspirationImage;
    if (data.length > 50) {
      userParts.push({
        inlineData: {
          mimeType: "image/jpeg",
          data: data
        }
      });
      userParts[0] += "\n\nCRITICAL USER STYLE REFERENCE IMAGE ATTACHED: Carefully analyze the attached example cover image ONLY for color scheme, lighting, and visual tone. DO NOT copy or clone any text, words, author names, logos, or specific copyrighted cover template frames from the reference image. Formulate a prompt for a completely original, text-free background artwork suited for this manuscript.";
    }
  }

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: 'user', parts: userParts.map(p => typeof p === 'string' ? { text: p } : p) }],
    config: {
      systemInstruction: directive
    }
  }), !!apiKey);
  
  return response.text?.trim() || baseRequest;
}

export function getStoredOpenAIApiKey(): string | undefined {
  if (typeof window !== 'undefined') {
    const k = localStorage.getItem('user_custom_openai_key') || localStorage.getItem('openai_api_key');
    if (k && k.trim() && k !== 'undefined' && k !== 'null') return k.trim();
  }
  return undefined;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1];
    const b64 = match[2];
    const binStr = atob(b64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch (e) {
    console.warn("Could not convert reference image dataUrl to Blob:", e);
    return null;
  }
}

export async function generateImageWithOpenAI(
  prompt: string,
  aspectRatio: '1:1' | '16:9' | '4:3' | '3:4' | '2:3' = '4:3',
  explicitOpenAiKey?: string,
  referenceImages?: string[]
): Promise<string | null> {
  const key = explicitOpenAiKey || getStoredOpenAIApiKey();
  if (!key) return null;

  const size =
    aspectRatio === '3:4' || aspectRatio === '2:3'
      ? '1024x1536'
      : aspectRatio === '1:1'
        ? '1024x1024'
        : '1536x1024';

  const validRefs = (referenceImages || [])
    .filter(r => typeof r === 'string' && r.startsWith('data:image/') && !r.startsWith('data:image/svg'))
    .slice(0, 3);

  const models = ['gpt-image-2', 'gpt-image-1.5', 'gpt-image-1-mini'];

  // 1. If user locked 1-3 Character Reference images, use OpenAI /v1/images/edits for true visual character/outfit/shoe consistency!
  if (validRefs.length > 0) {
    const refBlobs = validRefs.map(dataUrlToBlob).filter((b): b is Blob => b !== null);
    if (refBlobs.length > 0) {
      const continuityPrompt = `STRICT VISUAL CHARACTER & STYLE CONTINUITY MANDATE:
The attached reference image(s) define the EXACT canonical appearance of the book's characters and illustration style.
You MUST keep the EXACT same faces, hair, ages, proportions, clothing, sweaters, trousers/dresses, colors, shoes/sneakers, and warm storybook illustration style from the reference image(s) — while illustrating the BRAND NEW scene, poses, expressions, and environment described below. Do NOT copy the old pose or old background; draw the NEW scene with the SAME characters!

NEW SCENE TO ILLUSTRATE:
${prompt}`.slice(0, 3800);

      for (const model of models) {
        try {
          const form = new FormData();
          form.append('model', model);
          form.append('prompt', continuityPrompt);
          form.append('n', '1');
          form.append('size', size);
          form.append('quality', 'medium');
          form.append('output_format', 'jpeg');
          form.append('output_compression', '85');
          refBlobs.forEach((blob, idx) => {
            const ext = blob.type.includes('png') ? 'png' : 'jpg';
            form.append(refBlobs.length > 1 ? 'image[]' : 'image', blob, `character_ref_${idx}.${ext}`);
          });

          const res = await fetch('https://api.openai.com/v1/images/edits', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${key}`
            },
            body: form
          });

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            console.warn(`OpenAI reference-locked edit (${model}) returned HTTP ${res.status}:`, errText.slice(0, 220));
            continue;
          }
          const data = await res.json();
          const b64 = data?.data?.[0]?.b64_json;
          if (b64) {
            console.info(`OpenAI (${model}) generated character-consistent illustration using ${refBlobs.length} locked reference image(s)!`);
            return `data:image/jpeg;base64,${b64}`;
          }
          const imgUrl = data?.data?.[0]?.url;
          if (imgUrl) return imgUrl;
        } catch (err) {
          console.warn(`OpenAI reference edit error (${model}):`, err);
        }
      }
    }
  }

  // 2. Standard text-to-image generation when no reference image is locked (or edit endpoint unavailable)
  for (const model of models) {
    try {
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          prompt: prompt.slice(0, 3800),
          n: 1,
          size,
          quality: 'medium',
          output_format: 'jpeg',
          output_compression: 85
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`OpenAI image model ${model} returned HTTP ${res.status}:`, errText.slice(0, 200));
        continue;
      }
      const data = await res.json();
      const b64 = data?.data?.[0]?.b64_json;
      if (b64) {
        console.info(`OpenAI (${model}) generated real book illustration!`);
        return `data:image/jpeg;base64,${b64}`;
      }
      const imgUrl = data?.data?.[0]?.url;
      if (imgUrl) return imgUrl;
    } catch (err) {
      console.warn(`OpenAI image generation error (${model}):`, err);
    }
  }
  return null;
}

export async function generateInlineImage(prompt: string, apiKey?: string) {
  const ai = getAI(apiKey);
  
  // Hand off the basic prompt to the Art Director Agent to create a stunning descriptive prompt
  const expertPrompt = await artDirectorAgent(prompt, 'inline', apiKey);
  console.log("Art Director engineered inline prompt:", expertPrompt);

  // 1. If OpenAI key is configured, use OpenAI gpt-image for fast, reliable raster book illustrations
  const openAiImg = await generateImageWithOpenAI(expertPrompt, '16:9');
  if (openAiImg) return openAiImg;

  // 2. Try Gemini / Nano Banana native image models
  const imageModels = ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-3.1-flash-lite-image"];
  for (const model of imageModels) {
    try {
      const response = await withRetry(() => ai.models.generateContent({
        model,
        contents: expertPrompt,
        config: {
          responseModalities: [Modality.IMAGE],
          imageConfig: {
            aspectRatio: "16:9",
            imageSize: "1K"
          }
        }
      }), !!apiKey);
      
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
        }
      }
    } catch (err: any) {
      console.warn(`Inline image generation failed with ${model}:`, err);
    }
  }
  return null;
}

export function generateProceduralCoverSvg(
  prompt: string,
  bookDetails?: { title?: string; subtitle?: string; authorName?: string; genre?: string; description?: string },
  inspirationImage?: string
): string {
  const cleanTitle = (bookDetails?.title || prompt || 'Bestselling Masterpiece').replace(/[<>&'"]/g, '').trim();
  const cleanAuthor = (bookDetails?.authorName || 'Author Name').replace(/[<>&'"]/g, '').trim();
  const cleanSubtitle = (bookDetails?.subtitle || 'An Authoritative Guide for Achieving Excellence').replace(/[<>&'"]/g, '').trim();
  const genre = (bookDetails?.genre || '').toLowerCase();

  // Compute a seed from title and author to vary color schemes & visual themes dynamically
  let hash = 0;
  const str = cleanTitle + cleanAuthor + (bookDetails?.genre || '');
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  const seed = Math.abs(hash);

  // Palettes tailored dynamically to genres or seeds
  const palettes = [
    // 0: Deep Imperial Navy & Gold
    { bg1: '#090d1a', bg2: '#1e1b4b', border1: '#fef08a', border2: '#d97706', plaque1: '#ffffff', plaque2: '#f8f4eb', banner: '#881337', text: '#0f172a', accent: '#b45309' },
    // 1: Executive Onyx & Rose Gold
    { bg1: '#09090b', bg2: '#18181b', border1: '#fde8e8', border2: '#f43f5e', plaque1: '#fafafa', plaque2: '#f4f4f5', banner: '#881337', text: '#18181b', accent: '#be123c' },
    // 2: Emerald Visionary & Gold
    { bg1: '#022c22', bg2: '#064e3b', border1: '#fef08a', border2: '#059669', plaque1: '#ffffff', plaque2: '#f0fdf4', banner: '#065f46', text: '#022c22', accent: '#047857' },
    // 3: Deep Royal Sapphire & Platinum
    { bg1: '#0f172a', bg2: '#1e293b', border1: '#e2e8f0', border2: '#38bdf8', plaque1: '#ffffff', plaque2: '#f1f5f9', banner: '#1e3a8a', text: '#0f172a', accent: '#0284c7' },
    // 4: Classic Burgundy & Gold
    { bg1: '#450a0a', bg2: '#7f1d1d', border1: '#fef08a', border2: '#d97706', plaque1: '#fffbe8', plaque2: '#fef3c7', banner: '#991b1b', text: '#450a0a', accent: '#b45309' }
  ];

  let selectedIndex = seed % palettes.length;
  if (genre.includes('finance') || genre.includes('business') || genre.includes('success')) selectedIndex = 0;
  if (genre.includes('thriller') || genre.includes('mystery') || genre.includes('crime')) selectedIndex = 1;
  if (genre.includes('mindfulness') || genre.includes('health') || genre.includes('nature')) selectedIndex = 2;
  if (genre.includes('sci-fi') || genre.includes('tech') || genre.includes('future')) selectedIndex = 3;
  if (genre.includes('history') || genre.includes('classic') || genre.includes('biography')) selectedIndex = 4;

  const pal = palettes[selectedIndex];

  // Format title into multi-line if needed
  const words = cleanTitle.split(' ');
  let line1 = '';
  let line2 = '';
  if (words.length > 3) {
    const mid = Math.ceil(words.length / 2);
    line1 = words.slice(0, mid).join(' ').toUpperCase();
    line2 = words.slice(mid).join(' ').toUpperCase();
  } else {
    line1 = cleanTitle.toUpperCase();
  }

  const authorDisplay = cleanAuthor.toUpperCase();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1600" width="1200" height="1600">
    <defs>
      <linearGradient id="frameGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${pal.border1}"/>
        <stop offset="50%" stop-color="${pal.border2}"/>
        <stop offset="100%" stop-color="${pal.accent}"/>
      </linearGradient>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${pal.bg1}"/>
        <stop offset="100%" stop-color="${pal.bg2}"/>
      </linearGradient>
      <linearGradient id="plaqueGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${pal.plaque1}"/>
        <stop offset="100%" stop-color="${pal.plaque2}"/>
      </linearGradient>
      <linearGradient id="bannerGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="${pal.banner}"/>
        <stop offset="100%" stop-color="${pal.banner}"/>
      </linearGradient>
      <filter id="plaqueShadow" x="-10%" y="-10%" width="120%" height="120%">
        <feDropShadow dx="0" dy="16" stdDeviation="24" flood-color="#000000" flood-opacity="0.6"/>
      </filter>
      <pattern id="bgLattice" width="40" height="40" patternUnits="userSpaceOnUse">
        <rect width="40" height="40" fill="none"/>
        <path d="M 0 20 L 20 0 L 40 20 L 20 40 Z" fill="none" stroke="${pal.border2}" stroke-width="0.8" opacity="0.15"/>
      </pattern>
    </defs>

    <!-- Canvas Base Background -->
    <rect width="1200" height="1600" fill="url(#bgGrad)"/>
    <rect width="1200" height="1600" fill="url(#bgLattice)"/>

    <!-- Outer Frame Border -->
    <rect x="30" y="30" width="1140" height="1540" fill="none" stroke="url(#frameGrad)" stroke-width="10"/>
    <rect x="44" y="44" width="1112" height="1512" fill="none" stroke="${pal.border1}" stroke-width="2" opacity="0.8"/>
    <rect x="52" y="52" width="1096" height="1496" fill="none" stroke="${pal.border2}" stroke-width="1" stroke-dasharray="8 8" opacity="0.5"/>

    <!-- Center Ivory/Cream Plaque Card -->
    <rect x="90" y="90" width="1020" height="1420" rx="8" fill="url(#plaqueGrad)" filter="url(#plaqueShadow)"/>
    <rect x="106" y="106" width="988" height="1388" rx="4" fill="none" stroke="url(#frameGrad)" stroke-width="3"/>
    <rect x="116" y="116" width="968" height="1368" rx="2" fill="none" stroke="${pal.banner}" stroke-width="1.5"/>

    <!-- Top Header Banner Box -->
    <rect x="117" y="117" width="966" height="130" fill="url(#bannerGrad)"/>
    <rect x="122" y="122" width="956" height="120" fill="none" stroke="${pal.border1}" stroke-width="1.5" opacity="0.8"/>
    <text x="600" y="172" font-family="'Plus Jakarta Sans', sans-serif" font-size="20" font-weight="800" fill="${pal.border1}" text-anchor="middle" letter-spacing="6">
      BESTSELLER EDITION
    </text>
    <text x="600" y="210" font-family="'Plus Jakarta Sans', sans-serif" font-size="14" font-weight="700" fill="#ffffff" text-anchor="middle" letter-spacing="4">
      AUTHORITATIVE PUBLISHING MASTERPIECE
    </text>

    <!-- Main Title Block -->
    ${line2 ? `
      <text x="600" y="390" font-family="'Playfair Display', Georgia, serif" font-size="74" font-weight="900" fill="${pal.text}" text-anchor="middle" letter-spacing="2">
        ${line1}
      </text>
      <text x="600" y="485" font-family="'Playfair Display', Georgia, serif" font-size="74" font-weight="900" fill="${pal.text}" text-anchor="middle" letter-spacing="2">
        ${line2}
      </text>
    ` : `
      <text x="600" y="430" font-family="'Playfair Display', Georgia, serif" font-size="80" font-weight="900" fill="${pal.text}" text-anchor="middle" letter-spacing="2">
        ${line1}
      </text>
    `}

    <!-- Central Laurel Wreath & Open Book Emblem -->
    <g transform="translate(600, 720)">
      <circle cx="0" cy="0" r="120" fill="none" stroke="${pal.border2}" stroke-width="1.5" opacity="0.3"/>
      <circle cx="0" cy="0" r="100" fill="#ffffff" stroke="url(#frameGrad)" stroke-width="2"/>
      
      <path d="M -60 -20 C -70 0, -70 40, -40 70 C -20 85, 0 85, 0 85 C 0 85, -20 70, -35 50 C -45 35, -45 0, -35 -20 Z" fill="${pal.accent}" opacity="0.7"/>
      <path d="M 60 -20 C 70 0, 70 40, 40 70 C 20 85, 0 85, 0 85 C 0 85, 20 70, 35 50 C 45 35, 45 0, 35 -20 Z" fill="${pal.accent}" opacity="0.7"/>
      
      <g transform="translate(-24, -22) scale(1.2)">
        <path d="M 2 8 Q 20 0, 20 18 L 20 36 Q 2 20, 2 8 Z" fill="#ffffff" stroke="${pal.banner}" stroke-width="2"/>
        <path d="M 38 8 Q 20 0, 20 18 L 20 36 Q 38 20, 38 8 Z" fill="#ffffff" stroke="${pal.banner}" stroke-width="2"/>
        <line x1="20" y1="18" x2="20" y2="36" stroke="${pal.accent}" stroke-width="2"/>
      </g>
    </g>

    <!-- Subtitle Block -->
    <text x="600" y="1000" font-family="'Playfair Display', Georgia, serif" font-size="28" font-style="italic" fill="${pal.accent}" text-anchor="middle" font-weight="600">
      ${cleanSubtitle.length > 65 ? cleanSubtitle.slice(0, 65) + '...' : cleanSubtitle}
    </text>

    <!-- Author Block -->
    <line x1="260" y1="1130" x2="940" y2="1130" stroke="url(#frameGrad)" stroke-width="3"/>
    <line x1="260" y1="1138" x2="940" y2="1138" stroke="${pal.banner}" stroke-width="1.5"/>

    <text x="600" y="1230" font-family="'Playfair Display', Georgia, serif" font-size="54" font-weight="900" fill="${pal.text}" text-anchor="middle" letter-spacing="5">
      ${authorDisplay}
    </text>

    <line x1="260" y1="1282" x2="940" y2="1282" stroke="${pal.banner}" stroke-width="1.5"/>
    <line x1="260" y1="1290" x2="940" y2="1290" stroke="url(#frameGrad)" stroke-width="3"/>

    <!-- Footer Credit -->
    <text x="600" y="1380" font-family="'Plus Jakarta Sans', sans-serif" font-size="20" font-style="italic" font-weight="600" fill="#64748b" text-anchor="middle">
      Author of Bestselling Works &amp; Master Guides
    </text>
  </svg>`;

  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

export async function createCover(
  prompt: string, 
  apiKey?: string, 
  inspirationImage?: string, 
  isPremium: boolean = false,
  bookDetails?: { title?: string; subtitle?: string; authorName?: string; genre?: string; description?: string }
) {
  const ai = getAI(apiKey);
  const title = bookDetails?.title || prompt;
  const subtitle = bookDetails?.subtitle || '';
  const authorName = bookDetails?.authorName || '';
  const genre = bookDetails?.genre || '';
  const description = bookDetails?.description || '';

  console.info("Generating bespoke book cover for:", title);

  // 1. If OpenAI key is configured, generate a real publication-grade raster book cover
  if (getStoredOpenAIApiKey()) {
    const coverPrompt = `Professional bestselling physical book cover illustration for "${title}"${subtitle ? `: ${subtitle}` : ''}${authorName ? ` by ${authorName}` : ''}. Genre: ${genre || 'Storybook'}. ${description ? `Theme: ${description.slice(0, 350)}.` : ''} ${prompt}. Stunning editorial composition, rich lighting, clean typography space, publication quality, no watermarks.`;
    const oaCover = await generateImageWithOpenAI(coverPrompt, '3:4');
    if (oaCover) return oaCover;
  }

  // Ask Gemini AI to generate a custom XML SVG cover specifically crafted for this book's title, genre, and details
  const svgSystemPrompt = `You are an elite Book Cover Art Director. Generate a complete, standalone, valid XML SVG image (viewBox="0 0 1200 1600", width="1200", height="1600") for a high-end physical book cover.

BOOK DETAILS:
- Title: "${title}"
- Subtitle: "${subtitle}"
- Author: "${authorName}"
- Genre: "${genre}"
- Synopsis: "${description.slice(0, 300)}"

COVER DESIGN REQUIREMENTS:
1. Do NOT use photographic raster backgrounds or photographic images.
2. Create a clean, elegant, vector-based bestseller cover layout with a crisp central plaque or framing border, genre-appropriate color palette, high-contrast typography, and clean decorative vector accents/emblems matching the theme.
3. Include the exact Title, Subtitle, and Author Name in clear typography (<text> tags).
4. Return ONLY valid XML SVG starting with <svg> and ending with </svg>. No markdown block quotes, no markdown explanation before or after.`;

  try {
    const modelsToTry = [getPrimaryTextModel(), "gemini-3.1-flash-lite"];
    for (const model of modelsToTry) {
      try {
        const response = await withRetry(() => ai.models.generateContent({
          model,
          contents: [{ parts: [{ text: svgSystemPrompt }] }]
        }), !!apiKey);

        const rawText = response.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const match = rawText.match(/<svg[\s\S]*?<\/svg>/i);
        if (match && match[0]) {
          const cleanSvg = match[0].trim();
          console.info(`Gemini AI (${model}) successfully generated custom vector SVG cover!`);
          return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(cleanSvg)))}`;
        }
      } catch (e) {
        console.warn(`Gemini SVG generation failed with model ${model}:`, e);
      }
    }
  } catch (err) {
    console.warn("AI dynamic SVG cover generation failed, using dynamic procedural fallback:", err);
  }

  // Fallback to dynamic, theme-adaptive procedural SVG
  return generateProceduralCoverSvg(prompt, bookDetails, inspirationImage);
}

export async function synthesizeAudiobook(manuscript: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const sampleText = manuscript.substring(0, 1000);
  const ttsModels = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview"];

  for (const ttsModel of ttsModels) {
    try {
      const response = await withRetry(() => ai.models.generateContent({
        model: ttsModel,
        contents: [{ parts: [{ text: sampleText }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      }), !!apiKey);

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        return `data:audio/mp3;base64,${base64Audio}`;
      }
    } catch (err) {
      console.warn(`Audiobook TTS model ${ttsModel} failed, trying fallback:`, err);
    }
  }
  return null;
}

export function extractFallbackKeywords(bookDetails: any, idea: string, chapters: { title: string; content?: string }[] = []): string[] {
  const textSource = [
    bookDetails?.title || '',
    bookDetails?.subtitle || '',
    bookDetails?.description || '',
    idea || '',
    ...(chapters || []).map(c => c.title || '')
  ].join(' ');

  const cleanText = textSource.replace(/<[^>]*>/g, ' ').replace(/[^\w\s]/gi, ' ').toLowerCase();
  const stopWords = new Set(['about', 'after', 'again', 'against', 'almost', 'also', 'among', 'and', 'because', 'been', 'before', 'being', 'between', 'both', 'chapter', 'could', 'does', 'each', 'from', 'have', 'here', 'into', 'just', 'like', 'main', 'more', 'most', 'much', 'must', 'only', 'other', 'over', 'same', 'some', 'than', 'that', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'under', 'until', 'upon', 'very', 'well', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'will', 'with', 'would', 'your', 'book', 'guide', 'manual']);
  
  const words = cleanText.split(/\s+/).filter(w => w.length > 3 && !stopWords.has(w));
  const phrases: string[] = [];

  const mainTitle = (bookDetails?.title || idea || '').trim();
  if (mainTitle) {
    phrases.push(`${mainTitle.toLowerCase()} handbook`);
    phrases.push(`mastering ${mainTitle.toLowerCase()}`);
  }

  if (bookDetails?.subtitle?.trim()) {
    phrases.push(bookDetails.subtitle.trim().toLowerCase().slice(0, 35));
  }

  for (let i = 0; i < words.length - 1; i++) {
    if (words[i] !== words[i + 1]) {
      phrases.push(`${words[i]} ${words[i + 1]}`);
    }
  }

  const uniqueWords = Array.from(new Set(words));
  uniqueWords.slice(0, 6).forEach(w => {
    phrases.push(`${w} strategies`);
    phrases.push(`${w} best practices`);
  });

  const uniquePhrases = Array.from(new Set(phrases.map(p => p.trim()))).filter(p => p.length >= 5);
  return uniquePhrases.slice(0, 7);
}

export async function generateBookKeywords(
  bookDetails: any,
  idea: string,
  chapters: { title: string; content?: string }[],
  apiKey?: string
): Promise<string[]> {
  try {
    const ai = getAI(apiKey);

    const contextParts: string[] = [];
    if (bookDetails?.title?.trim()) contextParts.push(`Book Title: ${bookDetails.title.trim()}`);
    if (bookDetails?.subtitle?.trim()) contextParts.push(`Subtitle: ${bookDetails.subtitle.trim()}`);
    if (bookDetails?.description?.trim()) contextParts.push(`Description: ${bookDetails.description.trim()}`);
    if (idea?.trim()) contextParts.push(`Core Idea/Concept: ${idea.trim()}`);
    if (chapters && chapters.length > 0) {
      const list = chapters.map((c, i) => `${i + 1}. ${c.title}`).join('\n');
      contextParts.push(`Chapters Overview:\n${list}`);
    }

    const context = contextParts.join('\n\n') || idea || 'Manuscript';

    const prompt = `You are an expert Amazon KDP Keyword & SEO Specialist.
Analyze the following book details and manuscript structure to generate exactly 7 highly relevant, long-tail backend search keywords for Amazon KDP.

CRITICAL MANDATORY RULES:
1. KEYWORD RELEVANCE: Every keyword MUST be 100% relevant to THIS EXACT BOOK (Title: "${bookDetails?.title || 'Current Book'}"). Do NOT suggest generic or unrelated keywords.
2. Provide 7 multi-word long-tail phrases (2 to 4 words each) that potential buyers on Amazon search for when looking for a book on this specific subject.
3. Match language: ${bookDetails?.language || 'English'}.

BOOK & MANUSCRIPT CONTEXT:
"""
${context}
"""

Return a JSON object with a single property "keywords": array of exactly 7 strings.`;

    const response = await withRetry(() => ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            keywords: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["keywords"]
        }
      }
    }), !!apiKey);

    const parsed = JSON.parse((response.text || '{}').trim());
    if (Array.isArray(parsed.keywords) && parsed.keywords.length > 0) {
      return parsed.keywords;
    }
  } catch (e: any) {
    console.warn("API call for keyword generation failed or hit rate limit. Falling back to content extraction:", e);
  }

  return extractFallbackKeywords(bookDetails, idea, chapters);
}

export async function optimizeMetadata(idea: string, apiKey?: string, language: string = 'English') {
  const ai = getAI(apiKey);
  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: `You are an expert Amazon KDP publishing specialist and SEO strategist.
Analyze the following book details, title, and manuscript context, and generate deeply relevant KDP metadata, keywords, and BISAC categories specifically tailored to THIS EXACT BOOK.

CRITICAL MANDATORY INSTRUCTIONS:
1. KEYWORDS: All 7 backend keywords MUST be 100% specific and directly relevant to the actual book topic, title, and manuscript content provided below. Do NOT generate generic or unrelated keywords.
2. TITLE & DESCRIPTION: Ensure Title, Subtitle, and Description match THIS EXACT BOOK topic and content.
3. LANGUAGE: Title, Subtitle, and Description MUST be in ${language}.

BOOK & MANUSCRIPT CONTEXT:
"""
${idea}
"""

Provide a JSON object with:
1. "title": Hook-driven main title.
2. "subtitle": High-converting subtitle or hook.
3. "author_name": Suggested author pen name.
4. "keywords": Exactly 7 backend long-tail keywords (array of 7 highly relevant strings).
5. "categories": Exactly 3 standard BISAC categories (array of 3 strings matching standard BISAC format).
6. "description_html": An HTML-formatted description containing bolding, paragraphs, and bullet points.
7. "trim_size": Recommended trim size ("5x8", "6x9", "7x10", or "8.5x11").
8. "suggested_price": Suggested retail price (e.g. "$9.99").
9. "cover_design_prompt": AI image generation prompt for the book cover.`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          author_name: { type: Type.STRING },
          description_html: { type: Type.STRING },
          keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
          categories: { type: Type.ARRAY, items: { type: Type.STRING } },
          trim_size: { type: Type.STRING },
          suggested_price: { type: Type.STRING },
          cover_design_prompt: { type: Type.STRING }
        },
        required: ["title", "subtitle", "author_name", "description_html", "keywords", "categories", "trim_size", "suggested_price"]
      }
    }
  }), !!apiKey);

  return safeParseMetadataJson(response.text || "{}", idea);
}

function safeParseMetadataJson(rawText: string, fallbackIdea: string) {
  if (!rawText) return { title: fallbackIdea, subtitle: "", keywords: [], categories: [], description_html: "" };

  let cleaned = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }

  // Attempt 1: Direct JSON parse
  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object') return obj;
  } catch (e) {
    console.warn("Direct JSON parse failed for metadata, trying sanitized parse...", e);
  }

  // Attempt 2: Sanitize control characters/raw newlines inside quotes
  try {
    const sanitized = cleaned.replace(/"([^"\\]*(\\.[^"\\]*)*)"/g, (match) => {
      return match
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/\t/g, "\\t");
    });
    const obj = JSON.parse(sanitized);
    if (obj && typeof obj === 'object') return obj;
  } catch (e) {
    console.warn("Sanitized JSON parse failed for metadata, falling back to regex extraction...", e);
  }

  // Attempt 3: Regex fallback extraction
  const extractField = (key: string) => {
    const reg = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`, 'i');
    const m = cleaned.match(reg);
    return m ? m[1] : '';
  };

  const extractArray = (key: string) => {
    const reg = new RegExp(`"${key}"\\s*:\\s*\\[([^\\]]+)\\]`, 'i');
    const m = cleaned.match(reg);
    if (!m) return [];
    return m[1]
      .split(',')
      .map(s => s.replace(/"/g, '').trim())
      .filter(Boolean);
  };

  const title = extractField('title') || fallbackIdea;
  const subtitle = extractField('subtitle');
  const author_name = extractField('author_name');
  const description_html = extractField('description_html');
  const trim_size = extractField('trim_size') || '6x9';
  const suggested_price = extractField('suggested_price') || '$9.99';
  const keywords = extractArray('keywords');
  const categories = extractArray('categories');

  return {
    title,
    subtitle,
    author_name,
    description_html,
    trim_size,
    suggested_price,
    keywords,
    categories
  };
}

export async function extractWritingStyle(sampleText: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const prompt = `Analyze the writing style, voice, tone, narrative pacing, sentence structure, vocabulary, and formatting characteristics of the following manuscript text sample.

Sample Manuscript Content:
"""
${sampleText.substring(0, 5000)}
"""

Provide a concise, comprehensive, and highly actionable "Copywriting Style Guide" instruction (in Markdown format).
This style guide will be used as a system instruction for generating future manuscript chapters to match this exact voice.
Include clear guidelines on:
- Tone & Narrative Voice (e.g., authoritative, conversational, witty, empathetic, dramatic)
- Sentence Structure & Pacing (e.g., short punchy hooks, rhythmic paragraphs, rhetorical questions)
- Vocabulary & Diction (e.g., domain terminology, active verbs, sensory descriptors)
- Formatting & Structural Conventions (e.g., bold key concepts, bullet point summaries, story-driven chapter intros)

Format as a clear, directive prompt starting with: "MATCH THIS COPYWRITING STYLE:" followed by bullet points.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "MATCH THIS COPYWRITING STYLE:\n- Write in an engaging, authoritative, clear tone with punchy pacing and rich structured sections.";
}

export async function formatAndStructureManuscriptWithAI(rawMarkdown: string, apiKey?: string, language: string = 'English') {
  const ai = getAI(apiKey);
  const prompt = `Act as an expert book editor and KDP formatting specialist.
I have a raw or imported markdown manuscript (.md file) that needs to be formatted and structured properly into clean chapters.

Raw Manuscript Text:
"""
${rawMarkdown.substring(0, 500000)}
"""

Your task:
1. Extract a suitable Book Title and Subtitle if present or infer one.
2. Divide and structure the manuscript into distinct, well-formatted chapters.
CRITICAL CHAPTER BOUNDARY RULES:
- Divide the manuscript ONLY at main top-level Chapter titles (e.g., "# Introduction...", "# Chapter 1...", "# Chapter 2...", "# Chapter 15...", "# Kapittel 1...", "# Part I...").
- DO NOT convert subheadings (H2, H3, H4), sub-sections, templates, form fields, or bullet points into separate chapters.
- Specifically, titles like "# [Employee Name]'s Brag Document", "### Section 1: Performance Against Goals", "### Section 2: Strengths", or "Quarterly Performance Review" inside a chapter (e.g. Chapter 12) MUST REMAIN inside their parent chapter body. They are NOT standalone chapters!
- Each chapter object in the array MUST contain the complete body text and all subheadings of that chapter.
3. Clean up formatting: ensure proper Markdown headings, fix broken line breaks, clean up bullet points, and polish typography.
4. Language: ${language}.

Return a JSON object with:
- title: string
- subtitle: string
- chapters: array of objects with { title: string, content: string }`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          chapters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                content: { type: Type.STRING }
              },
              required: ["title", "content"]
            }
          }
        },
        required: ["chapters"]
      }
    }
  }), !!apiKey);

  try {
    const text = (response.text || "{}").replace(/```json/g, '').replace(/```/g, '').trim();
    const result = JSON.parse(text);

    if (result && Array.isArray(result.chapters)) {
      const cleanChapters: { title: string; content: string }[] = [];
      const normalizeTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
      const subSectionRegex = /^(\[.+\]|Section\s+\d+|Quarterly\s+|Monthly\s+|Weekly\s+|Component\s+\d+|Step\s+\d+|Template:)/i;

      result.chapters.forEach((ch: any) => {
        const title = (ch.title || '').trim();
        const content = (ch.content || '').trim();

        // Skip 0-word / empty chapters
        if (content.length < 20 && !title) return;

        // Deduplicate adjacent identical/similar titles or merge accidental sub-section chapters
        if (cleanChapters.length > 0) {
          const lastCh = cleanChapters[cleanChapters.length - 1];
          const normLast = normalizeTitle(lastCh.title);
          const normCurr = normalizeTitle(title);

          const isSubSection = subSectionRegex.test(title);

          if (isSubSection || (normLast && normCurr && (normLast === normCurr || normLast.includes(normCurr) || normCurr.includes(normLast)))) {
            const headingPrefix = isSubSection ? `\n\n### ${title}\n\n` : '\n\n';
            lastCh.content = (lastCh.content + headingPrefix + content).trim();
            return;
          }
        }

        cleanChapters.push({ title, content });
      });

      result.chapters = cleanChapters;
    }

    return result;
  } catch (e) {
    console.error("Failed to parse formatted manuscript JSON", e);
    return null;
  }
}

// ==========================================
// MARKETING & PR STUDIO AI GENERATORS
// ==========================================

function formatSocialsForPrompt(socials: any): string {
  if (!socials || typeof socials !== 'object') return '';
  const list = [];
  if (socials.twitter) list.push(`- X / Twitter: ${socials.twitter}`);
  if (socials.instagram) list.push(`- Instagram: ${socials.instagram}`);
  if (socials.linkedin) list.push(`- LinkedIn: ${socials.linkedin}`);
  if (socials.website) list.push(`- Official Website: ${socials.website}`);
  if (socials.newsletter) list.push(`- Newsletter / Substack: ${socials.newsletter}`);
  if (socials.tiktok) list.push(`- TikTok / BookTok: ${socials.tiktok}`);
  if (socials.facebook) list.push(`- Facebook Page: ${socials.facebook}`);
  if (socials.amazonAuthor) list.push(`- Amazon Author Page: ${socials.amazonAuthor}`);
  if (socials.goodreads) list.push(`- Goodreads Profile: ${socials.goodreads}`);

  if (list.length === 0) return '';
  return `\nAuthor Social Media Accounts & Brand Links:\n${list.join('\n')}\n(IMPORTANT: Seamlessly incorporate these actual handles, links, and contact handles directly into the generated content, call-to-actions, and author bio contact footers!).\n`;
}

export async function generatePressRelease(bookDetails: any, targetAudience: string, launchDate: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const socialContext = formatSocialsForPrompt(bookDetails.socials);
  const prompt = `You are an elite publishing PR specialist & publicist.
Write an official, industry-standard Press Release for the upcoming book launch.

Book Details:
- Title: ${bookDetails.title}
- Subtitle: ${bookDetails.subtitle || 'N/A'}
- Author: ${bookDetails.authorName}
- Target Audience: ${targetAudience || 'General Readers'}
- Launch Date: ${launchDate || 'FOR IMMEDIATE RELEASE'}
- Description: ${bookDetails.description}
- Language: ${bookDetails.language || 'English'}
${socialContext}
Structure the Press Release strictly with:
1. **FOR IMMEDIATE RELEASE** header & Location / Date line
2. **Attention-grabbing Headline & Subheadline**
3. **Strong Opening Paragraph** (The "Who, What, When, Where, Why")
4. **Key Highlights & Book Value Proposition**
5. **Memorable Author Quote** (Inspirational & compelling)
6. **About the Author / Boilerplate**
7. **Media Contact Information Placeholder & Availability** (Review copies, interviews, podcast appearances, and official links)
8. **### End of Release Indicator**

Write in clean, polished Markdown. CRITICAL: Match the requested language (${bookDetails.language || 'English'}).`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate press release.";
}

export async function generateSocialCampaign(bookDetails: any, platform: string, tone: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const socialContext = formatSocialsForPrompt(bookDetails.socials);
  const prompt = `You are a social media growth strategist for authors and book marketers.
Create a series of 5 high-converting social media posts for **${platform}** with a **${tone}** tone.

Book Title: ${bookDetails.title}
Subtitle: ${bookDetails.subtitle || ''}
Author: ${bookDetails.authorName}
Description: ${bookDetails.description}
Language: ${bookDetails.language || 'English'}
${socialContext}
Provide 5 distinct posts:
1. **Post 1: The Teaser / Curiosity Hook**
2. **Post 2: The Key Problem / Pain Point Solved**
3. **Post 3: High-Impact Quote / Excerpt Graphic Text**
4. **Post 4: Official Launch Day / "Available Now" Call-To-Action**
5. **Post 5: Behind-The-Scenes / Author's Journey**

Include emojis, line breaks for readability, clear Calls to Action (CTAs), and 5-7 targeted hashtags for each post.
Format nicely with Markdown headings for each post.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate social posts.";
}

export async function generateEmailLaunchSequence(bookDetails: any, apiKey?: string) {
  const ai = getAI(apiKey);
  const socialContext = formatSocialsForPrompt(bookDetails.socials);
  const prompt = `You are an expert email marketing strategist for book launches.
Create a 4-Part Automated Book Launch Email Sequence for subscribers/readers.

Book Details:
- Title: ${bookDetails.title}
- Subtitle: ${bookDetails.subtitle || ''}
- Author: ${bookDetails.authorName}
- Description: ${bookDetails.description}
- Language: ${bookDetails.language || 'English'}
${socialContext}
Generate 4 emails with Subject Line, Preview Text, Email Body, and Call To Action:
- **Email 1: The Announcement / Teaser (T-7 Days)** - Introduce the book & story behind it.
- **Email 2: Cover Reveal & Sneak Peek (T-3 Days)** - Share key takeaways or a sample chapter link.
- **Email 3: Official Launch Day (T-0 Days)** - Urgency, buy links, launch discount/bonus.
- **Email 4: Review Request & Gratitude (T+3 Days)** - Thank readers, ask for an honest review on Amazon/Goodreads.

Format clearly in Markdown.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate email sequence.";
}

export async function generateMediaPitch(bookDetails: any, recipientType: string, apiKey?: string) {
  const ai = getAI(apiKey);
  const socialContext = formatSocialsForPrompt(bookDetails.socials);
  const prompt = `You are a PR agent pitching a new book to media outlets.
Write a personalized pitch email targeting: **${recipientType}** (e.g., Podcast Hosts, Book Reviewers/Bloggers, Journalists/Local Press, Influencers).

Book Details:
- Title: ${bookDetails.title}
- Subtitle: ${bookDetails.subtitle || ''}
- Author: ${bookDetails.authorName}
- Description: ${bookDetails.description}
- About Author: ${bookDetails.aboutAuthor || ''}
- Language: ${bookDetails.language || 'English'}
${socialContext}
Provide:
1. **Catchy Subject Lines** (3 options)
2. **Personalized Opening & Compliment Placeholder**
3. **The Hook** (Why their audience will love this topic RIGHT NOW)
4. **Key Talking Points / Interview Questions** (3-4 bullet points)
5. **The Offer** (Free review copy, exclusive interview, giveaway)
6. **Polished Sign-off & Press Contact Links**

Output in clean Markdown format.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate pitch.";
}

export async function generateLandingPageCopy(bookDetails: any, chapterTitles: string[], apiKey?: string) {
  const ai = getAI(apiKey);
  const prompt = `You are a world-class direct-response copywriter specializing in book landing pages.
Generate high-converting landing page structured JSON for the book:
Title: ${bookDetails.title}
Subtitle: ${bookDetails.subtitle || ''}
Author: ${bookDetails.authorName}
Description: ${bookDetails.description}
Chapters: ${chapterTitles.slice(0, 8).join(', ')}

Return a JSON object matching this structure:
{
  "heroHeadline": "string",
  "heroSubheadline": "string",
  "heroCtaText": "string",
  "keyTakeaways": ["string", "string", "string", "string"],
  "testimonials": [
    { "quote": "string", "name": "string", "title": "string" },
    { "quote": "string", "name": "string", "title": "string" }
  ],
  "authorBio": "string",
  "faq": [
    { "question": "string", "answer": "string" },
    { "question": "string", "answer": "string" }
  ]
}`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          heroHeadline: { type: Type.STRING },
          heroSubheadline: { type: Type.STRING },
          heroCtaText: { type: Type.STRING },
          keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
          testimonials: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                quote: { type: Type.STRING },
                name: { type: Type.STRING },
                title: { type: Type.STRING }
              },
              required: ["quote", "name", "title"]
            }
          },
          authorBio: { type: Type.STRING },
          faq: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                answer: { type: Type.STRING }
              },
              required: ["question", "answer"]
            }
          }
        },
        required: ["heroHeadline", "heroSubheadline", "heroCtaText", "keyTakeaways", "testimonials", "authorBio", "faq"]
      }
    }
  }), !!apiKey);

  try {
    const text = (response.text || '{}').trim();
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

export async function generateMarketingStrategyPlan(bookDetails: any, timelineWeeks: number, apiKey?: string) {
  const ai = getAI(apiKey);
  const prompt = `You are a top publishing campaign director.
Create a comprehensive 30-Day Launch Roadmap & PR Marketing Strategy for:
Book: ${bookDetails.title}
Author: ${bookDetails.authorName}
Category: ${bookDetails.categories?.join(', ') || 'General'}

Provide a structured Markdown guide containing:
1. **Target Reader Persona & Positioning**
2. **Pre-Launch Checklist (Week 1 & 2)**
3. **Launch Week Takeover Plan (Week 3)**
4. **Post-Launch Growth & Momentum (Week 4)**
5. **KDP Select & Promo Strategy (Free Days / Countdown Deals)**
6. **Grassroots Guerrilla Marketing Tactics (Zero Budget)**`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate strategy plan.";
}

export async function generateBetaReaderCritique(
  bookDetails: any,
  sampleContent: string,
  targetGenre?: string,
  apiKey?: string
) {
  const ai = getAI(apiKey);
  const prompt = `You are a panel of 3 expert beta readers and literary editors reviewing a manuscript draft.
  Book Title: ${bookDetails.title || 'Untitled'}
  Genre/Category: ${targetGenre || bookDetails.category || 'General Fiction/Non-Fiction'}
  Target Reader: ${bookDetails.targetAudience || 'General Audience'}

  Manuscript Sample:
  """
  ${sampleContent.substring(0, 4000)}
  """

  Provide a comprehensive Beta Reader Critique in JSON format with:
  1. "pacingScore" (1-10 number)
  2. "emotionalResonance" (1-10 number)
  3. "plotClarity" (1-10 number)
  4. "overallHookScore" (1-10 number)
  5. "personas": Array of 3 objects representing different readers:
     - "name": e.g., "Sarah (Avid Genre Reader)", "Marcus (Hardcore Literary Critic)", "Elena (Target Demographic)"
     - "verdict": Short 1-sentence overall impression
     - "likes": Array of 2-3 specific elements they enjoyed
     - "critique": Array of 2-3 constructive suggestions for improvement
  6. "executiveSummary": A 2-paragraph overall report summarizing strengths and critical fixes before publishing.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          pacingScore: { type: Type.NUMBER },
          emotionalResonance: { type: Type.NUMBER },
          plotClarity: { type: Type.NUMBER },
          overallHookScore: { type: Type.NUMBER },
          executiveSummary: { type: Type.STRING },
          personas: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                verdict: { type: Type.STRING },
                likes: { type: Type.ARRAY, items: { type: Type.STRING } },
                critique: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ["name", "verdict", "likes", "critique"]
            }
          }
        },
        required: ["pacingScore", "emotionalResonance", "plotClarity", "overallHookScore", "executiveSummary", "personas"]
      }
    }
  }), !!apiKey);

  try {
    return JSON.parse((response.text || '{}').trim());
  } catch (e) {
    return null;
  }
}

export async function autoFixChapterFromCritique(
  bookDetails: any,
  chapterTitle: string,
  chapterContent: string,
  critiqueResult: any,
  specificReaderCritique?: string[],
  apiKey?: string
): Promise<string> {
  const ai = getAI(apiKey);

  const critiquesToFix = specificReaderCritique && specificReaderCritique.length > 0
    ? specificReaderCritique.join('\n- ')
    : critiqueResult?.personas?.map((p: any) => `${p.name}: ${p.critique?.join('; ')}`).join('\n- ') || 'Fix pacing, enhance emotional resonance, and improve plot clarity.';

  const prompt = `You are an elite literary editor and bestselling author.
Re-write and polish the manuscript chapter text below to address and resolve all points raised by the Beta Reader Critique, while preserving the original storyline, voice, character dynamics, and formatting.

Book Title: ${bookDetails.title || 'Untitled'}
Chapter Title: ${chapterTitle || 'Chapter'}
Language: ${bookDetails.language || 'English'}

EXECUTIVE PANEL SUMMARY:
${critiqueResult?.executiveSummary || 'Pacing and clarity need refinement.'}

SPECIFIC BETA READER CRITIQUES & FIXES TO IMPLEMENT:
- ${critiquesToFix}

ORIGINAL CHAPTER CONTENT:
"""
${chapterContent}
"""

INSTRUCTIONS:
1. Seamlessly apply every critique fix into the narrative (e.g. resolve pacing slowdowns, sharpen hooks, deepen character emotions, clarify plot logic).
2. MANUSCRIPT COHESION & CONTINUITY: Ensure total narrative, stylistic, character, and plot continuity with the rest of the manuscript. Do NOT retcon established events, change character personalities/names, or introduce contradictions.
3. UNIQUE CHARACTER NAMES: Maintain existing character names without alteration. Do NOT give new characters generic or duplicated names.
4. Output ONLY the complete revised chapter text in clean Markdown format.
5. Do NOT include meta-conversational text, preface, or commentary before/after the chapter content.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return (response.text || chapterContent).trim();
}

export interface AudiobookScriptSegment {
  segment_id: string;
  speaker_id: string; // 'narrator' or character_id e.g. 'char_1'
  speaker_name: string;
  raw_text: string;
  clean_spoken_text: string;
  delivery_emotion: string;
  speaking_rate: number;
  pause_before_ms: number;
  pause_after_ms: number;
  soundscape_cue?: string;
  ssml_text: string;
}

export interface CharacterRosterItem {
  character_id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  age_group: 'child' | 'young_adult' | 'adult' | 'elderly';
  vocal_tone: string;
  recommended_accent: string;
  suggested_voice: string;
  assigned_voice_id?: string;
  description?: string;
  color_theme?: string;
}

export interface PronunciationLexiconItem {
  term: string;
  category: 'character_name' | 'place' | 'fictional_term' | 'complex_word';
  phonetic_spelling: string;
  ssml_phoneme: string;
  notes: string;
}

export interface BackgroundSoundscapeItem {
  scene_marker: string;
  ambient_description: string;
  suggested_music_genre: string;
  sound_effects: string[];
}

export interface AudiobookConversionJSON {
  chapter_metadata: {
    title: string;
    clean_spoken_title: string;
    word_count: number;
    estimated_duration_minutes: number;
    target_pacing_wpm: number;
    overall_tone: string;
  };
  character_roster: CharacterRosterItem[];
  pronunciation_lexicon: PronunciationLexiconItem[];
  audiobook_script: AudiobookScriptSegment[];
  background_soundscapes: BackgroundSoundscapeItem[];
}

export async function rewriteManuscriptForAudio(
  bookDetails: any,
  chapterTitle: string,
  chapterContent: string,
  apiKey?: string
): Promise<{ adapted_content: string; summary_of_changes: string[] }> {
  const ai = getAI(apiKey);

  const prompt = `You are an elite Master Audiobook Script Editor and Audio Production Specialist.
TASK: Rewrite the following print manuscript chapter into a world-class, ear-friendly "Audiobook Spoken Edition".

Book Title: ${bookDetails.title || 'Untitled'}
Genre / Category: ${bookDetails.categories?.[0] || 'General'}
Chapter Title: ${chapterTitle}

RAW PRINT MANUSCRIPT:
"""
${chapterContent.substring(0, 10000)}
"""

AUDIOBOOK ADAPTATION INSTRUCTIONS:
1. Eliminate Redundant Dialogue Tags: Remove clunky print dialogue attributions ("he said", "she muttered looking out the window", "he replied dryly") whenever multi-character voice actors make speaker identity crystal clear.
2. Optimize Rhythmic Cadence & Breathability: Break long, nested, convoluted print sentences into punchy, rhythmic, easy-to-follow spoken prose that flows effortlessly when read aloud.
3. Natural Phonetic Conversion: Convert all numbers, dates, currencies, abbreviations, and non-speakable symbols into full natural spoken words (e.g. "$1.5M" -> "one point five million dollars", "Dr." -> "Doctor").
4. Spoken Scene Transitions: Replace visual scene dividers (like "***" or blank lines) with natural spoken transitions (e.g., "Later that evening...", "Meanwhile,").
5. Listener Clarity: Clarify ambiguous pronouns and awkward tongue-twisters to prevent listener confusion.

Output a clean, valid JSON object with:
- "adapted_content": string (the complete rewritten audiobook spoken text)
- "summary_of_changes": string[] (list of 3 to 5 key audio optimizations made, e.g. "Removed 12 redundant dialogue tags", "Converted numerical values to phonetic spoken words", "Restructured 8 complex sentences for oral breathing cadence")`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      thinkingConfig: { thinkingBudget: 1024 },
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          adapted_content: { type: Type.STRING },
          summary_of_changes: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ["adapted_content", "summary_of_changes"]
      }
    }
  }), !!apiKey);

  try {
    const raw = (response.text || '{}').trim();
    return JSON.parse(raw);
  } catch (e) {
    console.error("Failed to parse rewritten audio manuscript", e);
    throw new Error("Failed to adapt manuscript for audiobook spoken edition.");
  }
}

export async function convertManuscriptToAudiobookScriptJSON(
  bookDetails: any,
  chapterTitle: string,
  chapterContent: string,
  apiKey?: string
): Promise<AudiobookConversionJSON> {
  const ai = getAI(apiKey);

  const prompt = `You are an ACX Master Audio Director, VoiceStudio Voice Casting Specialist, and Literary Parsing Engine.
TASK: Convert raw manuscript chapter text into a high-fidelity, studio-grade audiobook script formatted for multi-character text-to-speech synthesis and ACX master standards.

Book Title: ${bookDetails.title || 'Untitled'}
Author: ${bookDetails.authorName || 'Author'}
Genre / Category: ${bookDetails.categories?.[0] || 'General'}
Chapter Title: ${chapterTitle}

RAW MANUSCRIPT TEXT:
"""
${chapterContent.substring(0, 10000)}
"""

PERFORM THE FOLLOWING COMPREHENSIVE DIRECTORIAL TASKS:
1. Audio-First Spoken Adaptation & Dialogue Tag Cleaning: Strip visual artifacts, footnotes, headers, page numbers. Crucially, strip redundant print dialogue tags ("he said", "she replied") from clean_spoken_text when multi-character voice casting makes speaker identity obvious. Convert ALL numerals, dates, currencies, abbreviations, and non-speakable symbols into full natural spoken phonetics (e.g., "$1.5M" -> "one point five million dollars", "2026" -> "twenty twenty-six", "Dr." -> "Doctor", "%" -> "percent").
2. Multi-Character Dialogue & Fluid Narrative Paragraph Segmentation: Parse dialogue vs narration. Assign speaker_id="narrator" or "char_1", "char_2", etc. CRITICAL HUMAN FLUENCY REQUIREMENT: Combine consecutive narrative sentences by the narrator into complete, continuous, well-formed paragraphs (100 to 180 words per segment). NEVER break continuous narrator prose into tiny 5-10 word micro-fragments, as micro-fragmentation causes unnatural robotic stops and starts in text-to-speech engines! Only break segments when the speaking character changes or at major scene transitions.
3. Precise Voice Casting Roster & Special Roles (Airport Announcers / PA Intercom): Identify every character speaking. Accurately assign gender ("male" or "female"). Ensure distinct voice assignment: assign male voices (e.g. Adam, George, Antoni, Josh, Arnold, Clyde, Dave, Fin, Charlie, Liam, Callum, Patrick, Harry, James, Joseph, Bill, Daniel) to ALL male characters, and female voices (e.g. Rachel, Lily, Bella, Domi, Elli, Charlotte, Dorothy, Matilda, Alice, Serena, Freya) to ALL female characters. SPECIAL ROLES: If the manuscript features an Airport Announcer, PA System, Intercom, Flight Attendant, Station Dispatcher, or Radio Host, assign crisp announcer voices (e.g. 'Alice' for female airport announcer with pristine diction, or 'Patrick' for male authoritative presenter). Format clean_spoken_text with authentic public address cadence (e.g., "Attention passengers...", "Flight B Seven Four Seven...").
4. Natural Audio Flow & Minimal Pauses: Keep pause_before_ms and pause_after_ms VERY TIGHT (between 0ms and 100ms max). Do NOT add large 500ms+ empty pauses between lines because ElevenLabs and TTS engines already include punctuation silence!
5. Expressive Subtext & SSML Annotation: Annotate granular emotional delivery states (e.g. "whispered conspiratorially", "sarcastic deadpan", "choked back tears"). Include SSML break tags (e.g. '<break time="200ms"/>') and rate modulations (0.85 to 1.15).
6. Comprehensive Pronunciation Lexicon: Identify fantasy names, foreign words, technical jargon, or tricky surnames. Supply phonetic spellings (e.g. "AY-thur-ee-ul") and valid IPA SSML phoneme tags (e.g. '<phoneme alphabet="ipa" ph="eɪ.θɜː.ri.əl">Aetherial</phoneme>').
7. Atmospheric Soundscapes: Suggest ambient background audio cues, musical key themes, and acoustic environmental reverberation parameters.
8. Output entire result as a clean, valid JSON object matching the requested schema.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      thinkingConfig: { thinkingBudget: 2048 },
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          chapter_metadata: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              clean_spoken_title: { type: Type.STRING },
              word_count: { type: Type.NUMBER },
              estimated_duration_minutes: { type: Type.NUMBER },
              target_pacing_wpm: { type: Type.NUMBER },
              overall_tone: { type: Type.STRING }
            },
            required: ["title", "clean_spoken_title", "word_count", "estimated_duration_minutes", "target_pacing_wpm", "overall_tone"]
          },
          character_roster: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                character_id: { type: Type.STRING },
                name: { type: Type.STRING },
                gender: { type: Type.STRING },
                age_group: { type: Type.STRING },
                vocal_tone: { type: Type.STRING },
                recommended_accent: { type: Type.STRING },
                suggested_voice: { type: Type.STRING },
                color_theme: { type: Type.STRING }
              },
              required: ["character_id", "name", "gender", "age_group", "vocal_tone", "recommended_accent", "suggested_voice"]
            }
          },
          pronunciation_lexicon: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                term: { type: Type.STRING },
                category: { type: Type.STRING },
                phonetic_spelling: { type: Type.STRING },
                ssml_phoneme: { type: Type.STRING },
                notes: { type: Type.STRING }
              },
              required: ["term", "category", "phonetic_spelling", "ssml_phoneme", "notes"]
            }
          },
          audiobook_script: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                segment_id: { type: Type.STRING },
                speaker_id: { type: Type.STRING },
                speaker_name: { type: Type.STRING },
                raw_text: { type: Type.STRING },
                clean_spoken_text: { type: Type.STRING },
                delivery_emotion: { type: Type.STRING },
                speaking_rate: { type: Type.NUMBER },
                pause_before_ms: { type: Type.NUMBER },
                pause_after_ms: { type: Type.NUMBER },
                soundscape_cue: { type: Type.STRING },
                ssml_text: { type: Type.STRING }
              },
              required: ["segment_id", "speaker_id", "speaker_name", "raw_text", "clean_spoken_text", "delivery_emotion", "speaking_rate", "pause_before_ms", "pause_after_ms", "ssml_text"]
            }
          },
          background_soundscapes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scene_marker: { type: Type.STRING },
                ambient_description: { type: Type.STRING },
                suggested_music_genre: { type: Type.STRING },
                sound_effects: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ["scene_marker", "ambient_description", "suggested_music_genre", "sound_effects"]
            }
          }
        },
        required: ["chapter_metadata", "character_roster", "pronunciation_lexicon", "audiobook_script", "background_soundscapes"]
      }
    }
  }), !!apiKey);

  try {
    const raw = (response.text || '{}').trim();
    return JSON.parse(raw);
  } catch (e) {
    console.error("Failed to parse audiobook JSON output", e);
    throw new Error("Failed to parse audiobook JSON script from AI response.");
  }
}

export async function generateAudiobookScript(
  bookDetails: any,
  chapterTitle: string,
  chapterContent: string,
  apiKey?: string
) {
  const ai = getAI(apiKey);
  const prompt = `You are an expert ACX audiobook producer and voice director.
  Convert the following chapter into a voice-actor-ready Audiobook Narration Script.
  Book Title: ${bookDetails.title || 'Untitled'}
  Author: ${bookDetails.authorName || 'Author'}
  Chapter: ${chapterTitle}

  Text:
  """
  ${chapterContent.substring(0, 5000)}
  """

  Generate a structured Markdown voice script including:
  1. **Audiobook Header & Opening Credits Cue**
  2. **Estimated Narration Duration** (calculate based on ~150 words per minute)
  3. **Voice Direction & Tone Notes** (e.g., Pacing, Accent, Emotional Arc)
  4. **Pronunciation Guide** (for complex names or specialized jargon)
  5. **Narrator-Formatted Script with Performance Cues**:
     - Insert inline bracketed cues for the narrator, e.g. *[pause 2s]*, *[warm, conversational tone]*, *[hushed whisper]*, *[emphasis on 'never']*.
     - Character voice tags if dialogue is present.
  6. **Closing Audio Cue & Chapter Outro**`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
  }), !!apiKey);

  return response.text || "Failed to generate audiobook script.";
}

// ==========================================
// MANUSCRIPT HUMANIZE & STRICT FORENSIC AI DETECTION ENGINE
// ==========================================

export interface ParagraphAiRisk {
  index: number; // 1-based paragraph number
  preview: string;
  wordCount: number;
  aiProbability: number; // 0 - 100
  reasons: string[];
}

export interface AiForensicBreakdown {
  buzzwordRisk: number;            // 0 - 100 (EN + NO AI buzzwords, clichés, translationese)
  rhythmRisk: number;              // 0 - 100 (monotone OR fake LLM staccato cadence)
  paragraphUniformityRisk: number; // 0 - 100 (micro-paragraph spam / uniform paragraph blocks)
  openerRepetitionRisk: number;    // 0 - 100 (repetitive pronoun/subject sentence openers)
  syntacticSymmetryRisk: number;   // 0 - 100 ("Not X, but Y" / "Ikke X, men Y", triads, em-dash/colon overuse)
  lexicalPredictabilityRisk: number; // 0 - 100 (MATTR sliding-window lexical diversity)
  ngramRepetitionRisk: number;     // 0 - 100 (repeated 3-word phrase templates)
}

export interface AiScoreReport {
  aiProbability: number; // 0 - 100 (strict forensic estimate calibrated toward GPTZero/Originality)
  humanProbability: number; // 0 - 100
  burstinessScore: number; // 0 - 100 (sentence length variation)
  perplexityScore: number; // 0 - 100 (MATTR vocabulary diversity & natural cadence)
  flaggedBuzzwords: { word: string; count: number }[];
  totalWords: number;
  totalSentences: number;
  suggestions: string[];
  breakdown: AiForensicBreakdown;
  paragraphRisks: ParagraphAiRisk[];
  highRiskParagraphCount: number;
  strictVerdict: 'High AI Risk (Likely Flagged 75%+)' | 'Moderate AI Risk (Mixed Signals)' | 'Low AI Risk (Likely Human)';
}

export interface DeepNeuralAuditResult {
  neuralAiProbability: number;
  verdict: string;
  topTells: string[];
  worstParagraphNotes: string[];
  modelUsed: string;
}

export interface ManuscriptHygieneIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category: 'meta_note' | 'cutoff_sentence' | 'metadata_leak' | 'double_word' | 'antithesis_cliche' | 'import_artifact' | 'placeholder';
  title: string;
  detail: string;
  snippet: string;
  paragraphIndex: number;
}

export interface ManuscriptHygieneReport {
  isFrontOrBackMatter: boolean;
  frontBackMatterReason?: string;
  issues: ManuscriptHygieneIssue[];
  errorCount: number;
  warningCount: number;
  readinessScore: number; // 0-100
}

export interface EditorialCraftDimensions {
  showVsTell: number;          // 0-100 (higher = better)
  dialogueNaturalness: number; // 0-100
  proseFreshness: number;      // 0-100
  pacingAndHooks: number;      // 0-100
  hygieneAndClarity: number;   // 0-100
}

export interface EditorialCraftAuditResult {
  readinessScore: number; // 0-100 overall publication readiness
  verdict: string;
  dimensions: EditorialCraftDimensions;
  strengths: string[];
  actionableFixes: string[];   // Concrete editorial directives that can be checked & fed directly into the rewrite pass
  flaggedPassages: string[];   // Specific quoted snippets & why they should be tightened
  modelUsed: string;
}

export type EditorialStrategyMode = 'editorial_cleanup' | 'dialogue' | 'natural' | 'authorial' | 'bypass';

export interface IdiotProofHumanizeResult {
  content: string;
  passesRun: number;
  initialReport: AiScoreReport;
  finalReport: AiScoreReport;
  modelUsed: string;
  passLog: string[];
}

const AI_BUZZWORD_PATTERNS = [
  // English LLM buzzwords & corporate/literary clichés
  "delve", "delves", "delving", "delved",
  "paradigm shift", "seamlessly", "seamless", "holistic",
  "ever-evolving", "ever evolving", "landscape", "fostering", "foster", "fosters", "fostered",
  "synergy", "synergies", "testament to", "a testament to", "testament",
  "tapestry", "rich tapestry", "vibrant tapestry", "intricate tapestry",
  "beacon", "beacon of hope", "beacon of light", "vital role", "pivotal role", "pivotal",
  "underscore", "underscores", "underscoring", "in conclusion", "in summary",
  "in today's fast-paced world", "in today's world", "intricate web", "intricate",
  "transformative journey", "transformative", "multifaceted", "unwavering",
  "paramount", "stark reminder", "game-changer", "gamechanger", "cornerstone",
  "crucial step", "crucial role", "crucial", "it is worth noting", "it's worth noting",
  "it is important to remember", "it is essential to", "furthermore", "moreover",
  "spearhead", "spearheading", "harnessing", "harness", "unravel", "unraveling",
  "deep dive", "dive deep", "embark", "embark on", "embarks", "embarking",
  "realm", "realms", "indispensable", "resonate", "resonates", "resonating",
  "illuminate", "illuminating", "illuminates", "navigate", "navigating", "navigates",
  "elevate", "elevates", "elevating", "empower", "empowers", "empowering",
  "demystify", "demystifying", "myriad", "a myriad of", "plethora", "a plethora of",
  "at its core", "catalyst", "symphony", "hallmark", "bedrock",
  "a shiver ran down", "sent a shiver", "couldn't help but", "let out a breath",
  "breath he didn't know", "breath she didn't know", "the weight of", "hung heavy in the air",
  "pierced the silence", "shattered the silence", "echoed through", "barely a whisper",
  // Norwegian LLM buzzwords, anglicisms & thriller clichés
  "sømløst", "sømløs", "dykke ned i", "dykker ned i", "dykke dypt",
  "et vitnesbyrd om", "vitnesbyrd om", "avgjørende rolle", "spiller en avgjørende rolle",
  "verdt å merke seg", "det er verdt å merke seg", "det er viktig å merke seg",
  "et rikt teppe", "stadig skiftende", "raskt skiftende", "i dagens landskap",
  "understreker viktigheten", "understreker at", "avslutningsvis", "oppsummert",
  "en skarp påminnelse", "med kirurgisk presisjon", "kirurgisk presisjon",
  "en stille erkjennelse", "stillheten senket seg", "stillheten lå tung", "tung stillhet",
  "brøt stillheten", "et snev av", "uten å blunke", "uten et ord",
  "hjertet hamret", "hjertet banket hardt", "blodet frøs", "en iskald følelse",
  "skygge av tvil", "uten skygge av tvil", "tiden sto stille", "som om tiden sto stille",
  "det handler ikke om", "ikke bare", "men også", "i en verden der",
  "på et dypere plan", "et vendepunkt", "en uunngåelig", "en slags",
  "pustet han ut", "pustet hun ut", "slapp ut pusten", "kjente en klump i magen",
  "blikket hans festet seg", "blikket hennes festet seg", "et kort øyeblikk",
  "i det fjerne", "som et ekko", "som en påminnelse"
];

const COMMON_AI_OPENERS = new Set([
  "the", "he", "she", "it", "they", "this", "that", "there", "however", "moreover", "furthermore", "additionally", "meanwhile", "suddenly", "then",
  "han", "hun", "det", "den", "de", "dette", "der", "men", "så", "etterpå", "plutselig", "samtidig", "likevel", "imidlertid", "dessuten", "videre"
]);

function computeMattr(words: string[], windowSize = 100): number {
  if (words.length === 0) return 0.5;
  if (words.length <= windowSize) {
    return new Set(words).size / words.length;
  }
  const counts = new Map<string, number>();
  let unique = 0;
  for (let i = 0; i < windowSize; i++) {
    const w = words[i];
    const c = counts.get(w) || 0;
    if (c === 0) unique++;
    counts.set(w, c + 1);
  }
  let sumTtr = unique / windowSize;
  let windows = 1;
  const step = words.length > 5000 ? 10 : 1;
  for (let i = step; i <= words.length - windowSize; i += step) {
    for (let k = i - step; k < i; k++) {
      const oldW = words[k];
      const oldC = (counts.get(oldW) || 1) - 1;
      if (oldC <= 0) {
        counts.delete(oldW);
        unique--;
      } else {
        counts.set(oldW, oldC);
      }
      const newW = words[k + windowSize];
      const newC = counts.get(newW) || 0;
      if (newC === 0) unique++;
      counts.set(newW, newC + 1);
    }
    sumTtr += unique / windowSize;
    windows++;
  }
  return sumTtr / windows;
}

function scoreParagraphForensic(para: string, index: number): ParagraphAiRisk {
  const words = para.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const sentences = para
    .split(/(?<=[.!?»"])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 2);
  const reasons: string[] = [];
  let risk = 18;

  const lower = para.toLowerCase();
  const hits: string[] = [];
  for (const pat of AI_BUZZWORD_PATTERNS) {
    if (lower.includes(pat)) {
      const rx = new RegExp(`(^|[^\\p{L}])${pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu');
      if (rx.test(lower)) hits.push(pat);
    }
  }
  if (hits.length > 0) {
    risk += Math.min(35, hits.length * 16);
    reasons.push(`AI cliché/tell: "${hits.slice(0, 2).join('", "')}"`);
  }

  const hasAntithesis =
    /\b(ikke\s+\S+(?:\s+\S+){0,4},\s*men\b|det\s+(?:var|er|handlet|handler)\s+ikke\b|not\s+(?:just|only|merely)\b[^.!?]{3,50}\bbut\b)/i.test(para);
  if (hasAntithesis) {
    risk += 18;
    reasons.push('Symmetrical "Not X, but Y / Ikke X, men Y" AI cadence');
  }

  const triadMatches = para.match(/\b[\p{L}-]+,\s+[\p{L}-]+(?:,)?\s+(?:og|and)\s+[\p{L}-]+\b/giu) || [];
  if (triadMatches.length >= 1 && wordCount < 65) {
    risk += 12;
    reasons.push('Formulaic rule-of-three list ("X, Y og Z")');
  }

  const emDashCount = (para.match(/—|--| – /g) || []).length;
  const colonCount = (para.match(/:/g) || []).length;
  if (emDashCount >= 2 || colonCount >= 2) {
    risk += 14;
    reasons.push('Heavy em-dash / colon cadence typical of LLMs');
  }

  if (sentences.length >= 3) {
    const openers = sentences.map(s => s.replace(/^[«"'(\s]+/, '').split(/\s+/)[0]?.toLowerCase() || '');
    let consecSame = 0;
    let commonOpeners = 0;
    for (let i = 0; i < openers.length; i++) {
      if (COMMON_AI_OPENERS.has(openers[i])) commonOpeners++;
      if (i > 0 && openers[i] && openers[i] === openers[i - 1]) consecSame++;
    }
    if (consecSame >= 1 || commonOpeners / sentences.length >= 0.75) {
      risk += 16;
      reasons.push(`Repetitive sentence openers (${openers.slice(0, 3).join(' / ')})`);
    }

    const lens = sentences.map(s => s.split(/\s+/).filter(Boolean).length);
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    const sd = Math.sqrt(lens.reduce((s, l) => s + Math.pow(l - mean, 2), 0) / lens.length);
    const cv = mean > 0 ? sd / mean : 0;
    if (cv < 0.28) {
      risk += 16;
      reasons.push('Uniform sentence lengths (low burstiness)');
    }
    if (lens.length >= 3 && lens[lens.length - 1] <= 5 && lens[lens.length - 2] >= 11) {
      risk += 10;
      reasons.push('Clipped dramatic "mic-drop" ending typical of LLM fiction');
    }
  } else if (sentences.length === 1 && wordCount >= 4 && wordCount <= 14 && !para.trim().startsWith('«') && !para.trim().startsWith('"')) {
    risk += 15;
    reasons.push('Standalone 1-sentence narration beat (LLM staccato pattern)');
  }

  return {
    index,
    preview: para.length > 140 ? para.slice(0, 140) + '…' : para,
    wordCount,
    aiProbability: Math.min(97, Math.max(8, Math.round(risk))),
    reasons
  };
}

export function analyzeAiScore(text: string): AiScoreReport {
  const emptyBreakdown: AiForensicBreakdown = {
    buzzwordRisk: 0,
    rhythmRisk: 0,
    paragraphUniformityRisk: 0,
    openerRepetitionRisk: 0,
    syntacticSymmetryRisk: 0,
    lexicalPredictabilityRisk: 0,
    ngramRepetitionRisk: 0
  };

  if (!text || text.trim().length === 0) {
    return {
      aiProbability: 0,
      humanProbability: 100,
      burstinessScore: 90,
      perplexityScore: 90,
      flaggedBuzzwords: [],
      totalWords: 0,
      totalSentences: 0,
      suggestions: ["Manuscript text is empty."],
      breakdown: emptyBreakdown,
      paragraphRisks: [],
      highRiskParagraphCount: 0,
      strictVerdict: 'Low AI Risk (Likely Human)'
    };
  }

  const cleanText = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/^\*{3,}$|^-{3,}$/gm, '')
    .replace(/!\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '');

  const flaggedMap = new Map<string, number>();
  AI_BUZZWORD_PATTERNS.forEach(pattern => {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^\\p{L}])${escaped}([^\\p{L}]|$)`, 'giu');
    const matches = cleanText.match(regex);
    if (matches && matches.length > 0) {
      flaggedMap.set(pattern, matches.length);
    }
  });

  const flaggedBuzzwords = Array.from(flaggedMap.entries())
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count);
  const totalBuzzwordMatches = flaggedBuzzwords.reduce((acc, curr) => acc + curr.count, 0);

  const sentences = cleanText
    .split(/(?<=[.!?»"])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 3 && !s.startsWith('#') && !/^\*\*\d/.test(s));

  const totalSentences = Math.max(sentences.length, 1);
  const sentenceLengths = sentences.map(s => s.split(/\s+/).filter(Boolean).length).filter(n => n > 0);
  const totalWords = sentenceLengths.reduce((a, b) => a + b, 0);

  const meanLength = totalWords / Math.max(sentenceLengths.length, 1);
  const variance = sentenceLengths.reduce((sum, len) => sum + Math.pow(len - meanLength, 2), 0) / Math.max(sentenceLengths.length, 1);
  const stdDev = Math.sqrt(variance);
  const cv = meanLength > 0 ? stdDev / meanLength : 0;

  const longSentenceShare = sentenceLengths.filter(l => l >= 24).length / Math.max(sentenceLengths.length, 1);
  const veryShortShare = sentenceLengths.filter(l => l <= 6).length / Math.max(sentenceLengths.length, 1);
  const staccatoPenalty = (meanLength < 13 && longSentenceShare < 0.06 && veryShortShare > 0.22) ? 28 : 0;

  const burstinessScore = Math.max(10, Math.min(100, Math.round((cv / 0.72) * 88 - staccatoPenalty)));

  let rhythmRisk = Math.round(Math.max(0, Math.min(100, (1 - Math.min(cv, 0.85) / 0.85) * 90 + staccatoPenalty)));
  if (longSentenceShare < 0.05 && totalSentences >= 15) {
    rhythmRisk = Math.min(100, rhythmRisk + 18);
  }

  const rawParagraphs = cleanText
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(p => p.length > 15 && !/^\*\*[^*]{1,40}\*\*$/.test(p));

  const nonDialogueParas = rawParagraphs.filter(p => !p.startsWith('«') && !p.startsWith('"') && !p.startsWith('–'));
  const paraWordCounts = nonDialogueParas.map(p => p.split(/\s+/).filter(Boolean).length);
  const microParaRatio = paraWordCounts.length > 0
    ? paraWordCounts.filter(w => w <= 28).length / paraWordCounts.length
    : 0;
  let maxShortStreak = 0;
  let curStreak = 0;
  for (const w of paraWordCounts) {
    if (w <= 30) {
      curStreak++;
      if (curStreak > maxShortStreak) maxShortStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }
  const paragraphUniformityRisk = paraWordCounts.length < 4
    ? 25
    : Math.min(100, Math.round(microParaRatio * 75 + Math.min(35, Math.max(0, maxShortStreak - 2) * 8)));

  const openers = sentences
    .filter(s => !s.startsWith('«') && !s.startsWith('"'))
    .map(s => s.replace(/^[«"'(\s*]+/, '').split(/\s+/)[0]?.toLowerCase() || '')
    .filter(Boolean);
  let commonOpenerHits = 0;
  let consecutiveOpenerRepeats = 0;
  for (let i = 0; i < openers.length; i++) {
    if (COMMON_AI_OPENERS.has(openers[i])) commonOpenerHits++;
    if (i > 0 && openers[i] === openers[i - 1]) consecutiveOpenerRepeats++;
  }
  const commonOpenerRatio = openers.length > 0 ? commonOpenerHits / openers.length : 0;
  const consecOpenerRatio = openers.length > 1 ? consecutiveOpenerRepeats / (openers.length - 1) : 0;
  const openerRepetitionRisk = Math.min(100, Math.round(
    Math.max(0, (commonOpenerRatio - 0.22) * 140) + Math.min(45, consecOpenerRatio * 220)
  ));

  const kWords = Math.max(totalWords / 1000, 0.25);
  const antithesisCount = (cleanText.match(/\b(ikke\s+\S+(?:\s+\S+){0,4},\s*men\b|det\s+(?:var|er|handlet|handler)\s+ikke\b|not\s+(?:just|only|merely)\b[^.!?]{3,50}\bbut\b)/gi) || []).length;
  const triadCount = (cleanText.match(/\b[\p{L}-]+,\s+[\p{L}-]+(?:,)?\s+(?:og|and)\s+[\p{L}-]+\b/giu) || []).length;
  const emDashCount = (cleanText.match(/—|--/g) || []).length;
  const symmetryDensity = (antithesisCount * 3.5 + triadCount * 1.4 + emDashCount * 0.9) / kWords;
  const syntacticSymmetryRisk = Math.min(100, Math.round(symmetryDensity * 6.5));

  const allWords = cleanText
    .toLowerCase()
    .replace(/[^\p{L}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2);
  const mattr = computeMattr(allWords, 100);
  const perplexityScore = Math.min(100, Math.max(15, Math.round(((mattr - 0.45) / 0.42) * 100)));
  const lexicalPredictabilityRisk = Math.min(100, Math.max(5, Math.round(100 - perplexityScore)));

  const trigramCounts = new Map<string, number>();
  for (let i = 0; i < allWords.length - 2; i++) {
    const tri = `${allWords[i]} ${allWords[i + 1]} ${allWords[i + 2]}`;
    trigramCounts.set(tri, (trigramCounts.get(tri) || 0) + 1);
  }
  let repeatedTrigrams = 0;
  trigramCounts.forEach(c => { if (c >= 3) repeatedTrigrams += (c - 2); });
  const ngramRepetitionRisk = Math.min(100, Math.round((repeatedTrigrams / kWords) * 5.5));

  const buzzwordDensityPer1k = totalBuzzwordMatches / kWords;
  const buzzwordRisk = Math.min(100, Math.round(buzzwordDensityPer1k * 11 + Math.min(30, totalBuzzwordMatches * 3)));

  const paragraphRisks: ParagraphAiRisk[] = rawParagraphs
    .slice(0, 80)
    .map((p, idx) => scoreParagraphForensic(p, idx + 1));
  const highRiskParagraphCount = paragraphRisks.filter(p => p.aiProbability >= 55).length;

  const weightedRisk =
    rhythmRisk * 0.24 +
    paragraphUniformityRisk * 0.18 +
    openerRepetitionRisk * 0.16 +
    syntacticSymmetryRisk * 0.15 +
    buzzwordRisk * 0.14 +
    lexicalPredictabilityRisk * 0.08 +
    ngramRepetitionRisk * 0.05;

  const elevatedSignals = [
    rhythmRisk,
    paragraphUniformityRisk,
    openerRepetitionRisk,
    syntacticSymmetryRisk,
    buzzwordRisk,
    lexicalPredictabilityRisk
  ].filter(v => v >= 52).length;
  const compoundBoost = elevatedSignals >= 3 ? (elevatedSignals - 2) * 9 : 0;

  const aiProbability = Math.min(98, Math.max(5, Math.round(weightedRisk + compoundBoost)));
  const humanProbability = 100 - aiProbability;

  const strictVerdict: AiScoreReport['strictVerdict'] =
    aiProbability >= 60
      ? 'High AI Risk (Likely Flagged 75%+)'
      : aiProbability >= 32
      ? 'Moderate AI Risk (Mixed Signals)'
      : 'Low AI Risk (Likely Human)';

  const suggestions: string[] = [];
  if (paragraphUniformityRisk >= 45) {
    suggestions.push(`Micro-paragraph staccato detected (${Math.round(microParaRatio * 100)}% short paragraphs, streak of ${maxShortStreak}): merge clipped 1-sentence narration lines into organic 3–6 sentence paragraphs.`);
  }
  if (openerRepetitionRisk >= 40) {
    suggestions.push(`Repetitive sentence openers (${Math.round(commonOpenerRatio * 100)}% start with Han/Hun/Det/The/He/She): vary openings with time, setting, objects, or subordinate clauses.`);
  }
  if (rhythmRisk >= 45) {
    suggestions.push(`Sentence cadence looks AI-generated (avg ${meanLength.toFixed(1)} words, ${Math.round(longSentenceShare * 100)}% long sentences): add natural 24–38 word flowing sentences alongside irregular shorter ones.`);
  }
  if (syntacticSymmetryRisk >= 35) {
    suggestions.push(`Formulaic symmetry detected (${antithesisCount} "Not X, but Y / Ikke X, men Y" contrasts, ${triadCount} rule-of-three lists): break neat binary contrasts and triads.`);
  }
  if (flaggedBuzzwords.length > 0) {
    suggestions.push(`Replace ${totalBuzzwordMatches} flagged AI cliché(s) such as "${flaggedBuzzwords.slice(0, 4).map(f => f.word).join('", "')}".`);
  }
  if (perplexityScore < 55) {
    suggestions.push(`Lexical variety (MATTR ${perplexityScore}/100) is predictable — use more specific, concrete, idiomatic phrasing.`);
  }
  if (suggestions.length === 0) {
    suggestions.push(`Prose passes all 7 forensic signals with authentic human asymmetry and low AI fingerprint.`);
  }

  return {
    aiProbability,
    humanProbability,
    burstinessScore,
    perplexityScore,
    flaggedBuzzwords,
    totalWords,
    totalSentences,
    suggestions,
    breakdown: {
      buzzwordRisk,
      rhythmRisk,
      paragraphUniformityRisk,
      openerRepetitionRisk,
      syntacticSymmetryRisk,
      lexicalPredictabilityRisk,
      ngramRepetitionRisk
    },
    paragraphRisks,
    highRiskParagraphCount,
    strictVerdict
  };
}

async function runHumanizerModelCall(
  systemInstruction: string,
  userPrompt: string,
  options: {
    apiKey?: string;
    modelOverride?: string;
    temperature?: number;
    maxTokens?: number;
    jsonMode?: boolean;
  }
): Promise<{ text: string; modelUsed: string }> {
  const { apiKey, modelOverride = 'auto', temperature = 0.92, maxTokens = 16384, jsonMode = false } = options;

  const orKey = getOpenRouterKey();
  const activeOrModel = getSelectedModel();

  const useExplicitOr = modelOverride && modelOverride !== 'auto' && modelOverride !== 'gemini';
  const useAutoOr = modelOverride === 'auto' && !!orKey && !!activeOrModel;

  if (useExplicitOr || useAutoOr) {
    const targetModel = useExplicitOr ? modelOverride : activeOrModel;
    const messages: ChatMessage[] = [
      { role: 'system', content: systemInstruction },
      { role: 'user', content: userPrompt }
    ];
    const res = await chatCompletion(messages, {
      model: targetModel,
      temperature,
      maxTokens,
      responseFormat: jsonMode ? 'json_object' : undefined
    });
    return { text: res.content, modelUsed: res.model || targetModel };
  }

  const ai = getAI(apiKey);
  const runGemini = async (modelName: string) => {
    const response = await ai.models.generateContent({
      model: modelName,
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      config: {
        systemInstruction,
        temperature,
        topP: 0.96,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
      }
    });
    return { text: response.text || '', modelUsed: modelName };
  };

  try {
    return await withRetry(() => runGemini(getPrimaryTextModel()), !!apiKey);
  } catch (e: any) {
    console.warn(`Humanizer/Audit fallback from ${getPrimaryTextModel()} to ${getFallbackTextModel()}`, e);
    return await withRetry(() => runGemini(getFallbackTextModel()), !!apiKey);
  }
}

/**
 * Detects whether a chapter is Front Matter or Back Matter (Title Page, Copyright/ISBN,
 * Dedication, Table of Contents, Author Bio, Newsletter CTA, etc.) so editorial passes
 * never accidentally rewrite legal metadata or bios into fiction prose.
 */
export function isFrontOrBackMatterChapter(title: string, content: string): { isMeta: boolean; reason?: string } {
  const t = (title || '').trim().toLowerCase();
  const c = (content || '').trim();
  const cLow = c.toLowerCase();
  const words = c.split(/\s+/).filter(Boolean).length;

  // Explicit front/back matter title patterns
  if (
    /^(copyright|title page|dedication|acknowledg(e)?ments|table of contents|contents|about the author|don'?t miss out|also by|other books|colophon|imprint|front matter|back matter|forord|kolofon|om forfatteren)/i.test(t)
  ) {
    return { isMeta: true, reason: `Section title "${title}" matches front/back matter` };
  }

  // Strong copyright / ISBN / publication metadata signals in short sections
  const copyrightSignals = [
    /\bisbn[\s:-]*\d[\d-]{8,}/i,
    /copyright\s*©|©\s*\d{4}/i,
    /this is a work of fiction\.\s*similarities/i,
    /entirely a work of fiction|any resemblance to real/i,
    /all rights reserved/i,
    /first edition\.|initial release/i,
    /published by\s+.+,\s*\d{4}|publishing imprint/i
  ];
  const matchedSignals = copyrightSignals.filter(rx => rx.test(c));
  if (matchedSignals.length >= 2 && words < 450) {
    return { isMeta: true, reason: 'Contains copyright, ISBN, or publication metadata' };
  }

  // Newsletter / mailing list back matter
  if (words < 250 && (cLow.includes('books2read.com') || (cLow.includes('sign up to receive emails') && cLow.includes('new book')))) {
    return { isMeta: true, reason: 'Contains reader mailing list / back-matter link' };
  }

  return { isMeta: false };
}

/**
 * Instant, zero-cost Pre-Flight Manuscript Hygiene & QA Scanner.
 * Catches real publishing defects: stray draft/AI meta-commentary, cut-off sentences,
 * repeated double words, metadata leaks, and heavy "X, not Y" antithesis streaks.
 */
export function runManuscriptHygieneScan(title: string, content: string): ManuscriptHygieneReport {
  const metaCheck = isFrontOrBackMatterChapter(title, content);
  const issues: ManuscriptHygieneIssue[] = [];
  const paragraphs = (content || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean);

  const metaNotePatterns: RegExp[] = [
    /\bthis continues the narrative by\b/i,
    /\bthis continuation incorporates\b/i,
    /\bincorporating the .+ storyline from the source material\b/i,
    /\bstoryline from the source material\b/i,
    /\bexpanding it to match the length and psychological depth\b/i,
    /\bmaintaining the .+-style focus on\b/i,
    /\bthe chapter explores the moral complexity\b/i,
    /^\s*(sure|certainly|of course|absolutely)[,!.]?\s+(here is|below is|i have|i've)/i,
    /\bhere is the (revised|rewritten|updated|polished|edited|cleaned) (chapter|section|text|version|manuscript)\b/i,
    /\b(i hope this helps|let me know if you('d| would) like|feel free to ask|would you like me to)\b/i,
    /\b(summary of (changes|edits)|key improvements made|editorial changes applied|word count:\s*\d+)\b/i,
    /\bas an ai( language model)?\b/i,
    /\bnote:\s*(this chapter|i have|we have|revised to|removed|edited)\b/i,
    /^\s*```/
  ];

  const placeholderPatterns: RegExp[] = [
    /\[(?:todo|tbd|insert|note(?:\s+to\s+self)?|placeholder|edit|check|fix|add\s+scene|verify)[^\]]*\]/i,
    /<<[^>]{2,80}>>/,
    /<!--[\s\S]*?-->/
  ];

  paragraphs.forEach((p, idx) => {
    const pNum = idx + 1;

    // 0. Check for stray markdown code fences, raw HTML tags, broken unicode, or standalone page numbers
    if (/^\s*```/.test(p)) {
      issues.push({
        id: `artifact-fence-${pNum}`,
        severity: 'error',
        category: 'import_artifact',
        title: 'Stray Markdown code fence (```)',
        detail: 'Leftover formatting artifact from AI output or Markdown export.',
        snippet: p.slice(0, 120),
        paragraphIndex: pNum
      });
      return;
    }

    if (/^(#{1,6}\s|---|===|\* \* \*|!\[)/.test(p)) return;

    if (/^\s*(?:page\s+\d+|-\s*\d+\s*-|\d{1,4})\s*$/i.test(p)) {
      issues.push({
        id: `artifact-page-${pNum}`,
        severity: 'error',
        category: 'import_artifact',
        title: `Leftover page number ("${p.trim()}")`,
        detail: 'Standalone page number from PDF/document import that should not appear in the published text.',
        snippet: p.trim(),
        paragraphIndex: pNum
      });
      return;
    }

    if (/[\u00ad\ufffd]|<\/?(?:p|br|div|span|b|i|strong|em)\b|&nbsp;/i.test(p)) {
      issues.push({
        id: `artifact-markup-${pNum}`,
        severity: 'error',
        category: 'import_artifact',
        title: 'Leftover HTML tag or broken character',
        detail: 'Contains raw HTML markup (&nbsp;, <br>, <p>) or broken invisible characters from import.',
        snippet: p.slice(0, 160) + (p.length > 160 ? '…' : ''),
        paragraphIndex: pNum
      });
    }

    // 1. Stray draft / AI meta-commentary notes & assistant chatter
    for (const rx of metaNotePatterns) {
      if (rx.test(p)) {
        issues.push({
          id: `meta-${pNum}`,
          severity: 'error',
          category: 'meta_note',
          title: 'Stray AI note or assistant commentary',
          detail: 'Non-story AI/draft note left inside the manuscript that must be deleted before publishing.',
          snippet: p.slice(0, 180) + (p.length > 180 ? '…' : ''),
          paragraphIndex: pNum
        });
        break;
      }
    }

    // 1b. Author/editor placeholders ([TODO], [INSERT], HTML comments)
    for (const rx of placeholderPatterns) {
      if (rx.test(p)) {
        issues.push({
          id: `placeholder-${pNum}`,
          severity: 'error',
          category: 'placeholder',
          title: 'Unfinished placeholder or draft tag',
          detail: 'Contains a bracketed placeholder or HTML comment that should not appear in the published book.',
          snippet: p.slice(0, 180) + (p.length > 180 ? '…' : ''),
          paragraphIndex: pNum
        });
        break;
      }
    }

    // 2. Cut-off / truncated sentence at end of paragraph (ignore short titles, protected metadata, and signed notes like "- Helen")
    const wordCount = p.split(/\s+/).filter(Boolean).length;
    if (!metaCheck.isMeta && wordCount >= 8) {
      const stripped = p.replace(/[\*_`]+$/g, '').trim();
      const isSignedNote = /[-–—]\s*[A-ZÆØÅ][A-Za-zÆØÅæøå.'-]+(?:\s+[A-ZÆØÅ][A-Za-zÆØÅæøå.'-]+)?$/.test(stripped);
      if (stripped && !isSignedNote && !/[.!?…"”»'’)\]:—–-]$/.test(stripped)) {
        issues.push({
          id: `cutoff-${pNum}`,
          severity: 'error',
          category: 'cutoff_sentence',
          title: pNum === paragraphs.length ? 'Cut-off chapter ending (missing punctuation)' : 'Truncated sentence (missing end punctuation)',
          detail: 'This paragraph ends abruptly without terminal punctuation — check if words were cut off.',
          snippet: '…' + stripped.slice(-140),
          paragraphIndex: pNum
        });
      }
    }

    // 3. Accidental doubled words ("the the", "and and", etc.)
    const dblMatch = p.match(/\b([A-Za-zÆØÅæøå]{2,})\s+\1\b/i);
    if (dblMatch && !['had', 'that', 'is'].includes(dblMatch[1].toLowerCase())) {
      issues.push({
        id: `dbl-${pNum}`,
        severity: 'warning',
        category: 'double_word',
        title: `Repeated word: "${dblMatch[0]}"`,
        detail: 'Likely an accidental duplicate word typo.',
        snippet: p.slice(0, 160) + (p.length > 160 ? '…' : ''),
        paragraphIndex: pNum
      });
    }
  });

  // 4. Heavy "X, not Y" / "more X than Y" antithesis streak check
  const antithesisMatches = (content || '').match(/\b(not\s+[a-z]+\s*,\s*but\s+[a-z]+|[a-z]+\s*,\s*not\s+[a-z]+|more\s+like\s+[a-z]+\s+than\s+[a-z]+|ikke\s+[a-zæøå]+\s*,\s*men\s+[a-zæøå]+)\b/gi) || [];
  if (!metaCheck.isMeta && antithesisMatches.length >= 4) {
    issues.push({
      id: 'antithesis-cluster',
      severity: 'warning',
      category: 'antithesis_cliche',
      title: `Heavy "X, not Y" contrast pattern (${antithesisMatches.length}x)`,
      detail: 'Overusing symmetrical contrasts makes prose feel repetitive. An Editorial Cleanup pass can vary these naturally.',
      snippet: antithesisMatches.slice(0, 5).map(m => `"${m}"`).join(' · '),
      paragraphIndex: 0
    });
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const readinessScore = Math.max(20, Math.min(100, 100 - errorCount * 18 - warningCount * 6));

  return {
    isFrontOrBackMatter: metaCheck.isMeta,
    frontBackMatterReason: metaCheck.reason,
    issues,
    errorCount,
    warningCount,
    readinessScore
  };
}

/**
 * Deterministically removes all non-publishable artifacts from a chapter WITHOUT rewriting story prose:
 * - Stray AI/LLM meta-commentary notes, assistant preambles/outros, word count notes
 * - Unfinished [TODO]/[INSERT]/[NOTE] tags & HTML comments
 * - Leftover standalone page numbers, Markdown code fences, raw HTML tags, soft hyphens / replacement chars
 * - Accidental doubled words ("the the")
 * - Truncated paragraph endings missing terminal punctuation (appends period cleanly)
 */
export function scrubPublishArtifactsDeterministic(
  title: string,
  content: string
): { cleaned: string; removedCount: number; log: string[] } {
  const metaCheck = isFrontOrBackMatterChapter(title, content);
  const rawParagraphs = (content || '').split(/\n{2,}/);
  const kept: string[] = [];
  const log: string[] = [];
  let removedCount = 0;

  const dropParagraphPatterns: RegExp[] = [
    /\bthis continues the narrative by\b/i,
    /\bthis continuation incorporates\b/i,
    /\bincorporating the .+ storyline from the source material\b/i,
    /\bstoryline from the source material\b/i,
    /\bexpanding it to match the length and psychological depth\b/i,
    /\bmaintaining the .+-style focus on\b/i,
    /\bthe chapter explores the moral complexity\b/i,
    /^\s*(sure|certainly|of course|absolutely)[,!.]?\s+(here is|below is|i have|i've)/i,
    /\bhere is the (revised|rewritten|updated|polished|edited|cleaned) (chapter|section|text|version|manuscript)\b/i,
    /\b(i hope this helps|let me know if you('d| would) like|feel free to ask|would you like me to)\b/i,
    /\b(summary of (changes|edits)|key improvements made|editorial changes applied|word count:\s*\d+)\b/i,
    /\bas an ai( language model)?\b/i,
    /\bnote:\s*(this chapter|i have|we have|revised to|removed|edited)\b/i,
    /^\s*```[\w-]*\s*$/,
    /^\s*(?:page\s+\d+|-\s*\d+\s*-|\d{1,4})\s*$/i
  ];

  for (let i = 0; i < rawParagraphs.length; i++) {
    let p = rawParagraphs[i].trim();
    if (!p) continue;

    // Drop entire paragraph if it's a pure AI note, code fence, or standalone page number
    if (dropParagraphPatterns.some(rx => rx.test(p))) {
      removedCount++;
      log.push(`Removed non-story artifact: "${p.slice(0, 75)}${p.length > 75 ? '…' : ''}"`);
      continue;
    }

    // Strip inline HTML comments, placeholder tags, broken unicode, and raw HTML tags
    const beforeInline = p;
    p = p
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\[(?:todo|tbd|insert|note(?:\s+to\s+self)?|placeholder|edit|check|fix|add\s+scene|verify)[^\]]*\]/gi, '')
      .replace(/[\u00ad\ufffd]/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/<\/?(?:p|br|div|span|b|i|strong|em)\b[^>]*>/gi, '')
      .replace(/\b([A-Za-zÆØÅæøå]{2,})\s+\1\b/gi, (m, w) => (['had', 'that', 'is'].includes(w.toLowerCase()) ? m : w))
      .replace(/ {2,}/g, ' ')
      .trim();

    if (p !== beforeInline) {
      removedCount++;
      log.push(`Cleaned inline artifact/typo in paragraph #${i + 1}`);
    }

    if (!p) continue;

    // Fix truncated paragraph ending missing punctuation (skip headings, rules, front/back matter, and signed notes)
    const wordCount = p.split(/\s+/).filter(Boolean).length;
    if (!metaCheck.isMeta && wordCount >= 8 && !/^(#{1,6}\s|---|===|\* \* \*|!\[)/.test(p)) {
      const stripped = p.replace(/[\*_`]+$/g, '').trim();
      const isSignedNote = /[-–—]\s*[A-ZÆØÅ][A-Za-zÆØÅæøå.'-]+(?:\s+[A-ZÆØÅ][A-Za-zÆØÅæøå.'-]+)?$/.test(stripped);
      if (stripped && !isSignedNote && !/[.!?…"”»'’)\]:—–-]$/.test(stripped)) {
        p = p + '.';
        removedCount++;
        log.push(`Added missing period at end of paragraph #${i + 1}`);
      }
    }

    kept.push(p);
  }

  return {
    cleaned: kept.join('\n\n'),
    removedCount,
    log
  };
}

export interface DeepArtifactFinding {
  exactText: string;
  reason: string;
}

/**
 * Deep LLM Page-by-Page Publish-Readiness Sweep.
 * Scans a chapter ONLY for non-publishable artifacts (hidden AI commentary, author notes,
 * prompt echoes, meta-summaries, leftover page headers/footers, or broken draft fragments).
 * Returns exact verbatim snippets to remove — NEVER rewrites story prose and returns [] when clean.
 */
export async function runDeepArtifactSweep(
  title: string,
  content: string,
  language: string = 'English',
  apiKey?: string,
  modelOverride: string = 'auto'
): Promise<{ findings: DeepArtifactFinding[]; modelUsed: string }> {
  const systemInstruction = `You are a strict pre-press book proofreader checking a chapter RIGHT BEFORE printing/KDP publication.
Your ONLY job is to find non-story text that MUST NOT appear in the published book:
- Hidden AI/LLM meta-commentary, assistant replies, or continuation notes (e.g. "This chapter continues...", "Here is the revised version...", "Maintaining a thriller tone...")
- Author/editor notes, TODOs, placeholders, or outline reminders
- Leftover PDF running headers/footers, page numbers, or broken import junk
- Accidental prompt echoes or copy-paste duplicates

DO NOT flag normal story prose, dialogue, style, or grammar preferences.
If the chapter has ZERO non-publishable artifacts, return {"findings": []}.
Respond ONLY in valid JSON: {"findings": [{"exactText": "exact verbatim text from the chapter", "reason": "brief reason"}]}.`;

  const userPrompt = `CHAPTER TITLE: ${title}
LANGUAGE: ${language}

SCAN THIS FULL CHAPTER FOR ANY NON-PUBLISHABLE ARTIFACTS OR AI/DRAFT NOTES:
"""
${content}
"""`;

  const { text: raw, modelUsed } = await runHumanizerModelCall(systemInstruction, userPrompt, {
    apiKey,
    modelOverride,
    temperature: 0.1,
    maxTokens: 3000,
    jsonMode: true
  });

  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const findings: DeepArtifactFinding[] = Array.isArray(parsed.findings)
      ? parsed.findings
          .filter((f: any) => f && typeof f.exactText === 'string' && f.exactText.trim().length > 3)
          .map((f: any) => ({ exactText: f.exactText.trim(), reason: String(f.reason || 'Non-publishable artifact') }))
      : [];
    return { findings, modelUsed };
  } catch {
    return { findings: [], modelUsed };
  }
}

/**
 * Senior Publishing House Editorial Craft & Line-Edit Audit.
 * Replaces adversarial "94% AI" shaming with constructive, actionable editorial notes
 * that can be checked/unchecked and fed directly into the surgical rewrite pass.
 */
export async function runEditorialCraftAudit(
  text: string,
  language: string = 'English',
  genre: string = 'narrative',
  apiKey?: string,
  modelOverride: string = 'auto'
): Promise<EditorialCraftAuditResult> {
  const trimmed = text.trim();
  const sample =
    trimmed.length > 16000
      ? trimmed.slice(0, 6000) + '\n\n[...]\n\n' + trimmed.slice(Math.floor(trimmed.length / 2) - 2500, Math.floor(trimmed.length / 2) + 2500) + '\n\n[...]\n\n' + trimmed.slice(-5000)
      : trimmed;

  const systemInstruction = `You are a senior developmental & line editor at a top commercial publishing house (Penguin Random House / Cappelen Damm caliber).
Your job is to give the author honest, constructive, specific editorial feedback to make this chapter read like a gripping, publication-ready book — NOT to shame them with an "AI detector" score.
Evaluate 5 craft dimensions (0–100, where 85+ is publication-ready, 65–84 needs light line polish, <65 needs deeper editing):
1. showVsTell: Does the narrator trust the reader, or over-explain psychological/PR subtext right after dialogue and actions?
2. dialogueNaturalness: Does dialogue sound spoken, distinct, and human (interruptions, subtext, fragments), or overly formal/essayistic?
3. proseFreshness: Is imagery concrete and specific, or weighed down by stock thriller clichés, repeated openers, and "X, not Y" / "Ikke X, men Y" antitheses?
4. pacingAndHooks: Are openings grounded in action and endings sharp, or do chapters end on generic thematic wrap-up summaries ("Tomorrow would bring fresh challenges...")?
5. hygieneAndClarity: Is the text free of stray outline notes, cut-off sentences, awkward transitions, or typos?

Respond ONLY in valid JSON with keys:
- readinessScore (0-100 integer)
- verdict (1 concise sentence summarizing the chapter's editorial state)
- dimensions ({ showVsTell, dialogueNaturalness, proseFreshness, pacingAndHooks, hygieneAndClarity }, each 0-100 integer)
- strengths (array of 2-3 things working well in this chapter)
- actionableFixes (array of 3-6 specific, concrete editorial directives an editor can execute on this chapter)
- flaggedPassages (array of 2-4 specific quoted snippets from the text & brief editorial advice on how to tighten each)`;

  const userPrompt = `LANGUAGE: ${language}
GENRE: ${genre}

PERFORM A SENIOR EDITORIAL CRAFT AUDIT ON THIS CHAPTER:
"""
${sample}
"""`;

  const { text: raw, modelUsed } = await runHumanizerModelCall(systemInstruction, userPrompt, {
    apiKey,
    modelOverride,
    temperature: 0.25,
    maxTokens: 4096,
    jsonMode: true
  });

  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const clamp = (v: any, fb = 72) => Math.min(100, Math.max(0, Math.round(Number(v) || fb)));
    const dims = parsed.dimensions || {};
    const dimensions = {
      showVsTell: clamp(dims.showVsTell, 70),
      dialogueNaturalness: clamp(dims.dialogueNaturalness, 72),
      proseFreshness: clamp(dims.proseFreshness, 70),
      pacingAndHooks: clamp(dims.pacingAndHooks, 74),
      hygieneAndClarity: clamp(dims.hygieneAndClarity, 80)
    };
    const dimAvg = Math.round(
      (dimensions.showVsTell +
        dimensions.dialogueNaturalness +
        dimensions.proseFreshness +
        dimensions.pacingAndHooks +
        dimensions.hygieneAndClarity) / 5
    );
    const rawScore = clamp(parsed.readinessScore, dimAvg);
    // Keep overall readiness aligned with the 5 craft dimensions (avoid jarring mismatch)
    const readinessScore = Math.abs(rawScore - dimAvg) > 15 ? Math.round((rawScore + dimAvg) / 2) : rawScore;
    return {
      readinessScore,
      verdict: String(parsed.verdict || 'Editorial review complete.'),
      dimensions,
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
      actionableFixes: Array.isArray(parsed.actionableFixes) ? parsed.actionableFixes.map(String) : [],
      flaggedPassages: Array.isArray(parsed.flaggedPassages) ? parsed.flaggedPassages.map(String) : [],
      modelUsed
    };
  } catch {
    return {
      readinessScore: 72,
      verdict: 'Editorial review completed (structured parse fallback).',
      dimensions: {
        showVsTell: 70,
        dialogueNaturalness: 72,
        proseFreshness: 70,
        pacingAndHooks: 74,
        hygieneAndClarity: 78
      },
      strengths: [],
      actionableFixes: [raw.slice(0, 260)],
      flaggedPassages: [],
      modelUsed
    };
  }
}

export async function runDeepNeuralAiAudit(
  text: string,
  language: string = 'English',
  apiKey?: string,
  modelOverride: string = 'auto'
): Promise<DeepNeuralAuditResult> {
  const trimmed = text.trim();
  const sample =
    trimmed.length > 16000
      ? trimmed.slice(0, 6000) + '\n\n[...]\n\n' + trimmed.slice(Math.floor(trimmed.length / 2) - 2500, Math.floor(trimmed.length / 2) + 2500) + '\n\n[...]\n\n' + trimmed.slice(-5000)
      : trimmed;

  const systemInstruction = `You are a brutally honest forensic AI-content detector modeled after GPTZero, Originality.ai, and Pangram.
Your job is to catch AI-written prose — NEVER flatter the author. If a passage reads like Claude, GPT, or Gemini (even well-written Norwegian or English fiction), score it 75-98%.
Look specifically for:
1. Over-polished LLM thriller cadence (too many 1-2 sentence micro-paragraphs, dramatic 3-5 word mic-drop line endings).
2. Antithetical symmetry ("Not X, but Y" / "Ikke X, men Y") and rule-of-three lists.
3. Repetitive Subject-Verb sentence openers ("Han ...", "Hun ...", "Det var ...", "He ...", "She ...").
4. Low-entropy predictable transitions, clinical precision, or subtle English-to-Norwegian translationese.
5. Lack of messy, uneven human paragraph structure and colloquial irregularity.
Respond ONLY in valid JSON with keys: neuralAiProbability (0-100 integer), verdict (short string), topTells (array of 3-5 specific findings), worstParagraphNotes (array of 2-4 specific quoted snippets & why they scream AI).`;

  const userPrompt = `LANGUAGE: ${language}

ANALYZE THIS TEXT AS A STRICT THIRD-PARTY AI DETECTOR:
"""
${sample}
"""`;

  const { text: raw, modelUsed } = await runHumanizerModelCall(systemInstruction, userPrompt, {
    apiKey,
    modelOverride,
    temperature: 0.2,
    maxTokens: 1500,
    jsonMode: true
  });

  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      neuralAiProbability: Math.min(100, Math.max(0, Math.round(Number(parsed.neuralAiProbability) || 50))),
      verdict: String(parsed.verdict || 'Audit complete'),
      topTells: Array.isArray(parsed.topTells) ? parsed.topTells.map(String) : [],
      worstParagraphNotes: Array.isArray(parsed.worstParagraphNotes) ? parsed.worstParagraphNotes.map(String) : [],
      modelUsed
    };
  } catch {
    return {
      neuralAiProbability: 50,
      verdict: 'Could not parse structured neural audit; rely on strict forensic score.',
      topTells: [raw.slice(0, 240)],
      worstParagraphNotes: [],
      modelUsed
    };
  }
}

// Post-processing sanitizer to eradicate residual AI crutches
export function sanitizeAiBuzzwords(text: string): string {
  if (!text) return text;
  
  let cleaned = text;

  const replacements: [RegExp, string][] = [
    [/\bdelves into\b/gi, "examines"],
    [/\bdelve into\b/gi, "explore"],
    [/\bdelving into\b/gi, "exploring"],
    [/\bdelved into\b/gi, "explored"],
    [/\bdelve\b/gi, "examine"],
    [/\bdelves\b/gi, "examines"],
    [/\bdelving\b/gi, "exploring"],
    [/\ba testament to\b/gi, "proof of"],
    [/\btestament to\b/gi, "proof of"],
    [/\btestament\b/gi, "proof"],
    [/\bparadigm shift\b/gi, "major shift"],
    [/\bseamlessly\b/gi, "smoothly"],
    [/\bseamless\b/gi, "smooth"],
    [/\bever-evolving\b/gi, "changing"],
    [/\bever evolving\b/gi, "changing"],
    [/\bholistic approach\b/gi, "comprehensive approach"],
    [/\bholistic\b/gi, "comprehensive"],
    [/\bfostering a\b/gi, "building a"],
    [/\bfostering\b/gi, "nurturing"],
    [/\bfosters\b/gi, "encourages"],
    [/\bfostered\b/gi, "built"],
    [/\bsynergy\b/gi, "collaboration"],
    [/\bsynergies\b/gi, "collaborations"],
    [/\bvital role\b/gi, "key role"],
    [/\bpivotal role\b/gi, "central role"],
    [/\bpivotal moment\b/gi, "key turning point"],
    [/\bpivotal\b/gi, "crucial"],
    // Norwegian AI cliché & anglicism cleanup
    [/\bdykke dypt ned i\b/gi, "utforske"],
    [/\bdykke ned i\b/gi, "gå inn i"],
    [/\bdykker ned i\b/gi, "går inn i"],
    [/\bet rikt teppe av\b/gi, "en blanding av"],
    [/\bi dagens stadig skiftende landskap\b/gi, "i dag"],
    [/\bi dagens raskt skiftende verden\b/gi, "i vår tid"],
    [/\bet vitnesbyrd om\b/gi, "et tydelig tegn på"],
    [/\bspiller en avgjørende rolle\b/gi, "er helt sentralt"],
    [/\bsømløst\b/gi, "knirkefritt"],
    [/\bdet er viktig å merke seg at\b/gi, "merk at"],
    [/\bintricate web\b/gi, "complex network"],
    [/\bintricate\b/gi, "detailed"],
    [/\brich tapestry\b/gi, "vibrant mix"],
    [/\bvibrant tapestry\b/gi, "rich texture"],
    [/\btapestry\b/gi, "mosaic"],
    [/\bbeacon of hope\b/gi, "symbol of hope"],
    [/\bbeacon of light\b/gi, "guiding light"],
    [/\bbeacon of\b/gi, "symbol of"],
    [/\bbeacon\b/gi, "guide"],
    [/\bin today's fast-paced world\b/gi, "today"],
    [/\bin today's world\b/gi, "today"],
    [/\bin an era where\b/gi, "when"],
    [/\bin conclusion,\b/gi, "overall,"],
    [/\bin summary,\b/gi, "in short,"],
    [/\bit is worth noting that\b/gi, ""],
    [/\bit's worth noting that\b/gi, ""],
    [/\bit is worth noting\b/gi, ""],
    [/\bit is important to remember that\b/gi, ""],
    [/\bit is essential to\b/gi, "we must"],
    [/\btransformative journey\b/gi, "growth process"],
    [/\btransformative\b/gi, "profound"],
    [/\bgame-changer\b/gi, "turning point"],
    [/\bgamechanger\b/gi, "turning point"],
    [/\bspearhead\b/gi, "lead"],
    [/\bspearheading\b/gi, "leading"],
    [/\bharnessing the power of\b/gi, "using"],
    [/\bharnessing\b/gi, "using"],
    [/\bharness\b/gi, "use"],
    [/\bunravel the\b/gi, "explain the"],
    [/\bunraveling\b/gi, "explaining"],
    [/\bdeep dive\b/gi, "detailed look"],
    [/\bdive deep into\b/gi, "examine"],
    [/\bembark on a journey\b/gi, "begin"],
    [/\bembark on\b/gi, "start"],
    [/\bembarking on\b/gi, "starting"],
    [/\brealm of\b/gi, "field of"],
    [/\brealm\b/gi, "domain"],
    [/\bindispensable\b/gi, "essential"],
    [/\bresonate deeply with\b/gi, "connect with"],
    [/\bresonates with\b/gi, "connects with"],
    [/\bresonates\b/gi, "connects"],
    [/\billuminate\b/gi, "clarify"],
    [/\billuminating\b/gi, "revealing"],
    [/\bdemystify\b/gi, "simplify"],
    [/\bdemystifying\b/gi, "simplifying"],
    [/\bmyriad of\b/gi, "many"],
    [/\ba myriad of\b/gi, "many"],
    [/\bplethora of\b/gi, "abundance of"],
    [/\ba plethora of\b/gi, "many"],
    [/\bat its core,\b/gi, "fundamentally,"],
    [/\bfirst and foremost,\b/gi, "first,"],
    [/\bwithout further ado,\b/gi, ""],
    [/\bunderscore the importance of\b/gi, "highlight"],
    [/\bunderscores\b/gi, "highlights"],
    [/\bunderscore\b/gi, "highlight"],
    [/\bunderscoring\b/gi, "highlighting"],
    [/\bmultifaceted\b/gi, "complex"],
    [/\bunwavering\b/gi, "steady"],
    [/\bparamount\b/gi, "top priority"],
    [/\bcornerstone\b/gi, "foundation"],
    [/\bbedrock\b/gi, "foundation"],
    [/\bhallmark of\b/gi, "defining feature of"],
    [/\bcatalyst for\b/gi, "spark for"],
    [/\bfurthermore,\b/gi, "also,"],
    [/\bmoreover,\b/gi, "in addition,"]
  ];

  replacements.forEach(([regex, replacement]) => {
    cleaned = cleaned.replace(regex, replacement);
  });

  // Clean up double spaces or floating punctuation
  return cleaned.replace(/  +/g, ' ').replace(/ ,/g, ',');
}

export async function humanizeManuscript(
  content: string,
  mode: EditorialStrategyMode = 'editorial_cleanup',
  apiKey?: string,
  language: string = 'English',
  intensity: 'light' | 'moderate' | 'deep' = 'moderate',
  genre: 'narrative' | 'business' | 'memoir' | 'academic' | 'general' | 'sales_copy' | 'white_paper' | 'web_copy' | 'children_stories' = 'general',
  modelOverride: string = 'auto',
  forensicDiagnosis?: AiScoreReport,
  editorialBrief?: string[]
): Promise<string> {
  const diag = forensicDiagnosis || analyzeAiScore(content);

  let systemPersona = "";
  let strategyInstructions = "";

  const genreGuideline: Record<string, string> = {
    narrative: "GENRE FOCUS: Fiction & Commercial Thriller. Write like a seasoned human novelist — tight pacing, grounded concrete details, lived-in dialogue, subtext left unspoken.",
    children_stories: "GENRE FOCUS: Children's Stories & Picture Books. Warm, playful read-aloud cadence, natural human storytelling, and preserve [Illustration: ...] / !(placeholder:...) tags intact.",
    business: "GENRE FOCUS: Thought Leadership & Non-Fiction. Direct, experienced human executive voice with concrete examples and zero corporate waffle.",
    memoir: "GENRE FOCUS: Memoir & Personal Narrative. Intimate, imperfect, reflective human voice with real sensory texture.",
    academic: "GENRE FOCUS: Academic & Analytical. Clear, sharp, unpretentious scholarly prose without robotic transitions.",
    sales_copy: "GENRE FOCUS: Direct-Response Sales Copy. Conversational, punchy human persuasion without templated hype.",
    white_paper: "GENRE FOCUS: White Paper & Industry Report. Crisp analytical prose with varied paragraph depth and zero filler buzzwords.",
    web_copy: "GENRE FOCUS: Web Copy & Landing Pages. Human, direct, scannable copy that sounds written by a sharp founder.",
    general: "GENRE FOCUS: General Trade & Non-Fiction. Natural, authentic human readability and organic flow."
  };

  const intensityGuideline = {
    light: "EDITING INTENSITY: LIGHT COPY-EDIT. Fix awkward phrasing, clichés, stray notes, and punctuation issues while preserving ~85% of the author's original sentences.",
    moderate: "EDITING INTENSITY: BALANCED LINE EDIT. Tighten narrator over-explaining, sharpen dialogue, vary sentence rhythm, and smooth stiff transitions while keeping the author's voice.",
    deep: "EDITING INTENSITY: DEEP EDITORIAL REWRITE. Confidently cut redundant commentary, rebuild flat/cliché beats into vivid concrete prose, punch up dialogue, and sharpen openings & chapter endings while preserving 100% of plot events, facts, and character arcs."
  }[intensity] || "";

  const editorialCraftRules = `PUBLICATION-GRADE EDITORIAL CRAFT RULES (MANDATORY):
1. SHOW, DON'T OVER-EXPLAIN: Cut redundant analytical commentary that explains the obvious psychological or strategic subtext right after a line of dialogue or action. Trust the reader.
2. NATURAL, SPOKEN DIALOGUE: Make characters sound like real people — use contractions, interruptions, indirectness, and varied speech rhythms instead of polished essay-like thesis statements.
3. ELIMINATE CLICHÉS & SYMMETRICAL CRUTCHES: Replace stock similes, "Not X, but Y" / "Ikke X, men Y" / "more X than Y" antitheses, and neat rule-of-three lists with concrete, specific, grounded phrasing.
4. ORGANIC PARAGRAPH & SENTENCE RHYTHM: Mix natural flowing sentences with crisp beats; avoid stacking repetitive 1-2 sentence narration streaks or starting consecutive sentences with the same pronoun/opener ("He...", "She...", "The...", "Han...", "Hun...").
5. SHARP CHAPTER ENDINGS & CLEAN HYGIENE: Replace generic wrap-up summaries ("Tomorrow would bring fresh challenges...") with a concrete action, image, or line of dialogue. Remove any stray draft/AI outline meta-notes and fix any cut-off sentences cleanly.
6. PRESERVE AUTHOR VOICE & MEANING: Never flatten the author's personality or alter plot events, character names, dates, numbers, or Markdown headings.`;

  const customBriefBlock =
    editorialBrief && editorialBrief.length > 0
      ? `\nAUTHOR-APPROVED EDITORIAL BRIEF (EXECUTE EVERY ITEM BELOW):\n${editorialBrief.map((item, i) => `${i + 1}. ${item}`).join('\n')}\n`
      : '';

  const liveDefectBrief = `AUTOMATIC CRAFT SIGNALS DETECTED IN THIS TEXT:
- Sentence Rhythm Variance: ${diag.burstinessScore}/100 | Lexical Diversity: ${diag.perplexityScore}/100
- Flagged Clichés / Crutches: ${diag.flaggedBuzzwords.length > 0 ? diag.flaggedBuzzwords.slice(0, 8).map(b => `"${b.word}" (${b.count}x)`).join(', ') : 'None'}
- Notes: ${diag.suggestions.join(' | ')}`;

  if (mode === 'dialogue') {
    systemPersona = "You are a master fiction dialogue editor specializing in sharp, naturalistic, character-distinct spoken dialogue.";
    strategyInstructions = `MODE: DIALOGUE PUNCH-UP & SUBTEXT
- Focus primarily on spoken dialogue, dialogue tags, and beats immediately around speech.
- Strip essayistic/formal speech, add natural cadence, interruptions, and unspoken subtext, and keep each character's voice distinct.
- Leave surrounding narration mostly intact unless it over-explains what a character just said.`;
  } else if (mode === 'natural') {
    systemPersona = "You are a senior book line editor who transforms stiff, uneven drafts into relaxed, natural, effortless human prose.";
    strategyInstructions = `MODE: NATURAL VOICE & FLOW
- Smooth awkward transitions, break repetitive sentence openers, and restore a relaxed, lived-in human rhythm while keeping the author's exact voice.`;
  } else if (mode === 'authorial') {
    systemPersona = "You are a veteran literary editor at a top Scandinavian/international publishing house. You elevate commercial drafts into vivid, publication-grade literary prose.";
    strategyInstructions = `MODE: LITERARY & AUTHORIAL POLISH
- Sharpen sensory imagery, replace generic stock props/similes with specific grounded details, and elevate prose precision without sounding pretentious.`;
  } else {
    systemPersona = "You are a senior developmental & line editor at a top publishing house performing a focused editorial cleanup and craft polish.";
    strategyInstructions = `MODE: EDITORIAL CLEANUP & LINE POLISH (RECOMMENDED)
- Cut narrator over-explaining (Show, Don't Tell), tighten pacing, kill "X, not Y" crutches and stock clichés, sharpen dialogue, clean up any stray draft notes or truncated sentences, and end scenes on concrete beats.
- Preserve 100% of plot events, facts, character names, timestamps, numbers, and Markdown headings.`;
  }

  const selectedGenreGuideline = genreGuideline[genre] || genreGuideline.general;

  const prompt = `${systemPersona}

TASK: Edit and polish the manuscript text below to publication-house quality while preserving 100% of its plot events, facts, character names, numbers, timestamps, and Markdown headings/image tags.

${editorialCraftRules}
${customBriefBlock}
${liveDefectBrief}

CRITICAL LAWS:
1. FACTUAL & LENGTH INTEGRITY: Keep every plot point, name, date, number, Markdown heading (## / ###), blockquote, and image placeholder intact. Keep roughly the same total word count (within -20% to +15%; trimming redundant fluff is encouraged, NEVER summarize away scenes).
2. ${selectedGenreGuideline}
3. ${intensityGuideline}
4. ${strategyInstructions}
5. OUTPUT ONLY the complete revised Markdown text in ${language}. No preamble, no notes, no fences.
${getNorwegianStyleDirective(language)}

MANUSCRIPT TEXT TO EDIT:
"""
${content}
"""`;

  const temp = mode === 'authorial' ? 0.85 : mode === 'dialogue' ? 0.82 : 0.78;
  const { text } = await runHumanizerModelCall(systemPersona, prompt, {
    apiKey,
    modelOverride,
    temperature: temp,
    maxTokens: 16384
  });

  const cleaned = sanitizeAiBuzzwords((text || content).replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/i, '').trim());
  const origWords = content.split(/\s+/).filter(Boolean).length;
  const newWords = cleaned.split(/\s+/).filter(Boolean).length;
  if (origWords > 100 && newWords < origWords * 0.65) {
    console.warn(`Editorial output was truncated (${newWords} vs ${origWords} words). Keeping original to protect manuscript.`);
    return content;
  }
  return cleaned;
}

/**
 * Deterministically merges consecutive short narration-only micro-paragraphs (1-2 sentences, <180 chars)
 * into organic 3-5 sentence human paragraphs BEFORE the LLM rewrites transitions.
 * Strictly preserves dialogue lines, headings, separators, blockquotes, lists, and image placeholders.
 */
function mergeMicroNarrationParagraphs(text: string): string {
  const blocks = text.split(/\n{2,}/);
  const out: string[] = [];

  const isProtected = (b: string): boolean => {
    const t = b.trim();
    if (!t) return true;
    if (/^(#{1,6}\s|>|\* \* \*|· · ·|---|===|!\[|\[Illustration|[-*]\s|\d+\.\s|```)/i.test(t)) return true;
    if (/^[«"“„—–]/.test(t)) return true; // dialogue turn
    if (/[«"“„]/.test(t) && t.length < 220) return true; // short dialogue beat
    if (/^\d{2}\.\d{2}$/.test(t)) return true; // timestamp
    return false;
  };

  const countSentences = (b: string): number =>
    (b.match(/[.!?]+(?=\s|$)/g) || []).length;

  let i = 0;
  while (i < blocks.length) {
    const cur = blocks[i].trim();
    if (!cur) {
      i++;
      continue;
    }
    if (isProtected(cur)) {
      out.push(cur);
      i++;
      continue;
    }

    // Group consecutive short narration blocks (aim for varied 3-5 sentence chunks, alternating target sizes)
    const groupIdx = out.length;
    const targetWords = groupIdx % 3 === 0 ? 78 : groupIdx % 3 === 1 ? 52 : 95;
    let combined = cur;
    let combinedWords = cur.split(/\s+/).filter(Boolean).length;
    let mergedCount = 1;
    i++;

    while (i < blocks.length) {
      const next = blocks[i].trim();
      if (!next) {
        i++;
        continue;
      }
      if (isProtected(next)) break;
      const nextWords = next.split(/\s+/).filter(Boolean).length;
      const curSentences = countSentences(combined);
      const nextSentences = countSentences(next);
      // Only merge if current group is still short/staccato OR next paragraph is a tiny 1-2 sentence fragment
      if ((combinedWords < targetWords && nextWords < 55) || (mergedCount < 4 && nextSentences <= 2 && nextWords <= 28 && curSentences < 5)) {
        combined = `${combined} ${next}`;
        combinedWords += nextWords;
        mergedCount++;
        i++;
      } else {
        break;
      }
    }
    out.push(combined);
  }

  return out.join('\n\n');
}

/**
 * Extracts the top repeated sentence-opening words so rewrite passes can explicitly dismantle them.
 */
function findTopRepeatedOpeners(text: string): Array<{ word: string; count: number }> {
  const counts: Record<string, number> = {};
  const sentences = text.split(/(?<=[.!?])\s+|\n{2,}/);
  for (const s of sentences) {
    const cleaned = s.trim().replace(/^[«"“„'*(#\s]+/, '');
    const m = cleaned.match(/^([A-Za-zÆØÅæøå]+)/);
    if (!m) continue;
    const w = m[1];
    if (w.length < 2) continue;
    counts[w] = (counts[w] || 0) + 1;
  }
  return Object.entries(counts)
    .filter(([, c]) => c >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([word, count]) => ({ word, count }));
}

export async function humanizeManuscriptIdiotProof(
  content: string,
  options: {
    mode?: EditorialStrategyMode;
    apiKey?: string;
    language?: string;
    intensity?: 'light' | 'moderate' | 'deep';
    genre?: 'narrative' | 'business' | 'memoir' | 'academic' | 'general' | 'sales_copy' | 'white_paper' | 'web_copy' | 'children_stories';
    modelOverride?: string;
    targetMaxAi?: number;
    maxPasses?: number;
    editorialBrief?: string[];
    onProgress?: (msg: string) => void;
  } = {}
): Promise<IdiotProofHumanizeResult> {
  const {
    mode = 'editorial_cleanup',
    apiKey,
    language = 'English',
    intensity = 'moderate',
    genre = 'narrative',
    modelOverride = 'auto',
    targetMaxAi = 22,
    maxPasses = 2,
    editorialBrief,
    onProgress
  } = options;

  const initialReport = analyzeAiScore(content);
  const origWords = content.split(/\s+/).filter(Boolean).length;
  const passLog: string[] = [
    `Initial Craft Scan: ${100 - initialReport.aiProbability}/100 Prose Naturalness (${initialReport.highRiskParagraphCount} stiff paragraphs, ${initialReport.flaggedBuzzwords.reduce((a, b) => a + b.count, 0)} clichés)`
  ];

  // Pre-merge micro-narration paragraphs only when heavily staccato and not dialogue-only mode
  const preparedInput =
    mode !== 'dialogue' && intensity === 'deep' && initialReport.breakdown.paragraphUniformityRisk >= 55
      ? mergeMicroNarrationParagraphs(content)
      : content;
  if (preparedInput !== content) {
    passLog.push(`Smoothed consecutive 1–2 sentence narration streaks before Pass 1 (dialogue & headings preserved).`);
  }

  const topOpeners = findTopRepeatedOpeners(preparedInput);
  const openerNote =
    topOpeners.length > 0
      ? `REPEATED SENTENCE OPENERS TO VARY: ${topOpeners.map(o => `"${o.word}" (${o.count}x)`).join(', ')}`
      : 'Vary sentence openers naturally.';

  onProgress?.(`Pass 1/${maxPasses}: Running editorial cleanup & line polish${editorialBrief?.length ? ` (${editorialBrief.length} brief items)` : ''}...`);
  let bestContent = await humanizeManuscript(preparedInput, mode, apiKey, language, intensity, genre, modelOverride, initialReport, editorialBrief);
  let bestReport = analyzeAiScore(bestContent);
  let passesRun = 1;
  passLog.push(`Pass 1 Result: ${100 - bestReport.aiProbability}/100 Naturalness (${bestReport.highRiskParagraphCount} stiff paragraphs remaining)`);

  let usedModelLabel =
    modelOverride && modelOverride !== 'auto' && modelOverride !== 'gemini'
      ? modelOverride
      : modelOverride === 'auto' && getOpenRouterKey() && getSelectedModel()
      ? getSelectedModel()
      : getPrimaryTextModel();

  for (let pass = 2; pass <= maxPasses; pass++) {
    const needsAnotherPass =
      bestReport.aiProbability > targetMaxAi ||
      bestReport.breakdown.paragraphUniformityRisk >= 55 ||
      bestReport.highRiskParagraphCount >= 2;
    if (!needsAnotherPass) break;

    const worstParas = bestReport.paragraphRisks
      .filter(p => p.aiProbability >= 40)
      .sort((a, b) => b.aiProbability - a.aiProbability)
      .slice(0, 10);

    const liveOpeners = findTopRepeatedOpeners(bestContent);
    const liveOpenerStr =
      liveOpeners.length > 0
        ? liveOpeners.map(o => `"${o.word}" (${o.count}x)`).join(', ')
        : openerNote;

    onProgress?.(`Pass ${pass}/${maxPasses}: Surgical deep rewrite on ${worstParas.length} flagged paragraphs (currently ${bestReport.aiProbability}% AI, micro-staccato ${bestReport.breakdown.paragraphUniformityRisk}%)...`);

    const surgicalPrompt = `You are an elite forensic anti-AI prose editor performing PASS ${pass}/${maxPasses}.
Previous passes improved the text, but strict third-party-calibrated detection STILL flags it at ${bestReport.aiProbability}% AI risk (Micro-Paragraph Risk: ${bestReport.breakdown.paragraphUniformityRisk}/100, Opener Repetition: ${bestReport.breakdown.openerRepetitionRisk}/100, Syntactic Symmetry: ${bestReport.breakdown.syntacticSymmetryRisk}/100).

EXACT REMAINING DEFECTS TO ELIMINATE:
${bestReport.suggestions.map(s => `- ${s}`).join('\n')}
- ${liveOpenerStr}

SPECIFIC PARAGRAPHS STILL SOUNDING AI-WRITTEN:
${worstParas.map(p => `- Paragraph #${p.index} (${p.aiProbability}% AI): "${p.preview}" -> WHY: ${p.reasons.join('; ')}`).join('\n')}

NON-NEGOTIABLE REWRITE RULES:
1. DO NOT COPY THE INPUT'S PARAGRAPH BREAKS IF THEY ARE 1–2 SENTENCE NARRATION STREAKS. Keep paragraphs naturally varied (3–6 sentences for narration; keep dialogue turns separate as normal).
2. Break repeated subject-verb openings (${liveOpenerStr}) by opening sentences with time cues, objects, subordinate clauses, verbs, or physical setting.
3. Combine choppy short sentences into genuine, flowing 22–38 word human sentences mixed irregularly with shorter natural beats — NO predictable staccato punchlines.
4. Remove every "Ikke X, men Y" / "Ikke X, bare Y" / "Not X, but Y" antithesis, neat rule-of-three list, and em-dash pause.
5. Preserve 100% of plot events, facts, character names, numbers, timestamps, dialogue meaning, and Markdown headings/image tags. Keep word count within ±15% — NEVER summarize.
6. Output ONLY the complete revised Markdown text in ${language}.
${getNorwegianStyleDirective(language)}

TEXT TO FINALIZE:
"""
${bestContent}
"""`;

    const { text: passRaw, modelUsed } = await runHumanizerModelCall(
      "You are an elite forensic anti-AI editor performing an aggressive structural pass to push AI-detector scores below 20% while keeping publication-grade human prose.",
      surgicalPrompt,
      { apiKey, modelOverride, temperature: pass === 2 ? 0.96 : 0.99, maxTokens: 16384 }
    );
    if (modelUsed) usedModelLabel = modelUsed;

    let passClean = sanitizeAiBuzzwords((passRaw || '').replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/i, '').trim());
    const passWords = passClean.split(/\s+/).filter(Boolean).length;

    if (passClean && passWords >= origWords * 0.72) {
      // Ensure micro-narration paragraphs don't creep back up
      if (mode === 'bypass' || intensity === 'deep') {
        const preMergeCheck = analyzeAiScore(passClean);
        if (preMergeCheck.breakdown.paragraphUniformityRisk >= 55) {
          passClean = mergeMicroNarrationParagraphs(passClean);
        }
      }
      const passReport = analyzeAiScore(passClean);
      passesRun = pass;
      passLog.push(
        `Pass ${pass} Result: ${passReport.aiProbability}% AI Risk (micro-staccato ${passReport.breakdown.paragraphUniformityRisk}%, ${passReport.highRiskParagraphCount} high-risk) via ${usedModelLabel}`
      );
      if (
        passReport.aiProbability < bestReport.aiProbability ||
        (passReport.aiProbability === bestReport.aiProbability &&
          passReport.breakdown.paragraphUniformityRisk < bestReport.breakdown.paragraphUniformityRisk)
      ) {
        bestContent = passClean;
        bestReport = passReport;
      } else {
        passLog.push(`Kept Pass ${pass - 1} best score (${bestReport.aiProbability}% vs ${passReport.aiProbability}%).`);
      }
    } else {
      passLog.push(`Pass ${pass} skipped (output too short: ${passWords} vs ${origWords} words).`);
      break;
    }
  }

  return {
    content: bestContent,
    passesRun,
    initialReport,
    finalReport: bestReport,
    modelUsed: usedModelLabel,
    passLog
  };
}

export async function queryPublishingExpertKnowledge(
  query: string,
  apiKey?: string
): Promise<string> {
  const ai = getAI(apiKey);

  const prompt = `You are an elite Publishing Executive, Master Literary Agent, and ACX Audio Engineering Specialist.
Answer the following query with deep, authoritative, highly specific publishing wisdom and actionable technical guidelines:

USER QUERY: "${query}"

PROVIDE A COMPREHENSIVE, HIGHLY DETAILED RESPONSE COVERING:
1. Direct Executive Answer with step-by-step guidance.
2. Technical Industry Standards (ACX loudness specs: RMS -23dB to -18dB, peak -3.0dB, noise floor <= -60dB; KDP metadata & categories; ISBN vs ASIN rules).
3. Strategic Insights & Best Practices (prose rhythm, voice direction, marketing conversion, distribution channels).
4. Actionable Next Steps formatted in clean Markdown.`;

  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      thinkingConfig: { thinkingBudget: 2048 },
      systemInstruction: "You are an elite Publishing Executive, Master Literary Agent, and ACX Audio Director. Deliver clear, authoritative, and deeply knowledgeable answers."
    }
  }), !!apiKey);

  return response.text || "No response received from expert system.";
}

// ---------------------------------------------------------------------------
// VISUAL DESIGNER & CHAPTER ILLUSTRATION PIPELINE (NANO BANANA)
// ---------------------------------------------------------------------------

export interface CharacterProfile {
  id: string;
  name: string;
  role?: 'protagonist' | 'deuteragonist' | 'supporting' | 'antagonist' | 'companion' | 'guide';
  speciesOrType?: string; // e.g. "Human child (age 6)", "Small fluffy red fox", "Elderly owl wizard"
  physicalAppearance: string; // e.g. "Round cherubic cheeks, messy chestnut curly hair, bright hazel eyes, button nose"
  clothingAndAttire: string; // e.g. "Oversized mustard-yellow hooded raincoat with wooden buttons, navy blue rain boots, striped teal scarf"
  distinctiveFeatures: string; // e.g. "Always carries a glowing brass acorn lantern and a tiny brown leather satchel"
  colorPalette?: string[];
  lockedPromptAnchor: string; // The distilled immutable visual anchor prompt injected into all scene drawings
  isLocked?: boolean;
}

export interface ExtractedScene {
  id: string;
  title: string;
  excerpt: string;
  sceneSummary: string;
  characterNames: string[];
  suggestedPrompt: string;
  colorModeRecommendation: 'color' | 'black_and_white';
  suggestedArtStyle?: string;
  mood: string;
  composition: string; // e.g. "Wide cinematic shot", "Medium profile view", "Dynamic close-up action"
}

export interface ChapterIllustration {
  id: string;
  chapterId: string;
  sceneTitle: string;
  prompt: string;
  imageUrl: string;
  colorMode: 'color' | 'black_and_white';
  artStyle: string;
  aspectRatio: string;
  characterNamesUsed: string[];
  createdAt: number;
  insertedInMarkdown?: boolean;
}

export async function extractCharacterProfilesFromManuscript(
  manuscriptText: string,
  bookCategory?: string,
  apiKey?: string
): Promise<CharacterProfile[]> {
  if (!manuscriptText || manuscriptText.trim().length < 50) return [];
  const ai = getAI(apiKey);

  const isChildren = bookCategory === 'children_stories' || manuscriptText.toLowerCase().includes('picture book') || manuscriptText.toLowerCase().includes('children');

  const prompt = `You are a Lead Character Concept Artist and Visual Designer for ${isChildren ? "top Children's Illustrated Picture Books" : "Bestselling Fiction Novels"}.
Analyze the following manuscript excerpt and identify all key characters. For each character, create a meticulous, highly detailed visual character sheet and an immutable "lockedPromptAnchor" that will ensure 100% visual consistency across every single illustration in the book.

CRITICAL INSTRUCTIONS FOR CHARACTER COHESION:
1. Specify exact physical traits (species/type, age/build, facial structure, skin/fur/feather texture and color, eye color/shape, exact hair/quill style).
2. Specify exact, unchanging signature clothing & accessories (every color, garment, button, hat, shoes, prop).
3. The "lockedPromptAnchor" MUST be a single dense, vivid descriptive sentence that can be pasted directly into an AI image generator to recreate THIS EXACT SAME CHARACTER every time without alteration.

MANUSCRIPT CONTENT:
"""
${manuscriptText.substring(0, 25000)}
"""

Return a JSON array of character profiles.`;

  try {
    const response = await withRetry(() => ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              role: { type: Type.STRING, enum: ["protagonist", "deuteragonist", "supporting", "antagonist", "companion", "guide"] },
              speciesOrType: { type: Type.STRING },
              physicalAppearance: { type: Type.STRING },
              clothingAndAttire: { type: Type.STRING },
              distinctiveFeatures: { type: Type.STRING },
              lockedPromptAnchor: { type: Type.STRING }
            },
            required: ["name", "physicalAppearance", "clothingAndAttire", "lockedPromptAnchor"]
          }
        }
      }
    }), !!apiKey);

    const text = (response.text || "[]").replace(/```json/g, '').replace(/```/g, '').trim();
    const list = JSON.parse(text);
    if (Array.isArray(list)) {
      return list.map((c: any) => ({
        id: 'char_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        name: c.name || 'Unnamed Character',
        role: c.role || 'supporting',
        speciesOrType: c.speciesOrType || 'Human',
        physicalAppearance: c.physicalAppearance || '',
        clothingAndAttire: c.clothingAndAttire || '',
        distinctiveFeatures: c.distinctiveFeatures || '',
        lockedPromptAnchor: c.lockedPromptAnchor || `${c.name}: ${c.physicalAppearance}, wearing ${c.clothingAndAttire}`,
        isLocked: true
      }));
    }
    return [];
  } catch (e) {
    console.error("Failed to extract characters:", e);
    return [];
  }
}

export async function extractChapterScenesAndMoments(
  chapterTitle: string,
  chapterContent: string,
  existingCharacters: CharacterProfile[] = [],
  bookCategory: string = 'guides',
  apiKey?: string
): Promise<ExtractedScene[]> {
  if (!chapterContent || chapterContent.trim().length < 30) return [];
  const ai = getAI(apiKey);

  const isChildren = bookCategory === 'children_stories';
  const isGuides = bookCategory === 'guides' || bookCategory === 'white_paper';
  const isNonFiction = bookCategory === 'non_fiction';
  const isFiction = bookCategory === 'fiction';

  const charContext = existingCharacters.length > 0 && (isFiction || isChildren)
    ? `\nKNOWN CHARACTER BIBLE (LOCK VISUALS TO THESE):\n` + existingCharacters.map(c => `- ${c.name} (${c.speciesOrType || 'Character'}): ${c.lockedPromptAnchor}`).join('\n')
    : '';

  let roleAndGoal = `You are an elite Children's Book Art Director and Scene Designer.
Analyze this chapter and identify 2 to 4 key visual moments/scenes that would make captivating, storytelling illustrations.`;

  let fallbackStyle = 'Whimsical Storybook Watercolor';

  if (isGuides) {
    roleAndGoal = `You are an elite Technical Illustrator, Systems Architect, and Modern Information Designer (in the aesthetic style of Linear, Stripe, Apple Developer, and Figma blueprints).
Analyze this chapter and identify 2 to 4 key technical concepts, architectural diagrams, workflows, or developer/engineering moments that would benefit from clean visual illustrations or blueprints.`;
    fallbackStyle = 'Modern Tech & SaaS Vector';
  } else if (isNonFiction) {
    roleAndGoal = `You are an award-winning Editorial Art Director and Visual Information Designer (Harvard Business Review, The Economist, NYT).
Analyze this chapter and identify 2 to 4 key conceptual ideas, executive frameworks, or editorial metaphors that would make captivating, thought-provoking illustrations.`;
    fallbackStyle = 'Editorial Thought Leadership Illustration';
  } else if (isFiction) {
    roleAndGoal = `You are an elite Film Concept Artist and Cinematic Storyboard Illustrator.
Analyze this chapter and identify 2 to 4 pivotal narrative moments with high visual tension, atmospheric world-building, and character emotion.`;
    fallbackStyle = 'Cinematic Concept Art';
  }

  const prompt = `${roleAndGoal}

CHAPTER TITLE: "${chapterTitle}"
CATEGORY: "${bookCategory}"
${charContext}

CHAPTER TEXT:
"""
${chapterContent.substring(0, 15000)}
"""

FOR EACH VISUAL MOMENT / SCENE DETECTED:
1. Identify the core action, concept, mood, and setting.
2. Formulate an expert, highly descriptive image generation prompt (suggestedPrompt) capturing the visual's composition, environment, lighting, and focal elements.
3. Recommend whether the scene shines in 'color' or 'black_and_white'.

Return a JSON array matching the schema.`;

  try {
    const response = await withRetry(() => ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              excerpt: { type: Type.STRING },
              sceneSummary: { type: Type.STRING },
              characterNames: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedPrompt: { type: Type.STRING },
              colorModeRecommendation: { type: Type.STRING, enum: ["color", "black_and_white"] },
              suggestedArtStyle: { type: Type.STRING },
              mood: { type: Type.STRING },
              composition: { type: Type.STRING }
            },
            required: ["title", "excerpt", "sceneSummary", "suggestedPrompt", "colorModeRecommendation", "mood"]
          }
        }
      }
    }), !!apiKey);

    const text = (response.text || "[]").replace(/```json/g, '').replace(/```/g, '').trim();
    const list = JSON.parse(text);
    if (Array.isArray(list)) {
      return list.map((s: any) => ({
        id: 'scene_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        title: s.title || 'Visual Moment',
        excerpt: s.excerpt || '',
        sceneSummary: s.sceneSummary || '',
        characterNames: Array.isArray(s.characterNames) ? s.characterNames : [],
        suggestedPrompt: s.suggestedPrompt || s.sceneSummary,
        colorModeRecommendation: s.colorModeRecommendation === 'black_and_white' ? 'black_and_white' : 'color',
        suggestedArtStyle: s.suggestedArtStyle || fallbackStyle,
        mood: s.mood || 'Focus',
        composition: s.composition || 'Medium shot'
      }));
    }
    return [];
  } catch (e) {
    console.error("Failed to extract chapter scenes:", e);
    return [];
  }
}

export async function generateSceneIllustrationWithNanoBanana(params: {
  scenePrompt: string;
  chapterTitle?: string;
  colorMode: 'color' | 'black_and_white';
  artStyle: string;
  aspectRatio?: '1:1' | '16:9' | '4:3' | '3:4';
  charactersInScene?: CharacterProfile[];
  referenceImages?: string[];
  bookCategory?: string;
  apiKey?: string;
}): Promise<string> {
  const {
    scenePrompt,
    chapterTitle = '',
    colorMode,
    artStyle,
    aspectRatio = '4:3',
    charactersInScene = [],
    referenceImages = [],
    bookCategory = 'guides',
    apiKey
  } = params;

  const ai = getAI(apiKey);

  const isChildren = bookCategory === 'children_stories';
  const isGuides = bookCategory === 'guides' || bookCategory === 'white_paper';
  const isNonFiction = bookCategory === 'non_fiction';
  const isFiction = bookCategory === 'fiction';

  // 1. Synthesize Nano Banana Art Director prompt enforcing character consistency and color palette
  let characterConsistencyInstruction = '';
  if ((isFiction || isChildren) && charactersInScene && charactersInScene.length > 0) {
    characterConsistencyInstruction = `\nCRITICAL CHARACTER VISUAL CONSISTENCY ANCHORS (MANDATORY EXACT MATCHING):\n` +
      charactersInScene.map(c => `[CHARACTER "${c.name.toUpperCase()}"]: ${c.lockedPromptAnchor || c.physicalAppearance + ', wearing ' + c.clothingAndAttire}. Maintain exact face structure, hair, colors, proportions, and attire without deviation.`).join('\n') +
      `\nSTRICT CHARACTER RULE: The above characters MUST be rendered with 100% cohesive, identical physical features and outfits matching their established design across the entire book.\n`;
  }

  let colorModeDirective = '';
  if (colorMode === 'black_and_white') {
    if (isGuides) {
      colorModeDirective = `\nCOLOR MODE: CLEAN MONOCHROME BLUEPRINT & INK. Crisp, high-contrast black line art and technical architectural blueprints on a clean white background. Precision geometry, sharp technical lines, pure monochrome.\n`;
    } else {
      colorModeDirective = `\nCOLOR MODE: STRICT BLACK AND WHITE LINE ART / INK. Clean, high-contrast crisp black line art on a clean white background. Pure black outlines and elegant ink cross-hatching.\n`;
    }
  } else {
    if (isGuides) {
      colorModeDirective = `\nCOLOR MODE: VIBRANT MODERN TECH PALETTE. Clean modern SaaS palette (indigo, cyan, violet, slate), subtle atmospheric glow, crisp vector clarity, and balanced lighting.\n`;
    } else {
      colorModeDirective = `\nCOLOR MODE: VIBRANT FULL COLOR. Rich, cohesive, harmonious color palette with cinematic lighting, warm ambient highlights, and captivating visual storytelling depth.\n`;
    }
  }

  // Engineer the category-tuned Master Prompt
  let masterArtDirectorPrompt = '';
  if (isGuides) {
    masterArtDirectorPrompt = `You are "Nano Banana", an elite Technical Illustrator, Systems Architect, and Modern SaaS Visual Designer (in the style of Linear, Stripe, Apple Developer, and Figma architectural blueprints).
Create a single, cohesive, publication-quality technical illustration or architectural graphic for: "${scenePrompt}" (Chapter: "${chapterTitle}").
Art Style: "${artStyle}".
${colorModeDirective}
${characterConsistencyInstruction}
Composition: Ultra-clean layout, modern developer aesthetics, clear visual hierarchy, precision vector lines, balanced whitespace, professional technical finish.
Output ONLY the final detailed AI generation prompt string. No code fences, no conversational text.`;
  } else if (isNonFiction) {
    masterArtDirectorPrompt = `You are "Nano Banana", an award-winning Editorial Illustrator and Visual Information Designer (Harvard Business Review, The Economist, NYT).
Create a single, sophisticated, publication-quality editorial illustration for: "${scenePrompt}" (Chapter: "${chapterTitle}").
Art Style: "${artStyle}".
${colorModeDirective}
${characterConsistencyInstruction}
Composition: Thoughtful visual metaphor, sophisticated balance, elegant palette, professional editorial weight.
Output ONLY the final detailed AI generation prompt string. No code fences, no conversational text.`;
  } else if (isFiction) {
    masterArtDirectorPrompt = `You are "Nano Banana", a master Cinematic Concept Artist and Film Matte Painter.
Create a breathtaking, publication-quality scene illustration for: "${scenePrompt}" (Chapter: "${chapterTitle}").
Art Style: "${artStyle}".
${colorModeDirective}
${characterConsistencyInstruction}
Composition: Cinematic lighting, atmospheric depth, emotive character staging, high visual tension, immersive world-building.
Output ONLY the final detailed AI generation prompt string. No code fences, no conversational text.`;
  } else {
    masterArtDirectorPrompt = `You are "Nano Banana", an award-winning Children's Book Art Director and Master Illustrator (in the style of Beatrix Potter, Oliver Jeffers, Maurice Sendak, and Pixar).
Create a single, cohesive, publication-quality chapter illustration for: "${scenePrompt}" (Chapter: "${chapterTitle}").
Art Style: "${artStyle}".
${colorModeDirective}
${characterConsistencyInstruction}
Composition: Masterful visual storytelling, balanced focal point, rich environmental details, charming expressive character poses, clear readable silhouette.
Output ONLY the final detailed AI generation prompt string. No code fences, no conversational text.`;
  }

  const engineeredPrompt = `${scenePrompt}. ${colorModeDirective} Art Style: ${artStyle}. ${characterConsistencyInstruction} No text, no captions, no borders, no UI frames — pure full-bleed book illustration.`.trim();

  console.info("Book scene illustration request:", engineeredPrompt);

  // 1. If OpenAI key is configured, generate a real high-res storybook/editorial illustration via OpenAI gpt-image (with visual character reference lock if provided!)
  if (getStoredOpenAIApiKey()) {
    const oaImg = await generateImageWithOpenAI(engineeredPrompt, aspectRatio, undefined, referenceImages);
    if (oaImg) {
      return oaImg;
    }
  }

  // 2. Try Gemini / Nano Banana native image models (with locked visual character references attached!)
  const nanoBananaModels = ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-2.5-flash-image"];
  const validNanoRefs = (referenceImages || [])
    .filter(r => typeof r === 'string' && r.startsWith('data:image/') && !r.startsWith('data:image/svg'))
    .slice(0, 3);

  const nanoParts: any[] = [];
  for (const refDataUrl of validNanoRefs) {
    const match = refDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      nanoParts.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }
  }
  const nanoTextPrompt = validNanoRefs.length > 0
    ? `STRICT VISUAL CHARACTER & STYLE CONTINUITY: Use the attached reference image(s) as the canonical character and illustration style sheet. Preserve the EXACT same faces, hair, clothing, colors, shoes, and storybook art style while drawing the NEW scene below:\n\n${engineeredPrompt}`
    : engineeredPrompt;
  nanoParts.push({ text: nanoTextPrompt });

  let hitQuota429 = false;
  for (const model of nanoBananaModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: nanoParts }],
        config: {
          responseModalities: [Modality.IMAGE]
        }
      });
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData?.data) {
          console.info(`Successfully generated real book illustration via ${model}!`);
          return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
        }
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource_exhausted')) {
        hitQuota429 = true;
      }
      console.warn(`Nano Banana image model ${model} failed:`, msg.slice(0, 180));
    }
  }

  // 3. Do NOT silently return an empty pastel placeholder box when real image generation failed due to quota!
  if (hitQuota429) {
    throw new Error(
      "Gemini bildekvote er oppbrukt (HTTP 429). Legg inn din OpenAI API-nøkkel under User Settings -> Personal API Keys (eller aktiver fakturering på Gemini-nøkkelen) for å generere ekte bokillustrasjoner."
    );
  }

  // 4. For technical guides only, allow vector diagram fallback
  if (isGuides) {
    return generateProceduralSceneSvg(scenePrompt, colorMode, artStyle, charactersInScene, bookCategory);
  }

  throw new Error(
    "Kunne ikke generere ekte bokillustrasjon. Sjekk OpenAI- eller Gemini-nøkkelen din under User Settings -> Personal API Keys."
  );
}

export function sanitizeSvgToDataUri(rawSvg: string): string {
  if (!rawSvg) return '';
  let clean = rawSvg.trim();
  const match = clean.match(/<svg[\s\S]*?<\/svg>/i);
  if (match) {
    clean = match[0];
  } else {
    return '';
  }
  if (!clean.includes('xmlns=')) {
    clean = clean.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  // Replace raw unescaped & that isn't already an entity
  clean = clean.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  try {
    return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(clean)))}`;
  } catch (e) {
    console.warn("Failed to base64 encode SVG:", e);
    return '';
  }
}

export function generateProceduralSceneSvg(
  prompt: string,
  colorMode: 'color' | 'black_and_white',
  artStyle: string,
  characters: CharacterProfile[] = [],
  bookCategory: string = 'guides'
): string {
  const isBW = colorMode === 'black_and_white';
  const cleanPrompt = prompt.replace(/[<>&'"]/g, '').slice(0, 80);
  const isGuides = bookCategory === 'guides' || bookCategory === 'white_paper' || bookCategory === 'non_fiction';

  // Break prompt into key conceptual phrases for dynamic node labels
  const words = cleanPrompt.split(/\s+/).filter(w => w.length > 2);
  const node1Title = (words.slice(0, 3).join(' ') || 'Input & Source').toUpperCase();
  const node2Title = (words.slice(3, 6).join(' ') || 'Core Processing').toUpperCase();
  const node3Title = (words.slice(6, 10).join(' ') || 'Output & Result').toUpperCase();

  if (isGuides) {
    // High-tech modern dark-mode system architecture blueprint
    const bg = isBW ? '#ffffff' : '#090d16';
    const cardBg = isBW ? '#f8fafc' : '#111827';
    const border = isBW ? '#cbd5e1' : '#1e293b';
    const accent = isBW ? '#0f172a' : '#22d3ee';
    const subAccent = isBW ? '#475569' : '#818cf8';
    const textMain = isBW ? '#0f172a' : '#f8fafc';
    const textMuted = isBW ? '#64748b' : '#94a3b8';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 675" width="1200" height="675">
      <defs>
        <pattern id="techgrid" width="30" height="30" patternUnits="userSpaceOnUse">
          <path d="M 30 0 L 0 0 0 30" fill="none" stroke="${isBW ? '#e2e8f0' : '#1e293b'}" stroke-width="1" opacity="0.6"/>
        </pattern>
        <linearGradient id="glowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${accent}"/>
          <stop offset="100%" stop-color="${subAccent}"/>
        </linearGradient>
        <marker id="arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="${accent}"/>
        </marker>
      </defs>

      <!-- Canvas Background -->
      <rect width="1200" height="675" fill="${bg}"/>
      <rect width="1200" height="675" fill="url(#techgrid)"/>

      <!-- Header Top Bar -->
      <rect x="40" y="30" width="1120" height="70" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1.5"/>
      <circle cx="70" cy="65" r="14" fill="${accent}" opacity="0.2"/>
      <circle cx="70" cy="65" r="6" fill="${accent}"/>
      <text x="100" y="60" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="16" font-weight="800" fill="${textMain}" letter-spacing="0.5">
        TOPOLOGY &amp; ARCHITECTURAL SPECIFICATION
      </text>
      <text x="100" y="80" font-family="system-ui, sans-serif" font-size="12" fill="${textMuted}">
        ${cleanPrompt}
      </text>
      <rect x="1010" y="48" width="130" height="34" rx="8" fill="${isBW ? '#e2e8f0' : '#1e293b'}"/>
      <text x="1075" y="70" font-family="monospace" font-size="11" font-weight="700" fill="${accent}" text-anchor="middle">
        VERIFIED SPEC
      </text>

      <!-- Connection Lines -->
      <path d="M 370 285 L 470 285" stroke="${accent}" stroke-width="2.5" stroke-dasharray="6 4" marker-end="url(#arrow)"/>
      <path d="M 730 285 L 830 285" stroke="${accent}" stroke-width="2.5" stroke-dasharray="6 4" marker-end="url(#arrow)"/>
      <path d="M 600 395 L 600 460" stroke="${subAccent}" stroke-width="2" stroke-dasharray="4 4"/>

      <!-- Node 1 -->
      <g transform="translate(100, 160)">
        <rect width="270" height="250" rx="16" fill="${cardBg}" stroke="${border}" stroke-width="2"/>
        <rect width="270" height="40" rx="16" fill="${isBW ? '#e2e8f0' : '#1e293b'}"/>
        <text x="20" y="26" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="${accent}">
          01. STAGE ONE
        </text>
        <text x="20" y="70" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="${textMain}">
          ${node1Title}
        </text>
        <text x="20" y="95" font-family="monospace" font-size="11" fill="${textMuted}">
          • Data Ingestion &amp; Payload
        </text>
        <text x="20" y="120" font-family="monospace" font-size="11" fill="${textMuted}">
          • Schema Validation
        </text>
        <text x="20" y="145" font-family="monospace" font-size="11" fill="${textMuted}">
          • Event Streaming Bridge
        </text>
        <rect x="20" y="180" width="230" height="45" rx="8" fill="${isBW ? '#ffffff' : '#090d16'}" stroke="${border}"/>
        <text x="35" y="208" font-family="monospace" font-size="11" fill="${accent}">
          Status: OPERATIONAL
        </text>
      </g>

      <!-- Node 2 -->
      <g transform="translate(470, 160)">
        <rect width="260" height="250" rx="16" fill="${cardBg}" stroke="url(#glowGrad)" stroke-width="2"/>
        <rect width="260" height="40" rx="16" fill="${isBW ? '#e2e8f0' : '#1e293b'}"/>
        <text x="20" y="26" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="${subAccent}">
          02. CORE ENGINE
        </text>
        <text x="20" y="70" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="${textMain}">
          ${node2Title}
        </text>
        <text x="20" y="95" font-family="monospace" font-size="11" fill="${textMuted}">
          • Transformation Pipeline
        </text>
        <text x="20" y="120" font-family="monospace" font-size="11" fill="${textMuted}">
          • Distributed State Storage
        </text>
        <text x="20" y="145" font-family="monospace" font-size="11" fill="${textMuted}">
          • Low-Latency Execution
        </text>
        <rect x="20" y="180" width="220" height="45" rx="8" fill="${isBW ? '#ffffff' : '#090d16'}" stroke="${border}"/>
        <text x="35" y="208" font-family="monospace" font-size="11" fill="${subAccent}">
          Throughput: OPTIMAL
        </text>
      </g>

      <!-- Node 3 -->
      <g transform="translate(830, 160)">
        <rect width="270" height="250" rx="16" fill="${cardBg}" stroke="${border}" stroke-width="2"/>
        <rect width="270" height="40" rx="16" fill="${isBW ? '#e2e8f0' : '#1e293b'}"/>
        <text x="20" y="26" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="${accent}">
          03. DELIVERY LAYER
        </text>
        <text x="20" y="70" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="${textMain}">
          ${node3Title}
        </text>
        <text x="20" y="95" font-family="monospace" font-size="11" fill="${textMuted}">
          • Client Consumer APIs
        </text>
        <text x="20" y="120" font-family="monospace" font-size="11" fill="${textMuted}">
          • Analytics &amp; Monitoring
        </text>
        <text x="20" y="145" font-family="monospace" font-size="11" fill="${textMuted}">
          • Automated Persistence
        </text>
        <rect x="20" y="180" width="230" height="45" rx="8" fill="${isBW ? '#ffffff' : '#090d16'}" stroke="${border}"/>
        <text x="35" y="208" font-family="monospace" font-size="11" fill="${accent}">
          Output: VERIFIED
        </text>
      </g>

      <!-- Bottom Summary Box -->
      <rect x="100" y="470" width="1000" height="150" rx="16" fill="${cardBg}" stroke="${border}" stroke-width="1.5"/>
      <text x="130" y="505" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="${textMain}">
        CONCEPTUAL FLOW &amp; SPECIFICATION SUMMARY
      </text>
      <text x="130" y="535" font-family="system-ui, sans-serif" font-size="12" fill="${textMuted}">
        ${cleanPrompt}
      </text>
      <text x="130" y="575" font-family="monospace" font-size="11" font-weight="600" fill="${accent}">
        MANUSCRIPT ARCHITECTURAL VISUAL — PUBLICATION READY
      </text>
    </svg>`;
    return sanitizeSvgToDataUri(svg);
  }

  // Children's & Fiction Storybook Procedural Fallback
  const charNames = characters.map(c => c.name).join(' and ') || 'Scene Illustration';
  const bgColor = isBW ? '#ffffff' : '#f8fafc';
  const strokeColor = isBW ? '#111827' : '#4338ca';
  const accentColor = isBW ? '#374151' : '#f59e0b';
  const textColor = isBW ? '#111827' : '#1e1b4b';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" width="1200" height="900">
    <defs>
      <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="${isBW ? '#e5e7eb' : '#e2e8f0'}" stroke-width="1"/>
      </pattern>
      <linearGradient id="skyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="${isBW ? '#ffffff' : '#dbeafe'}"/>
        <stop offset="100%" stop-color="${isBW ? '#f9fafb' : '#fef3c7'}"/>
      </linearGradient>
    </defs>
    <rect width="1200" height="900" fill="url(#skyGrad)"/>
    <rect width="1200" height="900" fill="url(#grid)" opacity="0.4"/>
    <rect x="20" y="20" width="1160" height="860" rx="16" fill="none" stroke="${strokeColor}" stroke-width="${isBW ? '4' : '3'}"/>
    <rect x="150" y="740" width="900" height="100" rx="16" fill="#ffffff" stroke="${strokeColor}" stroke-width="2"/>
    <text x="600" y="775" font-family="'Plus Jakarta Sans', system-ui, sans-serif" font-size="18" font-weight="800" fill="${textColor}" text-anchor="middle">
      ${charNames.toUpperCase()} — ${isBW ? 'MONOCHROME STORYBOOK ILLUSTRATION' : 'STORY SCENE'}
    </text>
    <text x="600" y="810" font-family="'Georgia', serif" font-size="14" font-style="italic" fill="${isBW ? '#4b5563' : '#6366f1'}" text-anchor="middle">
      "${cleanPrompt}..."
    </text>
  </svg>`;

  return sanitizeSvgToDataUri(svg);
}

export interface ManuscriptVisualPlaceholder {
  rawMatch: string;
  placeholderId: string;
  description: string;
  index: number;
}

/**
 * Detects all unrendered visual placeholders inside manuscript prose.
 * Matches:
 * 1. Markdown placeholder syntax: ![Description](placeholder:id), ![Description](placeholder), ![Description]()
 * 2. Bracketed tags: [IMAGE: Description], [ILLUSTRATION: Description], [VISUAL: Description], [FIGURE: Description]
 */
export function detectManuscriptVisualPlaceholders(content: string): ManuscriptVisualPlaceholder[] {
  if (!content) return [];
  const results: ManuscriptVisualPlaceholder[] = [];

  // 1. Markdown placeholder syntax
  const mdRegex = /!\[([^\]]+)\]\((?:placeholder(?::([^\)\s]+))?|)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdRegex.exec(content)) !== null) {
    const description = match[1].trim();
    const explicitId = match[2];
    const placeholderId = explicitId || ('ph_' + Math.random().toString(36).substring(2, 9));
    results.push({
      rawMatch: match[0],
      placeholderId,
      description,
      index: match.index
    });
  }

  // 2. Bracketed text syntax (English + Norwegian)
  const bracketRegex = /\[(?:IMAGE|ILLUSTRATION(?:\s+CUE)?|ILLUSTRASJON|BILDE|VISUAL|FIGURE):\s*([^\]]+)\]/gi;
  while ((match = bracketRegex.exec(content)) !== null) {
    const description = match[1].trim();
    const placeholderId = 'ph_' + Math.random().toString(36).substring(2, 9);
    results.push({
      rawMatch: match[0],
      placeholderId,
      description,
      index: match.index
    });
  }

  return results;
}

/**
 * Analyzes a chapter manuscript and intelligently decides 1 to 3 pivotal moments where
 * a visual diagram, flowchart, technical schematic, or illustration should be inserted.
 */
export async function autoSuggestChapterVisualPlaceholders(
  chapterContent: string,
  chapterTitle: string,
  bookCategory: string,
  apiKey?: string,
  maxVisualsPerChapter: number = 2
): Promise<{ updatedContent: string; newPlaceholdersCount: number }> {
  if (!chapterContent || chapterContent.trim() === '') {
    return { updatedContent: chapterContent, newPlaceholdersCount: 0 };
  }
  const ai = getAI(apiKey);
  const isGuides = bookCategory === 'guides' || bookCategory === 'white_paper';

  const MAX_VISUALS_PER_CHAPTER = Math.max(1, Math.min(6, Math.round(maxVisualsPerChapter || 2)));
  const existingVisualMatches = chapterContent.match(/!\[[^\]]*\]\((?:asset:[^)]*|placeholder(?::[^)]*)?|data:image\/[^)]*|\s*)\)|\[(?:IMAGE|ILLUSTRATION(?:\s+CUE)?|ILLUSTRASJON|BILDE|VISUAL|FIGURE):[^\]]+\]/gi) || [];
  const slotsRemaining = Math.max(0, MAX_VISUALS_PER_CHAPTER - existingVisualMatches.length);
  if (slotsRemaining === 0) {
    return { updatedContent: chapterContent, newPlaceholdersCount: 0 };
  }

  const prompt = `You are an elite Book Designer and Visual Information Architect.
Analyze the following chapter manuscript ("${chapterTitle}") and identify EXACTLY ${slotsRemaining} pivotal moment${slotsRemaining > 1 ? 's' : ''} (maximum ${MAX_VISUALS_PER_CHAPTER} illustration${MAX_VISUALS_PER_CHAPTER > 1 ? 's' : ''} per chapter) where an illustrative visual will provide maximum reader value.

CHAPTER CONTENT:
${chapterContent.slice(0, 9000)}

TASK:
Pick EXACTLY ${slotsRemaining} distinct paragraph${slotsRemaining > 1 ? 's' : ''} (spaced nicely apart if 2) where inserting a visual adds clarity or narrative depth.
For each visual moment:
1. "anchorText": A short, verbatim snippet (15 to 30 characters) from the end of an existing paragraph in the chapter where the visual should be placed immediately after.
2. "visualDescription": A crisp, highly descriptive prompt for the visual (NO brackets or parentheses inside the description).

Return a JSON array of EXACTLY ${slotsRemaining} object(s) with keys: "anchorText", "visualDescription". Output ONLY valid JSON.`;

  try {
    const response = await withRetry(() => ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    }), !!apiKey);

    const text = (response.text || "[]").replace(/```json/g, '').replace(/```/g, '').trim();
    const suggestions = JSON.parse(text);
    if (!Array.isArray(suggestions) || suggestions.length === 0) {
      return { updatedContent: chapterContent, newPlaceholdersCount: 0 };
    }

    let updatedContent = chapterContent;
    let placedCount = 0;

    for (const item of suggestions.slice(0, slotsRemaining)) {
      if (placedCount >= slotsRemaining) break;
      if (!item.anchorText || !item.visualDescription) continue;
      const cleanDesc = String(item.visualDescription).replace(/[\[\]\r\n()]+/g, ' ').replace(/\s+/g, ' ').trim();
      const phId = 'ph_' + Date.now() + '_' + placedCount + '_' + Math.random().toString(36).substring(2, 7);
      const placeholderMarkdown = `\n\n![${cleanDesc}](placeholder:${phId})\n\n`;

      const anchorIdx = updatedContent.indexOf(item.anchorText);
      if (anchorIdx !== -1) {
        const insertPos = anchorIdx + item.anchorText.length;
        updatedContent = updatedContent.slice(0, insertPos) + placeholderMarkdown + updatedContent.slice(insertPos);
        placedCount++;
      }
    }

    // Fallback if anchor snippets weren't exact match
    if (placedCount === 0 && suggestions.length > 0) {
      const first = suggestions[0];
      const phId = 'ph_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
      const placeholderMarkdown = `\n\n![${first.visualDescription}](placeholder:${phId})\n\n`;
      const headingMatch = updatedContent.match(/^(#[^\n]+\n+)/);
      if (headingMatch) {
        updatedContent = updatedContent.replace(headingMatch[0], `${headingMatch[0]}${placeholderMarkdown}`);
        placedCount++;
      } else {
        updatedContent = `${placeholderMarkdown}${updatedContent}`;
        placedCount++;
      }
    }

    return { updatedContent, newPlaceholdersCount: placedCount };
  } catch (e) {
    console.error("Failed to auto-suggest visual placeholders:", e);
    return { updatedContent: chapterContent, newPlaceholdersCount: 0 };
  }
}

export interface SequencedVisualSlot {
  afterParagraphIndex: number;
  sceneTitle: string;
  visualPrompt: string;
  characterNames: string[];
  paragraphContext: string;
}

/**
 * Strips all existing markdown images, placeholder tags, and bracketed visual cues
 * so a chapter can be analyzed and illustrated completely fresh in exact story order.
 */
export function stripExistingVisualTagsFromChapter(chapterContent: string): string {
  if (!chapterContent) return '';
  return chapterContent
    .replace(/\r\n/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/gi, '')
    .replace(/!\((?:placeholder|asset):[^)]*\)/gi, '')
    .replace(/\[(?:IMAGE|ILLUSTRATION(?:\s+CUE)?|ILLUSTRASJON|BILDE|VISUAL|FIGURE):[^\]]+\]/gi, '')
    .replace(/^\s*\((?:asset|placeholder):[a-zA-Z0-9_]+\)\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Reads a chapter's clean prose paragraph-by-paragraph and selects EXACTLY `count`
 * key visual moments in strict chronological / logical story sequence, returning
 * deterministic paragraph indices so every generated image is placed right after
 * the exact paragraph it illustrates.
 */
export async function planSequencedChapterVisuals(
  chapterContent: string,
  chapterTitle: string,
  count: number,
  bookCategory: string,
  knownCharacterNames: string[] = [],
  apiKey?: string
): Promise<{ cleanParagraphs: string[]; slots: SequencedVisualSlot[] }> {
  const cleanProse = stripExistingVisualTagsFromChapter(chapterContent);
  const cleanParagraphs = cleanProse
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);

  if (cleanParagraphs.length === 0) {
    return { cleanParagraphs: [], slots: [] };
  }

  const targetCount = Math.max(1, Math.min(4, Math.round(count || 2)));
  const firstProseIdx = cleanParagraphs.length > 1 && /^#/.test(cleanParagraphs[0]) ? 1 : 0;
  const maxIdx = cleanParagraphs.length - 1;

  const numberedText = cleanParagraphs
    .map((p, idx) => `[P${idx}] ${p}`)
    .join('\n\n')
    .slice(0, 12000);

  const castHint = knownCharacterNames.length > 0
    ? `KNOWN LOCKED CHARACTERS IN THIS BOOK: ${knownCharacterNames.join(', ')}. Include the exact matching character names from this list in "characterNames" whenever they appear in that scene.`
    : '';

  const prompt = `You are a master Children's Book / Illustrated Book Art Director and Storyboard Editor.
Read the following chapter ("${chapterTitle}", category: ${bookCategory}) carefully from start to finish.
Each paragraph is numbered [P0], [P1], [P2], etc.

CHAPTER PROSE:
${numberedText}

${castHint}

TASK:
Select EXACTLY ${targetCount} distinct visual illustration moment${targetCount > 1 ? 's' : ''} in STRICT CHRONOLOGICAL / LOGICAL STORY ORDER (from earlier in the chapter to later in the chapter).
CRITICAL PLACEMENT RULES:
1. "afterParagraphIndex" MUST be an integer between ${firstProseIdx} and ${maxIdx}.
2. Each illustration MUST be placed IMMEDIATELY AFTER the exact paragraph [P#] where that visual action/moment happens in the text (NEVER before it happens, and NEVER out of order!).
3. If selecting ${targetCount > 1 ? targetCount : 2} moments, spread them naturally across the narrative progression so "afterParagraphIndex" values are strictly increasing.
4. "sceneTitle": Short, clear title of the exact story beat (3-8 words, matching the chapter's language).
5. "visualPrompt": Rich, vivid illustration prompt describing ONLY what is happening in that exact paragraph — characters' exact actions, poses, facial expressions, objects/props, lighting, and setting. NO brackets [] or parentheses ().
6. "characterNames": Array of character names actually present in that specific scene.

Return ONLY a valid JSON array of EXACTLY ${targetCount} object(s) with keys: "afterParagraphIndex", "sceneTitle", "visualPrompt", "characterNames".`;

  const ai = getAI(apiKey);
  try {
    const response = await withRetry(() => ai.models.generateContent({
      model: getPrimaryTextModel(),
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    }), !!apiKey);

    const raw = (response.text || "[]").replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalizedSlots: SequencedVisualSlot[] = parsed
        .slice(0, targetCount)
        .map((item: any, idx: number) => {
          const fallbackIdx = Math.min(
            maxIdx,
            Math.max(
              firstProseIdx,
              firstProseIdx + Math.floor(((idx + 1) * (maxIdx - firstProseIdx + 1)) / (targetCount + 1))
            )
          );
          const rawIdx = typeof item.afterParagraphIndex === 'number' ? Math.round(item.afterParagraphIndex) : fallbackIdx;
          const clampedIdx = Math.min(maxIdx, Math.max(firstProseIdx, rawIdx));
          const cleanPrompt = String(item.visualPrompt || item.sceneTitle || cleanParagraphs[clampedIdx].slice(0, 180))
            .replace(/[\[\]\r\n()]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const ctxStart = Math.max(firstProseIdx, clampedIdx - 1);
          const ctxEnd = Math.min(maxIdx, clampedIdx + 1);
          const paragraphContext = cleanParagraphs.slice(ctxStart, ctxEnd + 1).join(' ').slice(0, 900);

          return {
            afterParagraphIndex: clampedIdx,
            sceneTitle: String(item.sceneTitle || `Scene ${idx + 1}`).trim(),
            visualPrompt: cleanPrompt,
            characterNames: Array.isArray(item.characterNames) ? item.characterNames.map((n: any) => String(n).trim()).filter(Boolean) : [],
            paragraphContext
          };
        })
        .sort((a, b) => a.afterParagraphIndex - b.afterParagraphIndex);

      // Deduplicate identical paragraph indices so two images aren't stacked back-to-back if avoidable
      for (let i = 1; i < normalizedSlots.length; i++) {
        if (normalizedSlots[i].afterParagraphIndex <= normalizedSlots[i - 1].afterParagraphIndex) {
          if (normalizedSlots[i - 1].afterParagraphIndex + 1 <= maxIdx) {
            normalizedSlots[i].afterParagraphIndex = normalizedSlots[i - 1].afterParagraphIndex + 1;
          }
        }
      }

      return { cleanParagraphs, slots: normalizedSlots };
    }
  } catch (e) {
    console.error("planSequencedChapterVisuals failed, using deterministic paragraph fallback:", e);
  }

  // Deterministic evenly spaced fallback so auto-illustration never fails silently
  const fallbackSlots: SequencedVisualSlot[] = [];
  for (let i = 0; i < targetCount; i++) {
    const pIdx = Math.min(
      maxIdx,
      Math.max(
        firstProseIdx,
        firstProseIdx + Math.floor(((i + 1) * (maxIdx - firstProseIdx + 1)) / (targetCount + 1))
      )
    );
    const para = cleanParagraphs[pIdx];
    fallbackSlots.push({
      afterParagraphIndex: pIdx,
      sceneTitle: `${chapterTitle} — Moment ${i + 1}`,
      visualPrompt: para.replace(/[\[\]\r\n()]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 320),
      characterNames: knownCharacterNames.filter(name => para.toLowerCase().includes(name.toLowerCase().split(' ')[0])),
      paragraphContext: para.slice(0, 700)
    });
  }

  return { cleanParagraphs, slots: fallbackSlots };
}

export interface EditorialAutoFix {
  id: string;
  chapterId: string;
  chapterTitle: string;
  category: 'logic' | 'consistency' | 'language' | 'formatting';
  severity: 'high' | 'medium' | 'low';
  issueSummary: string;
  exactTarget: string;
  replacement: string;
  applied?: boolean;
}

/**
 * Performs a full cross-chapter editorial audit (logic, plot continuity, clothing/season
 * consistency, language/typos, and stray formatting artifacts) and returns verified,
 * exact surgical find-and-replace patches that can be applied in 1 click without touching
 * any embedded illustrations.
 */
export async function auditManuscriptForAutoFixes(
  chapters: { id: string; title: string; content: string }[],
  bookTitle: string = 'Untitled Book',
  language: string = 'English',
  apiKey?: string
): Promise<EditorialAutoFix[]> {
  const validChapters = chapters.filter(c => c.content && c.content.trim().length > 20);
  if (validChapters.length === 0) return [];

  // Build compact full-manuscript dump with chapter IDs, stripping only base64 data URIs if any
  const manuscriptDump = validChapters
    .map((ch, idx) => {
      const safeContent = ch.content.replace(/data:image\/[^)]+/g, 'data:image/...');
      return `=== CHAPTER ${idx + 1} | ID: ${ch.id} | TITLE: ${ch.title} ===\n${safeContent}`;
    })
    .join('\n\n')
    .slice(0, 120000);

  const prompt = `You are a world-class senior book editor, continuity supervisor, and proofreader.
Read the ENTIRE manuscript of "${bookTitle}" (Language: ${language}) carefully from Chapter 1 to the final chapter.

MANUSCRIPT:
${manuscriptDump}

AUDIT CHECKLIST — Find real, concrete issues across ALL chapters:
1. "logic": Plot holes, characters knowing things they shouldn't know yet, characters forgetting they have/stole an item, forgotten errands or unresolved contradictions.
2. "consistency": Clothing/footwear/coat fit changing mid-scene, season/weather contradicting earlier chapters (e.g. summer vs autumn), character name spelling or hyphenation inconsistencies.
3. "language": Typos, misspelled words, unnatural phrasing, awkward idioms, or grammar errors (keep the author's creative voice and playful style intact!).
4. "formatting": Stray punctuation on its own line (like a lone "!" or "/"), leftover markdown artifacts, or duplicate headings.

CRITICAL RULES FOR PATCHES:
- Return ONLY high-confidence, genuinely helpful fixes (up to 20 best fixes). Do NOT nitpick stylistic choices that already work well.
- "exactTarget" MUST be a VERBATIM substring copied EXACTLY from that chapter's text (10 to 260 characters long, enough context to be unique in that chapter).
- "replacement" MUST be the exact drop-in replacement text for "exactTarget".
- NEVER include or modify any markdown image tag like "![...](asset:...)" or "![...](placeholder:...)".
- Write "issueSummary" clearly in the manuscript's language (${language}).

Return ONLY a valid JSON array of objects with keys:
"chapterId", "category" ("logic"|"consistency"|"language"|"formatting"), "severity" ("high"|"medium"|"low"), "issueSummary", "exactTarget", "replacement".`;

  const ai = getAI(apiKey);
  const response = await withRetry(() => ai.models.generateContent({
    model: getPrimaryTextModel(),
    contents: prompt,
    config: {
      responseMimeType: "application/json"
    }
  }), !!apiKey);

  const raw = (response.text || '[]').replace(/```json/gi, '').replace(/```/g, '').trim();
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];

  const chapterMap = new Map(validChapters.map(c => [c.id, c]));
  const verified: EditorialAutoFix[] = [];

  parsed.forEach((item: any, idx: number) => {
    const ch = chapterMap.get(String(item.chapterId || ''));
    const target = typeof item.exactTarget === 'string' ? item.exactTarget : '';
    const replacement = typeof item.replacement === 'string' ? item.replacement : '';
    if (!ch || !target || target === replacement) return;
    // Protect embedded illustration tags from ever being modified
    if (/!\[[^\]]*\]\((?:asset:|placeholder:|data:image)/i.test(target)) return;
    // Verify exact substring match exists in chapter content so 1-click apply always succeeds
    if (!ch.content.includes(target)) return;

    const validCats = ['logic', 'consistency', 'language', 'formatting'];
    const validSev = ['high', 'medium', 'low'];
    verified.push({
      id: `fix_${Date.now()}_${idx}`,
      chapterId: ch.id,
      chapterTitle: ch.title,
      category: validCats.includes(item.category) ? item.category : 'language',
      severity: validSev.includes(item.severity) ? item.severity : 'medium',
      issueSummary: String(item.issueSummary || 'Suggested editorial improvement').trim(),
      exactTarget: target,
      replacement,
      applied: false
    });
  });

  // Sort high severity first
  const sevOrder = { high: 0, medium: 1, low: 2 };
  return verified.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);
}







