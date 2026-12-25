# Dataset

Twiggy is seeded from the **official organiser dataset** in `twiggy_genie_v1/` (120 restaurants, 3,000 dishes, 40 intents). No synthetic catalogue is used: the official files arrived before any synthetic generation was needed, so the planned generator was dropped.

The field-by-field mapping, value distributions and data observations are in [docs/data-contract.md](docs/data-contract.md). The latest validation output is in `data/reports/official-verification-report.md`.

## Pipeline

```
twiggy_genie_v1/*.json ──► official adapter ──► canonical schema ──► validation ──► transactional seed ──► PostgreSQL
                            (source fields)      (packages/dataset)   (counts, refs,    (upsert by id,
                                                                       safety rules)     delist, version)
```

- **Adapter** (`packages/dataset/src/adapters/official.ts`): the only file that knows source field names. Maps rupees to paise, parses `open_hours`, normalises allergens, and checks the CSV twins are identical to the JSON.
- **Canonical schema** (`packages/dataset/src/canonical.ts`): `CanonicalRestaurant`, `CanonicalDish`. Everything after this point uses internal names.
- **Validation** (`packages/dataset/src/validate.ts`): counts (120 / 3,000 / 6 cities / 20 per city / 25 per restaurant), unique ids, referential integrity, coordinates inside India and near their city, positive prices, rating/spice/prep ranges, Jain only on veg, egg dishes list egg, names that contradict their diet class, peanut/shellfish names that miss their allergen, CSV/JSON equivalence. Errors block seeding.
- **Seed** (`packages/dataset/src/seed.ts`): one transaction under an advisory lock. Upserts by source id, so it is idempotent and keeps users, carts and orders. Records missing from a new dataset are marked `delisted`, never deleted. Instruction-like descriptions are flagged at seed time. The catalogue version (hash of normalised data) is stored in `dataset_meta`.
- **Verify** (`packages/db/scripts/verify.ts`): compares the database to the dataset: version, counts, per-city and per-menu counts, orphans, vocabulary, R001/D0001 preserved, closed-restaurant count.

## Commands

```bash
npm run data:validate   # validate files, write data/reports/official-verification-report.{md,json}
npm run db:migrate      # apply SQL migrations (packages/db/migrations)
npm run db:seed         # transactional, idempotent seed
npm run db:verify       # check the DB matches the dataset
```

## Source selection

`DATASET_SOURCE=official` (default) reads `OFFICIAL_DATASET_DIR` (default `twiggy_genie_v1`). If the files are missing the commands fail with a clear error. There is no fallback to any other data, and any other `DATASET_SOURCE` value is rejected.

## Assumptions

| Topic | Assumption | Why |
|---|---|---|
| Time zone | `open_hours` are Asia/Kolkata local time; closing minute is exclusive; `18:00-02:00` runs overnight | Indian restaurants, no zone given |
| `is_open: false` | Restaurant never takes orders, whatever the hours | Dataset README |
| Spice | 0–5, 0 = not spicy | Data contains 0 although README says 1–5 |
| Availability | Every dish available | No availability field |
| Fees and taxes | ₹0 | No fee rules; no invented charges |
| Allergens | Empty list = none listed (not a guarantee); fish is not tracked | Data |
| ETA | `prep_minutes` + ceil(haversine km × 60 / 20 km/h); cart uses max prep | README formula; speed assumed |
| Evaluator location | City centre of the profile city (documented coordinates in `packages/contracts/src/cities.ts`) | Eval profiles have no address |

## Limitations

- Allergen safety is only as good as the listed allergens; cross-contact cannot be ruled out and the API says so.
- Fish and other untracked allergies have no catalogue label. To fail closed for safety, a likely dish-name match returns `ALLERGEN_CONFLICT`, and every other dish returns `SAFETY_UNKNOWN` (blocking ordering rather than offering unverified dishes).
- Dish cuisine is inherited from the restaurant.

## Updating to a new official dataset version

1. Replace the files in `twiggy_genie_v1/` (or point `OFFICIAL_DATASET_DIR` elsewhere).
2. `npm run data:validate`. If field names changed, update only `adapters/official.ts`; if semantics changed (new allergen labels, new diet values), update the adapter maps, the policy and the tests.
3. `npm run db:seed && npm run db:verify`. Removed records are delisted; existing orders keep their snapshots.
