/** OpenAI text-to-speech (optional upgrade over browser speechSynthesis). */
export function ttsAvailable(): boolean {
  return (
    !!process.env.OPENAI_API_KEY?.trim() &&
    process.env.GENIE_MODE !== 'rules' &&
    process.env.OPENAI_TTS_ENABLED !== 'false'
  );
}

export class TtsUnavailable extends Error {}

export async function synthesize(text: string, lang: 'en-IN' | 'hi-IN'): Promise<Buffer> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || process.env.GENIE_MODE === 'rules' || process.env.OPENAI_TTS_ENABLED === 'false') {
    throw new TtsUnavailable('tts disabled');
  }
  const model = process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts';
  const voice = process.env.OPENAI_TTS_VOICE?.trim() || 'coral';
  const input = text.trim().slice(0, 800);
  if (!input) throw new Error('empty text');

  const instructions =
    lang === 'hi-IN'
      ? 'Speak warmly and clearly like a friendly Indian food-delivery assistant. Pronounce Hindi, Hinglish, dish names, and rupee prices naturally at a relaxed conversational pace.'
      : 'Speak warmly and clearly in natural Indian English like a friendly food-delivery assistant. Pronounce Indian dish names and rupee prices naturally at a relaxed conversational pace.';

  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key,
    },
    body: JSON.stringify({
      model,
      voice,
      input,
      instructions,
      response_format: 'mp3',
    }),
  });
  if (!response.ok) throw new Error('provider status ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}
