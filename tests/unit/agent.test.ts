import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartView, Exchange } from '@twiggy/contracts';
import { runAgent } from '../../apps/server/src/genie/agent.js';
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
    // Tool declarations never expose place_order.
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    const toolNames = body.tools[0].functionDeclarations.map((d: { name: string }) => d.name);
    expect(toolNames).not.toContain('place_order');
    expect(toolNames).toContain('preview_order');
  });

  it('strips confirmation_id from preview_order before sending it back to Gemini and blocks place_order', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('GENIE_MODE', 'live');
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
});
