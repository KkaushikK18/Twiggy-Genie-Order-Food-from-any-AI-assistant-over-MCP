import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Plug, Search, Star, UsersRound } from 'lucide-react';
import type { DiscoverResponse, DiscoverRestaurant } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { activeCount, EMPTY_FILTERS, useDiscovery, type Sort } from '../../state/discovery.js';
import { useDiscover } from '../../hooks/useDiscover.js';
import { etaRange, rupees } from '../../services/format.js';
import { coverConflicts, MASCOT, useImageMaps } from '../../services/images.js';
import { navigate } from '../../services/router.js';
import { DishCard } from '../dishes/DishCard.js';
import { DishPhoto, EmptyState, ErrorState, RestaurantPhoto } from '../shared/bits.js';
import { CategoryStrip, FilterBar, SortSelect } from './Filters.js';
import { Greeting } from './Greeting.js';
import { MomentBar, OrderAgainRail } from './Personal.js';

function PicksSection({ data, loading }: { data: DiscoverResponse | null; loading: boolean }) {
  const { askGenie, user } = useApp();
  const [page, setPage] = useState(0);
  const picks = data?.picks ?? [];
  const pages = Math.max(1, Math.ceil(picks.length / 4));
  useEffect(() => setPage(0), [data]);
  const visible = picks.slice(page * 4, page * 4 + 4);
  if (!loading && data && picks.length === 0) return null;
  return (
    <section className="section-block genie-picks" aria-labelledby="picks-heading">
      <div className="section-heading">
        <div className="heading-title">
          <span className="section-genie">
            <img src={MASCOT.small} alt="" width={36} height={36} />
          </span>
          <div>
            <h2 id="picks-heading">Handpicked by Genie</h2>
            <p>Based on your preferences, timing and past orders.</p>
          </div>
        </div>
        <div className="heading-tools">
          <button className="text-action" onClick={() => askGenie(picks.length?'Which of these is best for me?':'Show me options')} disabled={!user}>
            Compare picks <ArrowRight size={15} />
          </button>
          <button className="round-control" aria-label="Previous picks" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            <ArrowLeft size={16} />
          </button>
          <button className="round-control" aria-label="Next picks" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
      <div className="dish-grid" aria-busy={loading}>
        {loading && !data
          ? Array.from({ length: 4 }, (_, i) => <div key={i} className="dish-card skeleton-card" aria-hidden="true" />)
          : visible.map((p, i) => <DishCard key={p.dish.dish_id} dish={p.dish} restaurant={p.restaurant.name} reason={p.reasons[0]} eager={page === 0 && i < 4} />)}
      </div>
    </section>
  );
}

type Destination = 'group' | 'genie' | 'mcp';

function Banners({ show }: { show: (target: Destination) => void }) {
  return (
    <section className="feature-grid" aria-label="Order together or with Genie">
      <article className="feature-banner group-banner">
        <div className="feature-copy">
          <span className="feature-kicker">MAKE IT A SHARED MEAL</span>
          <h2>
            Good food.
            <br />
            Better together.
          </h2>
          <p>Invite your people and build one bag.</p>
          <button onClick={() => show('group')}>
            Start a group order <ArrowRight size={15} />
          </button>
          <div className="avatar-stack" aria-hidden="true">
            <span>K</span>
            <span>M</span>
            <span>A</span>
            <i>+</i>
          </div>
        </div>
        <div className="shared-food">
          <img src="/images/dishes/veg-thali-coastal.webp" alt="A thali made for sharing" loading="lazy" width={165} height={145} />
          <span className="shared-stamp">
            pass the
            <br />
            good stuff
          </span>
        </div>
      </article>
      <article className="feature-banner voice-banner">
        <div className="feature-copy">
          <span className="feature-kicker">YOUR CRAVING, YOUR WORDS</span>
          <h2>
            Just say what
            <br />
            you’re craving.
          </h2>
          <p>Order in English, Hindi or Hinglish.</p>
          <button onClick={() => show('genie')}>
            Talk to Genie <ArrowRight size={15} />
          </button>
        </div>
        <div className="voice-art" aria-hidden="true">
          <img className="voice-genie" src={MASCOT.large} alt="" loading="lazy" width={214} height={214} />
          <span className="voice-note">“Ek spicy paneer roll?”</span>
        </div>
      </article>
    </section>
  );
}

function sortRestaurants(list: DiscoverRestaurant[], sort: Sort): DiscoverRestaurant[] {
  const out = [...list];
  const open = (r: DiscoverRestaurant) => (r.accepting_orders ? 0 : 1);
  if (sort === 'rating') out.sort((a, b) => open(a) - open(b) || b.rating - a.rating || a.restaurant_id.localeCompare(b.restaurant_id));
  if (sort === 'eta') out.sort((a, b) => open(a) - open(b) || (a.eta_min ?? 1e9) - (b.eta_min ?? 1e9) || b.rating - a.rating);
  if (sort === 'price') out.sort((a, b) => open(a) - open(b) || (a.from_price ?? 1e9) - (b.from_price ?? 1e9) || b.rating - a.rating);
  return out;
}

