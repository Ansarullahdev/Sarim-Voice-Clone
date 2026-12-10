import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import {
  base64ToBlob,
  downloadAudioBlob,
  formatTimecode,
  sanitizeFilename,
} from '../utils/audio';

interface WaveformPlayerProps {
  title: string;
  subtitle: string;
  audioBase64: string;
  mimeType?: string;
  peaks: number[];
  durationSec?: number;
  filenameHint?: string;
  compact?: boolean;
}

const SPEED_OPTIONS = [0.85, 1, 1.15, 1.3] as const;

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({
  title,
  subtitle,
  audioBase64,
  mimeType = 'audio/wav',
  peaks,
  durationSec = 0,
  filenameHint,
  compact = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec);
  const [speedIndex, setSpeedIndex] = useState(1);

  useEffect(() => {
    const blob = base64ToBlob(audioBase64, mimeType);
    const url = URL.createObjectURL(blob);
    objectUrlRef.current = url;

    const audio = new Audio(url);
    audio.playbackRate = SPEED_OPTIONS[speedIndex];
    audioRef.current = audio;

    setIsPlaying(false);
    setCurrentTime(0);
    setTotalDuration(durationSec);

    const handleLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setTotalDuration(audio.duration);
      }
    };
    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
    };
    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      URL.revokeObjectURL(url);
      audioRef.current = null;
      objectUrlRef.current = null;
    };
  }, [audioBase64, mimeType, durationSec]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[speedIndex];
    }
  }, [speedIndex]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleRestart = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    setCurrentTime(0);
  };

  const handleSeek = (ratio: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const effectiveDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalDuration;
    if (effectiveDuration <= 0) return;
    const nextTime = Math.max(0, Math.min(effectiveDuration, ratio * effectiveDuration));
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const cycleSpeed = () => {
    setSpeedIndex((prev) => (prev + 1) % SPEED_OPTIONS.length);
  };

  const handleDownload = () => {
    const blob = base64ToBlob(audioBase64, mimeType);
    const ext = mimeType.includes('wav') ? 'wav' : 'webm';
    const base = sanitizeFilename(filenameHint || title);
    downloadAudioBlob(blob, `${base}.${ext}`);
  };

  const progress = totalDuration > 0 ? Math.min(1, currentTime / totalDuration) : 0;
  const displayBars = peaks.length > 0 ? peaks : Array.from({ length: 48 }, () => 0.35);

  return (
    <div
      className={`rounded-xl bg-slate-900 text-slate-100 border border-slate-800 ${
        compact ? 'p-3.5' : 'p-4 sm:p-5'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-orange-400 shrink-0" />
            <h3 className="text-sm sm:text-base font-semibold text-white truncate">{title}</h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 truncate">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={cycleSpeed}
            className="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono tabular-nums text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Playback speed"
          >
            {SPEED_OPTIONS[speedIndex]}x
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Download WAV</span>
          </button>
        </div>
      </div>

      {/* Scrubbable Waveform */}
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="w-11 h-11 rounded-full bg-white text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-transform active:scale-95 cursor-pointer"
        >
          {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
        </button>

        <button
          type="button"
          onClick={handleRestart}
          aria-label="Restart audio"
          className="w-10 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <div
          className="flex-1 h-12 flex items-center gap-[2px] sm:gap-[3px] px-1 cursor-pointer select-none"
          role="slider"
          aria-label="Audio playback position"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDuration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - rect.left) / rect.width;
            handleSeek(ratio);
          }}
        >
          {displayBars.map((peak, index) => {
            const barRatio = index / displayBars.length;
            const isActive = barRatio <= progress;
            const heightPct = Math.max(14, Math.min(100, Math.round(peak * 100)));
            return (
              <div
                key={index}
                className={`flex-1 rounded-full transition-colors duration-100 ${
                  isActive ? 'bg-orange-500' : 'bg-slate-700 hover:bg-slate-600'
                }`}
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </div>

        <div className="font-mono text-xs tabular-nums text-slate-300 shrink-0 text-right min-w-[82px]">
          <span>{formatTimecode(currentTime)}</span>
          <span className="text-slate-500"> / </span>
          <span>{formatTimecode(totalDuration)}</span>
        </div>
      </div>
    </div>
  );
};
