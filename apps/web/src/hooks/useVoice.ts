import { useEffect, useRef, useState } from 'react';
import { recordDraft } from '../dictation.js';
import { useApp } from '../state/AppState.js';

/**
 * Browser speech recognition with the consent-based Gemini transcription
 * fallback. Results only ever fill the editable draft; nothing is sent
 * automatically.
 */
export function useVoice() {
  const { lang, setDraft, setIssue, silence, confirm } = useApp();
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const mic = useRef<{ stop: () => void; abort: () => void } | null>(null);

  useEffect(() => () => mic.current?.abort(), []);

  const append = (t: string) => setDraft((old) => (old + ' ' + t).trim().slice(0, 600));

  async function cloud() {
    const ok = await confirm({
      title: 'Use Gemini dictation?',
      body: 'Twiggy will record up to 14 seconds and send the clip to Google Gemini for transcription. Twiggy does not keep the audio. You review the text before sending.',
      confirm: 'Record',
      cancel: 'Not now',
    });
    if (!ok) return;
    silence();
    setIssue('');
    setListening(true);
    mic.current = recordDraft(
      lang,
      (draft, message) => {
        mic.current = null;
        setListening(false);
        setTranscribing(false);
        if (message) setIssue(message);
        if (draft) append(draft);
      },
      () => setTranscribing(true),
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
      setIssue('Voice input isn’t available in this browser. Try Gemini dictation or type your request.');
      return;
    }
    const rec = new Speech();
    mic.current = rec;
    let received = false;
    let failed = false;
    setIssue('');
    silence();
    rec.lang = lang;
    rec.continuous = false;
    rec.onresult = (e: any) => {
      if (rec === mic.current) {
        received = true;
        append(e.results[0][0].transcript);
      }
    };
    rec.onend = () => {
      if (mic.current === rec) {
        if (!received && !failed) {
          setAlternate(true);
          setIssue('No speech recognised. Try again, use Gemini dictation or type instead.');
        }
        mic.current = null;
        setListening(false);
      }
    };
    rec.onerror = (e: any) => {
      failed = true;
      if (e.error === 'aborted') return;
      setAlternate(true);
      setIssue(
        e.error === 'not-allowed'
          ? 'Microphone permission was denied. Allow microphone access or type instead.'
          : 'Speech recognition failed. Try Gemini dictation or type instead.',
      );
    };
    try {
      rec.start();
      setListening(true);
    } catch {
      setAlternate(true);
      setIssue('Unable to start the microphone. Please type instead.');
    }
  }

  function cancel() {
    const rec = mic.current;
    mic.current = null;
    rec?.abort();
    setTranscribing(false);
    setListening(false);
  }

  return { listening, transcribing, alternate, toggle, cancel, cloud };
}
