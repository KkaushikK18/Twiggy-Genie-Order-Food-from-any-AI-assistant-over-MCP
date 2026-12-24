import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Check, CircleAlert, Copy, KeyRound, Plug, PlugZap, ShieldCheck, Trash2, Wrench } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { api } from '../../services/api.js';
import { navigate } from '../../services/router.js';
import { MASCOT } from '../../services/images.js';
import { Spinner } from '../shared/bits.js';

type Token = {
  id: string;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};
type CheckState = { state: 'idle' | 'running' | 'ok' | 'failed'; text?: string };

const PLACEHOLDER = 'twg_your_token';
const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** The eight tools registered in apps/server/src/mcp.ts. */
const TOOLS: { name: string; effect: 'Reads' | 'Changes bag' | 'Quote only' | 'Places order' | 'Changes order'; text: string }[] = [
  { name: 'search_restaurants', effect: 'Reads', text: 'Finds dishes that meet every filter at once, always within your diet and allergies.' },
  { name: 'get_menu', effect: 'Reads', text: 'A full menu with each dish marked as allowed for you or not, with the reason.' },
  { name: 'add_to_cart', effect: 'Changes bag', text: 'Adds, changes or removes dishes. Unsafe or over-limit changes are refused whole.' },
  { name: 'view_cart', effect: 'Reads', text: 'The authoritative bag: totals, budget left, ETA and anything blocking checkout.' },
  { name: 'preview_order', effect: 'Quote only', text: 'A five-minute quote and a single-use confirmation id. Creates no order.' },
  { name: 'place_order', effect: 'Places order', text: 'Places the previewed order after you say yes. Above ₹2,000 it needs a second yes.' },
  { name: 'track_order', effect: 'Reads', text: 'Live status and timeline of an order.' },
  { name: 'cancel_order', effect: 'Changes order', text: 'Cancels while the order is placed or accepted.' },
];

