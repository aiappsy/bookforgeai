/**
 * OpenRouter — BYOK multi-model text generation.
 *
 * Mirrors the Open Gravity pattern:
 *   - User brings their own OpenRouter API key (BYOK), stored in localStorage.
 *   - Full model catalog imported from https://openrouter.ai/api/v1/models.
 *   - Any model can be tested and selected ("deployed") as the active model.
 *   - All chat completions go to https://openrouter.ai/api/v1/chat/completions.
 *
 * No API key is ever hardcoded or read from the server bundle.
 */

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

export interface OpenRouterModel {
  id: string;
  name: string;
  context_length: number;
  max_completion_tokens?: number;
  pricing: {
    prompt: number; // USD per 1M tokens (can be 0 / negative in newer API)
    completion: number;
    request?: number;
    image?: number;
  };
  description?: string;
  created?: number;
  architecture?: {
    modality?: string;
    tokenizer?: string;
    instruct_type?: string | null;
  };
}

export function getOpenRouterKey(): string {
  return localStorage.getItem('openrouter_api_key') || '';
}

export function setOpenRouterKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed) {
    localStorage.setItem('openrouter_api_key', trimmed);
  } else {
    localStorage.removeItem('openrouter_api_key');
  }
}

export function getSelectedModel(): string {
  return localStorage.getItem('openrouter_selected_model') || '';
}

export function setSelectedModel(modelId: string): void {
  const trimmed = modelId.trim();
  if (trimmed) {
    localStorage.setItem('openrouter_selected_model', trimmed);
  } else {
    localStorage.removeItem('openrouter_selected_model');
  }
}

const OPENROUTER_MODELS_CACHE_KEY = 'openrouter_models_cache_v1';

export function getCachedOpenRouterModels(): OpenRouterModel[] {
  try {
    const raw = localStorage.getItem(OPENROUTER_MODELS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCachedOpenRouterModels(models: OpenRouterModel[]): void {
  try {
    const compact = models.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      context_length: m.context_length || 0,
      pricing: {
        prompt: Number(m.pricing?.prompt ?? 0),
        completion: Number(m.pricing?.completion ?? 0)
      }
    }));
    localStorage.setItem(OPENROUTER_MODELS_CACHE_KEY, JSON.stringify(compact));
  } catch (e) {
    console.warn('Could not cache OpenRouter models in localStorage:', e);
  }
}

function authHeaders(apiKey?: string): Record<string, string> {
  const key = (apiKey ?? '').trim() || getOpenRouterKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'X-Title': 'manus BookForgeAI'
  };
  if (typeof window !== 'undefined' && window.location?.origin) {
    headers['HTTP-Referer'] = window.location.origin;
  }
  if (key) {
    headers['Authorization'] = `Bearer ${key}`;
  }
  return headers;
}

/**
 * Import the full OpenRouter model catalog.
 * Returns an empty list if no key is configured or the request fails.
 */
