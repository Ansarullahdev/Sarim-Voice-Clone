import React, { useEffect, useMemo, useState } from 'react';
import {
  AudioLines,
  Download,
  History,
  Loader2,
  Lock,
  Mic,
  Sparkles,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  EXPRESSION_TAGS,
  PRESET_STUDIO_VOICES,
  SCRIPT_TEMPLATES,
} from './data/presetVoices';
import { HistoryPanel } from './components/HistoryPanel';
import { VoiceClonerPanel } from './components/VoiceClonerPanel';
import { VoicesDirectory } from './components/VoicesDirectory';
import { WaveformPlayer } from './components/WaveformPlayer';
import { DeliveryOptions, GeneratedClip, StudioTab, VoiceProfile } from './types';
import {
  apiPostJson,
  createOrRefreshSession,
  fetchSessionRequirements,
  registerAuthRequiredHandler,
} from './utils/apiClient';
import {
  analyzeAudioPeaks,
  base64ToBlob,
  downloadAudioBlob,
  estimateScriptDurationSec,
  formatTimecode,
  sanitizeFilename,
} from './utils/audio';
import {
  deleteClonedVoice,
  deleteGeneratedClip,
  loadClonedVoices,
  loadGeneratedClips,
  saveClonedVoice,
  saveGeneratedClip,
} from './utils/storage';

const EMOTION_OPTIONS: DeliveryOptions['emotion'][] = [
  'Natural',
  'Warm',
  'Energetic',
  'Calm',
  'Authoritative',
  'Dramatic',
];

const PACE_OPTIONS: DeliveryOptions['pace'][] = ['Slow', 'Natural', 'Brisk'];

