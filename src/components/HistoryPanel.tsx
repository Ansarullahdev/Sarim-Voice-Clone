import React, { useMemo, useState } from 'react';
import { AudioLines, Download, Search, Trash2 } from 'lucide-react';
import { GeneratedClip } from '../types';
import { base64ToBlob, downloadAudioBlob, formatTimecode, sanitizeFilename } from '../utils/audio';
import { WaveformPlayer } from './WaveformPlayer';

interface HistoryPanelProps {
  clips: GeneratedClip[];
  onDeleteClip: (clipId: string) => void;
  onLoadScript: (clip: GeneratedClip) => void;
  onGoToStudio: () => void;
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
  clips,
  onDeleteClip,
  onLoadScript,
  onGoToStudio,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'cloned' | 'dialogue'>('all');
  const [expandedClipId, setExpandedClipId] = useState<string | null>(
    clips[0]?.id ?? null
  );

  const filteredClips = useMemo(() => {
    const query = search.trim().toLowerCase();
    return clips.filter((clip) => {
      if (filter === 'cloned' && !clip.isClonedVoice) return false;
      if (filter === 'dialogue' && clip.mode !== 'dialogue') return false;
      if (!query) return true;
      return (
        clip.title.toLowerCase().includes(query) ||
        clip.script.toLowerCase().includes(query) ||
        clip.voiceName.toLowerCase().includes(query)
      );
    });
  }, [clips, filter, search]);

  const handleDownloadClip = (clip: GeneratedClip) => {
    const blob = base64ToBlob(clip.audioBase64, clip.mimeType || 'audio/wav');
    downloadAudioBlob(blob, `${sanitizeFilename(clip.title || clip.voiceName)}.wav`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Generated Clips & Downloads</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Replay, inspect, or download any generated WAV recording from your local studio archive.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {clips.length} {clips.length === 1 ? 'clip' : 'clips'} saved
          </span>
        </div>

        <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search generated scripts or voice names..."
              className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            {(
              [
                { id: 'all', label: 'All Clips' },
                { id: 'cloned', label: 'Cloned Voices' },
                { id: 'dialogue', label: 'Dialogue' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filteredClips.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <AudioLines className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-800">
            {clips.length === 0 ? 'No generated audio clips yet' : 'No clips match your filter'}
          </p>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto leading-relaxed">
            {clips.length === 0
              ? 'Generate speech from any script in the Studio to listen and download your WAV audio here.'
              : 'Try adjusting your search query or filter selection.'}
          </p>
          {clips.length === 0 && (
            <button
              type="button"
              onClick={onGoToStudio}
              className="mt-4 min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
            >
              Open Script Studio
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredClips.map((clip) => {
            const isExpanded = expandedClipId === clip.id;
            const formattedDate = new Date(clip.createdAt).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div
                key={clip.id}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-slate-700">
                        {clip.mode === 'dialogue' && clip.secondaryVoiceName
                          ? `${clip.voiceName} & ${clip.secondaryVoiceName}`
                          : clip.voiceName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{clip.emotion}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatTimecode(clip.durationSec)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formattedDate}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-1 truncate">
                      {clip.title}
                    </h3>
                    <p className="text-sm text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                      {clip.script}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadScript(clip)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Reuse Script
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedClipId(isExpanded ? null : clip.id)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isExpanded ? 'Hide Player' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadClip(clip)}
                      aria-label={`Download ${clip.title}`}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>WAV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteClip(clip.id)}
                      aria-label={`Delete ${clip.title}`}
                      className="w-10 h-10 rounded-lg border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <WaveformPlayer
                    title={clip.title}
                    subtitle={`${clip.voiceName} · ${clip.emotion} · ${clip.pace} pace`}
                    audioBase64={clip.audioBase64}
                    mimeType={clip.mimeType}
                    peaks={clip.peaks}
                    durationSec={clip.durationSec}
                    filenameHint={clip.title}
                    compact
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
