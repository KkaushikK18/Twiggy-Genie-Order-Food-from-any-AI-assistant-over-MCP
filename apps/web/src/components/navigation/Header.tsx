import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CircleUserRound, History, KeyRound, LogOut, MapPin, ShoppingBag, SlidersHorizontal, UserRound, UsersRound } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { api } from '../../services/api.js';
import { CITIES, rupees } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { SearchBox } from './SearchBox.js';
import { genieControl } from '../genie/Composer.js';

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function LocationMenu() {
  const { user, cart, confirm, updateUser, toast, open: openOverlay } = useApp();
  const pop = usePopover();
  const [busy, setBusy] = useState(false);
  const city = user?.address?.city;
  const line = user?.address && !user.address.line1.includes('(city centre)') ? user.address.line1.split(',')[0] : null;

  async function choose(next: string) {
    pop.setOpen(false);
    if (!user || next === city) return;
    if (cart?.items.length) {
      const ok = await confirm({
        title: `Deliver to ${next}?`,
        body: `Your bag has items from ${cart.restaurant?.name ?? 'a restaurant'} in ${city}. Changing city resets your delivery address to the ${next} city centre and any order review must be done again. Delivery times will reflect the new distance.`,
        confirm: `Switch to ${next}`,
        cancel: 'Keep ' + city,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await api<{ user: typeof user }>('me/profile', { body: { city: next }, method: 'PATCH' });
      updateUser(r.user!);
      toast(`Delivering to ${next}`, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="popover-anchor" ref={pop.ref}>
      <button
        className="location-button"
        aria-haspopup="menu"
        aria-expanded={pop.open}
        disabled={busy || (!!user && !cart)}
        onClick={() => (user ? pop.setOpen(!pop.open) : openOverlay({ kind: 'auth', mode: 'signup' }))}
        aria-label={city ? `Delivering to ${line ? line + ', ' : ''}${city}. Change city` : 'Choose delivery city'}
      >
        <MapPin size={17} strokeWidth={2.2} />
        <span>
          <small>Delivering to</small>
          <strong>{city ? (line ? `${line}, ${city}` : city) : 'Choose your city'}</strong>
        </span>
        <ChevronDown size={14} />
      </button>
      {pop.open && (
        <div className="popover-menu" role="menu" aria-label="Delivery city">
          <p className="popover-title">Delivery city</p>
          {CITIES.map((c) => (
            <button key={c} role="menuitemradio" aria-checked={c === city} onClick={() => void choose(c)}>
              {c} {c === city && <Check size={14} />}
            </button>
          ))}
          <button
            className="popover-link"
            role="menuitem"
            onClick={() => {
              pop.setOpen(false);
              openOverlay({ kind: 'profile', section: 'preferences' });
            }}
          >
            Edit address in profile
          </button>
        </div>
      )}
    </div>
  );
}

function ProfileMenu() {
  const { user, open, signOut, snapshot } = useApp();
  const pop = usePopover();
  if (!user) return null;
  const item = (label: string, icon: React.ReactNode, run: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        pop.setOpen(false);
        run();
      }}
    >
      {icon} {label}
    </button>
  );
  return (
    <div className="popover-anchor" ref={pop.ref}>
      <button className="profile-button" aria-label="Your account" aria-haspopup="menu" aria-expanded={pop.open} onClick={() => pop.setOpen(!pop.open)}>
        <CircleUserRound size={22} />
      </button>
      {pop.open && (
        <div className="popover-menu right" role="menu" aria-label="Account">
          <p className="popover-title">
            {user.name}
            {snapshot && <small>{snapshot.memory ? 'Remembering your usual' : 'Memory off'}</small>}
          </p>
          {item('My profile', <UserRound size={15} />, () => open({ kind: 'profile' }))}
          {item('Food preferences', <SlidersHorizontal size={15} />, () => open({ kind: 'profile', section: 'preferences' }))}
          {item('My orders', <History size={15} />, () => navigate('/orders'))}
          {item('Group orders', <UsersRound size={15} />, () => open({ kind: 'group' }))}
          {item('MCP connection', <KeyRound size={15} />, () => open({ kind: 'profile', section: 'mcp' }))}
          {item('Sign out', <LogOut size={15} />, () => void signOut())}
        </div>
      )}
    </div>
  );
}

export function Header({ compact = false }: { compact?: boolean }) {
  const { user, cart, open, group } = useApp();
  const count = cart?.item_count ?? 0;
  return (
    <header className={`topbar ${user ? 'authenticated' : 'guest-header'} ${compact ? 'compact' : ''}`}>
      <div className="topbar-inner page-width">
        <a
          href="/"
          className="wordmark"
          aria-label="Twiggy home"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          twiggy<span>.</span>
        </a>
        <LocationMenu />
        <SearchBox />
        <nav className="nav-actions" aria-label="Main actions">
          {user ? (
            <>
              <button className="ask-genie" onClick={() => (compact ? genieControl<HTMLTextAreaElement>('workspace', 'input')?.focus() : open({ kind: 'genie' }))} aria-label="Ask Genie">
                <span className="genie-mark">
                  <img src={MASCOT.small} alt="" width={30} height={30} />
                </span>
                <span>Ask Genie</span>
              </button>
              <button className="group-nav" onClick={() => open({ kind: 'group' })} aria-label="Group order">
                <UsersRound size={17} />
                <span>{group ? (group.status ? 'Group status' : `Group · ${group.people.length}`) : 'Group order'}</span>
              </button>
              <button className="cart-button" onClick={() => open({ kind: 'cart' })} aria-label={`Open bag, ${count} items${count ? ', ' + rupees(cart!.total) : ''}`}>
                <ShoppingBag size={17} />
                <span>{count ? `${count} · ${rupees(cart!.total)}` : 'Bag'}</span>
              </button>
              <ProfileMenu />
            </>
          ) : (
            <>
              <button className="text-nav" onClick={() => open({ kind: 'auth', mode: 'login' })}>
                Sign in
              </button>
              <button className="cart-button" onClick={() => open({ kind: 'auth', mode: 'signup' })}>
                Create account
              </button>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
