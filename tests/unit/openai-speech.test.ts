import { afterEach, describe, expect, it, vi } from 'vitest';
import { dictationAvailable, dictationProvider, transcribe } from '../../apps/server/src/genie/dictation.js';
import { synthesize, ttsAvailable } from '../../apps/server/src/genie/tts.js';

describe('OpenAI speech in (dictation) & speech out (TTS)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('selects dictation provider cleanly across env combinations', () => {
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', '');
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(dictationProvider()).toBeNull();
    expect(dictationAvailable()).toBe(false);

    vi.stubEnv('GEMINI_API_KEY', 'gem-test');
    expect(dictationProvider()).toBe('gemini');

    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    expect(dictationProvider()).toBe('openai');

    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    expect(dictationProvider()).toBe('gemini');

    vi.stubEnv('GENIE_PROVIDER', 'openai');
    expect(dictationProvider()).toBe('openai');

    vi.stubEnv('GENIE_MODE', 'rules');
    expect(dictationProvider()).toBeNull();
    expect(dictationAvailable()).toBe(false);
  });

  it('transcribes PCM audio through OpenAI gpt-4o-mini-transcribe', async () => {
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-only');
    vi.stubEnv('OPENAI_TRANSCRIBE_MODEL', 'gpt-4o-mini-transcribe');

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ text: '  spicy veg under 300, moongfali nahi  ' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await transcribe(Buffer.alloc(16000), 'hi-IN');
    expect(out).toBe('spicy veg under 300, moongfali nahi');
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.openai.com/v1/audio/transcriptions');
    const reqInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect((reqInit.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-only');
    const form = reqInit.body as FormData;
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe');
    expect(form.get('language')).toBe('hi');
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  it('synthesizes spoken audio through OpenAI gpt-4o-mini-tts and respects disable flags', async () => {
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-only');
    vi.stubEnv('OPENAI_TTS_MODEL', 'gpt-4o-mini-tts');
    vi.stubEnv('OPENAI_TTS_VOICE', 'coral');
    vi.stubEnv('OPENAI_TTS_ENABLED', 'true');
    expect(ttsAvailable()).toBe(true);

    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64]);
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(mp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await synthesize('Order placed for 240 rupees.', 'en-IN');
    expect(out.equals(mp3)).toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.openai.com/v1/audio/speech');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({
      model: 'gpt-4o-mini-tts',
      voice: 'coral',
      response_format: 'mp3',
    });

    vi.stubEnv('OPENAI_TTS_ENABLED', 'false');
    expect(ttsAvailable()).toBe(false);
    vi.stubEnv('OPENAI_TTS_ENABLED', 'true');
    vi.stubEnv('GENIE_MODE', 'rules');
    expect(ttsAvailable()).toBe(false);
  });
});
