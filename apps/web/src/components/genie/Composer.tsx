import { useEffect, useRef, useLayoutEffect } from 'react';
import { ArrowUp, Mic, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { useVoice } from '../../hooks/useVoice.js';

export type GenieSurface = 'workspace' | 'drawer';

/** Finds a composer control by stable data attributes, so styling class renames can't break callers. */
export function genieControl<T extends HTMLElement>(surface: GenieSurface, part: 'input' | 'mic') {
  return document.querySelector<T>(`[data-genie-surface="${surface}"] [data-genie-${part}]`);
}

export function Composer({ startVoice = false, surface }: { startVoice?: boolean; surface: GenieSurface }) {
  const { draft, setDraft, send, genieBusy, issue, setIssue, lang, setLang, speaking, setSpeaking, speakingId, voiceReply, setVoiceReply, silence, user, snapshot, meal } = useApp();
  // send() cannot run before the conversation has loaded; it would only keep the text as a draft.
  const loading = !snapshot;
  const voice = useVoice();
  const input = useRef<HTMLTextAreaElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (startVoice && !started.current) {
      started.current = true;
      voice.toggle();
    } else if (window.matchMedia('(pointer:fine)').matches) input.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 108) + 'px';
    }
  }, [draft]);
  const blocked = loading || genieBusy || voice.listening || voice.transcribing || voice.starting || draft.length > 600 || !draft.trim();
  return (
    <footer className="composer" data-genie-surface={surface}>
      {issue && (
        <div className="composer-alert" role="alert">
          <span>{issue}</span>
          <button aria-label="Dismiss" onClick={() => setIssue('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {voice.starting && (
        <div role="status">
          Opening microphone… <button onClick={voice.cancel}>Cancel</button>
        </div>
      )}
      {/* maxLength only limits typing; drafts set from the hero, voice or a restored session can still be longer. */}
      {draft.length > 600 && <div role="alert">Shorten your message to 600 characters. Nothing has been sent.</div>}
      {voice.listening && !voice.starting && (
        <div className="listening-bar" role="status">
          <span className="wave" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="listening">
            {voice.transcribing ? 'Transcribing…' : voice.interim ? `“${voice.interim}”` : 'Listening… speak now'}
          </span>
          <small>Speech may be processed online. Review the text before sending.</small>
          <button onClick={voice.cancel}>Cancel</button>
        </div>
      )}
      <div className="speech">
        <select aria-label="Speech language" value={lang} disabled={voice.listening} onChange={(e) => setLang(e.target.value)}>
          <option value="en-IN">English · IN</option>
          <option value="hi-IN">हिन्दी · IN</option>
        </select>
        <button
          aria-pressed={speaking}
          onClick={() => {
            if (!window.speechSynthesis && !meal?.tts) return setIssue('Spoken replies are unavailable in this browser.');
            setSpeaking(!speaking);
          }}
        >
          {speaking ? <Volume2 size={14} /> : <VolumeX size={14} />} {speaking ? 'Mute' : 'Read aloud'}
        </button>
        {speaking || speakingId ? <button onClick={silence}>Stop audio</button> : null}
        {voiceReply && !speaking && !voice.listening && draft.trim() && (
          <span className="voice-reply-pill" role="status">
            Reply will be read aloud
            <button type="button" onClick={() => setVoiceReply(false)}>
              Text only
            </button>
          </span>
        )}
        {!voice.listening && user && voice.alternate && (
          <button disabled={genieBusy} onClick={() => void voice.cloud()}>
            {voice.dictationLabel}
          </button>
        )}
      </div>
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) void send(draft);
        }}
      >
        <textarea
          rows={1}
          ref={input}
          data-genie-input
          aria-label="Message Genie"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={600}
          placeholder={voice.listening ? 'Listening…' : loading ? 'Loading your chat…' : 'Ask Genie…'}
        />
        <button
          type="button"
          data-genie-mic
          className={voice.listening ? 'mic on' : 'mic'}
          disabled={genieBusy || voice.transcribing}
          aria-label={voice.listening ? 'Stop listening' : 'Voice input'}
          title="Your browser may process audio online. Review before sending."
          onClick={voice.toggle}
        >
          {voice.listening ? <Square size={15} /> : <Mic size={16} />}
        </button>
        <button className="send" aria-label="Send" disabled={blocked}>
          <ArrowUp size={17} />
        </button>
      </form>
      <small className="composer-note">
        {draft.length >= 500 ? draft.length + '/600 · ' : ''}Simulated orders · You confirm before checkout
      </small>
    </footer>
  );
}
