import { GoogleGenAI } from '@google/genai';

let cachedClient: { key: string; client: GoogleGenAI } | null = null;

export function aiModelName(): string {
  return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
}

function usableKey(value: string | undefined): string | null {
  const key = value?.trim();
  return key && !key.includes('replace-with') ? key : null;
}

/** Primary key, then optional fallback keys tried in order on quota/outage errors. */
function apiKeys(): string[] {
  return [
    usableKey(process.env.GEMINI_API_KEY),
    usableKey(process.env.GEMINI_FALLBACK_API_KEY),
    usableKey(process.env.GEMINI_FALLBACK_API_KEY_2),
  ].filter((key): key is string => key != null);
}

export function isAiConfigured(): boolean {
  return apiKeys().length > 0;
}

function getClient(key: string): GoogleGenAI {
  if (!cachedClient || cachedClient.key !== key) {
    cachedClient = { key, client: new GoogleGenAI({ apiKey: key }) };
  }
  return cachedClient.client;
}

export async function generateAssistantAnswer(input: {
  systemInstruction: string;
  prompt: string;
}): Promise<string> {
  const keys = apiKeys();
  if (keys.length === 0) throw new Error('Gemini is not configured');

  let lastError: unknown;
  for (const key of keys) {
    try {
      const response = await getClient(key).models.generateContent({
        model: aiModelName(),
        contents: input.prompt,
        config: {
          systemInstruction: input.systemInstruction,
          temperature: 0.2,
        },
      });
      const text = (response.text ?? '').trim();
      if (!text) throw new Error('Gemini returned an empty answer');
      return text;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Gemini request failed');
}