const CLARITY_OPTIONS: DeliveryOptions['clarity'][] = [
  'Studio Crisp',
  'Intimate Close-Mic',
  'Broadcast Warm',
];

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const [clonedVoices, setClonedVoices] = useState<VoiceProfile[]>([]);
  const [clips, setClips] = useState<GeneratedClip[]>([]);
  const [isStorageReady, setIsStorageReady] = useState(false);

  // Studio Voice & Script State
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(PRESET_STUDIO_VOICES[0].id);
  const [secondaryVoiceId, setSecondaryVoiceId] = useState<string>(PRESET_STUDIO_VOICES[1].id);
  const [mode, setMode] = useState<'single' | 'dialogue'>('single');
  const [scriptTitle, setScriptTitle] = useState<string>('');
  const [scriptText, setScriptText] = useState<string>(SCRIPT_TEMPLATES[0].text);
  const [delivery, setDelivery] = useState<DeliveryOptions>({
    emotion: 'Natural',
    pace: 'Natural',
    clarity: 'Studio Crisp',
  });

  // Generation & Enhance State
  const [isGenerating, setIsGenerating] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [activeClip, setActiveClip] = useState<GeneratedClip | null>(null);

  // Studio Session & Optional Access Code State
  const [requiresAccessCode, setRequiresAccessCode] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(true);
  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);

  useEffect(() => {
    const unregister = registerAuthRequiredHandler(() => {
      setRequiresAccessCode(true);
      setIsUnlocked(false);
    });

    fetchSessionRequirements()
      .then(async ({ requiresAccessCode: gated }) => {
        setRequiresAccessCode(gated);
        if (gated) {
          setIsUnlocked(false);
        } else {
          setIsUnlocked(true);
          await createOrRefreshSession().catch(() => undefined);
        }
      })
      .catch(() => undefined);

    return unregister;
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([loadClonedVoices(), loadGeneratedClips()]).then(([loadedVoices, loadedClips]) => {
      if (!mounted) return;
      setClonedVoices(loadedVoices);
      setClips(loadedClips);
      if (loadedVoices.length > 0) {
        setSelectedVoiceId(loadedVoices[0].id);
      }
      if (loadedClips.length > 0) {
        setActiveClip(loadedClips[0]);
      }
      setIsStorageReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const allVoices = useMemo(
    () => [...clonedVoices, ...PRESET_STUDIO_VOICES],
    [clonedVoices]
  );

  const selectedVoice = useMemo(
    () => allVoices.find((v) => v.id === selectedVoiceId) ?? allVoices[0],
    [allVoices, selectedVoiceId]
  );

  const secondaryVoice = useMemo(
    () =>
      allVoices.find((v) => v.id === secondaryVoiceId) ??
      PRESET_STUDIO_VOICES[1] ??
      allVoices[0],
    [allVoices, secondaryVoiceId]
  );

  const handleVoiceCreated = async (voice: VoiceProfile) => {
    setClonedVoices((prev) => [voice, ...prev]);
    setSelectedVoiceId(voice.id);
    await saveClonedVoice(voice);
  };

  const handleUpdateVoice = async (updated: VoiceProfile) => {
    setClonedVoices((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
    await saveClonedVoice(updated);
  };

  const handleDeleteVoice = async (voiceId: string) => {
    const remaining = clonedVoices.filter((v) => v.id !== voiceId);
    setClonedVoices(remaining);
    if (selectedVoiceId === voiceId) {
      setSelectedVoiceId(remaining[0]?.id ?? PRESET_STUDIO_VOICES[0].id);
    }
    await deleteClonedVoice(voiceId);
  };

  const handleDeleteClip = async (clipId: string) => {
    setClips((prev) => prev.filter((c) => c.id !== clipId));
    if (activeClip?.id === clipId) {
      setActiveClip(null);
    }
    await deleteGeneratedClip(clipId);
  };

  const insertExpressionTag = (tag: string) => {
    setScriptText((prev) => {
      const needsSpace = prev.length > 0 && !/\s$/.test(prev);
      return `${prev}${needsSpace ? ' ' : ''}${tag} `;
    });
  };

  const handleUnlockStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsUnlocking(true);
    try {
      await createOrRefreshSession(accessCodeInput.trim());
      setIsUnlocked(true);
      setAccessCodeInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid studio access code.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleEnhanceScript = async () => {
    setStudioError(null);
    if (!scriptText.trim()) {
      setStudioError('Enter some text in the script box before polishing.');
      return;
    }
    setIsEnhancing(true);
    try {
      const data = await apiPostJson<{ enhancedScript?: string }>('/api/script/enhance', {
        script: scriptText,
        mode,
        tone: delivery.emotion,
        addBreaths: true,
      });
      if (!data.enhancedScript) {
        throw new Error('Could not enhance script.');
      }
      setScriptText(data.enhancedScript);
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Unable to polish script.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleGenerateSpeech = async () => {
    setStudioError(null);
    const trimmed = scriptText.trim();
    if (!trimmed) {
      setStudioError('Write or paste a script to convert into speech.');
      return;
    }

    setIsGenerating(true);
    try {
      const data = await apiPostJson<{
        audioBase64?: string;
        mimeType?: string;
      }>('/api/tts/generate', {
        script: trimmed,
        mode,
        voice: {
          name: selectedVoice.name,
          baseVoice: selectedVoice.baseVoice,
          stylePrompt: selectedVoice.stylePrompt,
          isCloned: selectedVoice.isCloned,
        },
        secondaryVoice:
          mode === 'dialogue'
            ? {
                name: secondaryVoice.name,
                baseVoice: secondaryVoice.baseVoice,
                stylePrompt: secondaryVoice.stylePrompt,
              }
            : undefined,
        emotion: delivery.emotion,
        pace: delivery.pace,
        clarity: delivery.clarity,
      });

      if (!data.audioBase64) {
        throw new Error('Voice generation failed.');
      }

      const mime = data.mimeType || 'audio/wav';
      const analyzed = await analyzeAudioPeaks(data.audioBase64, mime, 64);

      const generatedTitle =
        scriptTitle.trim() ||
        trimmed
          .replace(/<[^>]+>|\|[^|]+\|/g, '')
          .trim()
          .slice(0, 44) ||
        `${selectedVoice.name} Clip`;

      const newClip: GeneratedClip = {
        id: `clip-${Date.now()}`,
        title: generatedTitle,
        script: trimmed,
        voiceId: selectedVoice.id,
        voiceName: selectedVoice.name,
        secondaryVoiceId: mode === 'dialogue' ? secondaryVoice.id : undefined,
        secondaryVoiceName: mode === 'dialogue' ? secondaryVoice.name : undefined,
        mode,
        emotion: delivery.emotion,
        pace: delivery.pace,
        audioBase64: data.audioBase64,
        mimeType: mime,
        durationSec: analyzed.durationSec || estimateScriptDurationSec(trimmed),
        peaks: analyzed.peaks,
        createdAt: Date.now(),
        isClonedVoice: selectedVoice.isCloned,
      };

      setActiveClip(newClip);
      setClips((prev) => [newClip, ...prev]);
      await saveGeneratedClip(newClip);
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Unable to generate speech.');
    } finally {
      setIsGenerating(false);
    }
  };

  const wordCount = scriptText.trim() ? scriptText.trim().split(/\s+/).length : 0;
  const estSeconds = estimateScriptDurationSec(scriptText);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sarim Voice Clone
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { id: 'studio', label: 'Script Studio' },
                { id: 'clone', label: 'Clone Voice' },
                { id: 'voices', label: 'Voice Library' },
                { id: 'history', label: 'Downloads' },
              ] as const
            ).map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    isActive
                      ? 'text-slate-900 border-orange-600'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('clone')}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-4 h-4" />
              <span>Clone Voice</span>
            </button>
          </div>
        </div>

        {/* Mobile Tab Switcher (compact, single-line, >=44px touch targets) */}
        <div className="md:hidden border-t border-slate-100 bg-white px-3 py-1.5 flex items-center justify-between gap-1 overflow-x-auto">
          {(
            [
              { id: 'studio', label: 'Studio', icon: AudioLines },
              { id: 'clone', label: 'Clone', icon: Mic },
              { id: 'voices', label: 'Voices', icon: Volume2 },
              { id: 'history', label: 'Downloads', icon: History },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {requiresAccessCode && !isUnlocked ? (
          <section className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-7 mt-6">
            <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center mb-4">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold text-slate-900">Unlock Sarim Voice Clone</h1>
            <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
              This deployment requires a studio access code before generating or analyzing voices.
            </p>
            <form onSubmit={handleUnlockStudio} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="studio-access-code"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Studio Access Code
                </label>
                <input
                  id="studio-access-code"
                  type="password"
                  required
                  value={accessCodeInput}
                  onChange={(e) => setAccessCodeInput(e.target.value)}
                  placeholder="Enter access code..."
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                />
              </div>

              {authError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={isUnlocking || !accessCodeInput.trim()}
                className="w-full min-h-[44px] rounded-lg bg-orange-600 hover:bg-orange-500 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {isUnlocking ? 'Verifying...' : 'Unlock Studio'}
              </button>
            </form>
          </section>
        ) : (
          <>
        {activeTab === 'studio' && (
          <div className="space-y-6">
            {/* Voice Cloning Priority Callout when user has no custom clones yet */}
            {isStorageReady && clonedVoices.length === 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="max-w-2xl">
                  <p className="text-xs font-medium text-orange-600">
                    Custom Voice Cloning
                  </p>
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 text-balance">
                    Clone your own voice first, or test any script with studio presets
                  </h1>
                  <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                    Record a 10-second microphone clip or upload any audio recording. Your cloned voice profile stays saved here so you can turn scripts into downloadable WAV speech anytime.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('clone')}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                  <span>Add Your Cloned Voice</span>
                </button>
              </section>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Main Script Studio Column */}
              <div className="lg:col-span-8 space-y-6">
                <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
                  {/* Studio Header & Mode Switch */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div>
                      <h2 className="text-lg sm:text-xl font-semibold text-slate-900">
                        Script to Voice Studio
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Write or paste your script, pick a cloned or studio voice, and download WAV audio.
                      </p>
                    </div>

                    <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start shrink-0">
                      <button
                        type="button"
                        onClick={() => setMode('single')}
                        className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          mode === 'single'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Single Voice</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('dialogue')}
                        className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          mode === 'dialogue'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>2-Speaker Dialogue</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick Script Templates */}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500 mr-1">
                      Templates:
                    </span>
                    {SCRIPT_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          setMode(tpl.mode);
                          setScriptText(tpl.text);
                          setScriptTitle(tpl.label);
                        }}
                        className="min-h-[34px] px-3 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>

                  {/* Optional Clip Title */}
                  <div className="mt-4">
                    <label htmlFor="clip-title-input" className="sr-only">
                      Clip title
                    </label>
                    <input
                      id="clip-title-input"
                      type="text"
                      value={scriptTitle}
                      onChange={(e) => setScriptTitle(e.target.value)}
                      placeholder="Optional clip title (used for download filename)..."
                      maxLength={60}
                      className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                    />
                  </div>

                  {/* Script Textarea */}
                  <div className="mt-3">
                    <label htmlFor="script-editor" className="sr-only">
                      Voice script
                    </label>
                    <textarea
                      id="script-editor"
                      rows={7}
                      value={scriptText}
                      onChange={(e) => setScriptText(e.target.value)}
                      maxLength={5000}
                      placeholder={
                        mode === 'dialogue'
                          ? 'Speaker 1: Welcome to our conversation!\nSpeaker 2: Excited to be here today.'
                          : 'Type or paste the script you want your cloned voice to speak...'
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white p-4 text-sm sm:text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600 resize-y"
                    />
                  </div>

                  {/* Vocal Expression Cues & Counters */}
                  <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-slate-500 mr-1">Insert cue:</span>
                      {EXPRESSION_TAGS.map((item) => (
                        <button
                          key={item.tag}
                          type="button"
                          onClick={() => insertExpressionTag(item.tag)}
                          className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 text-xs font-mono text-slate-700 transition-colors cursor-pointer"
                          title={`Insert ${item.label} vocal cue`}
                        >
                          {item.tag}
                        </button>
                      ))}
                    </div>

                    <div className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                      <span>{scriptText.length} / 5000 chars</span>
                      <span aria-hidden="true"> · </span>
                      <span>{wordCount} words</span>
                      <span aria-hidden="true"> · </span>
                      <span>~{formatTimecode(estSeconds)}</span>
                    </div>
                  </div>

                  {studioError && (
                    <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
                      {studioError}
                    </div>
                  )}

                  {/* Bottom Studio Actions */}
                  <div className="mt-5 pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={handleEnhanceScript}
                      disabled={isEnhancing || isGenerating}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      {isEnhancing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-orange-600" />
                      )}
                      <span>{isEnhancing ? 'Polishing...' : 'Polish Script'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleGenerateSpeech}
                      disabled={isGenerating || !scriptText.trim()}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {isGenerating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Wand2 className="w-4 h-4" />
                      )}
                      <span>{isGenerating ? 'Synthesizing Voice...' : 'Generate Voice'}</span>
                    </button>
                  </div>
                </section>

                {/* Active Generated Audio Output Deck */}
                {activeClip && (
                  <section aria-label="Generated audio output">
                    <WaveformPlayer
                      title={activeClip.title}
                      subtitle={`${
                        activeClip.mode === 'dialogue' && activeClip.secondaryVoiceName
                          ? `${activeClip.voiceName} & ${activeClip.secondaryVoiceName}`
                          : activeClip.voiceName
                      } · ${activeClip.emotion} · ${activeClip.pace} pace`}
                      audioBase64={activeClip.audioBase64}
                      mimeType={activeClip.mimeType}
                      peaks={activeClip.peaks}
                      durationSec={activeClip.durationSec}
                      filenameHint={activeClip.title}
                    />
                  </section>
                )}
              </div>

              {/* Right Column: Voice Selector & Delivery Tuning */}
              <aside className="lg:col-span-4 space-y-5">
                {/* Active Voice Card */}
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <h3 className="text-base font-semibold text-slate-900">
                      {mode === 'dialogue' ? 'Speaker Voices' : 'Selected Voice'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveTab('clone')}
                      className="text-xs font-semibold text-orange-600 hover:text-orange-500 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      + Clone New
                    </button>
                  </div>

                  {/* Primary Voice Selector */}
                  <div className="mt-4">
                    <label
                      htmlFor="primary-voice-select"
                      className="block text-xs font-medium text-slate-600 mb-1.5"
                    >
                      {mode === 'dialogue' ? 'Speaker 1 (Primary)' : 'Active Voice Profile'}
                    </label>
                    <select
                      id="primary-voice-select"
                      value={selectedVoice.id}
                      onChange={(e) => setSelectedVoiceId(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                    >
                      {clonedVoices.length > 0 && (
                        <optgroup label="Your Cloned Voices">
                          {clonedVoices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} ({v.timbre})
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Built-in Studio Voices">
                        {PRESET_STUDIO_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} — {v.category}
                          </option>
                        ))}
                      </optgroup>
                    </select>

                    <div className="mt-3 rounded-lg bg-slate-50 border border-slate-100 p-3">
                      <p className="text-xs font-medium text-slate-700">
                        {selectedVoice.isCloned ? 'Cloned Voice' : selectedVoice.category} ·{' '}
                        {selectedVoice.timbre} · {selectedVoice.pitch}
                      </p>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {selectedVoice.stylePrompt}
                      </p>
                    </div>
                  </div>

                  {/* Secondary Voice Selector in Dialogue Mode */}
                  {mode === 'dialogue' && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                      <label
                        htmlFor="secondary-voice-select"
                        className="block text-xs font-medium text-slate-600 mb-1.5"
                      >
                        Speaker 2 (Co-Host / Guest)
                      </label>
                      <select
                        id="secondary-voice-select"
                        value={secondaryVoice.id}
                        onChange={(e) => setSecondaryVoiceId(e.target.value)}
                        className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                      >
                        {clonedVoices.length > 0 && (
                          <optgroup label="Your Cloned Voices">
                            {clonedVoices.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name} ({v.timbre})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label="Built-in Studio Voices">
                          {PRESET_STUDIO_VOICES.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} — {v.category}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                  )}

                  {/* Quick Cloned Voice Chips for 1-Tap Switching */}
                  {clonedVoices.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                      <span className="block text-xs font-medium text-slate-600 mb-2">
                        Quick Switch Cloned Voices
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {clonedVoices.slice(0, 4).map((cv) => (
                          <button
                            key={cv.id}
                            type="button"
                            onClick={() => setSelectedVoiceId(cv.id)}
                            className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              selectedVoiceId === cv.id
                                ? 'bg-slate-900 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {cv.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Delivery & Acoustic Controls */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">
                    Delivery Tuning
                  </h3>

                  <div>
                    <span className="block text-xs font-medium text-slate-600 mb-2">
                      Emotion & Mood
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {EMOTION_OPTIONS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => setDelivery((prev) => ({ ...prev, emotion: em }))}
                          className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            delivery.emotion === em
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-600 mb-2">
                      Speaking Pace
                    </span>
                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
                      {PACE_OPTIONS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setDelivery((prev) => ({ ...prev, pace: p }))}
                          className={`min-h-[36px] px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            delivery.pace === p
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="clarity-select"
                      className="block text-xs font-medium text-slate-600 mb-1.5"
                    >
                      Acoustic Texture
                    </label>
                    <select
                      id="clarity-select"
                      value={delivery.clarity}
                      onChange={(e) =>
                        setDelivery((prev) => ({
                          ...prev,
                          clarity: e.target.value as DeliveryOptions['clarity'],
                        }))
                      }
                      className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
                    >
                      {CLARITY_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Recent Clips Quick Download */}
                {clips.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-5">
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <h3 className="text-sm font-semibold text-slate-900">Recent Downloads</h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('history')}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        View all ({clips.length})
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 mt-1">
                      {clips.slice(0, 3).map((clip) => (
                        <div
                          key={clip.id}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => setActiveClip(clip)}
                            className="min-w-0 text-left flex-1 cursor-pointer group"
                          >
                            <p className="text-xs font-semibold text-slate-800 group-hover:text-orange-600 truncate">
                              {clip.title}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate font-mono tabular-nums">
                              {clip.voiceName} · {formatTimecode(clip.durationSec)}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const blob = base64ToBlob(
                                clip.audioBase64,
                                clip.mimeType || 'audio/wav'
                              );
                              downloadAudioBlob(blob, `${sanitizeFilename(clip.title)}.wav`);
                            }}
                            aria-label={`Download ${clip.title}`}
                            className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'clone' && (
          <VoiceClonerPanel
            clonedVoices={clonedVoices}
            selectedVoiceId={selectedVoiceId}
            onVoiceCreated={handleVoiceCreated}
            onSelectVoice={setSelectedVoiceId}
            onDeleteVoice={handleDeleteVoice}
            onUpdateVoice={handleUpdateVoice}
            onOpenStudioWithVoice={(voiceId) => {
              setSelectedVoiceId(voiceId);
              setActiveTab('studio');
            }}
          />
        )}

        {activeTab === 'voices' && (
          <VoicesDirectory
            clonedVoices={clonedVoices}
            presetVoices={PRESET_STUDIO_VOICES}
            selectedVoiceId={selectedVoiceId}
            onSelectVoice={setSelectedVoiceId}
            onUseInStudio={(voiceId) => {
              setSelectedVoiceId(voiceId);
              setActiveTab('studio');
            }}
            onGoToClone={() => setActiveTab('clone')}
          />
        )}

        {activeTab === 'history' && (
          <HistoryPanel
            clips={clips}
            onDeleteClip={handleDeleteClip}
            onLoadScript={(clip) => {
              setScriptTitle(clip.title);
              setScriptText(clip.script);
              setMode(clip.mode);
              setSelectedVoiceId(clip.voiceId);
              if (clip.secondaryVoiceId) setSecondaryVoiceId(clip.secondaryVoiceId);
              setActiveClip(clip);
              setActiveTab('studio');
            }}
            onGoToStudio={() => setActiveTab('studio')}
          />
        )}
          </>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Sarim Voice Clone</span>
          <span>Cloned voices &amp; generated WAV files are stored locally in your browser</span>
        </div>
      </footer>
    </div>
  );
}