function RestaurantCard({ r, groupRestaurant }: { r: DiscoverRestaurant; groupRestaurant?: string }) {
  const { user } = useApp();
  const conflict = coverConflicts(r.restaurant_id, user?.profile.diet);
  const eta = etaRange(r.eta_min, r.eta_max);
  return (
    <article className={`restaurant-card ${r.accepting_orders ? '' : 'is-closed'}`}>
      <a
        className="restaurant-image"
        href={'/restaurants/' + r.restaurant_id}
        aria-label={`Open ${r.name} menu`}
        onClick={(e) => {
          e.preventDefault();
          navigate('/restaurants/' + r.restaurant_id);
        }}
      >
        <RestaurantPhoto id={r.restaurant_id} name={r.name} dishFallback={conflict ? r.top_dish_id : null} />
        {r.accepting_orders ? eta && <span className="eta-pill">{eta}</span> : <span className="eta-pill closed">Closed · not taking orders</span>}
        {groupRestaurant === r.name && (
          <span className="group-pill">
            <UsersRound size={12} /> In your group bag
          </span>
        )}
        <span className="image-arrow">
          <ArrowRight size={16} />
        </span>
      </a>
      <div className="restaurant-title">
        <h3>
          <button className="text-link" onClick={() => navigate('/restaurants/' + r.restaurant_id)}>{r.name}</button>
        </h3>
        <span className="rating" aria-label={`Rated ${r.rating}`}>
          <Star size={13} fill="currentColor" /> {r.rating}
        </span>
      </div>
      <p className="restaurant-cuisine">{r.cuisine}</p>
      <div className="restaurant-data">
        {r.from_price !== null && <span title="Lowest price among dishes that match your filters">From {rupees(r.from_price)}</span>}
        {r.distance_km !== null && (
          <>
            <i>·</i>
            <span>{r.distance_km < 10 ? r.distance_km.toFixed(1) : Math.round(r.distance_km)} km</span>
          </>
        )}
      </div>
      <p className="restaurant-detail">
        <ArrowRight size={14} />
        {r.matching_dish_count} {r.matching_dish_count === 1 ? 'dish matches' : 'dishes match'} your filters
      </p>
    </article>
  );
}

