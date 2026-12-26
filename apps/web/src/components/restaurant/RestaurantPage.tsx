import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Clock3, MapPin, Search, ShieldAlert, ShieldCheck, ShoppingBag, SlidersHorizontal, Sparkles, Star, UsersRound } from 'lucide-react';
import type { GetMenuOutput, SearchRestaurantsOutput } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { activeCount, toSearchParams, useDiscovery } from '../../state/discovery.js';
import { api, query } from '../../services/api.js';
import { allergenLabel, baseDishName, DIETS, etaRange, rupees } from '../../services/format.js';
import { coverConflicts, useImageMaps } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { AddControl } from '../dishes/AddControl.js';
import { DietMark, DishPhoto, EmptyState, ErrorState, RestaurantPhoto, SpiceLevel } from '../shared/bits.js';

export function RestaurantPage({ id }: { id: string }) {
  const { user, open, cart, setDraft } = useApp();
  useImageMaps();
  const { filters } = useDiscovery();
  const hasFilters = !!(activeCount(filters) || filters.query || filters.cuisine);
  const [matchOnly, setMatchOnly] = useState(hasFilters);
  const [matches, setMatches] = useState<Set<string> | null>(null);
  const [sort, setSort] = useState('menu');
  const matchQuery = hasFilters ? query({ ...toSearchParams(filters), include_closed: true, limit: 20, dishes_per_restaurant: 25 }) : '';
  const [menu, setMenu] = useState<GetMenuOutput | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [eligibleOnly, setEligibleOnly] = useState(false);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    setError('');
    setMenu(null);
    const opts = { signal: controller.signal };
    // Use server matches for the current city rather than approximating policy in the browser.
    Promise.all([
      api<GetMenuOutput>(`restaurants/${encodeURIComponent(id)}/menu`, opts),
      matchQuery ? api<SearchRestaurantsOutput>('restaurants' + matchQuery, opts) : null,
    ])
      .then(([data, search]) => {
        if (controller.signal.aborted) return;
        const match = search?.results.find((r) => r.restaurant_id === id);
        setMatches(search ? new Set(match?.matching_dishes.map((d) => d.dish_id)) : null);
        setMenu(data);
      })
      .catch((e) => (e as Error).name !== 'AbortError' && setError((e as Error).message));
    return () => controller.abort();
  }, [id, user, attempt, matchQuery]);

  const dishes = useMemo(() => {
    const t = text.trim().toLowerCase();
    const result = (menu?.dishes ?? []).filter(
      (d) =>
        (!matchOnly || !matches || matches.has(d.dish_id)) &&
        (!t || d.name.toLowerCase().includes(t)) &&
        (!vegOnly || d.veg_type === 'veg') &&
        (!eligibleOnly || d.eligible),
    );
    if (sort === 'price') result.sort((a, b) => a.price - b.price);
    if (sort === 'eta') result.sort((a, b) => (a.eta_minutes ?? Infinity) - (b.eta_minutes ?? Infinity));
    if (sort === 'rating') result.sort((a, b) => b.rating - a.rating);
    if (sort === 'mild') result.sort((a, b) => a.spice_level - b.spice_level);
    return result;
  }, [menu, text, vegOnly, eligibleOnly, matches, matchOnly, sort]);
  const uniqueBaseCount = useMemo(
    () => new Set((menu?.dishes ?? []).map((d) => baseDishName(d.name))).size,
    [menu],
  );
  const resetMenu = () => {
    setText('');
    setVegOnly(false);
    setEligibleOnly(false);
    setMatchOnly(false);
    setSort('menu');
  };

  if (!user) return null;
  if (error)
    return (
      <div className="page-width content">
        <ErrorState message={error} onRetry={() => setAttempt((a) => a + 1)} />
      </div>
    );
  const r = menu?.restaurant;
  const etas = dishes.filter((d) => d.eligible && d.eta_minutes !== null).map((d) => d.eta_minutes!);
  const conflict = r ? coverConflicts(r.restaurant_id, user.profile.diet) : false;
  const firstEligible = dishes.find((d) => d.eligible)?.dish_id ?? null;
  const blockedByProfile = menu ? Math.max(0, menu.total_dishes - menu.eligible_dishes) : 0;
  const profileSummary = [
    DIETS[user.profile.diet] ?? user.profile.diet,
    ...user.profile.allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase()),
  ].join(' · ');
  const filterSummary = [
    filters.query,
    filters.cuisine,
    filters.veg && 'Vegetarian',
    filters.jain && 'Jain-friendly',
    filters.under300 && 'Under ₹300',
    filters.within30 && 'Within 30 min',
    filters.rating4 && '4.0+ restaurant rating',
    filters.spicy && 'Spicy',
    filters.maxPrice && 'Up to ' + rupees(filters.maxPrice),
    filters.maxEta && 'Within ' + filters.maxEta + ' min',
    filters.maxSpice !== undefined && 'Spice ≤ ' + filters.maxSpice + '/5',
    ...(filters.exclude ?? []).map((a) => 'No ' + allergenLabel(a).toLowerCase()),
  ]
    .filter(Boolean)
    .join(' · ');
  const cartHere = cart?.restaurant?.restaurant_id === id ? cart : null;

  return (
    <div className="restaurant-page">
      <div className="page-width">
        <button className="back-link" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> Back to restaurants
        </button>
      </div>
      <div className="page-width restaurant-hero">
        <div className="restaurant-banner">
          {r ? (
            <RestaurantPhoto id={r.restaurant_id} name={r.name} size="banner" eager dishFallback={conflict ? firstEligible : null} />
          ) : (
            <div className="skeleton fill" />
          )}
        </div>
        <div className="restaurant-summary">
          {r ? (
            <>
              <span className="eyebrow">{r.cuisine.toUpperCase()}</span>
              <h1>{r.name}</h1>
              <div className="restaurant-data big">
                <span className="rating">
                  <Star size={14} fill="currentColor" /> {r.rating}
                </span>
                {r.distance_km !== null && (
                  <>
                    <i>·</i>
                    <span>
                      <MapPin size={13} /> {r.distance_km.toFixed(1)} km
                    </span>
                  </>
                )}
                {etas.length > 0 && (
                  <>
                    <i>·</i>
                    <span>
                      <Clock3 size={13} /> {etaRange(Math.min(...etas), Math.max(...etas))}
                    </span>
                  </>
                )}
                <i>·</i>
                <span>{r.open_hours}</span>
              </div>
              <p className={`status-line ${r.accepting_orders ? 'open' : 'closed'}`}>
                {r.accepting_orders ? 'Taking orders now' : 'Closed. Not taking orders right now'}
              </p>
              {r.about && <p className="restaurant-about">{r.about}</p>}
              {menu?.notes.map((n) => (
                <p key={n} className="note warn">
                  <ShieldAlert size={14} /> {n}
                </p>
              ))}
              <p className="muted small">
                {menu?.eligible_dishes} of {menu?.total_dishes} dishes fit your saved diet and allergies. Delivery is simulated.
              </p>
              <div className="hero-actions">
                <button
                  className="genie-chip"
                  onClick={() => {
                    setDraft('Which of these is best for me?');
                    open({ kind: 'genie' });
                  }}
                >
                  <Sparkles size={14} /> Ask Genie about this menu
                </button>
                <button className="secondary-button" onClick={() => open({ kind: 'group' })}>
                  <UsersRound size={14} /> Group order
                </button>
              </div>
            </>
          ) : (
            <div className="skeleton-block">
              <div className="skeleton line" />
              <div className="skeleton line short" />
            </div>
          )}
        </div>
      </div>

      <div className="page-width menu-layout">
        <section aria-labelledby="menu-heading">
          <div className="menu-tools">
            <h2 id="menu-heading">Menu</h2>
            <select aria-label="Sort menu" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="menu">Menu order</option>
              <option value="price">Lowest price</option>
              <option value="eta">Fastest delivery</option>
              <option value="rating">Highest rated</option>
              <option value="mild">Mildest first</option>
            </select>
            <label className="search-box menu-search">
              <Search size={16} />
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search this menu" aria-label="Search this menu" />
            </label>
            <button className={`filter-chip ${vegOnly ? 'selected' : ''}`} aria-pressed={vegOnly} onClick={() => setVegOnly(!vegOnly)}>
              <span className="veg-dot" /> Veg only
            </button>
            <button
              className={`filter-chip ${eligibleOnly ? 'selected' : ''}`}
              aria-pressed={eligibleOnly}
              onClick={() => setEligibleOnly(!eligibleOnly)}
            >
              Only dishes I can order
            </button>
          </div>
          {menu && r?.accepting_orders && blockedByProfile > 0 && (
            <div className="menu-banner safety-banner" role="note">
              <span className="menu-banner-icon" aria-hidden="true">
                {menu.eligible_dishes === 0 ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
              </span>
              <div className="menu-banner-copy">
                <strong>
                  {menu.eligible_dishes === 0
                    ? `No items match your saved profile here`
                    : `${menu.eligible_dishes} orderable · ${blockedByProfile} filtered by your saved profile`}
                </strong>
                <span>{profileSummary}</span>
              </div>
              <button
                type="button"
                className="menu-banner-action"
                onClick={() => open({ kind: 'profile', section: 'preferences' })}
              >
                Edit Food preferences
              </button>
            </div>
          )}
          {menu && matches && matchOnly && (
            <div className="menu-banner filter-banner" role="status">
              <span className="menu-banner-icon" aria-hidden="true">
                <SlidersHorizontal size={15} />
              </span>
              <div className="menu-banner-copy">
                <strong>
                  Showing {dishes.length} of {menu.total_dishes} items matching your home filters
                </strong>
                <span className="menu-filter-summary">{filterSummary}</span>
              </div>
              <button type="button" className="menu-banner-action" onClick={() => setMatchOnly(false)}>
                Show all {menu.total_dishes} items
              </button>
            </div>
          )}
          {menu && (
            <div className="menu-result-count">
              <span role="status">
                {dishes.length} of {menu.dishes.length} items
                {uniqueBaseCount > 0 && uniqueBaseCount < menu.total_dishes ? ` · ${uniqueBaseCount} dish types` : ''}
              </span>
              {matches && (
                <button
                  aria-pressed={matchOnly}
                  className={matchOnly ? 'filter-chip selected' : 'filter-chip'}
                  onClick={() => setMatchOnly(!matchOnly)}
                >
                  Search matches · {matches.size}
                </button>
              )}
              {(text || vegOnly || eligibleOnly || matchOnly) && (
                <button className="text-link" onClick={resetMenu}>
                  Show full menu
                </button>
              )}
            </div>
          )}
          {!menu ? (
            <div className="menu-grid">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="menu-item skeleton-card" />
              ))}
            </div>
          ) : dishes.length === 0 ? (
            <EmptyState
              title="No dishes match"
              body="Try clearing the menu search or filters. Your saved restrictions still apply."
              action="Reset menu"
              onAction={resetMenu}
            />
          ) : (
            <div className="menu-grid">
              {dishes.map((d) => (
                <article
                  data-menu-dish={d.dish_id}
                  data-venue={d.restaurant_id}
                  key={d.dish_id}
                  className={`menu-item ${d.eligible ? '' : 'ineligible'}`}
                >
                  <div className="menu-copy">
                    <div className="menu-name">
                      <DietMark vegType={d.veg_type} />
                      <button className="text-link" onClick={() => open({ kind: 'dish', dish: d, restaurantName: r?.name })}>
                        <h3>{d.name}</h3>
                      </button>
                    </div>
                    <strong className="rupee">{rupees(d.price)}</strong>
                    <div className="dish-meta">
                      <SpiceLevel level={d.spice_level} />
                      <span>
                        <Clock3 size={12} /> {d.eta_minutes === null ? 'Prep ' + d.prep_minutes + ' min' : d.eta_minutes + ' min'}
                      </span>
                      <span>
                        <Star size={12} fill="currentColor" /> {d.rating}
                      </span>
                      {d.jain_friendly && <span className="pill">Jain</span>}
                    </div>
                    <p className="allergen-line">
                      {d.allergens.length ? 'Contains ' + d.allergens.map(allergenLabel).join(', ').toLowerCase() : 'No listed allergens'}
                    </p>
                    {!d.eligible && <p className="blocked-line">{d.blocked_reasons.join(' · ')}</p>}
                  </div>
                  <div className="menu-photo">
                    <button
                      className="photo-button"
                      onClick={() => open({ kind: 'dish', dish: d, restaurantName: r?.name })}
                      aria-label={`View ${d.name}`}
                    >
                      <DishPhoto dishId={d.dish_id} name={d.name} decorative />
                    </button>
                    <AddControl dish={d} compact />
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <aside className="menu-cart" aria-label="Your bag summary">
          <h3>
            <ShoppingBag size={16} /> Your bag
          </h3>
          {cartHere?.items.length ? (
            <>
              {cartHere.items.map((l) => (
                <div key={l.line_id} className="row">
                  <span>
                    {l.quantity} × {l.name}
                  </span>
                  <b>{rupees(l.line_total)}</b>
                </div>
              ))}
              <div className="row total">
                <span>Total</span>
                <b>{rupees(cartHere.total)}</b>
              </div>
              <button className="checkout-button" onClick={() => open({ kind: 'cart' })}>
                View bag
              </button>
            </>
          ) : cart?.items.length ? (
            <>
              <p className="muted small">Your bag has items from {cart.restaurant?.name}. Adding from here will ask before replacing them.</p>
              <button className="secondary-button" onClick={() => open({ kind: 'cart' })}>
                View bag
              </button>
            </>
          ) : (
            <p className="muted small">Add a dish to start your bag.</p>
          )}
        </aside>
      </div>
      {cartHere?.item_count ? (
        <button className="menu-bag-bar" onClick={() => open({ kind: 'cart' })}>
          <ShoppingBag size={18} />
          {cartHere.item_count} in bag · {rupees(cartHere.total)} <strong>View bag →</strong>
        </button>
      ) : null}
    </div>
  );
}
