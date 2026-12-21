import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export interface ToolCallRecord {
  tool: string;
  ok: boolean;
  code: string | null;
  ms: number;
}

export interface ToolResult {
  isError: boolean;
  data: any;
  code: string | null;
}

/** Thin wrapper around the official MCP client bound to one evaluator token. */
export class McpUser {
  calls: ToolCallRecord[] = [];
  private constructor(
    public readonly token: string,
    private readonly client: Client,
  ) {}

  static async create(base: string, profile: Record<string, unknown>): Promise<McpUser> {
    const token = await evalToken(base, profile);
    const client = new Client({ name: 'twiggy-regression', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return new McpUser(token, client);
  }

  async call(tool: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const t0 = performance.now();
    const r = (await this.client.callTool({ name: tool, arguments: args })) as { isError?: boolean; structuredContent?: any; content?: any[] };
    const data = r.structuredContent ?? safeJson(r.content?.[0]?.text);
    const code = r.isError ? (data?.error?.code ?? 'SCHEMA_REJECTED') : null;
    this.calls.push({ tool, ok: !r.isError, code, ms: Math.round(performance.now() - t0) });
    return { isError: !!r.isError, data, code };
  }

  async listTools() {
    return (await this.client.listTools()).tools;
  }

  async close() {
    await this.client.close().catch(() => {});
  }
}

function safeJson(text: unknown) {
  try {
    return typeof text === 'string' ? JSON.parse(text) : null;
  } catch {
    return { raw: text };
  }
}

export async function evalToken(base: string, profile: Record<string, unknown>): Promise<string> {
  const r = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
  const body = (await r.json()) as { token?: string };
  if (r.status !== 200 || !body.token) throw new Error(`eval token failed (${r.status}): ${JSON.stringify(body)}`);
  return body.token;
}
