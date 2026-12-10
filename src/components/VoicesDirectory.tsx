import React, { useMemo, useRef, useState } from 'react';
import { Check, Loader2, Mic, Pause, Play, Search, Volume2 } from 'lucide-react';
import { VoiceProfile } from '../types';
import { base64ToBlob } from '../utils/audio';

interface VoicesDirectoryProps {
  clonedVoices: VoiceProfile[];
  presetVoices: VoiceProfile[];
  selectedVoiceId: string;
  onSelectVoice: (voiceId: string) => void;
  onUseInStudio: (voiceId: string) => void;
  onGoToClone: () => void;
}

export const VoicesDirectory: React.FC<VoicesDirectoryProps> = ({
  clonedVoices,
  presetVoices,
  selectedVoiceId,
  onSelectVoice,
  onUseInStudio,
  onGoToClone,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [playingPreviewId, setPlayingPreviewId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const previewCacheRef = useRef<Record<string, string>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const allVoices = useMemo(
    () => [...clonedVoices, ...presetVoices],
    [clonedVoices, presetVoices]
  );

  const categories = useMemo(() => {
    const base = ['All', 'Cloned', 'Narration', 'Documentary', 'Podcast', 'Commercial', 'Audiobook'];
    return base;
  }, []);

  const filteredVoices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allVoices.filter((voice) => {
      const matchesCategory =
        categoryFilter === 'All' ||
        (categoryFilter === 'Cloned' && voice.isCloned) ||
        voice.category === categoryFilter;
      if (!matchesCategory) return false;
      if (!query) return true;
      return (
        voice.name.toLowerCase().includes(query) ||
        voice.timbre.toLowerCase().includes(query) ||
        voice.accent.toLowerCase().includes(query) ||
        voice.category.toLowerCase().includes(query) ||
        voice.stylePrompt.toLowerCase().includes(query)
      );
    });
  }, [allVoices, categoryFilter, search]);

  const handlePreviewVoice = async (voice: VoiceProfile) => {
    setPreviewError(null);

    if (playingPreviewId === voice.id && audioRef.current) {
      audioRef.current.pause();
      setPlayingPreviewId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
      setPlayingPreviewId(null);
    }

    const playBase64 = async (b64: string, mime = 'audio/wav') => {
      const blob = base64ToBlob(b64, mime);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        setPlayingPreviewId(null);
        URL.revokeObjectURL(url);
      };
      await audio.play();
      setPlayingPreviewId(voice.id);
    };

    // If cloned voice has an original sample, preview it directly; otherwise synthesize sample
    if (voice.isCloned && voice.sampleAudioBase64) {
      await playBase64(voice.sampleAudioBase64, voice.sampleMimeType || 'audio/webm');
      return;
    }

    if (previewCacheRef.current[voice.id]) {
      await playBase64(previewCacheRef.current[voice.id], 'audio/wav');
      return;
    }

    setLoadingPreviewId(voice.id);
    try {
      const sampleLine = `Hello, I am ${voice.name}. Welcome to Sarim Voice Clone studio.`;
      const response = await fetch('/api/tts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          script: sampleLine,
          mode: 'single',
          voice: {
            name: voice.name,
            baseVoice: voice.baseVoice,
            stylePrompt: voice.stylePrompt,
            isCloned: voice.isCloned,
          },
          emotion: 'Natural',
          pace: 'Natural',
          clarity: 'Studio Crisp',
        }),
      });
      const data = (await response.json()) as { audioBase64?: string; error?: string };
      if (!response.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not generate voice preview.');
      }
      previewCacheRef.current[voice.id] = data.audioBase64;
      await playBase64(data.audioBase64, 'audio/wav');
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Preview playback failed.');
    } finally {
      setLoadingPreviewId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Voice Library</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Select your cloned voices or audition built-in studio voices for any script.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToClone}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Mic className="w-4 h-4" />
            <span>Clone New Voice</span>
          </button>
        </div>

        {/* Search & Filter Row */}
        <div className="mt-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search voices by name, timbre, or accent..."
              className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {previewError && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
            {previewError}
          </div>
        )}
      </div>

      {/* Voices Grid */}
      {filteredVoices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <Volume2 className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-800">No matching voices found</p>
          <p className="text-xs text-slate-500 mt-1">
            Try clearing your search or clone a custom voice to add it here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredVoices.map((voice) => {
            const isSelected = voice.id === selectedVoiceId;
            const isLoading = loadingPreviewId === voice.id;
            const isPlaying = playingPreviewId === voice.id;

            return (
              <div
                key={voice.id}
                className={`bg-white rounded-xl p-5 border transition-colors flex flex-col justify-between ${
                  isSelected
                    ? 'border-orange-500 ring-1 ring-orange-500/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500">
                        {voice.isCloned ? 'Cloned Voice' : voice.category} · {voice.accent}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900 mt-1 truncate">
                        {voice.name}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePreviewVoice(voice)}
                      disabled={isLoading}
                      aria-label={`Preview ${voice.name}`}
                      className="w-10 h-10 rounded-full border border-slate-200 hover:border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60"
                      title={voice.isCloned ? 'Play reference sample' : 'Preview studio voice'}
                    >
                      {isLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isPlaying ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5" />
                      )}
                    </button>
                  </div>

                  <p className="text-xs text-slate-600 mt-2.5 leading-relaxed line-clamp-3">
                    {voice.stylePrompt}
                  </p>
                </div>

                <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500 truncate">
                    {voice.timbre} · {voice.pitch}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectVoice(voice.id);
                      onUseInStudio(voice.id);
                    }}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? 'bg-orange-600 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5" />}
                    <span>{isSelected ? 'Active Voice' : 'Use Voice'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
