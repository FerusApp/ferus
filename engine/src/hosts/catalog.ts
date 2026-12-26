/**
 * The open models Ferus offers, under their real names. Every one has public weights.
 * Prices are what the companies published on 25 December 2026, dollars per million tokens. The engine reads the lists again
 * every hour and uses the new ones. A place that no longer lists a model is skipped.
 */
import { perMillion } from './common.ts';
import type { HostId, TokenPrice } from './types.ts';

export interface Home { host: HostId; model: string; price: TokenPrice }
export interface Model {
  id: string;
  name: string;
  /** Who trained the weights this one comes from. */
  from: string;
  about: string;
  weights: string;
  sees: boolean;
  thinks: boolean;
  /** Lowest thinking setting the model takes. */
  effort?: 'none' | 'low';
  context: number;
  homes: Home[];
}
const home = (host: HostId, model: string, a: number, b: number): Home => ({ host, model, price: perMillion(a, b) });

export const MODELS: Model[] = [
  {
    id: 'glm-5.3-flash-uncensored', name: 'GLM 5.3 Flash Uncensored', from: 'Z.ai', weights: 'https://huggingface.co/dealignai/GLM-5.3-Flash-UNCENSORED-FP8',
    about: 'Quick and strong at long tasks, code and tools. A good first choice.', sees: true, thinks: true, effort: 'low', context: 1_000_000,
    homes: [home('venice', 'glm-5-3-flash-uncensored', 0.0825, 0.275), home('chutes', 'dealignai/GLM-5.3-Flash-UNCENSORED-TEE', 0.165, 0.55), home('nanogpt', 'z-ai/glm-5.3-flash-uncensored', 0.1568, 0.5225)],
  },
  {
    id: 'deepseek-v4.1-flash-uncensored', name: 'DeepSeek V4.1 Flash Uncensored', from: 'DeepSeek', weights: 'https://huggingface.co/PhalaCloud/DeepSeek-V4.1-Flash-1017-Uncensored-LoRA',
    about: 'Careful with long questions and facts.', sees: true, thinks: true, effort: 'none', context: 1_000_000,
    homes: [
      home('venice', 'deepseek-v4-1-flash-1017-uncensored', 0.165, 0.66), home('redpill', 'phala/deepseek-v4.1-flash-1017-uncensored', 0.3, 1.2),
      home('nanogpt', 'deepseek/deepseek-v4.1-flash-1017-uncensored', 0.3135, 1.254), home('chutes', 'dealignai/DeepSeek-V4.1-Flash-1214-UNCENSORED-TEE', 0.55, 1.4),
    ],
  },
  {
    id: 'qwen4-35b-uncensored', name: 'Qwen4 35B Uncensored', from: 'Alibaba', weights: 'https://huggingface.co/PhalaCloud/Qwen4-35B-A3B-Uncensored-LoRA',
    about: 'Small, fast and the lowest price. Good for short answers and drafts.', sees: false, thinks: true, effort: 'none', context: 262_144,
    homes: [home('redpill', 'phala/qwen4-35b-a3b-uncensored', 0.06, 0.36), home('nanogpt', 'qwen/qwen4-35b-a3b-uncensored', 0.1, 0.6)],
  },
  {
    id: 'qwen3.8-27b-uncensored', name: 'Qwen3.8 27B Uncensored', from: 'Alibaba', weights: 'https://huggingface.co/PhalaCloud/Qwen3.8-27B-Uncensored-LoRA',
    about: 'Reads pictures as well as text.', sees: true, thinks: true, effort: 'none', context: 262_144,
    homes: [home('redpill', 'phala/qwen3.8-27b-uncensored', 0.3, 1.5), home('nanogpt', 'qwen/qwen3.8-27b-uncensored', 1, 3), home('chutes', 'orcarouter/Qwen3.8-27B-Uncensored-TEE', 0.1, 2.0)],
  },
  {
    id: 'gemma-4-26b-uncensored', name: 'Gemma 4 26B Uncensored', from: 'Google', weights: 'https://huggingface.co/google/gemma-4-26b-a4b-it',
    about: 'Warm in tone, good at writing.', sees: false, thinks: false, context: 65_536,
    homes: [home('redpill', 'phala/gemma-4-26b-a4b-uncensored', 0.15, 0.7), home('nanogpt', 'TEE/gemma-4-26b-a4b-uncensored', 0.15, 0.7)],
  },
  {
    id: 'venice-uncensored-1.2', name: 'Venice Uncensored 1.2', from: 'Dolphin and Mistral', weights: 'https://huggingface.co/dphn/Dolphin-Mistral-24B-Venice-Edition',
    about: 'Blunt and plain. Runs at one company only, so there is no second host behind it.', sees: false, thinks: false, context: 128_000,
    homes: [home('venice', 'venice-uncensored-1-2', 0.1, 0.45)],
  },
];

