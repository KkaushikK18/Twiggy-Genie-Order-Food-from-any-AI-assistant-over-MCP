import { useEffect, useRef, useState } from 'react';
import { recordDraft } from '../dictation.js';
import { useApp } from '../state/AppState.js';

/** No "start"/"audiostart" within this time means the browser's speech service is not working. */
const START_TIMEOUT_MS = 4000;
/** Hard cap on one listening session. */
const MAX_LISTEN_MS = 15000;

const RECOGNITION_ERRORS: Record<string, string> = {
  'not-allowed':
    'Microphone permission was denied. Allow microphone access in the browser address bar, or type instead.',
  'service-not-allowed': 'This browser blocks its built-in speech service. Try Chrome or Edge, or type instead.',
  'audio-capture': 'No microphone was found. Check that one is connected and not used by another app.',
  network:
    'This browser could not reach its online speech service (Brave, some VPNs and firewalls block it). Try Chrome or Edge, or type instead.',
  'language-not-supported': 'This language is not supported by the browser speech service. Try English · IN.',
  'no-speech': 'No speech was heard. Try again a little closer to the microphone.',
};

/**
 * Browser speech recognition with a watchdog, plus the consent-based Gemini
 * transcription fallback. Results only ever fill the editable draft; nothing
 * is sent automatically.
 */
export function useVoice() {
  const { lang, setDraft, setIssue, silence, confirm, meal, setVoiceReply } = useApp();
  const [starting, setStarting] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [interim, setInterim] = useState('');
  const mic = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const timers = useRef<number[]>([]);
  // The server reports whether cloud dictation is configured; undefined while loading.
  const cloudAvailable = meal?.dictation === true;
  const providerName = meal?.dictationProvider === 'openai' ? 'OpenAI' : 'Google Gemini';
  const dictationLabel = meal?.dictationProvider === 'openai' ? 'OpenAI dictation' : 'Gemini dictation';
  const cloudRef = useRef(cloudAvailable);
  cloudRef.current = cloudAvailable;
  const labelRef = useRef(dictationLabel);
  labelRef.current = dictationLabel;
  const ttsRef = useRef(meal?.tts === true);
  ttsRef.current = meal?.tts === true;

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(
    () => () => {
      clearTimers();
      mic.current?.abort();
    },
    [],
  );

  const append = (t: string) => {
    setDraft((old) => (old + ' ' + t).trim());
    if (window.speechSynthesis || ttsRef.current) setVoiceReply(true);
    setIssue('Check the transcript, especially allergies, quantities and words like “no”, before sending.');
  };
  const fallbackHint = () => (cloudRef.current ? ` You can use ${labelRef.current} instead.` : '');

  async function cloud() {
    const ok = await confirm({
      title: `Use ${dictationLabel}?`,
      body: `Twiggy will record up to 14 seconds and send the clip to ${providerName} for transcription. Twiggy does not keep the audio. You review the text before sending.`,
      confirm: 'Record',
      cancel: 'Not now',
    });
    if (!ok) return;
    silence();
    setIssue('');
    setInterim('');
    setStarting(true);
    setListening(true);
    mic.current = recordDraft(
      lang,
      (draft, message) => {
        mic.current = null;
        setStarting(false);
        setListening(false);
        setTranscribing(false);
        if (message) setIssue(message);
        if (draft) append(draft);
      },
      () => setTranscribing(true),
      () => setStarting(false),
    );
  }

  function toggle() {
    if (listening) {
      mic.current?.stop();
      return;
    }
    const Speech = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Speech) {
      setAlternate(true);
      setIssue(
        'Voice input isn’t built into this browser.' +
          (cloudAvailable ? ` Use ${dictationLabel} or type your request.` : ' Please type your request.'),
      );
      return;
    }
    const rec = new Speech();
    mic.current = rec;
    let started = false;
    let finalText = '';
    let lastInterim = '';
    let failed = false;
    setIssue('');
    setInterim('');
    silence();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const markStarted = () => {
      started = true;
    };
    rec.onstart = markStarted;
    rec.onaudiostart = markStarted;
    rec.onresult = (e: any) => {
      if (rec !== mic.current) return;
      started = true;
      let fin = '';
      let live = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal === false) live += r[0].transcript;
        else fin += r[0].transcript;
      }
      finalText = fin.trim();
      lastInterim = live.trim();
      setInterim((finalText + ' ' + lastInterim).trim());
    };
    rec.onend = () => {
      if (mic.current !== rec) return;
      clearTimers();
      const heard = finalText || lastInterim;
      if (heard) append(heard);
      else if (!failed) {
        setAlternate(true);
        setIssue('No speech was recognised. Try again.' + fallbackHint());
      }
      mic.current = null;
      setInterim('');
      setListening(false);
    };
    rec.onerror = (e: any) => {
      failed = true;
      if (e.error === 'aborted') return;
      setAlternate(true);
      setIssue(
        (RECOGNITION_ERRORS[e.error] ?? 'Speech recognition failed.') +
          (e.error === 'not-allowed' || e.error === 'audio-capture' ? '' : fallbackHint()),
      );
    };
    try {
      rec.start();
      setListening(true);
      timers.current.push(
        window.setTimeout(() => {
          // Some Chromium builds expose the API without a working speech service: nothing ever happens.
          if (started || mic.current !== rec) return;
          failed = true;
          setAlternate(true);
          setIssue(
            'The browser’s speech service is not responding.' +
              (cloudRef.current ? ` Use ${labelRef.current} or type instead.` : ' Please type instead.'),
          );
          rec.abort();
          mic.current = null;
          setListening(false);
        }, START_TIMEOUT_MS),
        window.setTimeout(() => mic.current === rec && rec.stop(), MAX_LISTEN_MS),
      );
    } catch {
      setAlternate(true);
      setIssue('Unable to start the microphone.' + fallbackHint());
    }
  }

  function cancel() {
    clearTimers();
    const rec = mic.current;
    mic.current = null;
    rec?.abort();
    setStarting(false);
    setTranscribing(false);
    setListening(false);
    setInterim('');
  }

  return { starting, listening, transcribing, alternate: alternate && cloudAvailable, dictationLabel, interim, toggle, cancel, cloud };
}
