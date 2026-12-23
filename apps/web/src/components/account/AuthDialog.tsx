import { useState, useRef, useEffect, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Pencil, Check } from 'lucide-react';
import { useApp, type User } from '../../state/AppState.js';
import { api } from '../../services/api.js';
import { MASCOT } from '../../services/images.js';
import { allergenLabel, DIETS, rupees } from '../../services/format.js';
import { Modal, CloseButton } from '../shared/Overlay.js';
import { Spinner } from '../shared/bits.js';
import { Delivery, Food, usePreferences } from './Preferences.js';

const steps = ['Account', 'Delivery', 'Food', 'Review'];
const titles = ['Create your account', 'Where should we deliver?', 'What works for you?', 'Check your details'];
export function AuthDialog({ mode }: { mode: 'login' | 'signup' }) {
  const { signedIn, close, token } = useApp();
  const [login, setLogin] = useState(mode === 'login');
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState('');
  const p = usePreferences();
  const form = useRef<HTMLFormElement>(null);
  const reset = () => {
    setError('');
    setInvalid('');
  };
  function go(i: number) {
    reset();
    setVisible(false);
    setStep(i);
  }
  useEffect(() => {
    const el = form.current!;
    el.closest('.modal')!.scrollTop = 0;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true });
  }, [step, login]);

  // On mobile the keyboard can shrink the visual viewport without changing dvh.
  useEffect(() => {
    const viewport = window.visualViewport;
    const backdrop = form.current?.closest<HTMLElement>('.modal-backdrop');
    if (!viewport || !backdrop) return;
    const fit = () => {
      if (viewport.scale !== 1) return;
      backdrop.style.setProperty('--account-height', viewport.height + 'px');
      backdrop.style.setProperty('--account-top', viewport.offsetTop + 'px');
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, []);
  function fail(message: string, field = '') {
    setInvalid(field);
    setError(message);
    requestAnimationFrame(() => {
      const el = form.current;
      const target = field ? el?.querySelector<HTMLElement>('[name="' + field + '"]') : el?.querySelector<HTMLElement>('[role=alert]');
      target?.focus();
      target?.scrollIntoView({ block: 'center' });
    });
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    reset();
    if (step === 0) {
      if (!login && !name.trim()) return fail('Enter your name.', 'name');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return fail('Enter a valid email address.', 'email');
      if (password.length < 8) return fail('Use at least 8 characters for your password.', 'password');
    }
    if (step === 2 && p.issue) return fail(p.issue, p.issueField);
    if (!login && step < 3) return go(step + 1);
    setBusy(true);
    try {
      const credentials = { email: email.trim(), password };
      const r = await api<{ user: User }>(login ? 'auth/login' : 'auth/signup', {
        body: login ? credentials : { ...credentials, name: name.trim(), ...p.body },
      });
      signedIn(r.user);
    } catch (err) {
      const message = (err as Error).message;
      if (!login && /email/i.test(message)) {
        go(0);
        fail(message, 'email');
      } else fail(message);
    } finally {
      setBusy(false);
    }
  }
  const field = (id: string) => ({
    'aria-invalid': invalid === id,
    'aria-describedby': invalid === id ? 'auth-error' : undefined,
  });
  const dismiss = () => {
    if (!busy) close();
  };
  const { body } = p;
  const summary = [
    [name.trim(), email.trim()],
    [body.city, body.address_line || 'City centre'],
    [
      DIETS[body.diet],
      body.allergens.length ? 'Avoid ' + body.allergens.map(allergenLabel).join(', ') : 'No known allergies',
      body.budget ? rupees(body.budget) + ' per order' : 'No default budget',
    ],
  ];
  return (
    <Modal label="Account" onClose={dismiss} className="auth-modal">
      <CloseButton onClick={dismiss} label="Close" />
      <form ref={form} onSubmit={submit} noValidate className="identity" aria-busy={busy} onChange={reset}>
        <header className="identity-head">
          <img src={MASCOT.medium} width={62} height={62} alt="" />
          <div>
            <span className="wordmark small">
              twiggy<span>.</span>
            </span>
            <h2 tabIndex={-1}>{login ? 'Welcome back' : titles[step]}</h2>
          </div>
        </header>
        {token && <p className="invite-note">Your group invitation will be waiting after you sign in.</p>}
        {!login && (
          <ol className="setup-progress" aria-label="Account setup">
            {steps.map((label, i) => (
              <li key={label} aria-current={i === step ? 'step' : undefined} className={i <= step ? 'reached' : ''}>
                {i < step && <Check size={13} />}
                {label}
              </li>
            ))}
          </ol>
        )}
        <div className="identity-fields">
          {step === 0 && (
            <>
              {!login && (
                <label>
                  Your name
                  <input
                    {...field('name')}
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                    data-autofocus
                    required
                    maxLength={100}
                    placeholder="First name"
                  />
                </label>
              )}
              <label>
                Email
                <input
                  {...field('email')}
                  type="email"
                  name="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  data-autofocus
                  required
                  value={email}
                  maxLength={200}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <div className="password-row">
                <label>
                  Password
                  <input
                    {...field('password')}
                    name="password"
                    type={visible ? 'text' : 'password'}
                    required
                    autoComplete={login ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={200}
                    placeholder={login ? 'Your password' : 'At least 8 characters'}
                  />
                </label>
                <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
                  {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </>
          )}
          {step === 1 && <Delivery p={p} />}
          {step === 2 && <Food p={p} />}
          {step === 3 && (
            <>
              {summary.map((lines, i) => (
                <div key={i} className="review-line">
                  <div>
                    <small>{steps[i]}</small>
                    {lines.map((line, k) => (
                      <div key={k}>{line}</div>
                    ))}
                  </div>
                  <button type="button" disabled={busy} aria-label={'Edit ' + steps[i]} onClick={() => go(i)}>
                    <Pencil size={16} />
                    Edit
                  </button>
                </div>
              ))}
              <small>Google Gemini processes chat messages and dish names when available. Keep sensitive details out of chat.</small>
            </>
          )}
          {error && (
            <p id="auth-error" tabIndex={-1} className="note blocked" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="identity-actions">
          {step > 0 && (
            <button type="button" aria-label="Back" disabled={busy} onClick={() => go(step - 1)}>
              <ArrowLeft size={19} />
            </button>
          )}
          <button className="checkout-button" type="submit" disabled={busy}>
            {busy ? (
              <Spinner label="Working" />
            ) : login ? (
              'Sign in'
            ) : step === 3 ? (
              'Create account'
            ) : (
              <>
                Continue <ArrowRight size={17} />
              </>
            )}
          </button>
        </footer>
        {step === 0 && (
          <button
            type="button"
            className="text-link switch-mode"
            disabled={busy}
            onClick={() => {
              go(0);
              setPassword('');
              setLogin(!login);
            }}
          >
            {login ? 'New here? Create an account' : 'Already registered? Sign in'}
          </button>
        )}
      </form>
    </Modal>
  );
}
