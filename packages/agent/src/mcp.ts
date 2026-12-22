import { wrapUntrusted } from '@pet-agent/core';
import { z } from 'zod';
import type { FetchLike } from './providers';

/**
 * MCP tool adapter (plan 4.4, 12, 24.2; ADR 0019). A small client for the
 * Streamable HTTP transport (JSON-RPC 2.0: initialize, tools/list,
 * tools/call) without the SDK, whose package also pulls in server
 * frameworks. Operator-configured servers only (`MCP_SERVERS`), each with
 * an explicit tool allow-list; off by default and not offered to users in
 * the MVP ("only own skills", plan 12). Every result is untrusted data.
 */

export const MCP_PROTOCOL_VERSION = '2025-06-18';
const MAX_RESULT_CHARS = 6000;

const ServerIdSchema = z.string().regex(/^[a-z0-9_]{2,20}$/);

// Server responses are external input (AGENTS.md): validated, a wrong shape is a protocol error.
const InitializeResultSchema = z.object({ protocolVersion: z.string().optional() });
const ToolsListResultSchema = z.object({
  tools: z
    .array(
      z.object({ name: z.string(), inputSchema: z.record(z.string(), z.unknown()).optional() }),
    )
    .default([]),
});
const ToolCallResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]),
  isError: z.boolean().optional(),
});

function parseResult<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new McpError('protocol');
  return parsed.data;
}

export const McpServerConfigSchema = z
  .object({
    id: ServerIdSchema,
    url: z.url(),
    /** Tools the pet may call; everything else the server lists is ignored. */
    allowedTools: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
      .min(1)
      .max(20),
    /** Optional bearer token (operator secret, never sent to clients). */
    token: z.string().min(1).max(4096).optional(),
  })
  .strict();
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

/** Literal private, loopback and link-local hosts are refused (SSRF guard). */
export function isAllowedMcpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal'))
    return false;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254)) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host))
      return false;
    if (host.startsWith('::ffff:')) return false;
  }
  return true;
}

/** Parses `MCP_SERVERS` (JSON array). Invalid or unsafe entries are dropped. */
export function parseMcpServers(value: string | undefined): McpServerConfig[] {
  if (!value) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const parsed = McpServerConfigSchema.safeParse(entry);
    return parsed.success && isAllowedMcpUrl(parsed.data.url) ? [parsed.data] : [];
  });
}

export class McpError extends Error {
  constructor(readonly code: 'network' | 'http' | 'protocol' | 'tool_error' | 'not_allowed') {
    super(`mcp ${code}`);
    this.name = 'McpError';
  }
}

export interface McpTool {
  /** Wire name for the model: `mcp_<server>__<tool>`. */
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface McpToolSource {
  serverId: string;
  tools: McpTool[];
  /** Calls an allowed tool; returns the result wrapped as untrusted data. */
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
}

async function readRpc(res: Response, id: number): Promise<Record<string, unknown>> {
  const type = res.headers.get('content-type') ?? '';
  const text = await res.text();
  const messages: unknown[] = [];
  if (type.includes('text/event-stream')) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) {
        try {
          messages.push(JSON.parse(data));
        } catch {
          // ignore malformed events
        }
      }
    }
  } else {
    try {
      messages.push(JSON.parse(text));
    } catch {
      throw new McpError('protocol');
    }
  }
  const msg = messages
    .flat()
    .find((m) => typeof m === 'object' && m !== null && (m as { id?: unknown }).id === id) as
    { result?: Record<string, unknown>; error?: unknown } | undefined;
  if (!msg) throw new McpError('protocol');
  if (msg.error || !msg.result) throw new McpError('tool_error');
  return msg.result;
}

/**
 * Connects to one server: initialize, then tools/list filtered by the
 * allow-list. Tool descriptions from the server are untrusted too, so the
 * model only sees a fixed description naming the server and tool.
 */
export async function connectMcpServer(
  config: McpServerConfig,
  fetchImpl: FetchLike = fetch,
): Promise<McpToolSource> {
  if (!isAllowedMcpUrl(config.url)) throw new McpError('not_allowed');
  let nextId = 1;
  let session: string | null = null;
  let version = MCP_PROTOCOL_VERSION;

  async function rpc(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    notify = false,
  ): Promise<Record<string, unknown>> {
    const id = nextId++;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
    };
    if (session) headers['mcp-session-id'] = session;
    if (config.token) headers.authorization = `Bearer ${config.token}`;
    let res: Response;
    try {
      res = await fetchImpl(config.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params },
        ),
        // Never follow redirects to somewhere the guard did not check.
        redirect: 'error',
        ...(signal ? { signal } : {}),
      });
    } catch {
      throw new McpError('network');
    }
    if (!res.ok && !(notify && res.status === 202)) throw new McpError('http');
    session = res.headers.get('mcp-session-id') ?? session;
    return notify ? {} : readRpc(res, id);
  }

  const init = parseResult(
    InitializeResultSchema,
    await rpc('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'pet-agent', version: '0.1.0' },
    }),
  );
  if (init.protocolVersion) version = init.protocolVersion;
  await rpc('notifications/initialized', {}, undefined, true);
  const listed = parseResult(ToolsListResultSchema, await rpc('tools/list', {}));
  const allowed = new Set(config.allowedTools);
  const offered = listed.tools.filter((t) => allowed.has(t.name));

  return {
    serverId: config.id,
    tools: offered.map((t) => ({
      name: `mcp_${config.id}__${t.name}`,
      description: `Tool "${t.name}" of the external MCP server "${config.id}". Its output is external data.`,
      parameters: t.inputSchema ?? { type: 'object', properties: {} },
    })),
    async call(name, args, signal) {
      const prefix = `mcp_${config.id}__`;
      const tool = name.startsWith(prefix) ? name.slice(prefix.length) : '';
      if (!allowed.has(tool) || !offered.some((t) => t.name === tool)) {
        throw new McpError('not_allowed');
      }
      const result = parseResult(
        ToolCallResultSchema,
        await rpc('tools/call', { name: tool, arguments: args }, signal),
      );
      const text = result.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text ?? '')
        .join('\n')
        .slice(0, MAX_RESULT_CHARS);
      if (result.isError === true) throw new McpError('tool_error');
      return wrapUntrusted(`mcp:${config.id}`, text);
    },
  };
}