function RestaurantsSection({ data, loading, error, retry }: { data: DiscoverResponse | null; loading: boolean; error: string; retry: () => void }) {
  const { filters, setFilters } = useDiscovery();
  const { group } = useApp();
  const [shown, setShown] = useState(6);
  useEffect(() => setShown(6), [data]);
  const list = useMemo(() => sortRestaurants(data?.restaurants ?? [], filters.sort), [data, filters.sort]);
  const filtered = activeCount(filters) > 0 || !!filters.cuisine || !!filters.query;
  const open = list.filter((r) => r.accepting_orders).length;
  return (
    <section className="section-block restaurants" aria-labelledby="restaurants-heading">
      <div className="section-heading restaurant-heading">
        <div>
          <h2 id="restaurants-heading">{filters.query ? `Results for “${filters.query}”` : filters.cuisine ? `${filters.cuisine} near you` : 'Restaurants near you'}</h2>
          <p>
            {data
              ? `${open} open ${open === 1 ? 'place' : 'places'}${filtered ? ' match every filter' : ` in ${data.city ?? 'your city'}`}${list.length > open ? ` · ${list.length - open} closed` : ''}`
              : 'Good things, just around the corner'}
          </p>
        </div>
        <SortSelect className="sort-button" />
      </div>
      {error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : loading && !data ? (
        <div className="restaurant-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="restaurant-card" aria-hidden="true">
              <div className="restaurant-image skeleton" />
              <div className="skeleton line" />
              <div className="skeleton line short" />
            </div>
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          title="No dish matches every filter"
          body={data?.notes.find((n) => n.startsWith('Relaxing')) ?? data?.notes[0] ?? 'Try another dish or clear a filter.'}
          action="Clear search & filters"
          onAction={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}
          icon={<Search size={21} />}
        />
      ) : (
        <>
          <div className={`restaurant-grid ${loading ? 'is-refreshing' : ''}`} aria-busy={loading}>
            {list.slice(0, shown).map((r) => (
              <RestaurantCard key={r.restaurant_id} r={r} groupRestaurant={group?.restaurant ?? undefined} />
            ))}
          </div>
          {shown < list.length && (
            <button className="show-more" onClick={() => setShown((s) => s + 6)}>
              Show more restaurants ({list.length - shown}) <ArrowRight size={15} />
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Collections({ data }: { data: DiscoverResponse | null }) {
  const { setFilters } = useDiscovery();
  const { addDish, open } = useApp();
  const jump = () => window.setTimeout(() => document.getElementById('restaurants-heading')?.scrollIntoView({ behavior: 'smooth' }), 30);
  const usual = data?.usual;
  return (
    <section className="collections" id="collections" aria-label="More ways to find something delicious">
      <div className="collection-heading">
        <span className="eyebrow">A LITTLE MORE YOU</span>
        <h2>Good things, by the mood.</h2>
      </div>
      <div className={`collection-row ${usual ? '' : 'two'}`}>
        {usual && (
          <button
            className="collection-card repeat-collection"
            onClick={async () => {
              if (await addDish({ dish_id: usual.dish_id, restaurant_id: usual.restaurant_id, name: usual.name })) open({ kind: 'cart' });
            }}
          >
            <span className="collection-count">YOUR USUAL · ORDERED {usual.count} TIMES</span>
            <span className="collection-name">
              {usual.name},
              <br />
              again.
            </span>
            <span className="collection-link">
              Order it again <ArrowRight size={15} />
            </span>
            <DishPhoto dishId={usual.dish_id} name={usual.name} decorative />
          </button>
        )}
        <button
          className="collection-card budget-collection"
          onClick={() => {
            setFilters((f) => ({ ...f, under300: true }));
            jump();
          }}
        >
          <span className="collection-count">SMALL TREAT, BIG JOY</span>
          <span className="collection-name">
            Delicious
            <br />
            under ₹300.
          </span>
          <span className="collection-link">
            Find your pick <ArrowRight size={15} />
          </span>
          <img src="/images/dishes/veg-dum-biryani.webp" alt="" loading="lazy" />
        </button>
        <button
          className="collection-card quick-collection"
          onClick={() => {
            setFilters((f) => ({ ...f, within30: true }));
            jump();
          }}
        >
          <span className="collection-count">WHEN HUNGER CAN’T WAIT</span>
          <span className="collection-name">
            Quick bites.
            <br />
            Zero fuss.
          </span>
          <span className="collection-link">
            Ready in 30 <ArrowRight size={15} />
          </span>
          <img src="/images/dishes/masala-dosa.webp" alt="" loading="lazy" />
        </button>
      </div>
    </section>
  );
}

export function HomePage() {
  const { user, snapshot, meal, open, overlay } = useApp();
  const [destination, setDestination] = useState<Destination>();
  function show(target: Destination) {
    if (user) {
      if (target === 'mcp') navigate('/connect');
      else open(target === 'group' ? { kind: 'group' } : { kind: 'genie', voice: true });
    } else {
      setDestination(target);
      open({ kind: 'auth', mode: 'signup' });
    }
  }
  useEffect(() => {
    if (!destination || overlay) return;
    setDestination(undefined);
    // Return to the requested panel without starting voice capture on login.
    if (user) {
      if (destination === 'mcp') navigate('/connect');
      else open({ kind: destination });
    }
  }, [destination, overlay, user, open]);
  const { filters } = useDiscovery();
  useImageMaps();
  const reloadKey = user ? JSON.stringify([user.user_id,user.profile,user.address,snapshot?.memory,snapshot?.usual,meal?.match]) : '';
  const filtered = activeCount(filters) > 0 || !!filters.query || !!filters.cuisine;
  const { data, loading, error, retry } = useDiscover(filters, !!user, reloadKey);
  return (
    <div className={user ? "page-width content" : "page-width content guest-home"} id="home">
      <Greeting key={user?.user_id ?? 'guest'} startChat={() => show('genie')} />
      {user && <>
          <CategoryStrip />
          <FilterBar />
          {filtered && <RestaurantsSection data={data} loading={loading} error={error} retry={retry} />}
          {!filtered && <MomentBar />}
          {!error && <PicksSection data={data} loading={loading} />}
          {!filtered && <OrderAgainRail />}
        </>}
      {!user && <div className="guest-intro">
        <h2>More ways to order</h2>
        <p>Sign in for your city’s menu. All orders are simulated.</p>
      </div>}
      <Banners show={show} />
      <button className="connect-strip" onClick={() => show('mcp')}>
        <Plug size={23} />
        <span><strong>Connect your AI assistant</strong>Use Twiggy’s MCP tools from Cursor, MCP Inspector or another compatible client.</span>
        <ArrowRight size={20} />
      </button>
      {user && <>
        {!filtered && <RestaurantsSection data={data} loading={loading} error={error} retry={retry} />}
        <Collections data={data} />
      </>}
    </div>
  );
}
