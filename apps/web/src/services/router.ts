import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'restaurant'; id: string }
  | { name: 'genie' }
  | { name: 'orders' }
  | { name: 'order'; id: string }
  | { name: 'connect' };

export function parseRoute(path: string): Route {
  const r = /^\/restaurants\/([A-Za-z0-9]{1,20})\/?$/.exec(path);
  if (r) return { name: 'restaurant', id: r[1].toUpperCase() };
  const o = /^\/orders\/([A-Za-z0-9_]{1,64})\/?$/.exec(path);
  if (o) return { name: 'order', id: o[1] };
  if (/^\/orders\/?$/.test(path)) return { name: 'orders' };
  if (/^\/genie\/?$/.test(path)) return { name: 'genie' };
  if (/^\/connect\/?$/.test(path)) return { name: 'connect' };
  return { name: 'home' };
}

const listeners = new Set<() => void>();

export function navigate(path: string) {
  if (path === location.pathname) return;
  history.pushState(null, '', path);
  window.scrollTo({ top: 0 });
  listeners.forEach((l) => l());
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.pathname));
  useEffect(() => {
    const update = () => setRoute(parseRoute(location.pathname));
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  return route;
}
