import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { CLONE_READING_PROMPTS } from '../data/presetVoices';
import { VoiceProfile } from '../types';
import { analyzeAudioPeaks, base64ToBlob, blobToBase64, formatTimecode } from '../utils/audio';

interface VoiceClonerPanelProps {
  clonedVoices: VoiceProfile[];
  selectedVoiceId: string;
  onVoiceCreated: (voice: VoiceProfile) => void;
  onSelectVoice: (voiceId: string) => void;
  onDeleteVoice: (voiceId: string) => void;
  onUpdateVoice: (voice: VoiceProfile) => void;
  onOpenStudioWithVoice: (voiceId: string) => void;
}

export const VoiceClonerPanel: React.FC<VoiceClonerPanelProps> = ({
  clonedVoices,
  selectedVoiceId,
  onVoiceCreated,
  onSelectVoice,
  onDeleteVoice,
  onUpdateVoice,
  onOpenStudioWithVoice,
}) => {
  const [captureMode, setCaptureMode] = useState<'record' | 'upload'>('record');
  const [promptIndex, setPromptIndex] = useState(0);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const analyserRef = useRef<AnalyserNode | null>(null);
  const recordStartTimeRef = useRef<number>(0);

  // Captured sample state
  const [sampleBlob, setSampleBlob] = useState<Blob | null>(null);
  const [sampleFileName, setSampleFileName] = useState<string>('');
  const [sampleDurationSec, setSampleDurationSec] = useState<number>(0);
  const [isPlayingSample, setIsPlayingSample] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Clone metadata state
  const [voiceName, setVoiceName] = useState('');
  const [userNotes, setUserNotes] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Playing existing cloned reference sample
  const [playingSavedId, setPlayingSavedId] = useState<string | null>(null);
  const savedAudioRef = useRef<HTMLAudioElement | null>(null);

  // Editing style prompt on an existing cloned voice
  const [editingVoiceId, setEditingVoiceId] = useState<string | null>(null);
  const [editingStyleText, setEditingStyleText] = useState('');

  useEffect(() => {
    if (!isRecording) return;

    if (analyserRef.current) {
      drawLiveWaveform(analyserRef.current);
    }

    const interval = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartTimeRef.current) / 1000);
      setRecordSeconds(elapsed);
      if (elapsed >= 60) {
        stopRecording();
      }
    }, 250);

    return () => {
      window.clearInterval(interval);
    };
  }, [isRecording]);

  useEffect(() => {
    return () => {
      cleanupRecorderResources();
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      if (savedAudioRef.current) {
        savedAudioRef.current.pause();
      }
    };
  }, []);

  const cleanupRecorderResources = () => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const drawLiveWaveform = (analyser: AnalyserNode) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const render = () => {
      analyser.getByteFrequencyData(dataArray);
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      const barCount = 44;
      const step = Math.floor(bufferLength / barCount);
      const barWidth = Math.max(3, (width - (barCount - 1) * 3) / barCount);

      for (let i = 0; i < barCount; i++) {
        const value = dataArray[i * step] || 0;
        const normalized = Math.max(0.08, value / 255);
        const barHeight = normalized * (height - 8);
        const x = i * (barWidth + 3);
        const y = (height - barHeight) / 2;

        ctx.fillStyle = normalized > 0.45 ? '#ea580c' : '#fb923c';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      animFrameRef.current = requestAnimationFrame(render);
    };

    render();
  };

  const startRecording = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMessage('Microphone recording is not supported in this browser. Try uploading an audio file instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      analyserRef.current = analyser;

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        setSampleBlob(blob);
        setSampleFileName('Microphone Recording');
        cleanupRecorderResources();
      };

      recordStartTimeRef.current = Date.now();
      setRecordSeconds(0);
      setSampleBlob(null);
      setIsRecording(true);
      recorder.start(200);
    } catch {
      setErrorMessage(
        'Microphone access was denied or unavailable. Allow microphone permission or upload a voice file.'
      );
      cleanupRecorderResources();
    }
  };

  const stopRecording = () => {
    const elapsed = Math.max(1, Math.round((Date.now() - recordStartTimeRef.current) / 1000));
    setIsRecording(false);
    setRecordSeconds(elapsed);
    setSampleDurationSec(elapsed);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleFileChange = (file?: File) => {
    if (!file) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|webm|aac|flac)$/i.test(file.name)) {
      setErrorMessage('Please upload a valid audio file (MP3, WAV, M4A, OGG, or WebM).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorMessage('Audio sample must be under 15 MB. Please upload a 5–60 second clip.');
      return;
    }

    setSampleBlob(file);
    setSampleFileName(file.name);

    const url = URL.createObjectURL(file);
    const tempAudio = new Audio(url);
    tempAudio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(tempAudio.duration)) {
        setSampleDurationSec(Math.round(tempAudio.duration));
      }
      URL.revokeObjectURL(url);
    });
  };

  const toggleSamplePreview = async () => {
    if (!sampleBlob) return;
    if (isPlayingSample && previewAudioRef.current) {
      previewAudioRef.current.pause();
      setIsPlayingSample(false);
      return;
    }
    const url = URL.createObjectURL(sampleBlob);
    const audio = new Audio(url);
    previewAudioRef.current = audio;
    audio.onended = () => {
      setIsPlayingSample(false);
      URL.revokeObjectURL(url);
    };
    await audio.play();
    setIsPlayingSample(true);
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!sampleBlob) {
      setErrorMessage('Record or upload a voice sample first.');
      return;
    }

    const cleanName = voiceName.trim() || `Cloned Voice ${clonedVoices.length + 1}`;
    setIsAnalyzing(true);

    try {
      const audioBase64 = await blobToBase64(sampleBlob);
      const mimeType = (sampleBlob.type || 'audio/webm').split(';')[0];

      const response = await fetch('/api/voices/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          voiceName: cleanName,
          userNotes: userNotes.trim(),
        }),
      });

      const data = (await response.json()) as {
        baseVoice?: VoiceProfile['baseVoice'];
        stylePrompt?: string;
        pitch?: string;
        pace?: string;
        timbre?: string;
        accent?: string;
        transcript?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || 'Failed to analyze and clone voice sample.');
      }

      const analyzedAudio = await analyzeAudioPeaks(audioBase64, mimeType, 48).catch(() => ({
        durationSec: sampleDurationSec,
        peaks: [],
      }));

      const newVoice: VoiceProfile = {
        id: `clone-${Date.now()}`,
        name: cleanName,
        isCloned: true,
        baseVoice: data.baseVoice || 'Kore',
        stylePrompt:
          data.stylePrompt ||
          'Natural, expressive custom cloned voice with warm studio clarity.',
        pitch: data.pitch || 'Medium',
        pace: data.pace || 'Natural',
        timbre: data.timbre || 'Custom Clone',
        accent: data.accent || 'Natural',
        category: 'Cloned Voice',
        createdAt: Date.now(),
        sampleAudioBase64: audioBase64,
        sampleMimeType: mimeType,
        sampleTranscript: data.transcript || '',
        sampleDurationSec: Math.round(analyzedAudio.durationSec || sampleDurationSec || 5),
      };

      onVoiceCreated(newVoice);
      setVoiceName('');
      setUserNotes('');
      setSampleBlob(null);
      setSampleFileName('');
      setRecordSeconds(0);
      setSuccessMessage(`"${newVoice.name}" has been cloned and selected for your scripts.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to clone voice.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const toggleSavedSample = async (voice: VoiceProfile) => {
    if (!voice.sampleAudioBase64) return;
    if (playingSavedId === voice.id && savedAudioRef.current) {
      savedAudioRef.current.pause();
      setPlayingSavedId(null);
      return;
    }
    if (savedAudioRef.current) {
      savedAudioRef.current.pause();
    }
    const blob = base64ToBlob(voice.sampleAudioBase64, voice.sampleMimeType || 'audio/webm');
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    savedAudioRef.current = audio;
    audio.onended = () => {
      setPlayingSavedId(null);
      URL.revokeObjectURL(url);
    };
    await audio.play();
    setPlayingSavedId(voice.id);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left/Primary Column: Voice Cloner Form */}
      <form
        onSubmit={handleCloneSubmit}
        className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Clone a New Voice</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Record 5–30 seconds of clean speech or upload an audio clip to clone its vocal profile.
            </p>
          </div>

          <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start shrink-0">
            <button
              type="button"
              onClick={() => setCaptureMode('record')}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                captureMode === 'record'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Record Mic
            </button>
            <button
              type="button"
              onClick={() => setCaptureMode('upload')}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                captureMode === 'upload'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Upload File
            </button>
          </div>
        </div>

        {/* Capture Surface */}
        <div className="mt-5">
          {captureMode === 'record' ? (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="text-xs font-medium text-slate-500">
                    Suggested reading script
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPromptIndex((prev) => (prev + 1) % CLONE_READING_PROMPTS.length)
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Next prompt</span>
                  </button>
                </div>
                <p className="text-sm text-slate-800 leading-relaxed">
                  “{CLONE_READING_PROMPTS[promptIndex]}”
                </p>
              </div>

              <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 flex flex-col items-center gap-4">
                {isRecording ? (
                  <canvas
                    ref={canvasRef}
                    width={460}
                    height={64}
                    className="w-full h-16 rounded-lg bg-slate-950/60"
                  />
                ) : (
                  <div className="w-full h-16 rounded-lg bg-slate-950/60 flex items-center justify-center text-xs text-slate-400">
                    {sampleBlob && sampleFileName === 'Microphone Recording'
                      ? `Recorded sample ready (${formatTimecode(sampleDurationSec)})`
                      : 'Press Record and speak clearly for 5–30 seconds'}
                  </div>
                )}

                <div className="w-full flex items-center justify-between gap-3">
                  <span className="font-mono text-sm tabular-nums text-slate-300">
                    {formatTimecode(isRecording ? recordSeconds : sampleDurationSec)}
                    <span className="text-slate-500"> / 01:00</span>
                  </span>

                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={startRecording}
                      className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                      <span>{sampleBlob ? 'Re-record Voice' : 'Start Recording'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="w-4 h-4 fill-current" />
                      <span>Stop Recording</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileChange(e.dataTransfer.files?.[0]);
              }}
              className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100/70 transition-colors p-7 text-center cursor-pointer"
            >
              <Upload className="w-7 h-7 text-slate-500 mb-2.5" />
              <span className="text-sm font-medium text-slate-900">
                Drop an audio file here or tap to browse
              </span>
              <span className="text-xs text-slate-500 mt-1">
                WAV, MP3, M4A, OGG, or WebM · 5 to 60 seconds recommended · Max 15 MB
              </span>
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => handleFileChange(e.target.files?.[0])}
              />
            </label>
          )}

          {/* Selected sample preview bar */}
          {sampleBlob && !isRecording && (
            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={toggleSamplePreview}
                  className="w-9 h-9 rounded-full bg-slate-900 text-white hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
                  aria-label={isPlayingSample ? 'Pause sample' : 'Play sample'}
                >
                  {isPlayingSample ? (
                    <Pause className="w-4 h-4" />
                  ) : (
                    <Play className="w-4 h-4 ml-0.5" />
                  )}
                </button>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{sampleFileName}</p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {sampleDurationSec > 0 ? `${formatTimecode(sampleDurationSec)} · ` : ''}
                    {(sampleBlob.size / 1024).toFixed(0)} KB
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSampleBlob(null);
                  setSampleFileName('');
                  setSampleDurationSec(0);
                }}
                className="text-xs font-medium text-slate-500 hover:text-rose-600 px-2 py-1 cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}
        </div>

        {/* Name & Vocal Notes */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="clone-voice-name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Voice Name
            </label>
            <input
              id="clone-voice-name"
              type="text"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              placeholder="e.g., Sarim Narrator"
              maxLength={40}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
            />
          </div>

          <div>
            <label htmlFor="clone-voice-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
              Tone & Style Hint (optional)
            </label>
            <input
              id="clone-voice-notes"
              type="text"
              value={userNotes}
              onChange={(e) => setUserNotes(e.target.value)}
              placeholder="e.g., Warm, calm storytelling"
              maxLength={80}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-600"
            />
          </div>
        </div>

        {errorMessage && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 flex items-center justify-between gap-3">
            <span>{successMessage}</span>
            <button
              type="button"
              onClick={() => onOpenStudioWithVoice(selectedVoiceId)}
              className="text-xs font-semibold text-emerald-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Write Script Now
            </button>
          </div>
        )}

        <div className="mt-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-slate-500">
            Voice profiles and reference samples stay saved locally in your browser.
          </p>
          <button
            type="submit"
            disabled={isAnalyzing || !sampleBlob}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            <Wand2 className="w-4 h-4" />
            <span>{isAnalyzing ? 'Analyzing Voice Sample...' : 'Clone Voice'}</span>
          </button>
        </div>
      </form>

      {/* Right Column: Cloned Voice Library */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Your Cloned Voices</h3>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {clonedVoices.length} {clonedVoices.length === 1 ? 'voice' : 'voices'} saved
            </p>
          </div>
        </div>

        {clonedVoices.length === 0 ? (
          <div className="py-10 text-center">
            <AudioLines className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-800">No cloned voices yet</p>
            <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto leading-relaxed">
              Record a quick sample on the left or upload an audio file to create your first custom cloned voice.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 mt-2">
            {clonedVoices.map((voice) => {
              const isSelected = voice.id === selectedVoiceId;
              const isEditing = editingVoiceId === voice.id;
              return (
                <div key={voice.id} className="py-4 first:pt-2 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-semibold text-slate-900 truncate">
                          {voice.name}
                        </h4>
                        {isSelected && (
                          <span className="text-xs font-medium text-orange-600 shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {voice.timbre} · {voice.pitch} · {voice.accent}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {voice.sampleAudioBase64 && (
                        <button
                          type="button"
                          onClick={() => toggleSavedSample(voice)}
                          aria-label={
                            playingSavedId === voice.id
                              ? `Pause ${voice.name} sample`
                              : `Play ${voice.name} sample`
                          }
                          className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer"
                          title="Play original voice sample"
                        >
                          {playingSavedId === voice.id ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5 ml-0.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteVoice(voice.id)}
                        aria-label={`Delete ${voice.name}`}
                        className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-500 flex items-center justify-center cursor-pointer"
                        title="Delete cloned voice"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-2.5 space-y-2">
                      <textarea
                        rows={3}
                        value={editingStyleText}
                        onChange={(e) => setEditingStyleText(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingVoiceId(null)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateVoice({ ...voice, stylePrompt: editingStyleText.trim() || voice.stylePrompt });
                            setEditingVoiceId(null);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save Style</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                      {voice.stylePrompt}
                    </p>
                  )}

                  <div className="mt-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectVoice(voice.id);
                        onOpenStudioWithVoice(voice.id);
                      }}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Use in Script Studio
                    </button>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingVoiceId(voice.id);
                          setEditingStyleText(voice.stylePrompt);
                        }}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Refine Style
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
