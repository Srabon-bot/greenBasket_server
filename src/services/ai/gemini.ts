import { GoogleGenAI } from '@google/genai';

let cachedClient: { key: string; client: GoogleGenAI } | null = null;

export function aiModelName(): string {
  return process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
}

export function isAiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key) && !key!.includes('replace-with');
}

function getClient(): GoogleGenAI {
  const key = process.env.GEMINI_API_KEY!.trim();
  if (!cachedClient || cachedClient.key !== key) {
    cachedClient = { key, client: new GoogleGenAI({ apiKey: key }) };
  }
  return cachedClient.client;
}

export async function generateAssistantAnswer(input: {
  systemInstruction: string;
  prompt: string;
}): Promise<string> {
  const ai = getClient();
  const response = await ai.models.generateContent({
    model: aiModelName(),
    contents: input.prompt,
    config: {
      systemInstruction: input.systemInstruction,
      temperature: 0.4,
    },
  });
  const text = (response.text ?? '').trim();
  if (!text) throw new Error('Gemini returned an empty answer');
  return text;
}
