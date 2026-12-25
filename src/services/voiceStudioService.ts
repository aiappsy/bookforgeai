/**
 * VoiceStudio — local, OpenAI-compatible TTS service.
 *
 * VoiceStudio is a self-hosted text-to-speech server (default http://localhost:3900)
 * exposing OpenAI-compatible endpoints:
 *   - GET  /v1/audio/voices        -> available voices
 *   - POST /v1/audio/speech        -> synthesize text to audio bytes
 *   - GET  /.well-known/voicestudio-speech -> discovery metadata
 *
 * BYOK: the API key (if required by the running server) is supplied by the user
 * and stored in localStorage. No default / hardcoded keys are ever used.
 */

export interface VoiceStudioVoice {
  voice_id: string;
  name: string;
  category?: string;
  description?: string;
  labels?: Record<string, string>;
  preview_url?: string;
}

export interface VoiceStudioTTSSpeechOptions {
  voiceId?: string;
  model?: string;
  responseFormat?: 'mp3' | 'opus' | 'wav' | 'aac' | 'flac' | 'pcm';
  speed?: number;
}

const DEFAULT_BASE_URL = 'http://localhost:3900';

export function getVoiceStudioBaseUrl(): string {
  return localStorage.getItem('voicestudio_base_url') || DEFAULT_BASE_URL;
}

export function setVoiceStudioBaseUrl(url: string): void {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (trimmed) {
    localStorage.setItem('voicestudio_base_url', trimmed);
  } else {
    localStorage.removeItem('voicestudio_base_url');
  }
}

export function getVoiceStudioApiKey(): string {
  return localStorage.getItem('voicestudio_api_key') || '';
}

export function setVoiceStudioApiKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed) {
    localStorage.setItem('voicestudio_api_key', trimmed);
  } else {
    localStorage.removeItem('voicestudio_api_key');
  }
}

function authHeaders(apiKey?: string): Record<string, string> {
  const key = (apiKey ?? '').trim() || getVoiceStudioApiKey();
  const headers: Record<string, string> = {
    'Accept': 'application/json'
  };
  if (key) {
    headers['Authorization'] = `Bearer ${key}`;
  }
  return headers;
}

export function getVoiceGender(v: VoiceStudioVoice): 'male' | 'female' | 'neutral' {
  const g = (v.labels?.gender || '').toLowerCase().trim();
  if (g === 'male' || g === 'm') return 'male';
  if (g === 'female' || g === 'f') return 'female';

  const desc = (v.description || '').toLowerCase();
  const name = (v.name || '').toLowerCase();

  // Test female first because the substring "female" contains "male"
  if (/\bfemale\b/i.test(desc) ||
      /\b(woman|girl|lady|actress|she|her|queen|princess)\b/i.test(desc)) {
    return 'female';
  }

  if ((/\bmale\b/i.test(desc) && !/\bfemale\b/i.test(desc)) ||
      /\b(man|boy|guy|actor|he|him|his|king|prince)\b/i.test(desc)) {
    return 'male';
  }

  return 'neutral';
}

/**
 * Fallback voices used when the local VoiceStudio server is not reachable.
 * These are generic "browser" style placeholders so the voice casting UI still
 * has something to show; actual synthesis will use the browser Web Speech API
 * in that case.
 */
export const DEFAULT_VOICESTUDIO_VOICES: VoiceStudioVoice[] = [
  { voice_id: 'vs-female-warm', name: 'Aria', category: 'premade', description: 'Warm, conversational female narrator.', labels: { gender: 'female', accent: 'american', use_case: 'narration' } },
  { voice_id: 'vs-male-deep', name: 'Atlas', category: 'premade', description: 'Deep, authoritative male narrator.', labels: { gender: 'male', accent: 'american', use_case: 'narration' } },
  { voice_id: 'vs-female-british', name: 'Evelyn', category: 'premade', description: 'Elegant British female narrator.', labels: { gender: 'female', accent: 'british', use_case: 'narration' } },
  { voice_id: 'vs-male-british', name: 'Oliver', category: 'premade', description: 'Warm British male narrator.', labels: { gender: 'male', accent: 'british', use_case: 'narration' } },
  { voice_id: 'vs-female-soft', name: 'Luna', category: 'premade', description: 'Soft, expressive female voice for character roles.', labels: { gender: 'female', accent: 'american', use_case: 'dialogue' } },
  { voice_id: 'vs-male-young', name: 'Finn', category: 'premade', description: 'Youthful, friendly male voice.', labels: { gender: 'male', accent: 'american', use_case: 'conversational' } },
  { voice_id: 'vs-female-dramatic', name: 'Seraphine', category: 'premade', description: 'Dramatic, theatrical female voice.', labels: { gender: 'female', accent: 'american', use_case: 'drama' } },
  { voice_id: 'vs-male-dramatic', name: 'Magnus', category: 'premade', description: 'Cinematic, deep male trailer voice.', labels: { gender: 'male', accent: 'american', use_case: 'dramatic' } }
];