export async function importAllModels(apiKey?: string): Promise<OpenRouterModel[]> {
  const key = (apiKey ?? '').trim() || getOpenRouterKey();
  if (!key) {
    throw new Error('OpenRouter API key is required to import models.');
  }

  try {
    const res = await fetch(`${OPENROUTER_BASE}/models`, {
      headers: authHeaders(key)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenRouter /models failed (${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
    // Sort by id for stable display and cache locally.
    const sorted = list.sort((a: OpenRouterModel, b: OpenRouterModel) => (a.id || '').localeCompare(b.id || ''));
    saveCachedOpenRouterModels(sorted);
    return sorted;
  } catch (e) {
    console.warn('OpenRouter import models error:', e);
    throw e;
  }
}

export interface TestResult {
  success: boolean;
  message: string;
  latencyMs?: number;
  model?: string;
}

/** Verify an OpenRouter API key with a minimal chat completion. */
export async function testOpenRouterKey(apiKey?: string): Promise<TestResult> {
  const key = (apiKey ?? '').trim() || getOpenRouterKey();
  if (!key) {
    return { success: false, message: 'OpenRouter API key is required.' };
  }
  const started = Date.now();
  try {
    const res = await fetch(`${OPENROUTER_BASE}/auth/key`, {
      headers: authHeaders(key)
    });
    if (res.ok) {
      return { success: true, message: 'OpenRouter API key is valid.', latencyMs: Date.now() - started };
    }
    // Some accounts may not expose /auth/key; fall back to a tiny completion.
    return testOpenRouterModel(key, getSelectedModel() || 'openai/gpt-4o-mini');
  } catch (e) {
    console.warn('OpenRouter key test error:', e);
    return { success: false, message: 'OpenRouter key test failed. Check the key and network.' };
  }
}

/** Test any imported model with a tiny completion. */
export async function testOpenRouterModel(apiKey: string, modelId: string): Promise<TestResult> {
  const key = (apiKey ?? '').trim() || getOpenRouterKey();
  if (!key) {
    return { success: false, message: 'OpenRouter API key is required.' };
  }
  if (!modelId) {
    return { success: false, message: 'A model id is required.' };
  }
  const started = Date.now();
  try {
    const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: authHeaders(key),
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        max_tokens: 8,
        temperature: 0
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { success: false, message: `Model test failed (${res.status}): ${errText.slice(0, 200)}` };
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    return {
      success: true,
      message: `Model responded: "${(content || '').slice(0, 60)}"`,
      latencyMs: Date.now() - started,
      model: modelId
    };
  } catch (e) {
    console.warn('OpenRouter model test error:', e);
    return { success: false, message: 'Model test failed. Check the key and network.' };
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json_object';
  stop?: string[];
}

export interface ChatCompletionResult {
  content: string;
  model: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/**
 * Full OpenAI-compatible chat completion via OpenRouter.
 * Throws on error so callers can surface a clear message.
 */
export async function chatCompletion(
  messages: ChatMessage[],
  options: ChatCompletionOptions = {}
): Promise<ChatCompletionResult> {
  const key = getOpenRouterKey();
  if (!key) {
    throw new Error('OpenRouter API key is not configured. Add it in Settings → AI Models.');
  }
  const model = (options.model || '').trim() || getSelectedModel();
  if (!model) {
    throw new Error('No OpenRouter model selected. Import models and deploy one in Settings → AI Models.');
  }

  const buildPayload = (msgList: ChatMessage[], maxTok: number) => {
    const p: Record<string, any> = {
      model,
      messages: msgList,
      temperature: options.temperature ?? 0.7,
      max_tokens: maxTok
    };
    if (options.responseFormat) {
      p.response_format = { type: options.responseFormat };
    }
    if (options.stop?.length) {
      p.stop = options.stop;
    }
    return p;
  };

  const runSingleCall = async (msgList: ChatMessage[], requestedMax: number) => {
    let res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: authHeaders(key),
      body: JSON.stringify(buildPayload(msgList, requestedMax))
    });
    // If a model rejects 16384 max_tokens (e.g. 8K output cap), retry seamlessly with 8192
    if (!res.ok && requestedMax > 8192 && (res.status === 400 || res.status === 422)) {
      res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
        method: 'POST',
        headers: authHeaders(key),
        body: JSON.stringify(buildPayload(msgList, 8192))
      });
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenRouter chat failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    return res.json();
  };

  const requestedMax = options.maxTokens ?? 16384;
  let data = await runSingleCall(messages, requestedMax);
  let accumulated = data?.choices?.[0]?.message?.content ?? '';
  let finishReason = data?.choices?.[0]?.finish_reason;

  // Auto-continue up to 2 times if truncated mid-response (e.g. 44-chapter outlines or reasoning models)
  let continuations = 0;
  while (
    finishReason === 'length' &&
    options.responseFormat !== 'json_object' &&
    continuations < 2 &&
    accumulated.trim().length > 0
  ) {
    continuations++;
    const contMessages: ChatMessage[] = [
      ...messages,
      { role: 'assistant', content: accumulated },
      { role: 'user', content: 'Continue directly from the exact word/character where you stopped. Do not repeat anything already written.' }
    ];
    try {
      const nextData = await runSingleCall(contMessages, requestedMax);
      const nextChunk = nextData?.choices?.[0]?.message?.content ?? '';
      if (!nextChunk) break;
      accumulated += nextChunk;
      finishReason = nextData?.choices?.[0]?.finish_reason;
      data = nextData;
    } catch {
      break;
    }
  }

  return {
    content: accumulated,
    model: data?.model || model,
    usage: data?.usage
  };
}