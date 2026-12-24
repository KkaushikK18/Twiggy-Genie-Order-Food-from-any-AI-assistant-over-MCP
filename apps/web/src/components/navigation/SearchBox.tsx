import { useEffect, useId, useRef, useState } from 'react';
import { Mic, Search, Sparkles, Store, UtensilsCrossed, Shapes } from 'lucide-react';
import type { DishSummary, SearchRestaurantsOutput } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { looksConversational, toSearchParams, useDiscovery } from '../../state/discovery.js';
import { api, query } from '../../services/api.js';
import { categoryNames, useImageMaps } from '../../services/images.js';
import { rupees } from '../../services/format.js';
import { navigate } from '../../services/router.js';
import { DishPhoto } from '../shared/bits.js';
import { genieControl } from '../genie/Composer.js';

type Item =
  | { kind: 'genie'; text: string }
  | { kind: 'cuisine'; name: string }
  | { kind: 'dish'; dish: DishSummary; restaurant: string }
  | { kind: 'restaurant'; id: string; name: string; cuisine: string };

/**
 * Conventional search with grounded suggestions (debounced, cancellable) and
 * an explicit "Ask Genie" path for natural-language requests. Search never
 * changes the cart.
 */
export function SearchBox() {
  const { user, askGenie, open } = useApp();
  const { filters,setFilters } = useDiscovery();
  useImageMaps();
  const [text, setText] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [openList, setOpenList] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const t = text.trim();
    const genie: Item[] = t ? [{ kind: 'genie', text: t }] : [];
    const cuisines: Item[] = t
      ? categoryNames()
          .filter((c) => c.toLowerCase().includes(t.toLowerCase()))
          .map((name) => ({ kind: 'cuisine' as const, name }))
      : [];
    if (!t || !user) {
      setItems(genie);
      setLoading(false);
      return;
    }
    setItems([...genie, ...cuisines]);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<SearchRestaurantsOutput>('restaurants' + query({ ...toSearchParams(filters),query: t, limit: 6, dishes_per_restaurant: 3 }), {
          signal: controller.signal,
        });
        const dishes: Item[] = r.results
          .flatMap((x) => x.matching_dishes.map((dish) => ({ kind: 'dish' as const, dish, restaurant: x.name })))
          .slice(0, 5);
        const lower = t.toLowerCase();
        const restaurants: Item[] = r.results
          .filter((x) => x.name.toLowerCase().includes(lower))
          .slice(0, 3)
          .map((x) => ({ kind: 'restaurant' as const, id: x.restaurant_id, name: x.name, cuisine: x.cuisine }));
        setItems([...genie, ...cuisines, ...dishes, ...restaurants]);
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setItems([...genie, ...cuisines]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [text, user, filters]);

  function choose(item: Item) {
    setOpenList(false);
    setActive(-1);
    if (item.kind === 'genie') {
      if (!user) open({ kind: 'auth', mode: 'signup' });
      askGenie(item.text);
      setText('');
    } else if (item.kind === 'cuisine') {
      setFilters((f) => ({ ...f, cuisine: item.name, query: undefined }));
      setText('');
      navigate('/');
      document.getElementById('restaurants-heading')?.scrollIntoView({ behavior: 'smooth' });
    } else if (item.kind === 'dish') open({ kind: 'dish', dish: item.dish, restaurantName: item.restaurant });
    else navigate('/restaurants/' + item.id);
  }

  function submit() {
    const t = text.trim();
    if (!t) return;
    if (active >= 0 && items[active]) return choose(items[active]!);
    if (!user || looksConversational(t)) return choose({ kind: 'genie', text: t });
    setOpenList(false);
    setFilters((f) => ({ ...f, query: t }));
    navigate('/');
    window.setTimeout(() => document.getElementById('restaurants-heading')?.scrollIntoView({ behavior: 'smooth' }), 50);
  }

  const show = openList && text.trim().length > 0;
  return (
    <div className="search-wrap">
      <label className="search-box">
        <Search size={18} />
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpenList(true);
            setActive(-1);
          }}
          onFocus={() => setOpenList(true)}
          onBlur={() => window.setTimeout(() => setOpenList(false), 150)}
          onKeyDown={(e) => {
            if(e.nativeEvent.isComposing)return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpenList(true);
              setActive((a) => Math.min(items.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(-1, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              setOpenList(false);
              setActive(-1);
            }
          }}
          placeholder="Search dishes or restaurants"
          aria-label="Search food and restaurants"
          role="combobox"
          aria-expanded={show}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          maxLength={200}
        />
        <button
          type="button"
          aria-label="Start voice search"
          className="search-mic"
          onClick={() => {
            const mic = genieControl<HTMLButtonElement>('workspace', 'mic');
            if (mic) mic.click();
            else if (user) open({ kind: 'genie', voice: true });
            else open({ kind: 'auth', mode: 'signup' });
          }}
        >
          <Mic size={17} />
        </button>
        <kbd>⌘ K</kbd>
      </label>
      {show && (
        <ul className="search-results" id={listId} role="listbox" aria-label="Search suggestions">
          {items.map((item, i) => (
            <li
              key={i}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(item)}
            >
              {item.kind === 'genie' && (
                <>
                  <span className="result-icon genie">
                    <Sparkles size={15} />
                  </span>
                  <span className="result-main">
                    <strong>Ask Genie</strong>
                    <small>“{item.text}”</small>
                  </span>
                </>
              )}
              {item.kind === 'cuisine' && (
                <>
                  <span className="result-icon">
                    <Shapes size={15} />
                  </span>
                  <span className="result-main">
                    <strong>{item.name}</strong>
                    <small>Cuisine</small>
                  </span>
                </>
              )}
              {item.kind === 'dish' && (
                <>
                  <span className="result-thumb">
                    <DishPhoto dishId={item.dish.dish_id} name={item.dish.name} decorative />
                  </span>
                  <span className="result-main">
                    <strong>{item.dish.name}</strong>
                    <small>
                      <UtensilsCrossed size={11} /> {item.restaurant}
                    </small>
                  </span>
                  <span className="rupee">{rupees(item.dish.price)}</span>
                </>
              )}
              {item.kind === 'restaurant' && (
                <>
                  <span className="result-icon">
                    <Store size={15} />
                  </span>
                  <span className="result-main">
                    <strong>{item.name}</strong>
                    <small>Restaurant · {item.cuisine}</small>
                  </span>
                </>
              )}
            </li>
          ))}
          {loading && <li className="search-status">Searching the menu…</li>}
          {!loading && user && items.every((x) => x.kind === 'genie' || x.kind === 'cuisine') && (
            <li className="search-status">No eligible dishes match. Ask Genie to explore alternatives.</li>
          )}
          {!user && <li className="search-status">Sign in to search menus near you.</li>}
        </ul>
      )}
    </div>
  );
}
