import { GoogleGenAI } from '@google/genai';

const TELEMETRY_HEADERS = {
  'User-Agent': 'aistudio-build',
};

function requireApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY não configurada no servidor. Verifique Settings > Secrets.',
    );
  }
  return apiKey;
}

/**
 * Standard Gemini Developer API client (Files API + Gemini 4 generateContent).
 */
export function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: requireApiKey(),
    httpOptions: {
      headers: TELEMETRY_HEADERS,
    },
  });
}

/**
 * Dedicated v1beta client required by the Gemini Decisions API (`gemini-decision-1`).
 */
export function getDecisionsClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: requireApiKey(),
    apiVersion: 'v1beta',
    httpOptions: {
      headers: TELEMETRY_HEADERS,
    },
  });
}

/**
 * Dedicated v1alpha client for real-time upper-layer percussion synthesis streaming.
 */
export function getRealtimeAudioSynthClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: requireApiKey(),
    apiVersion: 'v1alpha',
    httpOptions: {
      headers: TELEMETRY_HEADERS,
    },
  });
}

