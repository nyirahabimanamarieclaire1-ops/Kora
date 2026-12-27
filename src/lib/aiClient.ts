import type { PostType } from '../types/models';

export interface CaptionAssistResult {
  description: string;
  hashtags: string[];
  captions: string[];
  aiNote: string;
}

export interface TranslateResult {
  translatedText: string;
  detectedLanguage: string;
  aiNote: string;
}

export interface AiSearchResult {
  matchedIds: string[];
  summary: string;
  exploreTopic: string;
  aiNote: string;
}

export interface CreatorCoachResult {
  hook: string;
  outline: string[];
  callToAction: string;
  multilingualTip: string;
  aiNote: string;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export function generateCaptionAndDescription(payload: {
  title: string;
  notes: string;
  category: string;
  language: string;
  contentType: PostType;
}): Promise<CaptionAssistResult> {
  return postJson<CaptionAssistResult>('/api/ai/caption-and-description', payload);
}

export function translateText(payload: {
  text: string;
  targetLanguage: string;
  sourceLanguage?: string;
}): Promise<TranslateResult> {
  return postJson<TranslateResult>('/api/ai/translate', payload);
}

export function runAiSearch(payload: {
  query: string;
  preferredLanguage: string;
  catalog: {
    id: string;
    title: string;
    category: string;
    language: string;
    description: string;
  }[];
}): Promise<AiSearchResult> {
  return postJson<AiSearchResult>('/api/ai/search', payload);
}

export function runCreatorCoach(payload: {
  topic: string;
  goal: 'educate' | 'entertain' | 'storytell' | 'community';
  format: 'short' | 'long';
  language: string;
}): Promise<CreatorCoachResult> {
  return postJson<CreatorCoachResult>('/api/ai/creator-coach', payload);
}