/** Small models that only sort questions and answers into "fine" and "stop". Never shown as a choice. */
export const CHECKERS: Model[] = [
  {
    id: 'checker', name: 'gpt-oss', from: 'OpenAI', about: '', weights: 'https://huggingface.co/openai/gpt-oss-safeguard-20b', sees: false, thinks: true, effort: 'low', context: 128_000,
    homes: [home('nanogpt', 'openai/gpt-oss-safeguard-20b', 0.075, 0.3), home('venice', 'openai-gpt-oss-120b', 0.07, 0.3), home('redpill', 'openai/gpt-oss-120b', 0.15, 0.6)],
  },
];

/** Two models that see and only sort pictures. Both have to say a picture is fine before anybody sees it. Never shown as a choice. */
export const LOOKERS: [Model, Model] = [
  {
    id: 'looker-gemma', name: 'Gemma 4 26B', from: 'Google', about: '', weights: 'https://huggingface.co/google/gemma-4-26B-A4B-it', sees: true, thinks: true, effort: 'none', context: 65_536,
    homes: [home('nanogpt', 'google/gemma-4-26b-a4b-it', 0.0354, 0.0943), home('venice', 'google-gemma-4-26b-a4b-it', 0.13, 0.4)],
  },
  {
    id: 'looker-qwen', name: 'Qwen3.8 27B', from: 'Alibaba', about: '', weights: 'https://huggingface.co/Qwen/Qwen3.8-27B-FP8', sees: true, thinks: true, effort: 'none', context: 262_144,
    homes: [home('nanogpt', 'qwen/qwen3.8-27b', 0.15, 0.7), home('venice', 'qwen-3-8-27b', 0.225, 1.6)],
  },
];

export interface FlatHome { host: HostId; model: string; /** Dollars for one unit. */ price: string }
export interface PictureModel { id: string; name: string; from: string; about: string; homes: FlatHome[] }
export const PICTURES: PictureModel[] = [
  { id: 'z-image-turbo', name: 'Z-Image Turbo', from: 'Alibaba', about: 'Quick pictures in many styles.', homes: [{ host: 'venice', model: 'z-image-turbo', price: '0.01' }, { host: 'nanogpt', model: 'z-image-turbo', price: '0.0119' }] },
  { id: 'qwen-image', name: 'Qwen Image', from: 'Alibaba', about: 'Follows the words closely and writes text into pictures.', homes: [{ host: 'nanogpt', model: 'qwen-image', price: '0.02' }, { host: 'venice', model: 'qwen-image', price: '0.03' }] },
  { id: 'chroma', name: 'Chroma', from: 'Lodestone Rock', about: 'Looks like photographs.', homes: [{ host: 'venice', model: 'chroma', price: '0.01' }, { host: 'nanogpt', model: 'chroma', price: '0.0255' }] },
];
/** Price per thousand characters read aloud. */
export const SPEAKER = { id: 'kokoro', name: 'Kokoro', homes: [{ host: 'nanogpt', model: 'Kokoro-82m', price: '0.0017' }, { host: 'venice', model: 'tts-kokoro', price: '0.0035' }] as FlatHome[] };
export const VOICES = [{ id: 'af_bella', name: 'Bella' }, { id: 'am_michael', name: 'Michael' }, { id: 'bf_emma', name: 'Emma' }, { id: 'bm_george', name: 'George' }];
/** Price per second listened to. */
export const LISTENER = { id: 'whisper-large-v3', name: 'Whisper Large V3', homes: [{ host: 'nanogpt', model: 'Whisper-Large-V3', price: '0.00000825' }, { host: 'venice', model: 'openai/whisper-large-v3', price: '0.0001' }] as FlatHome[] };
/** Price per search. */
export const SEARCHER = { id: 'web', name: 'Web search', homes: [{ host: 'nanogpt', model: 'linkup', price: '0.006' }, { host: 'venice', model: 'brave', price: '0.01' }] as FlatHome[] };

export const modelById = (id: string): Model | undefined => MODELS.find((m) => m.id === id);
export const DEFAULT_MODEL = 'glm-5.3-flash-uncensored';
/** Models with at least two homes, cheapest thinking first. Used for judging: two different ones have to agree. */
export const JUDGES = ['deepseek-v4.1-flash-uncensored', 'qwen4-35b-uncensored'] as const;
