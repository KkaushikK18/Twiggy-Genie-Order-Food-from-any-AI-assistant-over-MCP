import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();

// ---------------- identity ----------------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').unique(),
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['user', 'eval'] })
    .notNull()
    .default('user'),
  createdAt: createdAt(),
});

export const profiles = pgTable('profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  diet: text('diet', { enum: ['veg', 'jain', 'eggetarian', 'nonveg'] }).notNull(),
  /** Canonical allergen ids plus any unrecognised user terms (prefixed "other:"). */
  allergens: text('allergens')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  budgetPaise: integer('budget_paise'),
  /** Bumped on every safety-relevant profile change; previews bind to it. */
  policyVersion: integer('policy_version').notNull().default(1),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const addresses = pgTable(
  'addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('Home'),
    line1: text('line1').notNull(),
    city: text('city').notNull(),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    isDefault: boolean('is_default').notNull().default(true),
    isApproximate: boolean('is_approximate').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('addresses_user_idx').on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    tokenDigest: text('token_digest').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenDigest: text('token_digest').notNull().unique(),
    label: text('label').notNull(),
    scope: text('scope').notNull().default('mcp'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    lastUsedAt: ts('last_used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
);

// ---------------- catalogue ----------------

export const restaurants = pgTable(
  'restaurants',
  {
    /** Source id preserved exactly, e.g. "R001". */
    id: text('id').primaryKey(),
    datasetSource: text('dataset_source').notNull(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisine: text('cuisine').notNull(),
    /** Raw description from the dataset. Untrusted; never sent to models or clients. */
    rawDescription: text('raw_description').notNull().default(''),
    descriptionFlagged: boolean('description_flagged').notNull().default(false),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: real('rating').notNull(),
    priceBand: integer('price_band').notNull(),
    openHours: text('open_hours').notNull(),
    opensAtMinute: integer('opens_at_minute').notNull(),
    closesAtMinute: integer('closes_at_minute').notNull(),
    /** Explicit closure flag from the dataset; false means no orders at all. */
    isOpen: boolean('is_open').notNull(),
    delisted: boolean('delisted').notNull().default(false),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('restaurants_city_idx').on(t.city), index('restaurants_cuisine_idx').on(t.cuisine)],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    name: text('name').notNull(),
    baseName: text('base_name').notNull(),
    vegType: text('veg_type', { enum: ['veg', 'egg', 'nonveg'] }).notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: text('allergens')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** False when the source did not state allergen information for the dish. */
    allergensKnown: boolean('allergens_known').notNull().default(true),
    pricePaise: integer('price_paise').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: real('rating').notNull(),
    isAvailable: boolean('is_available').notNull().default(true),
    delisted: boolean('delisted').notNull().default(false),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('dishes_restaurant_idx').on(t.restaurantId), index('dishes_price_idx').on(t.pricePaise), index('dishes_veg_idx').on(t.vegType)],
);

export const datasetMeta = pgTable('dataset_meta', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// ---------------- carts and checkout ----------------

export const carts = pgTable(
  'carts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['active', 'checked_out'] })
      .notNull()
      .default('active'),
    restaurantId: text('restaurant_id').references(() => restaurants.id),
    version: integer('version').notNull().default(0),
    /** Request-scoped constraints (CartConstraints) persisted with the cart. */
    constraints: jsonb('constraints')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('carts_one_active_per_user')
      .on(t.userId)
      .where(sql`${t.status} = 'active'`),
  ],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: text('id').primaryKey(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    quantity: integer('quantity').notNull(),
    position: integer('position').notNull(),
    addedByUserId: uuid('added_by_user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('cart_items_cart_idx').on(t.cartId), uniqueIndex('cart_items_cart_dish_actor').on(t.cartId, t.dishId, t.addedByUserId)],
);

export const confirmations = pgTable(
  'confirmations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenDigest: text('token_digest').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    cartVersion: integer('cart_version').notNull(),
    policyVersion: integer('policy_version').notNull(),
    addressId: uuid('address_id').references(() => addresses.id),
    /** Exact quote and item snapshot shown to the user. */
    snapshot: jsonb('snapshot').notNull(),
    totalPaise: integer('total_paise').notNull(),
    stage: text('stage', { enum: ['pending', 'extra_required', 'consumed', 'superseded'] })
      .notNull()
      .default('pending'),
    /** Why a second explicit approval is needed: total_above_2000 and/or over_default_budget. */
    extraReasons: text('extra_reasons')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    extraChallengeDigest: text('extra_challenge_digest'),
    extraExpiresAt: ts('extra_expires_at'),
    expiresAt: ts('expires_at').notNull(),
    consumedAt: ts('consumed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('confirmations_cart_idx').on(t.cartId), index('confirmations_user_idx').on(t.userId)],
);

// ---------------- orders ----------------

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    confirmationId: uuid('confirmation_id')
      .notNull()
      .unique()
      .references(() => confirmations.id),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    restaurantName: text('restaurant_name').notNull(),
    status: text('status', {
      enum: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'],
    }).notNull(),
    subtotalPaise: integer('subtotal_paise').notNull(),
    deliveryFeePaise: integer('delivery_fee_paise').notNull(),
    taxesPaise: integer('taxes_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    etaMinutes: integer('eta_minutes'),
    deliverySnapshot: jsonb('delivery_snapshot').notNull(),
    placedAt: ts('placed_at').notNull(),
    statusUpdatedAt: ts('status_updated_at').notNull(),
    nextTransitionAt: ts('next_transition_at'),
    cancelledAt: ts('cancelled_at'),
    cancelReason: text('cancel_reason'),
    deliveredAt: ts('delivered_at'),
  },
  (t) => [index('orders_user_idx').on(t.userId), index('orders_next_transition_idx').on(t.nextTransitionAt)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull(),
    dishName: text('dish_name').notNull(),
    vegType: text('veg_type').notNull(),
    allergens: text('allergens').array().notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    quantity: integer('quantity').notNull(),
    lineTotalPaise: integer('line_total_paise').notNull(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    status: text('status').notNull(),
    at: ts('at').notNull(),
    note: text('note'),
  },
  (t) => [uniqueIndex('order_events_order_status').on(t.orderId, t.status), index('order_events_user_idx').on(t.userId)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    scope: text('scope').notNull(),
    response: jsonb('response').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.scope, t.key] })],
);

/** One private conversation per account. The revision is a browser compare-and-set. */
export const genieThreads = pgTable('genie_threads', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull().default(0),
  state: jsonb('state').notNull().default({}),
  busyUntil: ts('busy_until'),
  lease: uuid('lease'),
  memory: boolean('memory').notNull().default(true),
  forgetBefore: ts('forget_before'),
});

export const sharedCarts = pgTable('shared_carts', {
  cartId: uuid('cart_id')
    .primaryKey()
    .references(() => carts.id, { onDelete: 'cascade' }),
  inviteDigest: text('invite_digest').unique(),
  expires: ts('expires').notNull(),
  locked: boolean('locked').notNull().default(false),
  orderId: text('order_id').references(() => orders.id),
});
export const participants = pgTable(
  'participants',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => sharedCarts.cartId, { onDelete: 'cascade' }),
    alias: uuid('alias').notNull().defaultRandom(),
  },
  (t) => [index('participants_cart').on(t.cartId)],
);
