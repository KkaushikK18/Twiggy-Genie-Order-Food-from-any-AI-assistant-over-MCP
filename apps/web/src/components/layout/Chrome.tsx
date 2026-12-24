import { House, ReceiptText, Search, ShoppingBag } from 'lucide-react';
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
          <button onClick={need(() => navigate('/connect'))}>Connect an AI assistant</button>
        </nav>
        <span className="footer-note">
          {user?.address?.city ? `Made for ${user.address.city}, with appetite.` : 'Made for six Indian cities, with appetite.'}
        </span>
      </div>
    </footer>
  );
}

export function MobileNav({ route }: { route: string }) {
  const { cart, open, orders } = useApp();
  const live = orders.some((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED');
  return (
    <nav className="bottom-nav" aria-label="Quick navigation">
      <button
        aria-current={route === 'home' ? 'page' : undefined}
        onClick={() => {
          if (route !== 'home') navigate('/');
          else window.scrollTo(0, 0);
        }}
      >
        <House />
        Home
      </button>
      <button onClick={() => document.querySelector<HTMLInputElement>('.search-box input')?.focus()}>
        <Search />
        Search
      </button>
      <button className="nav-genie" aria-label="Ask Genie" onClick={() => open({ kind: 'genie' })}>
        <img src={MASCOT.small} alt="" />
        Genie
      </button>
      <button aria-label={'Open bag, ' + (cart?.item_count ?? 0) + ' items'} onClick={() => open({ kind: 'cart' })}>
        <ShoppingBag />
        Bag{cart?.item_count ? <b>{cart.item_count}</b> : null}
      </button>
      <button aria-current={route === 'order' || route === 'orders' ? 'page' : undefined} onClick={() => navigate('/orders')}>
        <ReceiptText />
        Orders
        {live && <i className="nav-live" aria-hidden="true" />}
        {live && <span className="sr-only">, an order is in progress</span>}
      </button>
    </nav>
  );
}