/**
 * Fetch available voices from the local VoiceStudio server.
 * Falls back to the local defaults if the server is unreachable or no key is set.
 */
export async function fetchVoiceStudioVoices(apiKey?: string): Promise<VoiceStudioVoice[]> {
  const key = (apiKey ?? '').trim() || getVoiceStudioApiKey();
  if (!key) {
    return DEFAULT_VOICESTUDIO_VOICES;
  }

  try {
    const baseUrl = getVoiceStudioBaseUrl();
    const res = await fetch(`${baseUrl}/v1/audio/voices`, {
      headers: authHeaders(key)
    });

    if (!res.ok) {
      console.warn(`VoiceStudio /v1/audio/voices returned ${res.status}; using default voices.`);
      return DEFAULT_VOICESTUDIO_VOICES;
    }

    const data = await res.json();

    // Support both `{ voices: [...] }` and a bare array.
    const raw = Array.isArray(data) ? data : (data?.voices ?? data?.data ?? []);
    if (!Array.isArray(raw)) {
      return DEFAULT_VOICESTUDIO_VOICES;
    }

    const fetched: VoiceStudioVoice[] = raw.map((v: any) => ({
      voice_id: v.voice_id || v.id || v.name,
      name: v.name || v.voice_id || v.id || 'VoiceStudio Voice',
      category: v.category || 'custom',
      description: v.description || (v.labels ? Object.values(v.labels).join(', ') : 'VoiceStudio voice'),
      labels: v.labels || {},
      preview_url: v.preview_url
    }));

    if (fetched.length === 0) {
      return DEFAULT_VOICESTUDIO_VOICES;
    }

    // Merge defaults so the casting UI always has a reasonable pool.
    const existingIds = new Set(fetched.map(v => v.voice_id));
    const merged = [...fetched];
    DEFAULT_VOICESTUDIO_VOICES.forEach(def => {
      if (!existingIds.has(def.voice_id)) {
        merged.push(def);
      }
    });
    return merged;
  } catch (e) {
    console.warn('Could not reach local VoiceStudio server:', e);
    return DEFAULT_VOICESTUDIO_VOICES;
  }
}

export function sanitizeTextForTTS(text: string): string {
  if (!text) return '';
  return text
    // Convert SSML break tags into human prosodic punctuation
    .replace(/<break\s+time=["']?(\d+)(ms|s)["']?\s*\/?>/gi, (_, val, unit) => {
      const ms = unit === 's' ? parseInt(val, 10) * 1000 : parseInt(val, 10);
      if (ms > 400) return ' ... ';
      if (ms > 150) return ' -- ';
      return ', ';
    })
    // Strip all other XML/HTML tags (like <phoneme>, <emphasis>) keeping inner text
    .replace(/<[^>]+>/g, '')
    // Normalize whitespace and clean up double punctuation
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/, '$1')
    .trim();
}

export interface VoiceStudioTTSSpeechResult {
  audioUrl: string | null;
  audioBlob: Blob | null;
}

/**
 * Synthesize text to speech using the local VoiceStudio server
 * (OpenAI-compatible `POST /v1/audio/speech`).
 *
 * Returns `null` when no API key is configured (caller should fall back to the
 * browser Web Speech API), or throws on a server error.
 */
export async function synthesizeVoiceStudioTTS(
  text: string,
  voiceId: string,
  apiKey?: string,
  options?: VoiceStudioTTSSpeechOptions
): Promise<string | null> {
  const key = (apiKey ?? '').trim() || getVoiceStudioApiKey();
  if (!key) {
    return null; // signal to caller to use browser Web Speech API fallback
  }

  const cleanText = sanitizeTextForTTS(text);
  if (!cleanText) return null;

  const baseUrl = getVoiceStudioBaseUrl();

  try {
    const payload: Record<string, any> = {
      model: options?.model || 'tts-1',
      voice: voiceId,
      input: cleanText,
      response_format: options?.responseFormat || 'mp3'
    };
    if (options?.speed) {
      payload.speed = options.speed;
    }

    const res = await fetch(`${baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        ...authHeaders(key),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`VoiceStudio TTS failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      throw new Error('VoiceStudio returned empty audio.');
    }

    return URL.createObjectURL(blob);
  } catch (e) {
    console.warn('VoiceStudio TTS error:', e);
    throw e;
  }
}

/** Alias kept for compatibility while iterating — synthesizeVoiceStudioTTS is the canonical name. */
export const synthesizeTTS = synthesizeVoiceStudioTTS;
export const fetchVoices = fetchVoiceStudioVoices;
export type Voice = VoiceStudioVoice;