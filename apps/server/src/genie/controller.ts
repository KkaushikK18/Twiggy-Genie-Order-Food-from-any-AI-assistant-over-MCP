import type { AddToCartInput, CartView, Exchange, Offer, Review, Turn } from '@twiggy/contracts';
import { nameMentions } from '@twiggy/contracts';
import { stricterDiet } from '@twiggy/commerce';
import { parseBundle, planBundle, totalFits } from './bundle.js';
import { interpret, normalized, positive, type Intent } from './language.js';
import { describe, preferred } from './context.js';
import { Tools, Denied, type Emit } from './tools.js';
type Limits = NonNullable<AddToCartInput['constraints']>;
export type State = {
  history: Exchange[];
  ids: string[];
  policy?: number;
  offers?: Offer[];
  seenIds?: string[];
  seenNames?: string[];
  limits?: Limits;
  search?: Intent;
  portion?: number;
  review?: Review;
  lastOrder?: string;
  question?: Intent & { lineId?: string };
  override?: AddToCartInput;
  cartId?: string;
  version?: number;
};
export type Secret = {
  id: string;
  extra?: string;
  revision: number;
  expires: number;
};
export type Usual = {
  dish: string;
  restaurant: string;
  restaurant_name: string;
  name: string;
  count: number;
};
export type Receipt = { order_id: string; status: string };
const ordinals = ['first', 'second', 'third', 'fourth'];
const money = (n: number) => '₹' + Number(n.toFixed(2));
function limits(i: Intent, prev: Limits = {}): Limits {
  const c = { ...prev };
  if (i.diet) c.diet = c.diet ? stricterDiet(c.diet, i.diet) : i.diet;
  if (i.exclusions?.length) c.exclude_allergens = [...new Set([...(c.exclude_allergens ?? []), ...i.exclusions])];
  if (i.budget && (c.max_total === undefined || i.budget < c.max_total)) {
    c.max_total = i.budget;
    c.max_total_exclusive = !!i.exclusive;
  } else if (i.budget !== undefined && i.budget === c.max_total) {
    c.max_total_exclusive = !!(c.max_total_exclusive || i.exclusive);
  }
  if (i.eta) c.max_eta_minutes = Math.min(i.eta, c.max_eta_minutes ?? i.eta);
  return c;
}
export async function respond(
  s: State,
  input: Turn,
  exchange: Exchange,
  tools: Tools,
  emit: Emit,
  secret: Secret | undefined,
  save: (x: Secret) => void,
  orders: Receipt[],
  usual?: Usual,
  context?: ReturnType<typeof describe>,
  skipModel = false,
) {
  const t = normalized(input.text);
  const review = s.review,
    override = s.override,
    pendingQuestion = s.question;
  delete s.review;
  delete s.override;
  delete s.question;
  const { cart } = await tools.call('view_cart');
  emit('cart.updated', cart);
  const changed = s.cartId !== cart.cart_id || s.version !== cart.version;
  const question = changed ? undefined : pendingQuestion;
  const cartLimits: Limits = {
    max_total: cart.constraints.max_total ?? undefined,
    max_total_exclusive: cart.constraints.max_total_exclusive,
    max_eta_minutes: cart.constraints.max_eta_minutes ?? undefined,
    diet: cart.constraints.diet ?? undefined,
    exclude_allergens: cart.constraints.exclude_allergens,
  };
  const rememberedLimits = changed
    ? cartLimits
    : limits(
        {
          action: 'browse',
          budget: s.limits?.max_total,
          exclusive: s.limits?.max_total_exclusive,
          eta: s.limits?.max_eta_minutes,
          diet: s.limits?.diet,
          exclusions: s.limits?.exclude_allergens,
        },
        cartLimits,
      );
  s.cartId = cart.cart_id;
  s.version = cart.version;
  const stale = 'The cart changed. Review the latest cart and request a new preview.';
  if (
    (input.cartId && input.cartId !== cart.cart_id) ||
    (input.cartVersion !== undefined && input.cartVersion !== cart.version)
  )
    return stale;
  if (t === 'new conversation') {
    s.history = [];
    delete s.offers;
    delete s.seenIds;
    delete s.seenNames;
    delete s.limits;
    delete s.search;
    return 'Fresh start. Your cart is still available.';
  }
  // Answer informational questions without issuing an approval or changing a line.
  if (
    /^(?:(?:pehle|pahle) )?(?:total (?:dikha|dikhao|batao|kitna hai)|kitna hua|what (?:will )?(?:is )?the total(?: be)?|what's (?:my |the )?total|show (?:me )?(?:the )?total)$/.test(
      t,
    )
  ) {
    return cart.items.length
      ? 'Your bag total is ' + money(cart.total) + '. Nothing has been ordered. Ask for a preview to continue.'
      : 'Your bag is empty.';
  }
  const assent = positive.test(t) && !input.text.includes('?') && !input.line && input.qty === undefined;
  const alternative = (assent || t === 'show alternatives') && question?.action === 'browse' && !changed;
  if (t === 'show alternatives' && !alternative) return 'Please repeat your search to see current options.';
  if (/^(?:ruk ja|ruk jao|abhi nahi|haan lekin|haan par|wait|hold on)\b/.test(t))
    return 'I paused checkout. Nothing was ordered.';
  // Block ambiguous confirmation phrases like "confirm my order" / "confirm the order"
  // even when a review exists - require explicit "yes" or "confirm it" instead
  if (/^confirm (?:(?:my|the|this) )?order$/.test(t) && !input.text.includes('?')) {
    return review
      ? 'Please review the preview card above and reply "yes" or "confirm it" to place your order.'
      : 'Ask for a preview first, then reply "yes" or "confirm it" to place your order.';
  }
  if (assent && !alternative) {
    if (!review || !secret || secret.revision !== input.revision || changed)
      return 'There’s no current approval to accept. Ask for a preview first.';
    const placed = await tools.call('place_order', {
      confirmation_id: secret.id,
      extra_confirmation_token: secret.extra,
    });
    if (placed.status === 'EXTRA_CONFIRMATION_REQUIRED') {
      s.review = {
        ...review,
        second: true,
        expires_at: placed.extra_confirmation_expires_at!,
      };
      save({
        ...secret,
        revision: input.revision + 1,
        extra: placed.extra_confirmation_token!,
        expires: Date.parse(s.review.expires_at),
      });
      emit('approval.required', s.review);
      return (
        'One more check. This total ' +
        (placed.extra_confirmation_reasons.includes('total_above_2000')
          ? 'exceeds ₹2,000'
          : 'exceeds your usual budget') +
        '. Confirm ' +
        money(placed.total) +
        ' again to place the order?'
      );
    }
    exchange.order = s.lastOrder = placed.order_id!;
    delete s.offers;
    delete s.seenIds;
    delete s.seenNames;
    delete s.limits;
    delete s.search;
    emit('order.created', {
      order_id: placed.order_id,
      total: placed.total,
      status: placed.status,
    });
    return (
      'Order placed at ' +
      review.restaurant.name +
      ' for ' +
      money(placed.total) +
      '. Estimated delivery in ' +
      placed.eta_minutes +
      ' min.'
    );
  }
  async function preview(c: CartView, prefix = '') {
    if (!c.items.length) return 'Your cart is empty. What would you like to try?';
    const { confirmation_id, next_action, ...data } = await tools.call('preview_order', {
      expected_version: c.version,
    });
    s.review = { ...data, second: false };
    save({
      id: confirmation_id,
      revision: input.revision + 1,
      expires: Date.parse(data.expires_at),
    });
    emit('preview.ready', s.review);
    return prefix + 'Review your cart. Place this order for ' + money(data.total) + '?';
  }
  async function edit(args: AddToCartInput, prefix = '') {
    let updated;
    try {
      updated = await tools.call('add_to_cart', {
        ...args,
        expected_cart_id: cart.cart_id,
        expected_version: cart.version,
        request_id: input.id,
      });
    } catch (e) {
      if (
        e instanceof Denied &&
        e.issue.code === 'BUDGET_EXCEEDED' &&
        e.issue.details?.can_override_default_budget &&
        !args.allow_over_budget
      ) {
        s.override = args;
        exchange.actions = ['ALLOW_OVER_BUDGET'];
        return (
          'That would cost ₹' +
          e.issue.details.resulting_total +
          ', above your default budget. Type “allow over budget” to review the higher total. Nothing was ordered.'
        );
      }
      throw e;
    }
    const c = updated.cart;
    s.cartId = c.cart_id;
    s.version = c.version;
    delete s.offers;
    delete s.seenIds;
    delete s.seenNames;
    delete s.limits;
    delete s.search;
    emit('cart.updated', c);
    if (!c.items.length)
      return args.operation === 'set_constraints'
        ? 'I’ll keep those limits when adding dishes.'
        : 'Your cart is now empty.';
    if (c.blocking_issues.length) return c.blocking_issues[0].message;
    try {
      return await preview(c, prefix);
    } catch (e) {
      if (e instanceof Denied && e.issue.message === 'Lock the group cart before review.')
        return prefix + 'Group cart updated. The host can lock the group when everyone is ready.';
      throw e;
    }
  }
  if (t === 'allow over budget')
    return override && !changed
      ? edit({ ...override, allow_over_budget: true })
      : 'Please repeat the request to check the current price.';
  if (input.line !== undefined && input.qty !== undefined) {
    if (!cart.items.some((l) => l.line_id === input.line)) return stale;
    return edit({
      operation: input.qty ? 'set_quantity' : 'remove',
      line_id: input.line,
      quantity: input.qty || undefined,
    });
  }
  const totalLimit = t.match(
    /^(?:keep (?:the )?total|set (?:the )?(?:budget|total)) (under|below|at|up to|within) (?:₹|rs\.?\s*)?(\d{1,6}(?:\.\d{1,2})?)(?: rupees)?$/,
  );
  if (totalLimit && !input.text.includes('?') && Number(totalLimit[2]) > 0) {
    return edit(
      {
        operation: 'set_constraints',
        constraints: limits(
          {
            action: 'browse',
            budget: Number(totalLimit[2]),
            exclusive: /^(under|below)$/.test(totalLimit[1]),
          },
          rememberedLimits,
        ),
      },
      'I’ve kept the tighter budget. ',
    );
  }
  const allergyFollowup = t.match(/^(?:no|avoid|without|bina) ([a-z][a-z _-]{0,39})$/);
  if ((cart.items.length || s.limits) && allergyFollowup && !input.text.includes('?')) {
    return edit(
      {
        operation: 'set_constraints',
        constraints: limits(
          {
            action: 'browse',
            exclusions: [allergyFollowup[1]],
          },
          rememberedLimits,
        ),
      },
      'I’ll keep that exclusion. ',
    );
  }
  const bundle = parseBundle(input.text);
  if (bundle === 'clarify') return 'Which two or three dishes and quantities should I add?';
  if (bundle) {
    const constraints = limits(bundle.intent, rememberedLimits);
    const plan = await planBundle(bundle, cart, constraints, tools);
    if (!plan.items) {
      if ('unverified' in plan) return plan.reason + ' Your cart is unchanged.';
      s.question = {
        action: 'browse',
        query: bundle.lines[0].query,
        quantity: bundle.lines[0].quantity,
        diet: constraints.diet,
        exclusions: constraints.exclude_allergens,
        budget: constraints.max_total,
        exclusive: constraints.max_total_exclusive,
        eta: constraints.max_eta_minutes,
      };
      return plan.reason + ' Your cart is unchanged. Show eligible ' + bundle.lines[0].query + ' options on their own?';
    }
    return edit({ items: plan.items, constraints }, 'I added the requested dishes together. ');
  }

  // A screen reference is explicit. Resolve IDs against the current authenticated
  // menus. Never trust a screen for pricing, eligibility or approval.
  const screen = t.match(
    /^(?:add (?:the )?|the )?(first|second|third|fourth|pehla|dusra|doosra|teesra)(?: dish| one| wala)? (?:shown here|on (?:this|the) (?:page|screen|menu)|on screen|yahan se)$/,
  );
  const compare =
    /^(?:compare these(?: dishes| options)?|which of these is best(?: for me)?|is mein se kya lu|inme se kya lu)$/.test(
      t,
    );
  if (screen || compare) {
    const pos = screen ? [...ordinals, 'pehla', 'dusra', 'doosra', 'teesra'].indexOf(screen[1]) : 0;
    const list = input.visible ?? [];
    const requested = screen ? [list[[0, 1, 2, 3, 0, 1, 1, 2][pos]]].filter(Boolean) : list.slice(0, 4);
    if (!requested.length) return 'Open the dish list first, or tell me the dish name.';
    const choices: Offer[] = [];
    const requestedDiet = rememberedLimits.diet;
    const excluded = rememberedLimits.exclude_allergens;
    const warning = new Set<string>();
    for (const restaurant_id of new Set(requested.map((x) => x.restaurant_id))) {
      const menu = await tools.call('get_menu', { restaurant_id, eligible_only: true, exclude_allergens: excluded });
      menu.applied_policy.unverified_allergens.forEach((a) => warning.add(a));
      if (!menu.restaurant.accepting_orders) continue;
      for (const d of menu.dishes) {
        if (
          (requestedDiet === 'veg' && d.veg_type !== 'veg') ||
          (requestedDiet === 'jain' && (!d.jain_friendly || d.veg_type !== 'veg')) ||
          (requestedDiet === 'eggetarian' && d.veg_type === 'nonveg')
        )
          continue;
        const total = cart.total + d.price;
        if (
          [cart.constraints, s.limits].some(
            (c) =>
              c &&
              ((c.max_total && (c.max_total_exclusive ? total >= c.max_total : total > c.max_total)) ||
                (c.max_eta_minutes && (d.eta_minutes === null || d.eta_minutes > c.max_eta_minutes))),
          )
        )
          continue;
        if (d.eligible && requested.some((x) => x.restaurant_id === restaurant_id && x.dish_id === d.dish_id))
          choices.push({ ...d, restaurant: menu.restaurant.name });
      }
    }
    if (warning.size)
      return 'The catalogue cannot verify these allergens: ' + [...warning].join(', ') + '. Your bag is unchanged.';
    if (!choices.length) return 'Those items are unavailable or do not match your profile. Your bag is unchanged.';
    if (screen && t.startsWith('add ') && !input.text.includes('?'))
      return edit({ dish_id: choices[0].dish_id, constraints: rememberedLimits });
    const ranked = choices
      .filter(
        (d) =>
          (cart.budget_remaining === null || d.price <= cart.budget_remaining) &&
          (!cart.restaurant || d.restaurant_id === cart.restaurant.restaurant_id),
      )
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (!ranked.length) return 'No match for the current restaurant and remaining budget. Your bag is unchanged.';
    s.offers = exchange.options = ranked;
    s.portion = 1;
    delete s.search;
    return (
      'Among the displayed choices, ' +
      ranked[0].name +
      ' leads on rating (' +
      ranked[0].rating +
      '/5). ' +
      ranked.map((d) => d.name + ' ' + money(d.price) + ' · spice ' + d.spice_level + '/5').join(' · ')
    );
  }
  const capped = t.match(
    /^(ek|do|teen|[1-9]|[1-4][0-9]|50) kar do,? (?:but|lekin) (?:total )?₹?([1-9][0-9]{0,5}) se (?:upar|zyada) nahi(?: jaana| jana| hona)? chahiye$/,
  );
  if (capped && !input.text.includes('?')) {
    if (cart.items.length !== 1) return 'Which dish should I change? Please include the quantity and budget.';
    const quantity = ({ ek: 1, do: 2, teen: 3 } as Record<string, number>)[capped[1]] ?? Number(capped[1]);
    const cap = Number(capped[2]);
    const prior = cart.constraints.max_total;
    const tighter = prior !== null && prior <= cap;
    return edit({
      operation: 'set_quantity',
      line_id: cart.items[0].line_id,
      quantity,
      constraints: {
        max_total: tighter ? prior : cap,
        max_total_exclusive: tighter && cart.constraints.max_total_exclusive,
      },
    });
  }
  const reference = t.match(/^(?:add |the |add the )?(first|second|third|fourth)(?: one)?$/);
  const hindiChoice = /^(?:pehla|pehle) wala nahi[n]?,? (?:doosra|dusra)(?: wala)?$/.test(t);
  const selection = hindiChoice ? 2 : reference ? ordinals.indexOf(reference[1]) + 1 : 0;
  // A price reply changes only the pending search. It never authorizes a purchase.
  const priceReply =
    !changed &&
    question?.budget &&
    t.match(/^(?:(under|below|up to|within|max)\s*)?(?:₹|rs\.?)?\s*(\d{1,6}(?:\.\d{1,2})?)(?: rupees)?$/);
  const revised =
    priceReply && Number(priceReply[2]) > 0
      ? {
          ...question,
          action: 'browse' as const,
          budget: Number(priceReply[2]),
          exclusive: /^(under|below)$/.test(priceReply[1] ?? ''),
        }
      : undefined;
  const itemReply = t.replace(/^the /, '').replace(/ wala$/, '');
  const editQuestion = question && ['quantity', 'remove', 'swap'].includes(question.action) ? question : undefined;
  const namedReply =
    editQuestion && !input.text.includes('?') && cart.items.some((line) => nameMentions(line.name, [itemReply]))
      ? { ...editQuestion, target: itemReply }
      : undefined;
  const quantityReply =
    editQuestion?.action === 'quantity' &&
    editQuestion.lineId &&
    !input.text.includes('?') &&
    /^(?:\d+|one|two|three|four|five|ten|ek|do|teen)$/.test(t);
  const counts: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, ek: 1, do: 2, teen: 3 };
  const quantity = quantityReply ? Number(t) || counts[t] : undefined;
  if (quantityReply && (!quantity || quantity > 50)) {
    s.question = editQuestion;
    return 'How many would you like, from 1 to 50?';
  }
  const resolvedEdit = quantityReply ? { ...editQuestion!, quantity } : namedReply;
  let i: Intent = context
    ? { action: 'browse' }
    : (resolvedEdit ??
      revised ??
      (alternative
        ? question!
        : selection
          ? { action: 'add', index: selection }
          : await interpret(
              input.text,
              {
                options: s.offers?.map((d) => d.name),
                cart: cart.items.map((l) => ({
                  name: l.name,
                  quantity: l.quantity,
                })),
                question: question?.action,
              },
              emit,
              skipModel,
            )));
  if (i.action === 'reject') return 'Okay, no order placed. Your cart is unchanged.';
  if (i.action === 'clarify') {
    if (/^(?:make|set the quantity|change the quantity)/.test(t) && cart.items.length) {
      return 'Which dish and quantity would you like to change?';
    }
    return 'What dish or cuisine would you like?';
  }
  if (i.action === 'preview') return preview(cart);
  if (i.action === 'clear') return edit({ operation: 'clear' });
  if (i.action === 'track' || i.action === 'cancel') {
    const active = orders.filter((o) => !['CANCELLED', 'DELIVERED'].includes(o.status));
    const id =
      t.match(/\bord_[a-z0-9]+\b/)?.[0] ??
      (active.length === 1 ? active[0].order_id : active.length === 0 ? orders[0]?.order_id : undefined);
    if (!id)
      return orders.length ? 'Which order? Please include the order ID from your history.' : 'There are no orders yet.';
    if (i.action === 'cancel') {
      const r = await tools.call('cancel_order', { order_id: id });
      return 'Cancelled order ' + r.order_id + '.';
    }
    const r = await tools.call('track_order', { order_id: id });
    exchange.order = r.order_id;
    return r.restaurant.name + ' · ' + r.status.toLowerCase().replaceAll('_', ' ') + '.';
  }
  const followup =
    !!s.search &&
    /\b(cheaper|also|instead|same|those|these|faster|less spicy|what about|anything else|more|different|another|next|only|without|under|make that|aur|sasta|bina|kam teekha|alag|naye|naya|dusre|doosre)\b/.test(
      t,
    );
  if (followup && !i.index && ['browse', 'add'].includes(i.action)) {
    const old = s.search!;
    i = {
      ...old,
      ...Object.fromEntries(Object.entries(i).filter(([, v]) => v !== undefined)),
      exclusions: [...new Set([...(old.exclusions ?? []), ...(i.exclusions ?? [])])],
      minSpice: i.maxSpice !== undefined ? undefined : (i.minSpice ?? old.minSpice),
      maxSpice: i.minSpice !== undefined ? undefined : (i.maxSpice ?? old.maxSpice),
    };
  }
  const constraints = limits(i, rememberedLimits);
  if (i.action === 'swap' && i.lessSpicy && !cart.items.length && s.offers?.length) {
    const milder = s.offers.filter((d) => d.spice_level < s.offers![0].spice_level);
    if (!milder.length) return 'None of those options is milder. Want to search for mild dishes?';
    s.offers = exchange.options = milder;
    return i.hinglish
      ? 'Yeh kam teekha hai. Kaunsa chahiye?'
      : 'These options are milder than the first. Which one would you like?';
  }
  if (['quantity', 'remove', 'swap'].includes(i.action)) {
    if (!cart.items.length) return 'Which dish should I use? Your cart is empty.';
    const candidates = cart.items.filter((l) =>
      l.name
        .toLowerCase()
        .split(/\W+/)
        .some((w) => w.length >= 3 && t.split(/\W+/).includes(w)),
    );
    const target = i.target?.toLowerCase();
    const explicit = target && !/^(it|that|them|one|item|dish|the dish)$/.test(target) && t.includes(target);
    const namedEdit = t.match(
      /^(?:remove|delete|swap|replace|switch|hatao)\s+(?:the\s+)?(.+?)(?:\s+(?:for|with|from)\s+.*)?$/,
    )?.[1];
    if (
      namedEdit &&
      !/^(it|that|this|that one|this one|my item|the item|item|dish|one)$/.test(namedEdit) &&
      !candidates.length &&
      !explicit
    )
      return 'Which cart item do you mean?';
    const targeted = explicit ? cart.items.filter((l) => nameMentions(l.name, [target])) : candidates;
    const pinned =
      !explicit && question?.action === i.action && question.lineId
        ? cart.items.find((l) => l.line_id === question.lineId)
        : undefined;
    const line =
      targeted.length === 1
        ? targeted[0]
        : (pinned ?? (cart.items.length === 1 && !explicit ? cart.items[0] : undefined));
    if (!line) {
      s.question = i;
      return 'Which item do you mean, ' + cart.items.map((l) => l.name).join(' or ') + '?';
    }
    if (i.action === 'remove') return edit({ operation: 'remove', line_id: line.line_id });
    if (i.action === 'quantity') {
      if (!i.quantity) {
        s.question = { ...i, lineId: line.line_id };
        return 'How many would you like? Say “make it two”, for example.';
      }
      return edit({
        operation: 'set_quantity',
        line_id: line.line_id,
        quantity: i.quantity,
        constraints,
      });
    }
    const lower = /less spicy|milder|kam teekha/.test(t) || i.lessSpicy;
    if (lower && line.spice_level === 0) return 'This dish is already at the lowest spice level. Keep it?';
    if (!lower && !i.query) return 'What would you like to swap it for?';
    const menu = await tools.call('get_menu', {
      restaurant_id: cart.restaurant!.restaurant_id,
      eligible_only: true,
      query: i.query || undefined,
      max_spice: lower ? line.spice_level - 1 : i.maxSpice,
      exclude_allergens: constraints.exclude_allergens,
    });
    const other = menu.dishes
      .filter(
        (d) =>
          d.dish_id !== line.dish_id &&
          (!lower || d.spice_level < line.spice_level) &&
          (!constraints.max_eta_minutes || (d.eta_minutes !== null && d.eta_minutes <= constraints.max_eta_minutes)) &&
          (!constraints.diet ||
            constraints.diet === 'nonveg' ||
            (constraints.diet === 'jain'
              ? d.veg_type === 'veg' && d.jain_friendly
              : constraints.diet === 'veg'
                ? d.veg_type === 'veg'
                : d.veg_type !== 'nonveg')) &&
          totalFits(
            cart.total - line.line_total + d.price * line.quantity,
            constraints.max_total,
            constraints.max_total_exclusive,
          ) &&
          totalFits(cart.total - line.line_total + d.price * line.quantity, cart.budget_limit),
      )
      .sort((a, b) => b.rating - a.rating)[0];
    if (!other) return 'No eligible swap at this restaurant. Your cart is unchanged. Try another dish?';
    return edit(
      {
        operation: 'replace',
        line_id: line.line_id,
        dish_id: other.dish_id,
        constraints,
      },
      'Swapped ' + line.name + ' for ' + other.name + '. ',
    );
  }
  if (i.action === 'repeat') {
    if (!usual) return 'I need two matching delivered orders to suggest a usual. What sounds good?';
    const menu = await tools.call('get_menu', {
      restaurant_id: usual.restaurant,
      eligible_only: true,
    });
    const item = menu.dishes.find((d) => d.dish_id === usual.dish);
    if (!item) return 'Your usual is currently unavailable or conflicts with your profile. Try another dish?';
    return edit({ dish_id: item.dish_id, constraints });
  }
  if (i.index) {
    if (changed) return stale;
    const chosen = s.offers?.[i.index - 1];
    if (!chosen) return 'Which dish would you like? Ask me to show options first.';
    if (
      (i.minSpice !== undefined && chosen.spice_level < i.minSpice) ||
      (i.maxSpice !== undefined && chosen.spice_level > i.maxSpice)
    )
      return 'That option does not match the requested spice level. Would you like different options?';
    return edit({
      dish_id: chosen.dish_id,
      quantity: i.quantity ?? s.portion ?? 1,
      constraints,
    });
  }
  const qty = i.quantity ?? 1;
  const wantDifferent = /\b(more|different|another|else|other|next|aur|alag|naye|naya|dusre|doosre)\b/.test(t);
  async function search(query?: string) {
    const result = await tools.call('search_restaurants', {
      query,
      diet: constraints.diet,
      veg_type: i.vegType,
      exclude_allergens: constraints.exclude_allergens,
      min_spice: i.minSpice,
      max_spice: i.maxSpice,
      max_price: constraints.max_total,
      max_price_exclusive: constraints.max_total_exclusive,
      max_eta_minutes: constraints.max_eta_minutes,
      limit: 20,
      dishes_per_restaurant: 25,
    });
    const ranked = result.results
      .flatMap((r) => r.matching_dishes.map((d) => ({ ...d, restaurant: r.name })))
      .filter((d) => {
        if (cart.restaurant && cart.restaurant.restaurant_id !== d.restaurant_id) return false;
        // A cuisine or restaurant can match a search token even when the dish doesn't.
        const named = query
          ?.toLowerCase()
          .match(
            /\b(?:chicken|biryani|biryanis|paneer|prawn|egg|rice|dosa|idli|pizza|burger|lassi|samosa|paratha|noodles|thali|naan|dal|roll|wrap|pasta|curry)\b/g,
          );
        if (named?.some((word) => !d.name.toLowerCase().includes(word.replace(/s$/, '')))) return false;
        return totalFits(cart.total + qty * d.price, constraints.max_total, constraints.max_total_exclusive);
      })
      .sort((a, b) => b.rating - a.rating || Number(a.eta_minutes) - Number(b.eta_minutes) || a.price - b.price);
    if (/cheaper|cheapest|lowest price/.test(t)) ranked.sort((a, b) => a.price - b.price);
    if (/fastest|faster|quickest/.test(t)) ranked.sort((a, b) => Number(a.eta_minutes) - Number(b.eta_minutes));
    if (wantDifferent && s.seenIds?.length) {
      const seen = new Set(s.seenIds);
      const unseen = ranked.filter((d) => !seen.has(d.dish_id));
      if (unseen.length) ranked.splice(0, ranked.length, ...unseen, ...ranked.filter((d) => seen.has(d.dish_id)));
    }
    const affordable = ranked.filter(
      (d) =>
        result.applied_policy.budget_limit === null || cart.total + d.price * qty <= result.applied_policy.budget_limit,
    );
    return { result, ranked, affordable };
  }
  const { result, ranked, affordable } = await search(i.query || undefined);
  const pool = affordable.length ? affordable : ranked;
  let reason = '';
  if (context && affordable.length) {
    const key = [context.match, context.meal].find((k) => pool.some((d) => preferred(d.name, k)));
    if (key) {
      pool.sort((a, b) => Number(preferred(b.name, key)) - Number(preferred(a.name, key)));
      reason =
        context.label +
        ' · ' +
        (key === context.meal ? 'I put ' + key.toLowerCase() + ' picks first. ' : 'I put ' + key + ' first. ');
    }
  }
  const seenDish = new Set<string>();
  const uniquePool = pool.filter((d) => {
    const k = d.restaurant_id + '::' + d.name.trim().toLowerCase();
    if (seenDish.has(k)) return false;
    seenDish.add(k);
    return true;
  });
  const options = uniquePool.slice(0, 3);
  // Dishes with unverifiable allergens cannot become offers. Say so
  const unverified = result.applied_policy.unverified_allergens;
  if (unverified.length) {
    delete s.offers;
    delete s.seenIds;
    delete s.seenNames;
    delete s.limits;
    delete s.search;
    return (
      'The catalogue cannot verify these allergens: ' +
      unverified.join(', ') +
      '. I can’t recommend or add dishes with those exclusions. Nothing was ordered.'
    );
  }
  const dietNote = result.notes.find((n) => n.includes('Food preferences') || n.includes('looser than your profile diet'));
  delete s.offers;
  delete s.limits;
  delete s.search;
  if (!options.length) {
    if (dietNote) return dietNote;
    s.question = { ...i, action: 'browse', query: undefined, index: undefined };
    const relaxable = (filter: string) => result.notes.some((n) => n.startsWith('Relaxing ' + filter + ' '));
    const subject = i.query || 'dish';
    if (i.query && i.budget) {
      const price = (i.exclusive ? 'under ' : 'up to ') + money(i.budget);
      if (!(await search()).ranked.length) {
        s.question = { ...i, action: 'clarify', index: undefined };
        return 'I found no eligible dishes ' + price + ' with your current filters. What budget would you like to try?';
      }
      return 'No eligible ' + subject + ' matches ' + price + '. Should I show other dishes at the same price limit?';
    }
    if (i.eta && relaxable('max_eta_minutes') && !cart.constraints.max_eta_minutes) {
      s.question = { ...i, action: 'browse', eta: undefined, index: undefined };
      return 'I found matches only beyond ' + i.eta + ' minutes. Show them without the time limit?';
    }
    if (relaxable('min_spice/max_spice')) {
      s.question = {
        ...i,
        action: 'browse',
        minSpice: undefined,
        maxSpice: undefined,
        index: undefined,
      };
      return 'The spice level rules out every match. Show other spice levels?';
    }
    // Verify the alternative before mentioning it. Assent opens a list only.
    const parts = i.query?.toLowerCase().split(/\s+/) ?? [];
    const related =
      parts.length > 1
        ? parts.find((w) => /^(paneer|chicken|biryani|rice|dosa|noodles|pizza|pasta)$/.test(w))
        : undefined;
    if (related) {
      const nearby = await search(related);
      const example = nearby.affordable[0] ?? nearby.ranked[0];
      if (example) {
        s.question = {
          ...i,
          action: 'browse',
          query: related,
          index: undefined,
        };
        const total = cart.total + example.price * qty;
        const budget = nearby.result.applied_policy.budget_limit;
        const warning =
          budget !== null && total > budget ? ' That exceeds your ' + money(budget) + ' default budget.' : '';
        return (
          'No eligible match for ' +
          subject +
          '. ' +
          qty +
          ' × ' +
          example.name +
          ' would bring the cart to ' +
          money(total) +
          '.' +
          warning +
          ' Show ' +
          related +
          ' alternatives?'
        );
      }
    }
    const unsafe = result.notes.find((n) => n.includes('conflict'));
    if (unsafe) return unsafe + ' Would you like an eligible alternative?';
    if (i.query)
      return (
        'I couldn’t find ' +
        (qty > 1 ? qty + ' portions of ' : '') +
        i.query +
        ' matching your preferences' +
        (cart.restaurant ? ' at ' + cart.restaurant.name : ' in your city') +
        (i.budget ? '. Show other dishes at the same price limit?' : '. Would you like another dish?')
      );
    delete s.question;
    return i.hinglish
      ? 'Koi match nahi mila. Kaunsi dish chahiye?'
      : 'Nothing matches those limits. Which preference would you like to change?';
  }
  if (i.action === 'add') {
    const d = options[0];
    return edit(
      { dish_id: d.dish_id, quantity: qty, constraints },
      (i.hinglish ? 'Yeh mila: ' : 'I picked ') + d.name + ' (' + d.rating + '★, ' + d.eta_minutes + ' min). ',
    );
  }
  s.search = i;
  s.offers = exchange.options = options;
  s.seenIds = [...new Set([...(s.seenIds ?? []), ...options.map((d) => d.dish_id)])].slice(-30);
  s.seenNames = [...new Set([...(s.seenNames ?? []), ...options.map((d) => d.name)])].slice(-15);
  s.portion = qty;
  s.limits = constraints;
  return (
    (dietNote ? dietNote + ' ' : '') +
    reason +
    (i.hinglish ? 'Yeh options mile. Kaunsa chahiye?' : 'Here are my top picks. Which one would you like?') +
    (qty > 1 ? ' Prices are per portion for ' + qty + ' servings.' : '')
  );
}
