/**
 * llmService — unified text generation with provider routing.
 *
 * Priority:
 *   1. OpenRouter (BYOK) if the user has configured a key + selected model.
 *   2. Google Gemini (BYOK) if the user has configured a Gemini key.
 *
 * No server-owned keys are used. Everything is BYOK from localStorage.
 */

import {
  getOpenRouterKey,
  getSelectedModel,
  chatCompletion,
  type ChatMessage,
  type ChatCompletionOptions
} from './openRouterService';

export interface GenerateTextOptions {
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json_object';
  /**
   * When true, prefer Gemini (if configured) over OpenRouter. Defaults to false
   * so OpenRouter is the primary provider when both are configured.
   */
  preferGemini?: boolean;
}

export interface GenerateTextResult {
  content: string;
  provider: 'openrouter' | 'gemini';
  model: string;
}

export function getGeminiKey(): string {
  return (
    localStorage.getItem('user_custom_gemini_key') ||
    localStorage.getItem('gemini_api_key') ||
    ''
  );
}

function hasOpenRouter(): boolean {
  return Boolean(getOpenRouterKey() && getSelectedModel());
}

function hasGemini(): boolean {
  return Boolean(getGeminiKey());
}

/**
 * Dynamically import @google/genai only when a Gemini fallback is needed,
 * so OpenRouter-only builds do not hard-require the Gemini SDK.
 */
async function generateWithGemini(
  messages: ChatMessage[],
  options: GenerateTextOptions
): Promise<GenerateTextResult> {
  const { GoogleGenAI } = await import('@google/genai');
  const key = getGeminiKey();
  const ai = new GoogleGenAI({ apiKey: key });
  const model = options.responseFormat === 'json_object' ? 'gemini-2.5-flash' : 'gemini-2.5-flash';
  const response = await ai.models.generateContent({
    model,
    contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
  });
  const text = (response as any)?.text ?? '';
  return { content: text, provider: 'gemini', model };
}

/**
 * Generate text via the best available BYOK provider.
 * Throws a descriptive error if no provider is configured.
 */
export async function generateText(
  prompt: string,
  options: GenerateTextOptions = {}
): Promise<GenerateTextResult> {
  const messages: ChatMessage[] = [];
  if (options.systemPrompt) {
    messages.push({ role: 'system', content: options.systemPrompt });
  }
  messages.push({ role: 'user', content: prompt });

  const useGemini = options.preferGemini || !hasOpenRouter();

  if (useGemini && hasGemini()) {
    try {
      return await generateWithGemini(messages, options);
    } catch (e) {
      console.warn('Gemini generation failed, trying OpenRouter:', e);
      if (hasOpenRouter()) {
        const result = await chatCompletion(messages, {
          temperature: options.temperature ?? 0.7,
          maxTokens: options.maxTokens ?? 2048,
          responseFormat: options.responseFormat
        });
        return { content: result.content, provider: 'openrouter', model: result.model };
      }
      throw new Error('Gemini generation failed and no OpenRouter fallback is configured.');
    }
  }

  if (hasOpenRouter()) {
    const result = await chatCompletion(messages, {
      temperature: options.temperature ?? 0.7,
      maxTokens: options.maxTokens ?? 2048,
      responseFormat: options.responseFormat
    });
    return { content: result.content, provider: 'openrouter', model: result.model };
  }

  throw new Error(
    'No AI provider configured. Add an OpenRouter API key (and select a model) or a Gemini API key in Settings → AI Models.'
  );
}

/** Return the currently active provider/model label for display in the UI. */
export function getActiveModelLabel(): string {
  if (hasOpenRouter()) {
    return getSelectedModel();
  }
  if (hasGemini()) {
    return 'gemini (BYOK)';
  }
  return 'Not configured';
}

export function isAnyProviderConfigured(): boolean {
  return hasOpenRouter() || hasGemini();
}