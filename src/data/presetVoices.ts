import { VoiceProfile } from '../types';

export const PRESET_STUDIO_VOICES: VoiceProfile[] = [
  {
    id: 'preset-sarim-narrator',
    name: 'Sarim Studio',
    isCloned: false,
    baseVoice: 'Charon',
    stylePrompt:
      'Clear, grounded, confident male studio narrator with warm low-mid resonance and crisp consonant articulation.',
    pitch: 'Medium-Low',
    pace: 'Measured',
    timbre: 'Warm Baritone',
    accent: 'Global Neutral',
    category: 'Narration',
    createdAt: 0,
  },
  {
    id: 'preset-aria-doc',
    name: 'Aria Documentary',
    isCloned: false,
    baseVoice: 'Kore',
    stylePrompt:
      'Poised, intelligent female documentary voice with smooth phrasing, empathetic warmth, and balanced pacing.',
    pitch: 'Medium',
    pace: 'Measured',
    timbre: 'Velvet Alto',
    accent: 'Neutral North American',
    category: 'Documentary',
    createdAt: 0,
  },
  {
    id: 'preset-marcus-podcast',
    name: 'Marcus Host',
    isCloned: false,
    baseVoice: 'Puck',
    stylePrompt:
      'Lively, conversational podcast host with natural smile in the voice, upbeat cadence, and approachable energy.',
    pitch: 'Medium-High',
    pace: 'Natural',
    timbre: 'Bright Tenor',
    accent: 'Neutral North American',
    category: 'Podcast',
    createdAt: 0,
  },
  {
    id: 'preset-elena-news',
    name: 'Elena Broadcast',
    isCloned: false,
    baseVoice: 'Kore',
    stylePrompt:
      'Sharp, authoritative broadcast anchor with crisp diction, steady rhythm, and high clarity.',
    pitch: 'Medium',
    pace: 'Brisk',
    timbre: 'Crisp Mezzo',
    accent: 'Transatlantic',
    category: 'News & Briefing',
    createdAt: 0,
  },
  {
    id: 'preset-zaid-calm',
    name: 'Zaid Storyteller',
    isCloned: false,
    baseVoice: 'Zephyr',
    stylePrompt:
      'Soft-spoken, reflective storyteller with gentle breath control, unhurried cadence, and soothing intimacy.',
    pitch: 'Medium-Low',
    pace: 'Slow',
    timbre: 'Airy Smooth',
    accent: 'Global English',
    category: 'Audiobook',
    createdAt: 0,
  },
  {
    id: 'preset-tariq-trailer',
    name: 'Tariq Cinema',
    isCloned: false,
    baseVoice: 'Fenrir',
    stylePrompt:
      'Commanding, dramatic cinematic voice with deep chest resonance, deliberate pauses, and powerful gravitas.',
    pitch: 'Deep',
    pace: 'Slow',
    timbre: 'Resonant Bass',
    accent: 'Neutral International',
    category: 'Trailer & Promo',
    createdAt: 0,
  },
  {
    id: 'preset-maya-bright',
    name: 'Maya Commercial',
    isCloned: false,
    baseVoice: 'Zephyr',
    stylePrompt:
      'Friendly, modern commercial spokesperson with effortless warmth, bright inflection, and clean modern pacing.',
    pitch: 'Bright',
    pace: 'Natural',
    timbre: 'Warm Soprano',
    accent: 'Neutral North American',
    category: 'Commercial',
    createdAt: 0,
  },
  {
    id: 'preset-devon-explainer',
    name: 'Devon Explainer',
    isCloned: false,
    baseVoice: 'Fenrir',
    stylePrompt:
      'Articulate, knowledgeable tech explainer with steady cadence, clear emphasis on key terms, and approachable confidence.',
    pitch: 'Medium-Low',
    pace: 'Natural',
    timbre: 'Crisp Baritone',
    accent: 'Neutral North American',
    category: 'Education',
    createdAt: 0,
  },
];

export const SCRIPT_TEMPLATES = [
  {
    id: 'welcome',
    label: 'Voice Clone Test',
    mode: 'single' as const,
    text: `Welcome to Sarim Voice Clone. <breath> This script is being spoken using a custom voice profile, preserving natural cadence, warmth, and clear studio articulation from start to finish.`,
  },
  {
    id: 'product-launch',
    label: 'Product Launch Ad',
    mode: 'single' as const,
    text: `Every great story deserves a voice people remember. Whether you are narrating a film, launching a product, or recording an audiobook, crystal-clear speech is now just one script away.`,
  },
  {
    id: 'audiobook',
    label: 'Story Narration',
    mode: 'single' as const,
    text: `Rain tapped softly against the studio glass as the midnight broadcast began. <breath> For the first time in years, the city fell quiet enough to listen.`,
  },
  {
    id: 'podcast-dialogue',
    label: '2-Speaker Podcast',
    mode: 'dialogue' as const,
    text: `Speaker 1: Welcome back to the show! <breath> Today we are testing dual-speaker voice synthesis right inside the browser.\nSpeaker 2: |yeah| Honestly, hearing two distinct voices converse naturally from a plain text script is wild.`,
  },
];

export const CLONE_READING_PROMPTS = [
  'My name is Sarim, and I am recording this sample to build a clean, natural voice clone. I speak clearly at a comfortable pace so every vowel and consonant rings true.',
  'Good morning everyone. Today the studio light is crisp, the microphone is warm, and I am ready to narrate stories, tutorials, and conversations in my own voice.',
  'In a quiet room, even a whisper carries detail. Speak naturally, pause between sentences, and let your authentic tone come through without rushing.',
];

export const EXPRESSION_TAGS = [
  { tag: '<breath>', label: 'Breath' },
  { tag: '<laugh>', label: 'Laugh' },
  { tag: '<gasp>', label: 'Gasp' },
  { tag: '|yeah|', label: 'Yeah' },
  { tag: '|mhm|', label: 'Mhm' },
];
