/** Asia/Kolkata is UTC+05:30 with no daylight saving. */
const IST_OFFSET_MINUTES = 330;

export function istMinuteOfDay(now: Date): number {
  const m = now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MINUTES;
  return ((m % 1440) + 1440) % 1440;
}

/**
 * Opening window check. The closing minute is exclusive. A window whose closing
 * time is at or before its opening time runs overnight (e.g. 18:00-02:00).
 */
export function isWithinHours(opensAt: number, closesAt: number, minuteOfDay: number): boolean {
  if (opensAt === closesAt) return true; // 24 hours
  if (opensAt < closesAt) return minuteOfDay >= opensAt && minuteOfDay < closesAt;
  return minuteOfDay >= opensAt || minuteOfDay < closesAt;
}

export interface RestaurantStatusInput {
  isOpen: boolean;
  delisted: boolean;
  opensAtMinute: number;
  closesAtMinute: number;
}

export interface RestaurantStatus {
  /** Within published open_hours right now (IST). */
  openNow: boolean;
  /** Can take orders: not flagged closed, not delisted and (when enforced) within hours. */
  acceptingOrders: boolean;
  reason: string | null;
}

export function restaurantStatus(r: RestaurantStatusInput, now: Date, policy: 'enforce' | 'ignore'): RestaurantStatus {
  const withinHours = isWithinHours(r.opensAtMinute, r.closesAtMinute, istMinuteOfDay(now));
  if (r.delisted) return { openNow: false, acceptingOrders: false, reason: 'Restaurant is no longer listed' };
  if (!r.isOpen) return { openNow: false, acceptingOrders: false, reason: 'Restaurant is closed and not taking orders' };
  if (!withinHours && policy === 'enforce')
    return { openNow: false, acceptingOrders: false, reason: 'Restaurant is outside its opening hours (IST)' };
  return { openNow: withinHours, acceptingOrders: true, reason: null };
}