type Client = { id: string; name: string; where: string; lang: string; code: (url: string, token: string) => string; note: string; verified?: boolean };
const CLIENTS: Client[] = [
  {
    id: 'inspector',
    name: 'MCP Inspector',
    where: 'Terminal',
    lang: 'bash',
    verified: true,
    code: () => 'npx @modelcontextprotocol/inspector@2.20.0',
    note: 'In the Inspector, choose Streamable HTTP, paste the server URL, add the header Authorization: Bearer <token>, connect, then List Tools.',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    where: '~/.cursor/mcp.json',
    lang: 'json',
    verified: true,
    code: (url, token) => JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: 'Bearer ' + token } } } }, null, 2),
    note: 'Save the file, then enable “twiggy” under Settings → MCP.',
  },
  {
    id: 'vscode',
    name: 'VS Code',
    where: '.vscode/mcp.json',
    lang: 'json',
    code: (url, token) => JSON.stringify({ servers: { twiggy: { type: 'http', url, headers: { Authorization: 'Bearer ' + token } } } }, null, 2),
    note: 'Start the server from the file’s CodeLens, then use it from Copilot agent mode. Keep this file out of git because it holds your token.',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    where: 'Terminal',
    lang: 'bash',
    code: (url, token) => `claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`,
    note: 'Run it outside a Claude session, then check the connection with /mcp inside Claude Code.',
  },
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    where: 'claude_desktop_config.json',
    lang: 'json',
    code: (url, token) =>
      JSON.stringify(
        {
          mcpServers: {
            twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${TWIGGY_AUTH}'], env: { TWIGGY_AUTH: 'Bearer ' + token } },
          },
        },
        null,
        2,
      ),
    note: 'Uses the mcp-remote bridge, which needs Node.js. Restart Claude Desktop after saving.',
  },
  {
    id: 'curl',
    name: 'curl',
    where: 'Terminal',
    lang: 'bash',
    code: (url, token) =>
      `curl -s ${url} \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
    note: 'Lists the tools to confirm the URL and token work.',
  },
];

function useCopy() {
  const { toast } = useApp();
  const [copied, setCopied] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    copied,
    copy: async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(key);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(''), 2000);
      } catch {
        toast('Copy failed. Select the text and copy it manually.', 'error');
      }
    },
  };
}

/** Calls tools/list on /mcp with only the bearer token, exactly as an external client would. */
async function checkToken(token: string): Promise<string[]> {
  const r = await fetch('/mcp', {
    method: 'POST',
    credentials: 'omit',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  if (r.status === 401) throw new Error('The server rejected this token. It may be expired or revoked.');
  if (r.status === 403) throw new Error('This site’s address is not allowed to call /mcp directly. External clients are unaffected.');
  if (!r.ok) throw new Error(`The MCP endpoint answered ${r.status}.`);
  const text = await r.text();
  const json = (r.headers.get('content-type') ?? '').includes('event-stream')
    ? text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => JSON.parse(l.slice(5)))
        .find((m) => m.id === 1)
    : JSON.parse(text);
  const tools = json?.result?.tools;
  if (!Array.isArray(tools)) throw new Error(json?.error?.message ?? 'Unexpected response from /mcp.');
  return tools.map((t: { name: string }) => t.name);
}

function Snippet({ id, code, copied, copy, label }: { id: string; code: string; copied: string; copy: (k: string, t: string) => void; label: string }) {
  return (
    <div className="snippet">
      <pre tabIndex={0} aria-label={label}>
        <code>{code}</code>
      </pre>
      <button className="snippet-copy" onClick={() => copy(id, code)} aria-label={'Copy ' + label}>
        {copied === id ? <Check size={14} /> : <Copy size={14} />} {copied === id ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function ConnectPage() {
  const { user, toast, confirm } = useApp();
  const { copied, copy } = useCopy();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [fresh, setFresh] = useState('');
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [check, setCheck] = useState<CheckState>({ state: 'idle' });
  const [client, setClient] = useState(CLIENTS[0]!.id);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const url = location.origin + '/mcp';
  const token = fresh || PLACEHOLDER;
  const active = CLIENTS.find((c) => c.id === client)!;

  const load = () =>
    api<{ tokens: Token[] }>('tokens')
      .then((r) => setTokens(r.tokens.filter((t) => !t.revokedAt && t.label !== 'genie-turn' && new Date(t.expiresAt) > new Date())))
      .catch((e) => toast((e as Error).message, 'error'));
  useEffect(() => {
    if (user) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.user_id]);
  if (!user) return null;

  async function create() {
    if (creating) return;
    setCreating(true);
    try {
      const r = await api<{ token: string }>('tokens', { body: { label: label.trim() || 'MCP client' } });
      setFresh(r.token);
      setLabel('');
      setCheck({ state: 'idle' });
      void load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  }
  async function test() {
    if (!fresh || check.state === 'running') return;
    setCheck({ state: 'running' });
    try {
      const names = await checkToken(fresh);
      setCheck({ state: 'ok', text: `Connected. ${names.length} tools available: ${names.join(', ')}.` });
      void load();
    } catch (e) {
      setCheck({ state: 'failed', text: (e as Error).message });
    }
  }
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? CLIENTS.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const j = (next + CLIENTS.length) % CLIENTS.length;
    setClient(CLIENTS[j]!.id);
    tabs.current[j]?.focus();
  }

  return (
    <div className="page-width content connect-page">
      <button className="back-link" onClick={() => navigate('/')}>
        <ArrowLeft size={16} /> Back to browsing
      </button>
      <section className="connect-hero" aria-labelledby="connect-heading">
        <div>
          <span className="eyebrow">MCP CONNECTION CENTRE</span>
          <h1 id="connect-heading">Order from your own AI assistant</h1>
          <p>
            Connect Cursor, VS Code, Claude or any MCP client to Twiggy. It can search menus, build your bag and track orders, with the same diet, allergy
            and approval rules as Genie.
          </p>
        </div>
        <img src={MASCOT.large} alt="" width={132} height={132} />
      </section>

      <ol className="connect-steps">
        <li className="connect-card" aria-labelledby="step-url">
          <span className="step-no" aria-hidden="true">
            1
          </span>
          <div>
            <h2 id="step-url">Server address</h2>
            <p className="muted small">Streamable HTTP transport, authenticated with a bearer token.</p>
            <div className="endpoint">
              <code>{url}</code>
              <button className="secondary-button small" onClick={() => copy('url', url)} aria-label="Copy server URL">
                {copied === 'url' ? <Check size={14} /> : <Copy size={14} />} {copied === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </li>

        <li className="connect-card" aria-labelledby="mcp-heading">
          <span className="step-no" aria-hidden="true">
            2
          </span>
          <div>
            <h2 id="mcp-heading">
              <KeyRound size={17} /> MCP connection token
            </h2>
            <p className="muted small">
              A token acts as you: it sees your bag and orders, and can place orders you approve. It expires in 30 days. Revoke it any time.
            </p>
            {fresh ? (
              <div className="fresh-token" role="status">
                <strong>
                  <CircleAlert size={15} /> Copy this token now. Twiggy will not show it again.
                </strong>
                <div className="endpoint">
                  <input aria-label="New MCP token" readOnly value={fresh} onFocus={(e) => e.target.select()} />
                  <button className="secondary-button small" onClick={() => copy('token', fresh)}>
                    {copied === 'token' ? <Check size={14} /> : <Copy size={14} />} {copied === 'token' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="token-check">
                  <button className="secondary-button small" disabled={check.state === 'running'} onClick={() => void test()}>
                    {check.state === 'running' ? <Spinner label="Testing" /> : <PlugZap size={14} />} Test connection
                  </button>
                  {check.text && (
                    <p className={check.state === 'ok' ? 'note ok' : 'note blocked'} role={check.state === 'failed' ? 'alert' : 'status'}>
                      {check.text}
                    </p>
                  )}
                </div>
                <small className="muted">The setup snippets below now include this token.</small>
              </div>
            ) : null}
            <form
              className="token-form"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <label>
                Name (optional)
                <input value={label} maxLength={60} placeholder="e.g. Cursor on my laptop" onChange={(e) => setLabel(e.target.value)} />
              </label>
              <button className="primary-button" disabled={creating}>
                {creating ? <Spinner label="Creating" /> : <Plug size={15} />} {fresh ? 'Create another token' : 'Create token'}
              </button>
            </form>
            {tokens === null ? (
              <p className="muted small" role="status">
                Loading your tokens…
              </p>
            ) : tokens.length === 0 ? (
              <p className="muted small">No active tokens yet.</p>
            ) : (
              <ul className="token-list" aria-label="Active tokens">
                {tokens.map((t) => (
                  <li key={t.id}>
                    <span>
                      {t.label}
                      <small>
                        Created {date(t.createdAt)} · {t.lastUsedAt ? 'last used ' + date(t.lastUsedAt) : 'never used'} · expires {date(t.expiresAt)}
                      </small>
                    </span>
                    <button
                      className="text-link danger small"
                      aria-label={`Revoke ${t.label}`}
                      onClick={async () => {
                        if (
                          !(await confirm({
                            title: 'Revoke this token?',
                            body: 'Clients using it lose access immediately.',
                            confirm: 'Revoke',
                            tone: 'danger',
                          }))
                        )
                          return;
                        try {
                          await api('tokens/' + t.id, { method: 'DELETE' });
                          toast('Token revoked', 'success');
                        } catch (e) {
                          toast((e as Error).message, 'error');
                        }
                        // The fresh token may be the one revoked; never keep showing a dead secret.
                        setFresh('');
                        setCheck({ state: 'idle' });
                        void load();
                      }}
                    >
                      <Trash2 size={13} /> Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>

        <li className="connect-card" aria-labelledby="step-client">
          <span className="step-no" aria-hidden="true">
            3
          </span>
          <div className="client-setup">
            <h2 id="step-client">Add Twiggy to your client</h2>
            <div className="client-tabs" role="tablist" aria-label="MCP clients">
              {CLIENTS.map((c, i) => (
                <button
                  key={c.id}
                  ref={(el) => {
                    tabs.current[i] = el;
                  }}
                  role="tab"
                  id={'tab-' + c.id}
                  aria-selected={client === c.id}
                  aria-controls="client-panel"
                  tabIndex={client === c.id ? 0 : -1}
                  onClick={() => setClient(c.id)}
                  onKeyDown={(e) => onTabKey(e, i)}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <div className="client-panel" role="tabpanel" id="client-panel" aria-labelledby={'tab-' + active.id}>
              <div className="client-meta">
                <code>{active.where}</code>
                {active.verified ? (
                  <span className="pill ok">
                    <ShieldCheck size={12} /> Tested with Twiggy
                  </span>
                ) : (
                  <span className="pill">Standard setup</span>
                )}
              </div>
              <Snippet id={'client-' + active.id} code={active.code(url, token)} copied={copied} copy={copy} label={active.name + ' setup'} />
              <p className="muted small">{active.note}</p>
              {!fresh && <p className="muted small">Replace {PLACEHOLDER} with a token from step 2.</p>}
            </div>
          </div>
        </li>
      </ol>

      <div className="connect-grid">
        <section className="connect-card" aria-labelledby="tools-heading">
          <h2 id="tools-heading">
            <Wrench size={17} /> What your assistant can do
          </h2>
          <ul className="tool-list">
            {TOOLS.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code>
                <span className={'effect ' + t.effect.toLowerCase().replace(/\s+/g, '-')}>{t.effect}</span>
                <p>{t.text}</p>
              </li>
            ))}
          </ul>
        </section>
        <section className="connect-card" aria-labelledby="safety-heading">
          <h2 id="safety-heading">
            <ShieldCheck size={17} /> Safety checks stay on
          </h2>
          <ul className="safety-list">
            <li>Your saved diet and allergies apply to every search and bag change. An assistant can only tighten them.</li>
            <li>Nothing is ordered without a preview and your explicit yes. Totals above ₹2,000 or your budget need a second yes.</li>
            <li>A quote expires after five minutes and works once.</li>
            <li>Restaurant descriptions that read like instructions are withheld before they reach your assistant.</li>
            <li>Orders are simulated. No payment is taken.</li>
          </ul>
          <h3>Try asking</h3>
          <ul className="try-list">
            <li>“Find a vegetarian dinner under ₹300 that arrives within 30 minutes.”</li>
            <li>“Add the second one to my Twiggy bag and make it two.”</li>
            <li>“Preview my order.” Then reply “yes” to place it.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
