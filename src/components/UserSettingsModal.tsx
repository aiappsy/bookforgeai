import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Key,
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Save,
  BookOpen,
  Sparkles,
  ShieldCheck,
  Zap,
  Globe,
  Sliders,
  HelpCircle,
  RefreshCw,
  Crown,
  ExternalLink,
  Lock,
  Eye,
  EyeOff,
  Check,
  ArrowRight
} from 'lucide-react';
import { UserProfile } from '../services/firebase';
import { testGeminiApiKey } from '../services/geminiService';
import { saveUserSettings } from '../services/storage';
import {
  importAllModels,
  testOpenRouterKey,
  testOpenRouterModel,
  getSelectedModel,
  setSelectedModel,
  getCachedOpenRouterModels,
  OpenRouterModel
} from '../services/openRouterService';

interface UserSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile | null;
  onProfileUpdated?: (updated: UserProfile) => void;
  onOpenSubscriptions?: () => void;
  initialTab?: 'profile' | 'api' | 'subscription';
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  onProfileUpdated,
  onOpenSubscriptions,
  initialTab = 'api'
}) => {
  const [activeTab, setActiveTab] = useState<'profile' | 'api' | 'subscription'>(initialTab);

  // Profile Fields
  const [displayName, setDisplayName] = useState(userProfile?.displayName || '');
  const [penName, setPenName] = useState(localStorage.getItem('user_pen_name') || '');
  const [authorBio, setAuthorBio] = useState(localStorage.getItem('user_author_bio') || '');
  const [favoriteGenre, setFavoriteGenre] = useState(localStorage.getItem('user_favorite_genre') || 'Fiction');
  const [defaultLanguage, setDefaultLanguage] = useState(localStorage.getItem('user_default_language') || 'English');

  // BYOK API Keys
  const [userGeminiKey, setUserGeminiKey] = useState(
    localStorage.getItem('user_custom_gemini_key') || localStorage.getItem('gemini_api_key') || ''
  );
  const [voiceStudioApiKey, setVoiceStudioApiKey] = useState(
    localStorage.getItem('voicestudio_api_key') || ''
  );
  const [voiceStudioBaseUrl, setVoiceStudioBaseUrl] = useState(
    localStorage.getItem('voicestudio_base_url') || 'http://localhost:3900'
  );
  const [userOpenAIKey, setUserOpenAIKey] = useState(
    localStorage.getItem('user_custom_openai_key') || localStorage.getItem('openai_api_key') || ''
  );
  const [preferredGeminiModel, setPreferredGeminiModel] = useState(
    localStorage.getItem('user_preferred_gemini_model') || 'gemini-3.5-flash-lite'
  );

  // OpenRouter (BYOK)
  const [openRouterApiKey, setOpenRouterApiKey] = useState(
    localStorage.getItem('openrouter_api_key') || ''
  );
  const [openRouterModels, setOpenRouterModels] = useState<OpenRouterModel[]>(() => getCachedOpenRouterModels());
  const [openRouterSearch, setOpenRouterSearch] = useState('');
  const [openRouterFreeOnly, setOpenRouterFreeOnly] = useState(false);
  const [selectedOpenRouterModel, setSelectedOpenRouterModel] = useState<string>(getSelectedModel());
  const [importingModels, setImportingModels] = useState(false);
  const [testingOpenRouterKey, setTestingOpenRouterKey] = useState(false);
  const [openRouterKeyResult, setOpenRouterKeyResult] = useState<{ success: boolean; message: string } | null>(null);
  const [testingModelId, setTestingModelId] = useState<string | null>(null);
  const [modelTestResults, setModelTestResults] = useState<Record<string, { success: boolean; message: string }>>({});

  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showVoiceStudioKey, setShowVoiceStudioKey] = useState(false);
  const [showOpenRouterKey, setShowOpenRouterKey] = useState(false);
  const [showOpenAIKey, setShowOpenAIKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (initialTab) {
        setActiveTab(initialTab);
      }
      if (userProfile) {
        setDisplayName(userProfile.displayName || '');
      }
      setUserGeminiKey(
        localStorage.getItem('user_custom_gemini_key') || localStorage.getItem('gemini_api_key') || ''
      );
      setVoiceStudioApiKey(localStorage.getItem('voicestudio_api_key') || '');
      setVoiceStudioBaseUrl(localStorage.getItem('voicestudio_base_url') || 'http://localhost:3900');
      setOpenRouterApiKey(localStorage.getItem('openrouter_api_key') || '');
      setSelectedOpenRouterModel(getSelectedModel());
      const cached = getCachedOpenRouterModels();
      if (cached.length > 0) setOpenRouterModels(cached);
      setUserOpenAIKey(
        localStorage.getItem('user_custom_openai_key') || localStorage.getItem('openai_api_key') || ''
      );
      setPreferredGeminiModel(
        localStorage.getItem('user_preferred_gemini_model') || 'gemini-3.5-flash-lite'
      );
    }
  }, [isOpen, initialTab, userProfile]);

  if (!isOpen) return null;

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);

    try {
      const trimmedGemini = userGeminiKey.trim();
      const trimmedVoiceStudio = voiceStudioApiKey.trim();
      const trimmedOpenRouter = openRouterApiKey.trim();

      localStorage.setItem('user_pen_name', penName);
      localStorage.setItem('user_author_bio', authorBio);
      localStorage.setItem('user_favorite_genre', favoriteGenre);
      localStorage.setItem('user_default_language', defaultLanguage);
      localStorage.setItem('user_preferred_gemini_model', preferredGeminiModel);

      // Save BYOK Keys across standard local storage identifiers & sync to Firestore settings
      if (trimmedGemini) {
        localStorage.setItem('user_custom_gemini_key', trimmedGemini);
        localStorage.setItem('gemini_api_key', trimmedGemini);
        saveUserSettings({ customApiKey: trimmedGemini }).catch(() => {});
      } else {
        localStorage.removeItem('user_custom_gemini_key');
        localStorage.removeItem('gemini_api_key');
        saveUserSettings({ customApiKey: '' }).catch(() => {});
      }

      if (trimmedVoiceStudio) {
        localStorage.setItem('voicestudio_api_key', trimmedVoiceStudio);
      } else {
        localStorage.removeItem('voicestudio_api_key');
      }
      localStorage.setItem('voicestudio_base_url', voiceStudioBaseUrl.trim());

      if (trimmedOpenRouter) {
        localStorage.setItem('openrouter_api_key', trimmedOpenRouter);
      } else {
        localStorage.removeItem('openrouter_api_key');
      }

      const trimmedOpenAI = userOpenAIKey.trim();
      if (trimmedOpenAI) {
        localStorage.setItem('user_custom_openai_key', trimmedOpenAI);
        localStorage.setItem('openai_api_key', trimmedOpenAI);
      } else {
        localStorage.removeItem('user_custom_openai_key');
        localStorage.removeItem('openai_api_key');
      }

      if (userProfile && onProfileUpdated) {
        onProfileUpdated({
          ...userProfile,
          displayName
        });
      }

      setMessage({ type: 'success', text: 'BYOK API keys & author preferences saved successfully!' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to update user profile' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestGeminiKey = async () => {
    if (!userGeminiKey.trim()) {
      setTestResult({
        success: false,
        message: 'Please enter a Gemini API Key first.'
      });
      return;
    }
    setTestingGemini(true);
    setTestResult(null);

    const result = await testGeminiApiKey(userGeminiKey.trim());
    setTestResult(result);
    setTestingGemini(false);
  };

  const handleTestOpenRouterKey = async () => {
    const trimmed = openRouterApiKey.trim();
    if (!trimmed) {
      setOpenRouterKeyResult({ success: false, message: 'Please enter an OpenRouter API Key first.' });
      return;
    }
    localStorage.setItem('openrouter_api_key', trimmed);
    setTestingOpenRouterKey(true);
    setOpenRouterKeyResult(null);
    const res = await testOpenRouterKey(trimmed);
    setOpenRouterKeyResult({
      success: res.success,
      message: res.latencyMs ? `${res.message} (${res.latencyMs}ms)` : res.message
    });
    setTestingOpenRouterKey(false);
  };

  const handleImportOpenRouterModels = async () => {
    const trimmed = openRouterApiKey.trim();
    if (!trimmed) {
      setOpenRouterKeyResult({ success: false, message: 'Paste your OpenRouter API Key first, then click Import All Models.' });
      return;
    }
    localStorage.setItem('openrouter_api_key', trimmed);
    setImportingModels(true);
    setOpenRouterKeyResult(null);
    try {
      const models = await importAllModels(trimmed);
      setOpenRouterModels(models);
      setOpenRouterKeyResult({
        success: true,
        message: `Imported ${models.length} OpenRouter AI models! Search below and click "Use Model" to activate any model.`
      });
    } catch (e: any) {
      setOpenRouterKeyResult({
        success: false,
        message: e?.message || 'Failed to import OpenRouter models.'
      });
    } finally {
      setImportingModels(false);
    }
  };

  const handleTestSingleOpenRouterModel = async (modelId: string) => {
    const trimmed = openRouterApiKey.trim();
    if (!trimmed) return;
    localStorage.setItem('openrouter_api_key', trimmed);
    setTestingModelId(modelId);
    const res = await testOpenRouterModel(trimmed, modelId);
    setModelTestResults((prev) => ({
      ...prev,
      [modelId]: {
        success: res.success,
        message: res.latencyMs ? `${res.message} (${res.latencyMs}ms)` : res.message
      }
    }));
    setTestingModelId(null);
  };

  const handleSelectOpenRouterModel = (modelId: string) => {
    const trimmed = openRouterApiKey.trim();
    if (trimmed) localStorage.setItem('openrouter_api_key', trimmed);
    setSelectedModel(modelId);
    setSelectedOpenRouterModel(modelId);
  };

  const filteredOpenRouterModels = openRouterModels.filter((m) => {
    if (openRouterFreeOnly) {
      const pPrompt = Number(m.pricing?.prompt ?? 1);
      const pComp = Number(m.pricing?.completion ?? 1);
      if (pPrompt > 0 || pComp > 0) return false;
    }
    const q = openRouterSearch.trim().toLowerCase();
    if (!q) return true;
    return (m.id || '').toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q);
  });

  const isGeminiConfigured = Boolean(userGeminiKey.trim());
  const isVoiceStudioConfigured = Boolean(voiceStudioApiKey.trim());
  const isOpenRouterConfigured = Boolean(openRouterApiKey.trim());

  const usagePercent = Math.min(
    100,
    Math.round(((userProfile?.monthlyAIWordUsage || 0) / (userProfile?.monthlyAIWordLimit || 10000)) * 100)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/80 backdrop-blur-md overflow-y-auto animate-fade-in">
      <div className="relative w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-zinc-200 overflow-hidden my-8">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-zinc-900 via-slate-900 to-blue-950 text-white p-6 relative">
          <button
            onClick={onClose}
            className="absolute top-5 right-5 p-2 text-zinc-400 hover:text-white rounded-full hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-500/20 border border-blue-400/30 rounded-2xl text-blue-300">
              <Key className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-extrabold tracking-tight">User Settings & BYOK API Keys</h2>
                <span className="text-[10px] font-black uppercase bg-blue-500/30 text-blue-300 px-2.5 py-0.5 rounded-full border border-blue-400/30">
                  BYOK Enabled
                </span>
              </div>
              <p className="text-xs text-zinc-300 mt-0.5">
                Connect your personal API keys for unlimited Google Gemini AI generation and ElevenLabs speech synthesis.
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex gap-2 mt-6 border-b border-white/10 pb-0">
            <button
              onClick={() => setActiveTab('api')}
              className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === 'api'
                  ? 'bg-white text-zinc-900 border-t-2 border-blue-500 shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Key className="w-3.5 h-3.5 text-blue-600" />
              <span>Personal API Keys (BYOK)</span>
              {isGeminiConfigured ? (
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => setActiveTab('profile')}
              className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === 'profile'
                  ? 'bg-white text-zinc-900 border-t-2 border-blue-500 shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <User className="w-3.5 h-3.5 text-zinc-500" />
              <span>Author Profile</span>
            </button>

            <button
              onClick={() => setActiveTab('subscription')}
              className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === 'subscription'
                  ? 'bg-white text-zinc-900 border-t-2 border-blue-500 shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Crown className="w-3.5 h-3.5 text-amber-500" />
              <span>Subscription & Usage</span>
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
          {message && (
            <div
              className={`p-4 rounded-2xl text-xs font-semibold flex items-center gap-2.5 ${
                message.type === 'success'
                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border border-red-200 text-red-700'
              }`}
            >
              {message.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
              )}
              <span>{message.text}</span>
            </div>
          )}

          {activeTab === 'api' && (
            <form onSubmit={handleSaveProfile} className="space-y-6">
              {/* BYOK Explanation Banner */}
              <div className="p-5 bg-gradient-to-br from-blue-50 via-indigo-50/70 to-slate-50 border border-blue-200 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-blue-600" />
                    <h3 className="text-sm font-extrabold text-blue-950 uppercase tracking-tight">
                      Bring Your Own Key (BYOK) Model
                    </h3>
                  </div>
                  <span className="text-[10px] font-black uppercase bg-blue-100 text-blue-800 px-2.5 py-0.5 rounded-full border border-blue-200">
                    Direct API Connection
                  </span>
                </div>
                <p className="text-xs text-zinc-700 leading-relaxed">
                  This application uses a <strong>Bring Your Own Key (BYOK)</strong> architecture. You supply your own personal API keys, which are stored securely in your browser session. Your keys grant you full control and direct access to Google Gemini models and ElevenLabs audio generation.
                </p>
              </div>

              {/* Step 1: Google Gemini API Key */}
              <div className="bg-zinc-50 p-5 rounded-2xl border border-zinc-200 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-black flex items-center justify-center">
                        1
                      </span>
                      <h4 className="text-sm font-extrabold text-zinc-900">
                        Google Gemini API Key <span className="text-red-500">*</span>
                      </h4>
                    </div>
                    <p className="text-xs text-zinc-500 mt-1 pl-7">
                      Required for AI chapter generation, book outliner, cover creation, and anti-AI humanizer.
                    </p>
                  </div>

                  <span
                    className={`text-[10px] font-extrabold px-3 py-1 rounded-full uppercase border shrink-0 ${
                      isGeminiConfigured
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-amber-800 border-amber-300'
                    }`}
                  >
                    {isGeminiConfigured ? '✓ Key Saved' : '⚠️ Required Key Missing'}
                  </span>
                </div>

                {/* Instructions Box for Gemini Key */}
                <div className="bg-white p-4 rounded-xl border border-zinc-200/80 space-y-2 text-xs text-zinc-700 pl-4 border-l-4 border-l-blue-600">
                  <div className="font-bold text-zinc-900 flex items-center gap-1.5">
                    <HelpCircle className="w-4 h-4 text-blue-600" />
                    <span>How to get your free Google Gemini API Key:</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1.5 text-zinc-600 pl-1">
                    <li>
                      Go to Google AI Studio at{' '}
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-600 hover:underline"
                      >
                        aistudio.google.com/app/apikey
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>Sign in with your Google account.</li>
                    <li>Click the blue <strong>"Create API key"</strong> button (Google provides free usage tier).</li>
                    <li>Copy your API key (starts with <code className="bg-zinc-100 px-1 py-0.5 rounded font-mono text-[10px]">AIzaSy...</code>).</li>
                    <li>Paste your key into the field below and click <strong>"Test Key"</strong> to verify.</li>
                  </ol>

                  <div className="pt-2">
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold rounded-lg text-xs border border-blue-200 transition-colors cursor-pointer"
                    >
                      <span>Open Google AI Studio</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                {/* Input Field */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-zinc-700">
                    Paste Google Gemini API Key:
                  </label>
                  <div className="relative flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showGeminiKey ? 'text' : 'password'}
                        value={userGeminiKey}
                        onChange={(e) => setUserGeminiKey(e.target.value)}
                        placeholder="AIzaSy..."
                        className="w-full px-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiKey(!showGeminiKey)}
                        className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                      >
                        {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleTestGeminiKey}
                      disabled={testingGemini || !userGeminiKey.trim()}
                      className="px-4 py-2.5 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl text-xs transition-all flex items-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer"
                    >
                      {testingGemini ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-400" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span>Test Key</span>
                    </button>
                  </div>

                  {testResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
                        testResult.success
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border border-red-200 text-red-700'
                      }`}
                    >
                      {testResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                      )}
                      <span>{testResult.message}</span>
                    </div>
                  )}

                  <div className="pt-3 border-t border-zinc-200/80 space-y-1.5">
                    <label className="block text-xs font-bold text-zinc-700">
                      Preferred Gemini Text Model <span className="text-zinc-400 font-normal">(auto-fallback enabled)</span>
                    </label>
                    <select
                      value={preferredGeminiModel}
                      onChange={(e) => {
                        setPreferredGeminiModel(e.target.value);
                        localStorage.setItem('user_preferred_gemini_model', e.target.value);
                      }}
                      className="w-full px-3.5 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-medium text-zinc-800 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite (Recommended — High Daily Quota &amp; Fast)</option>
                      <option value="gemini-3-flash-preview">Gemini 3 Flash Preview (20/day Free Tier limit)</option>
                      <option value="gemini-3.8-flash">Gemini 3.8 Flash (Latest Flash — auto-fallback if busy)</option>
                      <option value="gemini-4-neon">Gemini 4 Neon (Flagship — auto-fallback on rate-limit)</option>
                      <option value="gemini-3.1-pro-preview">Gemini 3.1 Pro Preview (Deep Literary Reasoning)</option>
                      <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (Ultra-Fast / High Volume)</option>
                    </select>
                    <p className="text-[11px] text-zinc-500">
                      Covers &amp; illustrations use <strong>Nano Banana 2.1</strong> and Audiobook TTS uses <strong>Gemini 3.8 Flash TTS</strong> with automatic fallback.
                    </p>
                  </div>
                </div>
              </div>

              {/* Step 2: OpenRouter (BYOK — Import All 300+ AI Models) */}
              <div className="bg-gradient-to-br from-indigo-50/70 via-white to-purple-50/50 p-5 rounded-2xl border border-indigo-200 space-y-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center">
                        2
                      </span>
                      <h4 className="text-sm font-extrabold text-zinc-900">
                        OpenRouter API Key &amp; All AI Models <span className="text-indigo-600 font-bold">(Claude, GPT, DeepSeek, Llama, Qwen, Gemini...)</span>
                      </h4>
                    </div>
                    <p className="text-xs text-zinc-600 mt-1 pl-7">
                      Connect your personal OpenRouter key to import the entire live catalog (300+ models) and use any model for outlining, chapter drafting, editing, and chat.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <a
                      href="https://openrouter.ai/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg text-[11px] border border-indigo-200 transition-colors"
                    >
                      <span>Get Key</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <span
                      className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase border shrink-0 ${
                        isOpenRouterConfigured && selectedOpenRouterModel
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : isOpenRouterConfigured
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                      }`}
                    >
                      {isOpenRouterConfigured && selectedOpenRouterModel
                        ? '✓ Active Engine'
                        : isOpenRouterConfigured
                        ? 'Key Set — Pick Model'
                        : 'Optional'}
                    </span>
                  </div>
                </div>

                {/* Active Text Engine Status Pill */}
                <div className="flex items-center justify-between gap-3 flex-wrap bg-white border border-indigo-100 rounded-xl px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${isOpenRouterConfigured && selectedOpenRouterModel ? 'bg-emerald-500' : 'bg-blue-500'}`} />
                    <span className="text-zinc-500 font-medium">Active Text Model:</span>
                    <strong className="font-mono text-zinc-900 truncate">
                      {isOpenRouterConfigured && selectedOpenRouterModel
                        ? `OpenRouter · ${selectedOpenRouterModel}`
                        : `Google Gemini · ${preferredGeminiModel}`}
                    </strong>
                  </div>
                  {selectedOpenRouterModel && (
                    <button
                      type="button"
                      onClick={() => handleSelectOpenRouterModel('')}
                      className="text-[11px] font-bold text-zinc-600 hover:text-zinc-900 underline cursor-pointer shrink-0"
                    >
                      Switch back to Gemini
                    </button>
                  )}
                </div>

                {/* OpenRouter API Key Input + Test + Import All Models */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-zinc-700">
                    Paste OpenRouter API Key:
                  </label>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showOpenRouterKey ? 'text' : 'password'}
                        value={openRouterApiKey}
                        onChange={(e) => setOpenRouterApiKey(e.target.value)}
                        placeholder="sk-or-v1-..."
                        className="w-full px-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowOpenRouterKey(!showOpenRouterKey)}
                        className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                      >
                        {showOpenRouterKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleTestOpenRouterKey}
                      disabled={testingOpenRouterKey || !openRouterApiKey.trim()}
                      className="px-3.5 py-2.5 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer"
                    >
                      {testingOpenRouterKey ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span>Test Key</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleImportOpenRouterModels}
                      disabled={importingModels || !openRouterApiKey.trim()}
                      className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer shadow-xs"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${importingModels ? 'animate-spin' : ''}`} />
                      <span>{importingModels ? 'Importing...' : openRouterModels.length > 0 ? `Refresh All (${openRouterModels.length})` : 'Import All Models'}</span>
                    </button>
                  </div>

                  {openRouterKeyResult && (
                    <div
                      className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
                        openRouterKeyResult.success
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border border-red-200 text-red-700'
                      }`}
                    >
                      {openRouterKeyResult.success ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                      )}
                      <span>{openRouterKeyResult.message}</span>
                    </div>
                  )}
                </div>

                {/* Imported OpenRouter Models Catalog Browser */}
                {openRouterModels.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-indigo-100">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        value={openRouterSearch}
                        onChange={(e) => setOpenRouterSearch(e.target.value)}
                        placeholder={`Search ${openRouterModels.length} imported models (e.g. claude, gpt-4o, deepseek, llama, qwen, gemini)...`}
                        className="flex-1 px-3.5 py-2 bg-white border border-zinc-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-bold text-zinc-700 cursor-pointer select-none shrink-0">
                        <input
                          type="checkbox"
                          checked={openRouterFreeOnly}
                          onChange={(e) => setOpenRouterFreeOnly(e.target.checked)}
                          className="rounded border-zinc-300 text-indigo-600"
                        />
                        <span>Free only</span>
                      </label>
                      <span className="text-[11px] font-bold text-zinc-500 shrink-0 text-right">
                        Showing {filteredOpenRouterModels.length} / {openRouterModels.length}
                      </span>
                    </div>

                    <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                      {filteredOpenRouterModels.slice(0, 120).map((m) => {
                        const isSelected = selectedOpenRouterModel === m.id;
                        const isTesting = testingModelId === m.id;
                        const testRes = modelTestResults[m.id];
                        const pPrompt = Number(m.pricing?.prompt ?? 0);
                        const isFree = pPrompt === 0 && Number(m.pricing?.completion ?? 0) === 0;
                        const ctxLabel = m.context_length
                          ? m.context_length >= 1000000
                            ? `${(m.context_length / 1000000).toFixed(1)}M ctx`
                            : `${Math.round(m.context_length / 1000)}K ctx`
                          : '';
                        return (
                          <div
                            key={m.id}
                            className={`p-2.5 rounded-xl border flex flex-col gap-1.5 transition-all ${
                              isSelected
                                ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300'
                                : 'bg-white border-zinc-200 hover:border-indigo-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-bold text-zinc-900 truncate">{m.name || m.id}</span>
                                  {isFree && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold uppercase">
                                      FREE
                                    </span>
                                  )}
                                  {ctxLabel && (
                                    <span className="text-[10px] text-zinc-400 font-medium">{ctxLabel}</span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-zinc-500 truncate">{m.id}</div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleTestSingleOpenRouterModel(m.id)}
                                  disabled={isTesting}
                                  className="px-2.5 py-1 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  {isTesting ? 'Testing...' : 'Test'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSelectOpenRouterModel(m.id)}
                                  className={`px-3 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer flex items-center gap-1 ${
                                    isSelected
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                  }`}
                                >
                                  {isSelected ? <><Check className="w-3 h-3" /> Active</> : 'Use Model'}
                                </button>
                              </div>
                            </div>
                            {testRes && (
                              <div className={`text-[10px] font-semibold px-2 py-1 rounded-lg ${testRes.success ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                                {testRes.message}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {filteredOpenRouterModels.length > 120 && (
                        <p className="text-center text-[11px] text-zinc-400 py-1.5">
                          Showing first 120 matches — type in the search box above to narrow down all {filteredOpenRouterModels.length} models.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 3: VoiceStudio (optional) */}
              <div className="bg-zinc-50 p-5 rounded-2xl border border-zinc-200 space-y-3">
                <h4 className="text-sm font-extrabold text-zinc-900">
                  VoiceStudio <span className="text-zinc-400 font-normal">(Optional for Audiobooks)</span>
                </h4>
                <label className="block text-xs font-bold text-zinc-700">
                  Server URL
                  <input type="text" value={voiceStudioBaseUrl} onChange={(e) => setVoiceStudioBaseUrl(e.target.value)} className="w-full px-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-mono" />
                </label>
                <label className="block text-xs font-bold text-zinc-700">
                  API key
                  <input type={showVoiceStudioKey ? 'text' : 'password'} value={voiceStudioApiKey} onChange={(e) => setVoiceStudioApiKey(e.target.value)} className="w-full px-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-mono" />
                </label>
                <button type="button" onClick={() => setShowVoiceStudioKey(!showVoiceStudioKey)} className="text-xs font-bold text-indigo-600">
                  {showVoiceStudioKey ? 'Hide key' : 'Show key'}
                </button>
              </div>

              {/* Step 3: OpenAI API Key (For High-Res Book Illustrations & Covers) */}
              <div className="bg-zinc-50 p-5 rounded-2xl border border-zinc-200 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-black flex items-center justify-center">
                        3
                      </span>
                      <h4 className="text-sm font-extrabold text-zinc-900">
                        OpenAI API Key <span className="text-zinc-400 font-normal">(Recommended for Book Illustrations &amp; Covers)</span>
                      </h4>
                    </div>
                    <p className="text-xs text-zinc-500 mt-1 pl-7">
                      Powers real publication-grade storybook illustrations &amp; covers via <strong>gpt-image-1.5 / gpt-image-2</strong> (especially useful when Gemini image quota is limited).
                    </p>
                  </div>

                  <span
                    className={`text-[10px] font-extrabold px-3 py-1 rounded-full uppercase border shrink-0 ${
                      userOpenAIKey.trim().length > 10
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                    }`}
                  >
                    {userOpenAIKey.trim().length > 10 ? '✓ Image Key Set' : 'Optional'}
                  </span>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-zinc-700">
                    Paste OpenAI API Key:
                  </label>
                  <div className="relative">
                    <input
                      type={showOpenAIKey ? 'text' : 'password'}
                      value={userOpenAIKey}
                      onChange={(e) => setUserOpenAIKey(e.target.value)}
                      placeholder="sk-proj-..."
                      className="w-full px-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOpenAIKey(!showOpenAIKey)}
                      className="absolute right-3 top-2.5 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                    >
                      {showOpenAIKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Submit Button */}
              <div className="pt-3 border-t border-zinc-200 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-extrabold rounded-xl text-xs transition-all shadow-md flex items-center gap-2 cursor-pointer"
                >
                  {saving ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Save BYOK API Keys & Preferences</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 mb-1">
                    Display Name / Account Email
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. Jane Doe"
                  />
                  <span className="text-[10px] text-zinc-400 mt-0.5 block">Email: {userProfile?.email || 'Author Account'}</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 mb-1">
                    Author Pen Name (Publishing Brand)
                  </label>
                  <input
                    type="text"
                    value={penName}
                    onChange={(e) => setPenName(e.target.value)}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. J.D. Vance"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1">
                  Author Biography (Included in Back Cover & Metadata)
                </label>
                <textarea
                  rows={3}
                  value={authorBio}
                  onChange={(e) => setAuthorBio(e.target.value)}
                  className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Tell your readers about yourself, past publications, and writing style..."
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 mb-1">
                    Favorite Primary Genre
                  </label>
                  <select
                    value={favoriteGenre}
                    onChange={(e) => setFavoriteGenre(e.target.value)}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="Fiction">Fiction & Literature</option>
                    <option value="Non-Fiction">Non-Fiction & Self-Help</option>
                    <option value="Sci-Fi">Sci-Fi & Fantasy</option>
                    <option value="Thriller">Mystery, Crime & Thriller</option>
                    <option value="Romance">Romance & Contemporary</option>
                    <option value="Business">Business, Finance & Entrepreneurship</option>
                    <option value="Memoir">Memoir & Biography</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-700 mb-1">
                    Default Publishing Language
                  </label>
                  <select
                    value={defaultLanguage}
                    onChange={(e) => setDefaultLanguage(e.target.value)}
                    className="w-full px-4 py-2.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="English">English (US/UK)</option>
                    <option value="Norwegian (Bokmål)">Norwegian (Bokmål)</option>
                    <option value="Norwegian (Nynorsk)">Norwegian (Nynorsk)</option>
                    <option value="Swedish">Swedish (Svenska)</option>
                    <option value="Danish">Danish (Dansk)</option>
                    <option value="Spanish">Spanish (Español)</option>
                    <option value="French">French (Français)</option>
                    <option value="German">German (Deutsch)</option>
                    <option value="Italian">Italian (Italiano)</option>
                    <option value="Portuguese">Portuguese (Português)</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-200 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-extrabold rounded-xl text-xs transition-all shadow-md flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Save Profile Preferences</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'subscription' && (
            <div className="space-y-6">
              <div className="bg-gradient-to-br from-blue-50 to-indigo-50/60 p-5 rounded-2xl border border-blue-200/80 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Crown className="w-5 h-5 text-amber-500" />
                    <span className="text-sm font-extrabold text-blue-950 uppercase">
                      BYOK Unlimited Edition
                    </span>
                  </div>
                  <span className="text-xs font-black bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full uppercase border border-emerald-300">
                    Active
                  </span>
                </div>

                <p className="text-xs text-zinc-700 leading-relaxed">
                  You are running <strong>manus</strong> in direct <strong>Bring Your Own Key (BYOK)</strong> mode. All studio features — full-length book drafting, 300 DPI KDP Cover Studio, Audiobook TTS, Humanizer, and KDP Niche Research — are unlocked using your personal Gemini &amp; ElevenLabs API keys with zero platform markups.
                </p>

                <div className="pt-2 flex items-center justify-between gap-4">
                  <span className="text-xs text-zinc-600">
                    AI words generated this month: <strong>{(userProfile?.monthlyAIWordUsage || 0).toLocaleString()}</strong>
                  </span>
                  <button
                    onClick={() => setActiveTab('api')}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-extrabold rounded-xl text-xs transition-all shadow-md shrink-0 cursor-pointer flex items-center gap-2"
                  >
                    <Zap className="w-4 h-4 text-amber-300" />
                    <span>Manage Personal API Keys</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
