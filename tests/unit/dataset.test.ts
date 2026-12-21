import { describe, expect, it } from 'vitest';
import { baseDishName, loadConfiguredDataset, mapDish, parseCsv, parseOpenHours, validateDataset, catalogueVersion } from '@twiggy/dataset';

describe('official dataset adapter', () => {
  const ds = loadConfiguredDataset();

  it('loads and validates the official files with no errors', () => {
    const rep = validateDataset(ds);
    expect(rep.errors).toEqual([]);
    expect(rep.counts.restaurants).toBe(120);
    expect(rep.counts.dishes).toBe(3000);
    expect(Object.keys(rep.counts.cities).sort()).toEqual(['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']);
    expect(rep.edgeCases.closed_restaurants.count).toBe(9);
    expect(rep.edgeCases.prompt_injection_descriptions.count).toBe(8);
  });

  it('preserves source ids and maps prices to paise', () => {
    const d = ds.dishes.find((x) => x.id === 'D0001')!;
    expect(d.restaurantId).toBe('R001');
    expect(d.pricePaise).toBe(34300);
    expect(ds.restaurants.find((r) => r.id === 'R001')!.name).toBe('Chaat Hub 1');
  });

  it('is deterministic', () => {
    expect(catalogueVersion(ds)).toBe(catalogueVersion(loadConfiguredDataset()));
  });

  it('distinguishes missing allergen info from an empty list', () => {
    const issues: never[] = [];
    const base = { id: 'D9', restaurant_id: 'R001', name: 'X', veg_type: 'veg', jain_friendly: false, spice_level: 1, price: 100, prep_minutes: 10, rating: 4 };
    expect(mapDish({ ...base, allergens: [] }, issues)!.allergensKnown).toBe(true);
    expect(mapDish({ ...base }, issues)!.allergensKnown).toBe(false);
    expect(mapDish({ ...base, allergens: 'peanut;gluten' }, issues)!.allergens).toEqual(['gluten', 'peanut']);
  });

  it('parses CSV, hours and base names', () => {
    expect(parseCsv('a,b\n1,"x, ""y"""\n')).toEqual([{ a: '1', b: 'x, "y"' }]);
    expect(parseOpenHours('18:00-02:00')).toEqual({ opens: 1080, closes: 120 });
    expect(parseOpenHours('bad')).toBeNull();
    expect(baseDishName('Paneer Biryani (Large)')).toBe('Paneer Biryani');
    expect(baseDishName('Veg Thali (Coastal)')).toBe('Veg Thali (Coastal)');
  });
});
