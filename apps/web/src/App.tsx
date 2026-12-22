import {rupees} from './services/format.js';
import { useEffect } from 'react';
import { AppProvider, useApp } from './state/AppState.js';
import { DiscoveryProvider } from './state/discovery.js';
import { useRoute } from './services/router.js';
import { loadImageMaps } from './services/images.js';
import { Header } from './components/navigation/Header.js';
import { Footer, FloatingGenie } from './components/layout/Chrome.js';
import { HomePage } from './components/discovery/HomePage.js';
import { AdvancedFilters } from './components/discovery/Filters.js';
import { RestaurantPage } from './components/restaurant/RestaurantPage.js';
import { DishModal } from './components/dishes/DishModal.js';
import { CartDrawer } from './components/cart/CartDrawer.js';
import { GenieDrawer, GenieWorkspace } from './components/genie/GenieViews.js';
import { GroupPanel } from './components/groups/GroupPanel.js';
import { OrdersPage, OrderTracker } from './components/orders/Orders.js';
import { AuthDialog, ProfilePanel } from './components/account/Account.js';
import { ConfirmDialog, Toasts } from './components/shared/Feedback.js';
import { MASCOT } from './services/images.js';

function Overlays() {
  const { overlay, user } = useApp();
  if (!overlay) return null;
  switch (overlay.kind) {
    case 'auth':
      return <AuthDialog mode={overlay.mode} />;
    case 'cart':
      return user ? <CartDrawer /> : null;
    case 'genie':
      return user ? <GenieDrawer voice={overlay.voice} /> : null;
    case 'group':
      return user ? <GroupPanel /> : null;
    case 'profile':
      return user ? <ProfilePanel section={overlay.section} /> : null;
    case 'dish':
      return <DishModal dish={overlay.dish} restaurantName={overlay.restaurantName} />;
    case 'filters':
      return <AdvancedFilters />;
  }
}

function SignInGate() {
  const { open } = useApp();
  return (
    <div className="page-width content gate">
      <img src={MASCOT.large} alt="" width={140} height={140} />
      <h1>Sign in to continue</h1>
      <p className="muted">This page shows your own orders, menus and conversations.</p>
      <div className="modal-actions">
        <button className="primary-button" onClick={() => open({ kind: 'auth', mode: 'login' })}>
          Sign in
        </button>
        <button className="secondary-button" onClick={() => open({ kind: 'auth', mode: 'signup' })}>
          Create account
        </button>
      </div>
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const { user, overlay, offline,cart,open } = useApp();
  useEffect(() => {
    void loadImageMaps();
  }, []);
  useEffect(() => {
    const titles: Record<string, string> = { home: 'Twiggy · Dinner, sorted.', genie: 'Genie · Twiggy', orders: 'My orders · Twiggy', order: 'Order tracking · Twiggy', restaurant: 'Menu · Twiggy' };
    document.title = titles[route.name] ?? 'Twiggy';
  }, [route]);
  const needsUser = route.name !== 'home';
  const genieOpen = overlay?.kind === 'genie' || route.name === 'genie';
  return (
    <main className="twiggy-app">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Header compact={route.name === 'genie'} />
      {offline && user && (
        <div className="offline-bar" role="status">
          Reconnecting to live updates · checking every 15 seconds
        </div>
      )}
      <div id="main-content">
        {needsUser && user === null ? (
          <SignInGate />
        ) : route.name === 'restaurant' ? (
          <RestaurantPage key={JSON.stringify([route.id,user])} id={route.id} />
        ) : route.name === 'genie' ? (
          <GenieWorkspace />
        ) : route.name === 'orders' ? (
          user && <OrdersPage />
        ) : route.name === 'order' ? (
          user && <OrderTracker key={route.id} id={route.id} />
        ) : (
          <HomePage />
        )}
      </div>
      {route.name !== 'genie' && <Footer />}
      {!overlay && !!cart?.item_count && route.name==='home' && <button className="mobile-bag" onClick={()=>open({kind:'cart'})}>View bag · {cart.item_count} · {rupees(cart.total)}</button>}
      {!genieOpen && !overlay && <FloatingGenie />}
      <Overlays />
      <ConfirmDialog />
      <Toasts />
    </main>
  );
}

export function App() {
  return (
    <AppProvider>
      <DiscoveryProvider>
        <Shell />
      </DiscoveryProvider>
    </AppProvider>
  );
}
