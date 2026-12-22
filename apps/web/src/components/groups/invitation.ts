import type { groupView } from '@twiggy/commerce';

export type Group = Awaited<ReturnType<typeof groupView>>;

/**
 * Invitation secret from `/#join=<token>`. It is read once and removed from
 * the address bar immediately so it does not linger in history or referrers.
 */
export const invitation = new URLSearchParams(location.hash.slice(1)).get('join');
if (invitation) window.history.replaceState(null, '', location.pathname + location.search);
