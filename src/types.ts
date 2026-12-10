export type BaseVoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export type StudioTab = 'studio' | 'clone' | 'voices' | 'history';

export interface VoiceProfile {
  id: string;
  name: string;
  isCloned: boolean;
  baseVoice: BaseVoiceName;
  stylePrompt: string;
  pitch: string;
  pace: string;
  timbre: string;
  accent: string;
  category: string;
  createdAt: number;
  sampleAudioBase64?: string;
  sampleMimeType?: string;
  sampleTranscript?: string;
  sampleDurationSec?: number;
}

export interface DeliveryOptions {
  emotion: 'Natural' | 'Warm' | 'Energetic' | 'Calm' | 'Authoritative' | 'Dramatic';
  pace: 'Slow' | 'Natural' | 'Brisk';
  clarity: 'Studio Crisp' | 'Intimate Close-Mic' | 'Broadcast Warm';
}

export interface GeneratedClip {
  id: string;
  title: string;
  script: string;
  voiceId: string;
  voiceName: string;
  secondaryVoiceId?: string;
  secondaryVoiceName?: string;
  mode: 'single' | 'dialogue';
  emotion: DeliveryOptions['emotion'];
  pace: DeliveryOptions['pace'];
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  peaks: number[];
  createdAt: number;
  isClonedVoice: boolean;
}
