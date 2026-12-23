import { useState } from 'react';
import { ArrowDownUp, Lock, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { activeCount, EMPTY_FILTERS, useDiscovery, type Filters, type Sort } from '../../state/discovery.js';
import { allergenLabel, ALLERGEN_OPTIONS, DIETS } from '../../services/format.js';
import { categoryNames, useImageMaps } from '../../services/images.js';
import { CategoryPhoto } from '../shared/bits.js';
import { CloseButton, Sheet } from '../shared/Overlay.js';

export function CategoryStrip() {
  const { filters, setFilters } = useDiscovery();
  const { user, open } = useApp();
  useImageMaps();
  const names = categoryNames();
  return (
    <section className="category-strip" aria-label="Browse food categories">
      {names.length === 0
        ? Array.from({ length: 8 }, (_, i) => <span key={i} className="category-tile skeleton" />)
        : names.map((name) => {
            const on = filters.cuisine === name;
            return (
              <button
                key={name}
                className={`category-tile ${on ? 'is-active' : ''}`}
                aria-pressed={on}
                onClick={() => (user ? setFilters((f) => ({ ...f, cuisine: on ? undefined : name })) : open({ kind: 'auth', mode: 'signup' }))}
              >
                <CategoryPhoto cuisine={name} />
                <span>{name}</span>
              </button>
            );
          })}
    </section>
  );
}

const CHIPS: { key: keyof Filters; label: string }[] = [
  { key: 'veg', label: 'Veg only' },
  { key: 'under300', label: 'Under ₹300' },
  { key: 'within30', label: 'Within 30 min' },
  { key: 'spicy', label: 'Spicy' },
  { key: 'jain', label: 'Jain-friendly' },
  { key: 'rating4', label: '4.0+ rating' },
];

const SORTS: { id: Sort; label: string }[] = [
  { id: 'relevance', label: 'Recommended' },
  { id: 'rating', label: 'Rating' },
  { id: 'eta', label: 'Delivery time' },
  { id: 'price', label: 'Price' },
];

export function SortSelect({ className = 'filter-chip' }: { className?: string }) {
  const { filters, setFilters } = useDiscovery();
  return (
    <label className={`${className} sort-select`}>
      <ArrowDownUp size={14} />
      <span className="sr-only">Sort by</span>
      <select aria-label="Sort by" value={filters.sort} onChange={(e) => setFilters((f) => ({ ...f, sort: e.target.value as Sort }))}>
        {SORTS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id === 'relevance' ? 'Sort: Recommended' : 'Sort: ' + s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function lockedDiet(key: keyof Filters, diet?: string) {
  return (key === 'veg' && (diet === 'veg' || diet === 'jain')) || (key === 'jain' && diet === 'jain');
}
export function FilterBar() {
  const { filters, setFilters } = useDiscovery();
  const { user, open } = useApp();
  const diet = user?.profile.diet;
  // Saved restrictions are shown as locked: optional chips can never loosen them.
  const locked = (key: keyof Filters) => lockedDiet(key, diet);
  const saved = user ? [DIETS[user.profile.diet], ...user.profile.allergens.map((a) => 'No ' + allergenLabel(a).toLowerCase())] : [];
  const optional = activeCount(filters) + (filters.cuisine ? 1 : 0) + (filters.query ? 1 : 0);
  return (
    <>
      <section className="filter-row" aria-label="Food filters">
        <div className="filters-scroll">
          <button
            className="filter-chip all-filters"
            onClick={() => (user ? open({ kind: 'filters' }) : open({ kind: 'auth', mode: 'signup' }))}
          >
            <SlidersHorizontal size={14} /> All filters{optional > 0 && <b aria-hidden="true">{optional}</b>}
          </button>
          {CHIPS.map(({ key, label }) => {
            const isLocked = locked(key);
            const conflicts = key === 'spicy' && filters.maxSpice !== undefined && filters.maxSpice < 3;
            const on = isLocked || !!filters[key];
            return (
              <button
                key={key}
                className={`filter-chip ${on ? 'selected' : ''} ${key === 'veg' ? 'veg-chip' : ''} ${isLocked ? 'locked' : ''}`}
                aria-pressed={on}
                aria-disabled={isLocked || undefined}
                title={isLocked ? 'Part of your saved diet. Change it in Food preferences.' : undefined}
                onClick={() => {
                  if (!user) return open({ kind: 'auth', mode: 'signup' });
                  if (isLocked) return;
                  if (conflicts) return open({ kind: 'filters' });
                  setFilters((f) => ({ ...f, [key]: !f[key] }));
                }}
              >
                {key === 'veg' && <span className="veg-dot" />}
                {label}
                {isLocked ? <Lock size={11} /> : on && <X size={13} />}
              </button>
            );
          })}
          <SortSelect />
          {optional > 0 && (
            <button className="filter-chip clear-chip" onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}>
              Clear filters
            </button>
          )}
        </div>
        {user && (
          <button className="diet-note" onClick={() => open({ kind: 'profile', section: 'preferences' })} title="Edit food preferences">
            <span className="diet-lock">✓</span> Always applied: {saved.join(' · ')}
            {user?.profile.budget ? ' · ₹' + user.profile.budget + ' default' : ''}
          </button>
        )}
      </section>
      {optional > 0 && (
        <div className="active-filters" aria-label="Applied search filters">
          {filters.query && (
            <button onClick={() => setFilters({ ...filters, query: undefined })}>
              “{filters.query}” <X size={14} />
            </button>
          )}
          {filters.cuisine && (
            <button aria-label={'Remove ' + filters.cuisine} onClick={() => setFilters({ ...filters, cuisine: undefined })}>
              {filters.cuisine}
              <X size={14} />
            </button>
          )}
          {filters.maxPrice !== undefined && (
            <button onClick={() => setFilters({ ...filters, maxPrice: undefined })}>
              Up to ₹{filters.maxPrice}
              <X size={14} />
            </button>
          )}
          {filters.maxEta !== undefined && (
            <button onClick={() => setFilters({ ...filters, maxEta: undefined })}>
              Within {filters.maxEta} min
              <X size={14} />
            </button>
          )}
          {filters.maxSpice !== undefined && (
            <button onClick={() => setFilters({ ...filters, maxSpice: undefined })}>
              Spice ≤ {filters.maxSpice}/5
              <X size={14} />
            </button>
          )}
          {filters.exclude?.map((a) => (
            <button key={a} onClick={() => setFilters({ ...filters, exclude: filters.exclude?.filter((v) => v !== a) })}>
              No {allergenLabel(a)}
              <X size={14} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function AdvancedFilters() {
  const { filters, setFilters } = useDiscovery();
  const { close, user } = useApp();
  const [draft, setDraft] = useState<Filters>(filters);
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const conflict = !!draft.spicy && draft.maxSpice !== undefined && draft.maxSpice < 3;
  const saved = user?.profile.allergens ?? [];
  useImageMaps();
  return (
    <Sheet label="All filters" onClose={close} className="filters-sheet">
      <CloseButton onClick={close} label="Close filters" />
      <span className="panel-kicker">FIND YOUR PICK</span>
      <h2>All filters</h2>
      <p className="sheet-note">Find dishes that meet every choice. Your saved diet and allergies stay on.</p>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          if (conflict) return;
          setFilters(draft);
          close();
        }}
      >
        <div className="search-policy">
          <Lock size={15} />
          {[DIETS[user?.profile.diet ?? ''], ...saved.map((a) => 'No ' + allergenLabel(a).toLowerCase())].join(' · ')}
        </div>
        <label>
          Cuisine
          <select value={draft.cuisine ?? ''} onChange={(e) => setDraft({ ...draft, cuisine: e.target.value || undefined })}>
            <option value="">All cuisines</option>
            {categoryNames().map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Maximum dish price (₹)
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={draft.maxPrice ?? ''}
            onChange={(e) => setDraft({ ...draft, maxPrice: num(e.target.value) })}
            placeholder="Any"
          />
        </label>
        <label>
          Delivered within (minutes)
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={draft.maxEta ?? ''}
            onChange={(e) => setDraft({ ...draft, maxEta: num(e.target.value) })}
            placeholder="Any"
          />
        </label>
        <label>
          Maximum spice
          <select
            value={draft.maxSpice ?? ''}
            onChange={(e) => setDraft({ ...draft, maxSpice: e.target.value === '' ? undefined : Number(e.target.value) })}
          >
            <option value="">Any</option>
            {[0, 1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                Up to {n}/5{n === 0 ? ' (not spicy)' : ''}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="check-grid">
          <legend>Also leave out, for this search</legend>
          {ALLERGEN_OPTIONS.map((a) => (
            <label key={a.id} className="check">
              <input
                type="checkbox"
                disabled={saved.includes(a.id)}
                checked={saved.includes(a.id) || !!draft.exclude?.includes(a.id)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    exclude: e.target.checked ? [...(draft.exclude ?? []), a.id] : (draft.exclude ?? []).filter((x) => x !== a.id),
                  })
                }
              />
              {a.label}
            </label>
          ))}
        </fieldset>
        <div className="toggle-row">
          {CHIPS.map(({ key, label }) => (
            <label key={key} className="check">
              <input
                type="checkbox"
                disabled={lockedDiet(key, user?.profile.diet)}
                checked={lockedDiet(key, user?.profile.diet) || !!draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        {conflict && (
          <p role="alert" className="note blocked">
            Spicy starts at 3/5. Raise the maximum or turn off Spicy.
          </p>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => setDraft({ ...EMPTY_FILTERS, sort: draft.sort, query: draft.query })}
          >
            Reset
          </button>
          <button disabled={conflict} className="primary-button">
            Show results
          </button>
        </div>
      </form>
    </Sheet>
  );
}
