import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import {
  AddToCartOutput,
  CancelOrderOutput,
  GetMenuOutput,
  PlaceOrderOutput,
  PreviewOrderOutput,
  SearchRestaurantsOutput,
  TrackOrderOutput,
  ViewCartOutput,
  ErrorEnvelopeSchema,
  type ErrorEnvelope,
} from '@twiggy/contracts';
import { z } from 'zod';
const schemas = {
  search_restaurants: SearchRestaurantsOutput,
  get_menu: GetMenuOutput,
  view_cart: ViewCartOutput,
  add_to_cart: AddToCartOutput,
  preview_order: PreviewOrderOutput,
  place_order: PlaceOrderOutput,
  track_order: TrackOrderOutput,
  cancel_order: CancelOrderOutput,
};
export type Emit = (type: string, payload: unknown) => void;
export class Denied extends Error {
  constructor(public issue: ErrorEnvelope['error']) {
    super(issue.code);
  }
}
export class Tools {
  client = new Client({ name: 'twiggy-genie', version: '1.0.0' });
  count = 0;
  constructor(private emit: Emit) {}
  async connect(port: number, token: string) {
    await this.client.connect(
      new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + port + '/mcp'), {
        // Bound the HTTP exchange too, including the initialization notification
        // that has no JSON-RPC response timer. Preserve SDK cancellation.
        fetch: (url, init) => {
          const deadline = AbortSignal.timeout(7000);
          const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
          return fetch(url, { ...init, signal });
        },
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
      { timeout: 7000 },
    );
  }
  async call<K extends keyof typeof schemas>(
    name: K,
    args: Record<string, unknown> = {},
  ): Promise<z.infer<(typeof schemas)[K]>> {
    const start = Date.now();
    if (++this.count > 12) throw Error('tool budget');
    this.emit('tool.started', { name });
    try {
      const result = await this.client.callTool({ name, arguments: args }, { timeout: 7000 });
      if (result.isError) throw new Denied(ErrorEnvelopeSchema.parse(result.structuredContent).error);
      const data = schemas[name].parse(result.structuredContent);
      this.emit('tool.completed', {
        name,
        ms: Date.now() - start,
        count: 'results' in data ? data.results.length : 'dishes' in data ? data.dishes.length : undefined,
      });
      return data as z.infer<(typeof schemas)[K]>;
    } catch (e) {
      this.emit('tool.failed', {
        name,
        ms: Date.now() - start,
        code: e instanceof Denied ? e.issue.code : 'UNAVAILABLE',
      });
      throw e;
    }
  }
}
