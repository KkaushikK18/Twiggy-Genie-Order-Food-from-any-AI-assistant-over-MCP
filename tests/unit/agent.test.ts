import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartView, Exchange } from '@twiggy/contracts';
import { detectReplyLanguage, normalizeSearchInput, pickOffers, runAgent } from '../../apps/server/src/genie/agent.js';
import type { State } from '../../apps/server/src/genie/controller.js';
import { Denied, type Tools } from '../../apps/server/src/genie/tools.js';

function emptyCart(): CartView {
  return {
    cart_id: '00000000-0000-4000-8000-000000000001',
    version: 1,
    restaurant: null,
    items: [],
    item_count: 0,
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    currency: 'INR',
    budget_limit: 500,
    budget_remaining: 500,
    eta_minutes: null,
    constraints: {
      max_total: null,
      max_total_exclusive: false,
      exclude_allergens: [],
      diet: null,
      max_eta_minutes: null,
      over_budget_acknowledged: false,
    },
    warnings: [],
    blocking_issues: [],
    checkout_eligible: false,
  };
}

function makeTools(impl: Record<string, (args: Record<string, unknown>) => unknown>): Tools {
  return {
    count: 0,
    call: vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
      if (!(name in impl)) throw new Error('unexpected tool ' + name);
      return impl[name](args);
    }),
  } as unknown as Tools;
}

