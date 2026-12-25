import { useState } from 'react';
import { Leaf, Egg, Sprout, Drumstick, MapPin, Wallet, ShieldCheck } from 'lucide-react';
import type { User } from '../../state/AppState.js';
import { ALLERGEN_OPTIONS, CITIES, DIETS, rupees } from '../../services/format.js';

const icons = { veg: Leaf, nonveg: Drumstick, jain: Sprout, eggetarian: Egg };
export function address(user?: User) {
  return user?.address?.line1.includes('(city centre)') ? '' : (user?.address?.line1 ?? '');
}

export function usePreferences(user?: User) {
  const saved = user?.profile.allergens ?? [];
  const [city, setCity] = useState<string>(user?.address?.city ?? CITIES[0]);
  const [line, setLine] = useState(address(user));
  const [diet, setDiet] = useState<string>(user?.profile.diet ?? 'veg');
  const [budget, setBudget] = useState(user ? String(user.profile.budget ?? '') : '500');
  const known = (id: string) => ALLERGEN_OPTIONS.some((a) => a.id === id);
  const [picked, setPicked] = useState(saved.filter(known));
  const [custom, setCustom] = useState(
    saved
      .filter((id) => !known(id))
      .map((x) => x.replace(/^other:/, ''))
      .join(', '),
  );
  const [none, setNone] = useState(Boolean(user && !saved.length));
  const allergens = [
    ...picked,
    ...custom
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  ];
  const allergyIssue =
    !none && !allergens.length
      ? 'Choose your allergies or confirm that you have no known allergies.'
      : allergens.length > 20 || allergens.some((x) => x.length > 40)
        ? 'Use up to 20 allergies with at most 40 characters each.'
        : '';
  const budgetIssue =
    budget && (!/^\d+(\.\d{1,2})?$/.test(budget) || Number(budget) <= 0 || Number(budget) > 1000000)
      ? 'Enter a budget above ₹0 up to ₹10,00,000, or leave it blank.'
      : '';
  const body = {
    city,
    address_line: line.trim() || undefined,
    diet,
    allergens,
    budget: budget ? Number(budget) : null,
  };
  return {
    city,
    setCity,
    line,
    setLine,
    diet,
    setDiet,
    budget,
    setBudget,
    picked,
    setPicked,
    custom,
    setCustom,
    none,
    setNone,
    body,
    issue: allergyIssue || budgetIssue,
    issueField: allergyIssue ? 'other_allergens' : 'budget',
  };
}
type Props = { p: ReturnType<typeof usePreferences> };
export function Delivery({ p }: Props) {
  return (
    <>
      <label>
        <span>
          <MapPin size={16} /> Delivery city
        </span>
        <select autoComplete="address-level2" name="city" value={p.city} onChange={(e) => p.setCity(e.target.value)}>
          {CITIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>
        Delivery address (optional)
        <input
          name="address_line"
          autoComplete="street-address"
          value={p.line}
          onChange={(e) => p.setLine(e.target.value)}
          maxLength={200}
          placeholder="Flat, building, street and area"
        />
      </label>
      <small>Delivery times are estimates from the city centre. You can update your address in your profile.</small>
    </>
  );
}

export function Food({ p }: Props) {
  return (
    <>
      <fieldset>
        <legend>Diet</legend>
        <div className="diet-grid">
          {Object.entries(icons).map(([id, Icon]) => (
            <label key={id}>
              <input name="diet" type="radio" value={id} checked={p.diet === id} onChange={() => p.setDiet(id)} />
              <Icon size={17} />
              {DIETS[id]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>
          <ShieldCheck size={16} /> Allergies
        </legend>
        <div className="food-chips">
          <label>
            <input
              type="checkbox"
              checked={p.none}
              onChange={(e) => {
                p.setNone(e.target.checked);
                if (e.target.checked) {
                  p.setPicked([]);
                  p.setCustom('');
                }
              }}
            />
            No known allergies
          </label>
          {ALLERGEN_OPTIONS.map((a) => (
            <label key={a.id}>
              <input
                name="allergen"
                type="checkbox"
                value={a.id}
                checked={p.picked.includes(a.id)}
                onChange={(e) => {
                  p.setNone(false);
                  p.setPicked(e.target.checked ? [...p.picked, a.id] : p.picked.filter((x) => x !== a.id));
                }}
              />
              {a.label}
            </label>
          ))}
        </div>
        <label className="custom-allergy">
          Other allergies (optional)
          <input
            name="other_allergens"
            placeholder="Separate with commas, e.g. mustard, kiwi"
            value={p.custom}
            onChange={(e) => {
              p.setCustom(e.target.value);
              if (e.target.value.trim()) p.setNone(false);
            }}
          />
        </label>
        <small>
          Dishes that list your allergens are blocked. For allergies the menu doesn’t track (such as fish or sesame), Twiggy fails closed and blocks
          dishes it can’t verify. Kitchens may still have cross-contact.
        </small>
      </fieldset>
      <fieldset>
        <legend>
          <Wallet size={16} /> Budget per order
        </legend>
        <div className="food-chips">
          {['300', '500', '800', ''].map((v) => (
            <button key={v} type="button" aria-pressed={v === p.budget} onClick={() => p.setBudget(v)}>
              {v ? rupees(Number(v)) : 'No limit'}
            </button>
          ))}
        </div>
        <input
          aria-label="Budget in rupees"
          name="budget"
          inputMode="decimal"
          value={p.budget}
          onChange={(e) => p.setBudget(e.target.value)}
          placeholder="Custom amount in rupees"
        />
        <small>Genie asks again before exceeding this budget or ₹2,000.</small>
      </fieldset>
    </>
  );
}
