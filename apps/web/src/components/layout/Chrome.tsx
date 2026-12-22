import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';

export function Footer() {
  const { user, open } = useApp();
  const need = (run: () => void) => () => (user ? run() : open({ kind: 'auth', mode: 'signup' }));
  return (
    <footer className="footer">
      <div className="page-width footer-inner">
        <div>
          <a
            href="/"
            className="wordmark"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          >
            twiggy<span>.</span>
          </a>
          <p>A little more joy in every order. Orders are simulated for this demo.</p>
        </div>
        <nav aria-label="Footer">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
          >
            Explore food
          </a>
          <button onClick={need(() => open({ kind: 'group' }))}>Group orders</button>
          <button onClick={need(() => navigate('/genie'))}>Chat with Genie</button>
          <button onClick={need(() => navigate('/orders'))}>My orders</button>
          <button onClick={need(() => open({ kind: 'profile', section: 'preferences' }))}>Preferences</button>
        </nav>
        <span className="footer-note">{user?.address?.city ? `Made for ${user.address.city}, with appetite.` : 'Made for six Indian cities, with appetite.'}</span>
      </div>
    </footer>
  );
}

/** One unobtrusive, dismissible greeting per browser session. */
export function FloatingGenie() {
  const { open, user } = useApp();
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!user || sessionStorage.getItem('twiggy-genie-hint')) return;
    const t = window.setTimeout(() => setHint(true), 2500);
    return () => window.clearTimeout(t);
  }, [user]);
  const dismiss = () => {
    sessionStorage.setItem('twiggy-genie-hint', '1');
    setHint(false);
  };
  return (
    <div className="floating-genie-wrap">
      {hint && (
        <div className="genie-hint" role="status">
          <span>Need help choosing? Ask me in English, Hindi or Hinglish.</span>
          <button aria-label="Dismiss Genie tip" onClick={dismiss}>
            <X size={13} />
          </button>
        </div>
      )}
      <button
        className="floating-genie"
        onClick={() => {
          dismiss();
          open(user ? { kind: 'genie' } : { kind: 'auth', mode: 'signup' });
        }}
        aria-label="Ask Genie for food help"
      >
        <img src={MASCOT.medium} alt="" width={68} height={68} />
        <span className="genie-tooltip">Need help choosing?</span>
      </button>
    </div>
  );
}
