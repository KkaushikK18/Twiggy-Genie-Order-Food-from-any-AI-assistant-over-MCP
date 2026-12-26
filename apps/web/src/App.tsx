import { useEffect } from 'react';
import { AppProvider, useApp } from './state/AppState.js';
import { DiscoveryProvider } from './state/discovery.js';
import { useRoute } from './services/router.js';
import { loadImageMaps } from './services/images.js';
import { Header } from './components/navigation/Header.js';
import { Footer, MobileNav } from './components/layout/Chrome.js';
import { HomePage } from './components/discovery/HomePage.js';
import { AdvancedFilters } from './components/discovery/Filters.js';
import { RestaurantPage } from './components/restaurant/RestaurantPage.js';
import { DishModal } from './components/dishes/DishModal.js';
import { CartDrawer } from './components/cart/CartDrawer.js';
import { GenieDrawer, GenieWorkspace } from './components/genie/GenieViews.js';
import { GroupPanel } from './components/groups/GroupPanel.js';
import { OrdersPage, OrderTracker } from './components/orders/Orders.js';
import { ConnectPage } from './components/connect/ConnectPage.js';
import { AuthDialog, ProfilePanel } from './components/account/Account.js';
import { ConfirmDialog, Toasts } from './components/shared/Feedback.js';
import { ErrorBoundary } from './components/shared/ErrorBoundary.js';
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
  const { user, offline } = useApp();
  useEffect(() => {
    void loadImageMaps();
  }, []);
  useEffect(() => {
    const titles: Record<string, string> = { home: 'Twiggy · Dinner, sorted.', genie: 'Genie · Twiggy', orders: 'My orders · Twiggy', order: 'Order tracking · Twiggy', restaurant: 'Menu · Twiggy', connect: 'Connect an AI assistant · Twiggy' };
    document.title = titles[route.name] ?? 'Twiggy';
  }, [route]);
  const needsUser = route.name !== 'home';
  const mobileNav = user && route.name !== 'genie';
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
        <ErrorBoundary resetKey={`${route.name}:${route.name === 'restaurant' || route.name === 'order' ? route.id : ''}`}>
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
          ) : route.name === 'connect' ? (
            user && <ConnectPage />
          ) : (
            <HomePage />
          )}
        </ErrorBoundary>
      </div>
      {route.name !== 'genie' && <Footer />}
      {mobileNav && <MobileNav route={route.name} />}
      <Overlays />
      <ConfirmDialog />
      <Toasts />
    </main>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <DiscoveryProvider>
          <Shell />
        </DiscoveryProvider>
      </AppProvider>
    </ErrorBoundary>
  );
}