function jsonResp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Gemini conversational agent', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('calls search_restaurants with veg_type=nonveg and writes a natural reply grounded in tool results', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const dish = {
      dish_id: 'D0100',
      restaurant_id: 'R010',
      name: 'Chicken Chettinad',
      veg_type: 'nonveg',
      jain_friendly: false,
      spice_level: 4,
      allergens: [],
      price: 320,
      prep_minutes: 15,
      eta_minutes: 25,
      rating: 4.8,
      eligible: true,
      blocked_reasons: [],
      warnings: [],
    };
    const tools = makeTools({
      search_restaurants: () => ({
        results: [
          {
            restaurant_id: 'R010',
            name: 'Spice House 10',
            city: 'Bengaluru',
            cuisine: 'South Indian',
            rating: 4.7,
            price_band: 2,
            open_now: true,
            accepting_orders: true,
            open_hours: '10:00-23:00',
            distance_km: 2,
            travel_minutes: 10,
            about: null,
            about_withheld: false,
            matching_dishes: [dish],
            matching_dish_count: 1,
          },
        ],
        total_restaurants: 1,
        next_cursor: null,
        applied_policy: {
          diet: 'nonveg',
          allowed_veg_types: ['veg', 'egg', 'nonveg'],
          jain_required: false,
          excluded_allergens: [],
          unverified_allergens: [],
          budget_limit: 500,
        },
        notes: [],
      }),
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'search_restaurants', args: { veg_type: 'nonveg' } } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 30 },
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Found a fiery pick: Chicken Chettinad from Spice House 10 is highly rated at 4.8.' }],
              },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const state: State = { history: [], ids: [] };
    const exchange: Exchange = { id: 't1', text: 'show nonveg', answer: '', tools: [] };
    const emit = vi.fn();
    const res = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000099', revision: 0, text: 'show nonveg' },
      emptyCart(),
      exchange,
      tools,
      emit,
      () => {},
      { diet: 'nonveg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    expect(res.answer).toContain('Chicken Chettinad');
    expect(exchange.options?.map((d) => d.dish_id)).toEqual(['D0100']);
    expect(state.seenIds).toEqual(['D0100']);
    expect(tools.call).toHaveBeenCalledWith('search_restaurants', { veg_type: 'nonveg' });
    expect(emit).toHaveBeenCalledWith('model.completed', expect.objectContaining({ steps: 2 }));
    // Empty/default noise fields are stripped from the tool response while real facts stay intact.
    const secondPayload = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    const toolResult = JSON.stringify(secondPayload.contents.at(-1).parts[0].functionResponse.response);
    expect(toolResult).not.toContain('blocked_reasons');
    expect(toolResult).not.toContain('about_withheld');
    expect(toolResult).not.toContain('open_now');
    expect(toolResult).toContain('Chicken Chettinad');
    expect(toolResult).toContain('eta_minutes');
    // Tool declarations never expose place_order.
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const toolNames = body.tools[0].functionDeclarations.map((d: { name: string }) => d.name);
    expect(toolNames).not.toContain('place_order');
    expect(toolNames).toContain('preview_order');
  });

  it('strips confirmation_id from preview_order before sending it back to Gemini and blocks place_order', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const cart = { ...emptyCart(), item_count: 1, total: 240 };
    const save = vi.fn();
    const tools = makeTools({
      preview_order: () => ({
        confirmation_id: 'cnf_secret_never_leak',
        next_action: 'wait_for_user',
        cart_version: 1,
        restaurant: { restaurant_id: 'R001', name: 'Test Kitchen', city: 'Bengaluru' },
        items: [],
        subtotal: 240,
        delivery_fee: 0,
        taxes: 0,
        total: 240,
        currency: 'INR',
        delivery_address: 'City centre',
        eta_minutes: 25,
        requires_extra_confirmation: false,
        extra_confirmation_reasons: [],
        warnings: [],
        expires_at: '2026-12-24T20:00:00.000Z',
      }),
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { functionCall: { name: 'preview_order', args: {} } },
                  { functionCall: { name: 'place_order', args: { confirmation_id: 'cnf_fake' } } },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'Here is your review card. Reply yes to confirm.' }] },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const state: State = { history: [], ids: [] };
    const exchange: Exchange = { id: 't2', text: 'preview', answer: '', tools: [] };
    const res = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000098', revision: 3, text: 'preview' },
      cart,
      exchange,
      tools,
      vi.fn(),
      save,
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'cnf_secret_never_leak', revision: 4 }));
    const secondBody = String(fetchMock.mock.calls[1][1].body);
    expect(secondBody).not.toContain('cnf_secret_never_leak');
    expect(secondBody).toContain('TOOL_NOT_ALLOWED');
  });

  it('blocks cancel_order unless the user asked to cancel', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const tools = makeTools({});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'cancel_order', args: { order_id: 'ord_123' } } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'I did not cancel anything.' }] } },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000097', revision: 0, text: 'show me dosa' },
      emptyCart(),
      { id: 't3', text: 'show me dosa', answer: '', tools: [] },
      tools,
      vi.fn(),
      () => {},
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    expect(tools.call).not.toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[1][1].body)).toContain('CONFIRMATION_REQUIRED');
  });

  it('returns fallback when Gemini fails before any mutation, and recovered after a mutation', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    // Case 1: timeout before mutation -> fallback
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error(), { name: 'TimeoutError' })));
    const r1 = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000096', revision: 0, text: 'hi' },
      emptyCart(),
      { id: 't4', text: 'hi', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      () => {},
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(r1.status).toBe('fallback');

    // Case 2: timeout AFTER add_to_cart -> recovered (never replays mutation!)
    const updatedCart: CartView = {
      ...emptyCart(),
      version: 2,
      item_count: 1,
      subtotal: 180,
      total: 180,
      items: [
        {
          line_id: 'ln_1',
          dish_id: 'D0001',
          name: 'Masala Dosa',
          quantity: 1,
          unit_price: 180,
          line_total: 180,
          veg_type: 'veg',
          jain_friendly: false,
          spice_level: 2,
          allergens: [],
          prep_minutes: 15,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResp({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ functionCall: { name: 'add_to_cart', args: { dish_id: 'D0001', quantity: 1 } } }],
                },
              },
            ],
          }),
        )
        .mockRejectedValue(Object.assign(new Error(), { name: 'TimeoutError' })),
    );
    const r2 = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000095', revision: 0, text: 'add dosa' },
      emptyCart(),
      { id: 't5', text: 'add dosa', answer: '', tools: [] },
      makeTools({ add_to_cart: () => ({ cart: updatedCart }) }),
      vi.fn(),
      () => {},
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(r2.status).toBe('recovered');
    expect(r2.answer).toContain('1 item');
    expect(r2.answer).toContain('₹180');
  });

  it('captures BUDGET_EXCEEDED override flow cleanly without mutating cart', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const tools = makeTools({
      add_to_cart: () => {
        throw new Denied({
          code: 'BUDGET_EXCEEDED',
          message: 'Above default budget',
          retryable: false,
          next_actions: [],
          details: { can_override_default_budget: true, resulting_total: 900 },
        });
      },
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResp({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        name: 'add_to_cart',
                        args: { dish_id: 'D0001', quantity: 3, allow_over_budget: true },
                      },
                    },
                  ],
                },
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResp({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'That is over your default budget. Tap Review the higher total to continue.' }] },
              },
            ],
          }),
        ),
    );
    const state: State = { history: [], ids: [] };
    const exchange: Exchange = { id: 't6', text: 'add 3', answer: '', tools: [] };
    const res = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000094', revision: 0, text: 'add 3' },
      emptyCart(),
      exchange,
      tools,
      vi.fn(),
      () => {},
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    // allow_over_budget from Gemini is always stripped.
    expect((tools.call as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toHaveProperty('allow_over_budget');
    expect(exchange.actions).toEqual(['ALLOW_OVER_BUDGET']);
    expect(state.override).toMatchObject({ dish_id: 'D0001', quantity: 3 });
  });

  it('persists browse constraints and dish names across turns and merges them into add_to_cart', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const dish = {
      dish_id: 'D0042',
      restaurant_id: 'R002',
      name: 'Spicy Paneer Tikka',
      veg_type: 'veg',
      jain_friendly: false,
      spice_level: 4,
      allergens: ['dairy'],
      price: 250,
      prep_minutes: 15,
      eta_minutes: 25,
      rating: 4.6,
      eligible: true,
      blocked_reasons: [],
      warnings: [],
    };
    const updatedCart: CartView = {
      ...emptyCart(),
      version: 2,
      item_count: 1,
      subtotal: 250,
      total: 250,
      items: [
        {
          line_id: 'ln_42',
          dish_id: 'D0042',
          name: 'Spicy Paneer Tikka',
          quantity: 1,
          unit_price: 250,
          line_total: 250,
          veg_type: 'veg',
          jain_friendly: false,
          spice_level: 4,
          allergens: ['dairy'],
          prep_minutes: 15,
        },
      ],
    };

    const tools = makeTools({
      search_restaurants: () => ({
        results: [
          {
            restaurant_id: 'R002',
            name: 'Tandoor Hub',
            city: 'Bengaluru',
            cuisine: 'North Indian',
            rating: 4.5,
            price_band: 2,
            open_now: true,
            accepting_orders: true,
            open_hours: '10:00-23:00',
            distance_km: 2,
            travel_minutes: 10,
            about: null,
            about_withheld: false,
            matching_dishes: [dish],
            matching_dish_count: 1,
          },
        ],
        total_restaurants: 1,
        next_cursor: null,
        applied_policy: {
          diet: 'veg',
          allowed_veg_types: ['veg'],
          jain_required: false,
          excluded_allergens: ['peanut'],
          unverified_allergens: [],
          budget_limit: 500,
        },
        notes: [],
      }),
      add_to_cart: () => ({ cart: updatedCart }),
      preview_order: () => ({
        confirmation_id: 'cnf_turn2',
        next_action: 'wait_for_user',
        cart_version: 2,
        restaurant: { restaurant_id: 'R002', name: 'Tandoor Hub', city: 'Bengaluru' },
        items: [],
        subtotal: 250,
        delivery_fee: 0,
        taxes: 0,
        total: 250,
        currency: 'INR',
        delivery_address: 'City centre',
        eta_minutes: 25,
        requires_extra_confirmation: false,
        extra_confirmation_reasons: [],
        warnings: [],
        expires_at: '2026-12-24T21:00:00.000Z',
      }),
    });

    const fetchMock = vi
      .fn()
      // Turn 1: browse with explicit limits
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      name: 'search_restaurants',
                      args: {
                        diet: 'veg',
                        max_price: 300,
                        max_price_exclusive: true,
                        max_eta_minutes: 30,
                        exclude_allergens: ['peanut'],
                      },
                    },
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'Try Spicy Paneer Tikka from Tandoor Hub.' }] } },
          ],
        }),
      )
      // Turn 2: user says "the first one", Gemini omits constraints on add_to_cart
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'add_to_cart', args: { dish_id: 'D0042', quantity: 1 } } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'preview_order', args: {} } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'Added! Check the preview card and reply yes to confirm.' }] } },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const state: State = { history: [], ids: [], cartId: emptyCart().cart_id, version: emptyCart().version };
    const t1 = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000093', revision: 0, text: 'spicy veg under 300 in 30 min, no peanuts' },
      emptyCart(),
      { id: 't7', text: 'spicy veg under 300 in 30 min, no peanuts', answer: '', tools: [] },
      tools,
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: ['peanut'], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(t1.status).toBe('answered');
    expect(state.seenNames).toEqual(['Spicy Paneer Tikka']);
    expect(state.limits).toEqual({
      diet: 'veg',
      exclude_allergens: ['peanut'],
      max_total: 300,
      max_total_exclusive: true,
      max_eta_minutes: 30,
    });

    const save = vi.fn();
    const t2 = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000092', revision: 1, text: 'the first one' },
      emptyCart(),
      { id: 't8', text: 'the first one', answer: '', tools: [] },
      tools,
      vi.fn(),
      save,
      { diet: 'veg', allergens: ['peanut'], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(t2.status).toBe('answered');
    // Turn 2 context carries active_constraints and recent_shown_dish_names
    const turn2UserPrompt = String(JSON.parse(String(fetchMock.mock.calls[2][1].body)).contents.at(-1).parts[0].text);
    expect(turn2UserPrompt).toContain('"recent_shown_dish_names":["Spicy Paneer Tikka"]');
    expect(turn2UserPrompt).toContain('"active_constraints"');
    // Even though Gemini omitted constraints, the server merged turn-1 limits into add_to_cart
    expect((tools.call as ReturnType<typeof vi.fn>).mock.calls[1][1]).toMatchObject({
      dish_id: 'D0042',
      quantity: 1,
      constraints: {
        diet: 'veg',
        exclude_allergens: ['peanut'],
        max_total: 300,
        max_total_exclusive: true,
        max_eta_minutes: 30,
      },
    });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'cnf_turn2', revision: 2 }));
    expect(state.limits).toBeUndefined();
  });

  it('clears remembered limits and shown history on cart clear and clears stale review if mutated after preview', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const cart = { ...emptyCart(), version: 2, item_count: 1, total: 180 };
    const cleared = { ...emptyCart(), version: 3 };
    const tools = makeTools({
      preview_order: () => ({
        confirmation_id: 'cnf_stale',
        next_action: 'wait_for_user',
        cart_version: 2,
        restaurant: { restaurant_id: 'R001', name: 'Test Kitchen', city: 'Bengaluru' },
        items: [],
        subtotal: 180,
        delivery_fee: 0,
        taxes: 0,
        total: 180,
        currency: 'INR',
        delivery_address: 'City centre',
        eta_minutes: 25,
        requires_extra_confirmation: false,
        extra_confirmation_reasons: [],
        warnings: [],
        expires_at: '2026-12-24T21:00:00.000Z',
      }),
      add_to_cart: () => ({ cart: cleared }),
    });
    const save = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResp({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    { functionCall: { name: 'preview_order', args: {} } },
                    { functionCall: { name: 'add_to_cart', args: { operation: 'clear' } } },
                  ],
                },
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResp({
            candidates: [{ content: { role: 'model', parts: [{ text: 'Cleared your bag.' }] } }],
          }),
        ),
    );
    const state: State = {
      history: [],
      ids: [],
      cartId: cart.cart_id,
      version: cart.version,
      limits: { max_total: 300 },
      seenIds: ['D0001'],
      seenNames: ['Masala Dosa'],
    };
    const res = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000091', revision: 1, text: 'clear my cart' },
      cart,
      { id: 't9', text: 'clear my cart', answer: '', tools: [] },
      tools,
      vi.fn(),
      save,
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(res.status).toBe('answered');
    expect(save).toHaveBeenLastCalledWith(undefined);
    expect(state.review).toBeUndefined();
    expect(state.limits).toBeUndefined();
    expect(state.seenIds).toBeUndefined();
    expect(state.seenNames).toBeUndefined();
  });

  it('allows up to 6 model steps and includes key agent-quality guidance in system prompt', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const tools = makeTools({
      view_cart: () => ({ cart: emptyCart() }),
    });
    const fetchMock = vi.fn();
    for (let i = 0; i < 5; i++) {
      fetchMock.mockResolvedValueOnce(
        jsonResp({
          candidates: [
            { content: { role: 'model', parts: [{ functionCall: { name: 'view_cart', args: {} } }] } },
          ],
        }),
      );
    }
    fetchMock.mockResolvedValueOnce(
      jsonResp({
        candidates: [
          { content: { role: 'model', parts: [{ text: 'All checked — your bag is empty.' }] } },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000090', revision: 0, text: 'check my bag' },
      emptyCart(),
      { id: 't10', text: 'check my bag', answer: '', tools: [] },
      tools,
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    expect(res.status).toBe('answered');
    expect(fetchMock).toHaveBeenCalledTimes(6);

    const systemText = String(JSON.parse(String(fetchMock.mock.calls[0][1].body)).systemInstruction.parts[0].text);
    expect(systemText).toContain('preview_order right away');
    expect(systemText).toContain('omit quantity');
    expect(systemText).toContain('spice_level=0');
    expect(systemText).toContain('EXACTLY ONE concise clarifying question');
    expect(systemText).toContain('Never ask the user to reply bare "yes"');
    expect(systemText).toContain('requires_extra_confirmation=true');
    expect(systemText).toContain('Never call add_to_cart for a dish the user didn’t ask for');
  });

  it('supports OpenAI provider via GENIE_PROVIDER=openai with identical safety guards', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-only');
    vi.stubEnv('OPENAI_MODEL', 'gpt-4.1-mini');

    const cart = { ...emptyCart(), item_count: 1, total: 240 };
    const save = vi.fn();
    const tools = makeTools({
      preview_order: () => ({
        confirmation_id: 'cnf_openai_secret',
        next_action: 'wait_for_user',
        cart_version: 1,
        restaurant: { restaurant_id: 'R001', name: 'Test Kitchen', city: 'Bengaluru' },
        items: [],
        subtotal: 240,
        delivery_fee: 0,
        taxes: 0,
        total: 240,
        currency: 'INR',
        delivery_address: 'City centre',
        eta_minutes: 25,
        requires_extra_confirmation: false,
        extra_confirmation_reasons: [],
        warnings: [],
        expires_at: '2026-12-24T23:00:00.000Z',
      }),
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({
          usage: { prompt_tokens: 120, completion_tokens: 25 },
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'preview_order', arguments: '{}' },
                  },
                  {
                    id: 'call_2',
                    type: 'function',
                    function: { name: 'place_order', arguments: '{"confirmation_id":"cnf_fake"}' },
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          usage: { prompt_tokens: 210, completion_tokens: 18 },
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Ready to review! Check the card and reply yes to confirm.',
              },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const emit = vi.fn();
    const res = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000089', revision: 4, text: 'preview' },
      cart,
      { id: 't11', text: 'preview', answer: '', tools: [] },
      tools,
      emit,
      save,
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.openai.com/v1/chat/completions');
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const names = firstBody.tools.map((t: { function: { name: string } }) => t.function.name);
    expect(names).not.toContain('place_order');
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'cnf_openai_secret', revision: 5 }));
    const secondBody = String(fetchMock.mock.calls[1][1].body);
    expect(secondBody).not.toContain('cnf_openai_secret');
    expect(secondBody).toContain('TOOL_NOT_ALLOWED');
    expect(emit).toHaveBeenCalledWith('model.completed', expect.objectContaining({ provider: 'openai', model: 'gpt-4.1-mini' }));
  });

  it('sends earlier_offers (deduped, capped, excluding shown_options), 10 history turns, temp 0.3, and intelligence rules for Gemini', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const makeOffer = (id: string, name: string, price: number, spice = 2) => ({
      dish_id: id,
      restaurant_id: 'R001',
      restaurant: 'Spice Hub',
      name,
      veg_type: 'veg' as const,
      jain_friendly: false,
      spice_level: spice,
      allergens: [],
      price,
      prep_minutes: 12,
      eta_minutes: 22,
      rating: 4.5,
      eligible: true,
      blocked_reasons: [],
      warnings: [],
    });

    const history: Exchange[] = Array.from({ length: 12 }, (_, i) => ({
      id: 'h' + i,
      text: 'user turn ' + i,
      answer: 'bot turn ' + i,
      tools: [],
      options:
        i === 8
          ? [makeOffer('D001', 'Paneer Tikka', 220, 3), makeOffer('D002', 'Dal Fry', 160, 1)]
          : i === 10
            ? [makeOffer('D002', 'Dal Fry', 160, 1), makeOffer('D003', 'Jeera Rice', 120, 0)]
            : i === 11
              ? [makeOffer('D004', 'Current Special', 280, 2)]
              : undefined,
    }));
    const state: State = {
      history,
      ids: [],
      cartId: emptyCart().cart_id,
      version: emptyCart().version,
      offers: [makeOffer('D004', 'Current Special', 280, 2)],
    };

    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResp({
        candidates: [{ content: { role: 'model', parts: [{ text: 'We can grab the Paneer Tikka from earlier.' }] } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await runAgent(
      state,
      { id: '00000000-0000-4000-8000-000000000088', revision: 12, text: 'what about that paneer earlier?' },
      emptyCart(),
      { id: 't12', text: 'what about that paneer earlier?', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.generationConfig.temperature).toBe(0.3);

    // 10 history exchanges (20 messages) + 1 current user turn = 21 contents.
    expect(body.contents).toHaveLength(21);
    const contentTexts = body.contents.slice(0, 20).map((c: { parts: { text: string }[] }) => c.parts[0].text);
    expect(contentTexts).not.toContain('user turn 0');
    expect(contentTexts).not.toContain('user turn 1');
    expect(contentTexts).toContain('user turn 2');
    expect(contentTexts).toContain('user turn 11');

    // Parse CURRENT_STATE JSON from the final user message.
    const lastText = String(body.contents.at(-1).parts[0].text);
    const jsonText = lastText.slice(lastText.indexOf('\n') + 1, lastText.indexOf('\n\nREPLY_LANGUAGE:'));
    const ctx = JSON.parse(jsonText);
    expect(ctx.reply_language).toBe('english');
    expect(lastText).toContain('REPLY_LANGUAGE: english');
    expect(lastText).toContain('100% of your reply in pure English ONLY');
    expect(ctx.shown_options.map((d: { dish_id: string }) => d.dish_id)).toEqual(['D004']);
    // Newest first, deduped (D002 once), D004 excluded because it is already in shown_options.
    expect(ctx.earlier_offers.map((d: { dish_id: string }) => d.dish_id)).toEqual(['D002', 'D003', 'D001']);
    expect(ctx.earlier_offers[0]).toEqual({
      dish_id: 'D002',
      name: 'Dal Fry',
      price: 160,
      restaurant: 'Spice Hub',
      restaurant_id: 'R001',
      spice_level: 1,
    });

    const systemText = String(body.systemInstruction.parts[0].text);
    expect(systemText).toContain('matching_dishes[].name');
    expect(systemText).toContain('kam teekha');
    expect(systemText).toContain('bina X');
    expect(systemText).toContain('X ke andar');
    expect(systemText).toContain('X tak');
    expect(systemText).toContain('visible_screen_dishes');
    expect(systemText).toContain('call get_menu once');
    expect(systemText).toContain('earlier_offers');
    expect(systemText).toContain('items: [...]');
    expect(systemText).toContain('result.notes');
    expect(systemText).toContain('NEVER diet or allergens');
    expect(systemText).toContain('tradeoffs');
  });

  it('caps earlier_offers at 12 items and sends 10 history turns with temp 0.3 for OpenAI', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-only');

    const makeOffer = (idx: number) => ({
      dish_id: 'D' + String(idx).padStart(4, '0'),
      restaurant_id: 'R001',
      restaurant: 'Mega Kitchen',
      name: 'Dish ' + idx,
      veg_type: 'veg' as const,
      jain_friendly: false,
      spice_level: 1,
      allergens: [],
      price: 100 + idx,
      prep_minutes: 10,
      eta_minutes: 20,
      rating: 4.4,
      eligible: true,
      blocked_reasons: [],
      warnings: [],
    });

    const history: Exchange[] = Array.from({ length: 12 }, (_, i) => ({
      id: 'oh' + i,
      text: 'openai user ' + i,
      answer: 'openai bot ' + i,
      tools: [],
      options:
        i >= 8
          ? [makeOffer(i * 4), makeOffer(i * 4 + 1), makeOffer(i * 4 + 2), makeOffer(i * 4 + 3)]
          : undefined,
    }));

    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResp({
        usage: { prompt_tokens: 150, completion_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: 'Got it, remembered those earlier picks.' } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await runAgent(
      { history, ids: [], cartId: emptyCart().cart_id, version: emptyCart().version },
      { id: '00000000-0000-4000-8000-000000000087', revision: 12, text: 'remind me what we looked at' },
      emptyCart(),
      { id: 't13', text: 'remind me what we looked at', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );

    expect(res.status).toBe('answered');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.temperature).toBe(0.3);
    // 1 system + 10 history pairs (20) + 1 current user = 22 messages.
    expect(body.messages).toHaveLength(22);
    const msgTexts = body.messages.slice(1, 21).map((m: { content: string }) => m.content);
    expect(msgTexts).not.toContain('openai user 0');
    expect(msgTexts).not.toContain('openai user 1');
    expect(msgTexts).toContain('openai user 2');
    expect(msgTexts).toContain('openai user 11');

    const lastText = String(body.messages.at(-1).content);
    const jsonText = lastText.slice(lastText.indexOf('\n') + 1, lastText.indexOf('\n\nREPLY_LANGUAGE:'));
    const ctx = JSON.parse(jsonText);
    expect(ctx.reply_language).toBe('english');
    expect(lastText).toContain('REPLY_LANGUAGE: english');
    expect(ctx.earlier_offers).toHaveLength(12);
    // Most recent turn (i=11) comes first.
    expect(ctx.earlier_offers[0].dish_id).toBe('D0044');
  });

  it('detects English, Hinglish, and Hindi reply languages accurately without false positives', () => {
    // Pure English (including Indian dish names and English homographs like "do", "teen", "par")
    expect(detectReplyLanguage('Which of these is best for me?')).toBe('english');
    expect(detectReplyLanguage('spicy veg under ₹300, no peanuts')).toBe('english');
    expect(detectReplyLanguage('Do you have paneer tikka and masala dosa?')).toBe('english');
    expect(detectReplyLanguage('do you have paneer?')).toBe('english');
    expect(detectReplyLanguage('Yes do that')).toBe('english');
    expect(detectReplyLanguage('2 idlis and 1 dosa under 500')).toBe('english');
    expect(detectReplyLanguage('show nonveg')).toBe('english');
    expect(detectReplyLanguage('something on par with a teen meal')).toBe('english');
    expect(detectReplyLanguage('make it two')).toBe('english');

    // Hinglish (Roman script)
    expect(detectReplyLanguage('Kuch meetha dikhao under ₹150')).toBe('hinglish');
    expect(detectReplyLanguage('Haa HAa kar do')).toBe('hinglish');
    expect(detectReplyLanguage('bina peanut ke spicy dosa')).toBe('hinglish');
    expect(detectReplyLanguage('300 ke andar veg batao')).toBe('hinglish');
    expect(detectReplyLanguage('500 tak kuch accha')).toBe('hinglish');
    expect(detectReplyLanguage('do masala dosa aur ek idli')).toBe('hinglish');
    expect(detectReplyLanguage('kam teekha wala')).toBe('hinglish');
    expect(detectReplyLanguage('do masala dosa')).toBe('hinglish');

    // Pure Hindi (Devanagari script)
    expect(detectReplyLanguage('मुझे कुछ मीठा दिखाओ')).toBe('hindi');
    expect(detectReplyLanguage('हाँ कर दो')).toBe('hindi');
    expect(detectReplyLanguage('2 मसाला डोसा और 1 इडली')).toBe('hindi');
  });

  it('injects hindi and hinglish REPLY_LANGUAGE instructions into the current turn', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({ candidates: [{ content: { role: 'model', parts: [{ text: 'यहाँ आपके लिए कुछ बढ़िया विकल्प हैं।' }] } }] }),
      )
      .mockResolvedValueOnce(
        jsonResp({ candidates: [{ content: { role: 'model', parts: [{ text: 'Ye rahe kuch mast options!' }] } }] }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000086', revision: 0, text: 'मुझे कुछ मीठा दिखाओ' },
      emptyCart(),
      { id: 't14', text: 'मुझे कुछ मीठा दिखाओ', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    const hindiText = String(JSON.parse(String(fetchMock.mock.calls[0][1].body)).contents.at(-1).parts[0].text);
    expect(hindiText).toContain('"reply_language":"hindi"');
    expect(hindiText).toContain('REPLY_LANGUAGE: hindi');
    expect(hindiText).toContain('Devanagari script only');

    await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000085', revision: 1, text: 'Kuch meetha dikhao' },
      emptyCart(),
      { id: 't15', text: 'Kuch meetha dikhao', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      vi.fn(),
      { diet: 'veg', allergens: [], budget: 500, city: 'Bengaluru' },
      [],
    );
    const hinglishText = String(JSON.parse(String(fetchMock.mock.calls[1][1].body)).contents.at(-1).parts[0].text);
    expect(hinglishText).toContain('"reply_language":"hinglish"');
    expect(hinglishText).toContain('REPLY_LANGUAGE: hinglish');
  });

  it('passes available_cuisines in context and enforces cuisine honesty and anti-loop rules', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResp({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Chennai has Biryani, South Indian, Healthy, Seafood, and Chinese open right now.' }] } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000084', revision: 0, text: 'What should I eat now?' },
      emptyCart(),
      { id: 't16', text: 'What should I eat now?', answer: '', tools: [] },
      makeTools({}),
      vi.fn(),
      vi.fn(),
      {
        diet: 'nonveg',
        allergens: [],
        budget: 500,
        city: 'Chennai',
        availableCuisines: [
          { cuisine: 'Biryani', open_restaurants: 5 },
          { cuisine: 'South Indian', open_restaurants: 5 },
          { cuisine: 'Chinese', open_restaurants: 1 },
        ],
      },
      [],
    );

    expect(res.status).toBe('answered');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const lastText = String(body.contents.at(-1).parts[0].text);
    expect(lastText).toContain('"available_cuisines":["Biryani (5)","South Indian (5)","Chinese (1)"]');
    const systemText = String(body.systemInstruction.parts[0].text);
    expect(systemText).toContain('Only ever suggest cuisines listed in available_cuisines');
    expect(systemText).toContain('Never blame the user’s diet or allergens when result.notes says there are 0 open restaurants');
    expect(systemText).toContain('Never repeat a cuisine search that already returned 0 open restaurants');
    expect(systemText).toContain('call search_restaurants once right away');
  });

  it('normalizes Hinglish taste words out of search query into spice/cuisine filters', async () => {
    expect(normalizeSearchInput({ query: 'teekha', max_price: 300 })).toEqual({ max_price: 300, min_spice: 3 });
    expect(normalizeSearchInput({ query: 'kuch teekha' })).toEqual({ min_spice: 3 });
    expect(normalizeSearchInput({ query: 'teekha biryani' })).toEqual({ query: 'biryani', min_spice: 3 });
    expect(normalizeSearchInput({ query: 'kam teekha' })).toEqual({ max_spice: 2 });
    expect(normalizeSearchInput({ query: 'not spicy' })).toEqual({ max_spice: 2 });
    expect(normalizeSearchInput({ query: 'spicy paneer' })).toEqual({ query: 'paneer', min_spice: 3 });
    expect(normalizeSearchInput({ query: 'kuch meetha' })).toEqual({ cuisine: 'Desserts' });
    expect(normalizeSearchInput({ query: 'sweet' })).toEqual({ cuisine: 'Desserts' });
    expect(normalizeSearchInput({ query: 'light lunch' })).toEqual({});
    expect(normalizeSearchInput({ query: 'light dosa lunch' })).toEqual({ query: 'dosa' });
    // Preserves real restaurant names containing "Sweet"
    expect(normalizeSearchInput({ query: 'Sweet Corner 85' })).toEqual({ query: 'Sweet Corner 85' });

    // End-to-end in runAgent: even if Gemini passes query="teekha", tools.call receives min_spice=3 with no query.
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
    vi.stubEnv('GENIE_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-only');

    const tools = makeTools({
      search_restaurants: () => ({
        results: [],
        total_restaurants: 0,
        next_cursor: null,
        applied_policy: {
          diet: 'nonveg',
          allowed_veg_types: ['veg', 'egg', 'nonveg'],
          jain_required: false,
          excluded_allergens: [],
          unverified_allergens: [],
          budget_limit: 500,
        },
        notes: [],
      }),
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'search_restaurants', args: { query: 'teekha', max_price: 300, max_price_exclusive: true } } }],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResp({
          candidates: [{ content: { role: 'model', parts: [{ text: 'Ye rahe kuch teekhe options ₹300 ke andar.' }] } }],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await runAgent(
      { history: [], ids: [] },
      { id: '00000000-0000-4000-8000-000000000083', revision: 0, text: 'Kuch teekha dikhao under ₹300' },
      emptyCart(),
      { id: 't17', text: 'Kuch teekha dikhao under ₹300', answer: '', tools: [] },
      tools,
      vi.fn(),
      vi.fn(),
      { diet: 'nonveg', allergens: [], budget: 500, city: 'Chennai' },
      [],
    );

    expect(tools.call).toHaveBeenCalledWith('search_restaurants', {
      max_price: 300,
      max_price_exclusive: true,
      min_spice: 3,
    });
  });

  it('deduplicates same-restaurant duplicate dishes in pickOffers so all mentioned restaurants appear in order', () => {
    const mk = (id: string, rid: string, restaurant: string, name: string, price: number, rating: number, spice: number, eta = 19) => ({
      dish_id: id,
      restaurant_id: rid,
      restaurant,
      name,
      veg_type: 'nonveg' as const,
      jain_friendly: false,
      spice_level: spice,
      allergens: ['shellfish'],
      price,
      prep_minutes: 10,
      eta_minutes: eta,
      rating,
      eligible: true,
      blocked_reasons: [],
      warnings: [],
    });

    const pool = [
      mk('D0576', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.6, 3, 19),
      mk('D0577', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.8, 4, 19),
      mk('D0290', 'R012', 'Desi House 12', 'Mutton Biryani', 272, 4.6, 3, 19),
      mk('D0295', 'R012', 'Desi House 12', 'Egg Biryani', 272, 4.9, 2, 24),
    ];
    const reply =
      'Urban Darbar 24: Crab Masala (4.8★, 19 min, ₹592). Desi House 12: Mutton Biryani (4.6★) and Egg Biryani (4.9★).';
    const picked = pickOffers(pool, reply, new Set(), false);
    expect(picked.map((d) => d.dish_id)).toEqual(['D0577', 'D0290', 'D0295']);

    // When two restaurants share the same dish name, prefer the named restaurant only.
    const shared = [
      mk('D1', 'R1', 'Alpha Cafe', 'Masala Dosa', 150, 4.7, 1, 20),
      mk('D2', 'R2', 'Beta Diner', 'Masala Dosa', 160, 4.8, 1, 20),
    ];
    expect(pickOffers(shared, 'Try Masala Dosa from Alpha Cafe.', new Set(), false).map((d) => d.dish_id)).toEqual(['D1']);

    // Fallback (no dish name mentioned verbatim) dedupes and spreads picks across restaurants first.
    const unmentioned = [
      mk('D0576', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.6, 3, 19),
      mk('D0577', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.8, 4, 19),
      mk('D0580', 'R024', 'Urban Darbar 24', 'Fish Fry', 395, 4.7, 2, 18),
      mk('D0290', 'R012', 'Desi House 12', 'Mutton Biryani', 272, 4.6, 3, 19),
    ];
    const fallbackPicked = pickOffers(unmentioned, 'Here are some quick options.', new Set(), false);
    expect(fallbackPicked.map((d) => d.dish_id)).toEqual(['D0577', 'D0290', 'D0580']);

    // Exact reproduction of the 4-dish Chennai screenshot where Gemini dropped "(Large)" suffixes:
    // MUST match Urban Darbar 24, Desi House 12 (both biryanis), and Dragon Hub 66 (NOT Tiffin Junction 90).
    const screenshotPool = [
      mk('D0576', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.6, 3, 19),
      mk('D0577', 'R024', 'Urban Darbar 24', 'Crab Masala', 592, 4.8, 4, 19),
      mk('D0285', 'R012', 'Desi House 12', 'Mutton Biryani (Special)', 272, 4.0, 5, 19),
      mk('D0289', 'R012', 'Desi House 12', 'Mutton Biryani (Large)', 272, 4.6, 5, 19),
      mk('D0278', 'R012', 'Desi House 12', 'Egg Biryani', 341, 3.6, 2, 19),
      mk('D0291', 'R012', 'Desi House 12', 'Egg Biryani (Large)', 272, 4.9, 2, 24),
      mk('D1646', 'R066', 'Dragon Hub 66', 'Lemon Rice (Large)', 343, 4.1, 1, 25),
      mk('D2230', 'R090', 'Tiffin Junction 90', 'Lemon Rice', 341, 3.4, 1, 23),
    ];
    const screenshotReply = [
      'For delivery within 25 minutes, here are some great options:',
      '- Urban Darbar 24 (Seafood): Fastest is Crab Masala (4.8★, 19 min, ₹592).',
      '- Desi House 12 (Biryani): Offers Mutton Biryani (4.6★, 19 min, ₹272) and Egg Biryani (4.9★, 24 min, ₹272).',
      '- Dragon Hub 66 (South Indian): Offers Lemon Rice (4.1★, 25 min, ₹343).',
    ].join('\n');
    expect(pickOffers(screenshotPool, screenshotReply, new Set(), false).map((d) => d.dish_id)).toEqual([
      'D0577',
      'D0289',
      'D0291',
      'D1646',
    ]);
  });
});
