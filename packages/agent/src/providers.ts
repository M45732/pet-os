import { estimateTokens, type ModelPricing, type PromptMessage } from '@pet-agent/core';
import type { ProviderId } from '@pet-agent/protocol';
import { z } from 'zod';

/**
 * Provider adapters (plan 11.2, docs/AI_PROVIDER_ARCHITECTURE.md). Plain
 * fetch, no SDKs: one OpenAI-compatible adapter (OpenRouter, OpenAI, Ollama,
 * LM Studio, compatible endpoints), one for the Anthropic Messages API and a
 * deterministic stub for development and tests.
 */

export interface AdapterCapabilities {
  streaming: boolean;
  toolCalling: boolean;
  structuredOutput: boolean;
  contextTokens: number;
  vision: boolean;
}

/** A tool as offered to the model (name already in wire form, see `toWireName`). */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** A tool call requested by the model; `arguments` is untrusted JSON. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

/** One model turn that asked for tools, with the results we sent back. */
export interface ToolTurn {
  text: string;
  calls: ToolCall[];
  results: { id: string; content: string }[];
}

/** Provider tool names allow only [A-Za-z0-9_-]; ours use a dot (`reminder.create`). */
export const toWireName = (name: string) => name.replace('.', '__');
export const fromWireName = (name: string) => name.replace('__', '.');

export interface GenerateRequest {
  messages: readonly PromptMessage[];
  maxOutputTokens: number;
  signal: AbortSignal;
  /** Tools the policy allows in this task; omitted or empty = plain text. */
  tools?: readonly ToolSpec[];
  /** Earlier tool rounds of this task, appended after `messages`. */
  toolTurns?: readonly ToolTurn[];
}

export interface GenerateResult {
  text: string;
  /** Tool calls the model asked for (empty or absent when it answered). */
  toolCalls?: ToolCall[];
  inputTokens: number;
  outputTokens: number;
  /** Cost reported by the provider in USD, if it reports one (OpenRouter `usage.cost`). */
  reportedCostUsd: number | null;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderAdapter {
  id: ProviderId;
  model: string;
  /** null = user-paid or local; managed runs must have pricing. */
  pricing: ModelPricing | null;
  capabilities: AdapterCapabilities;
  generate(req: GenerateRequest): Promise<GenerateResult>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function classifyStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

const Tokens = z.number().int().nonnegative();

/** Provider responses are external input: validated before use. */
const OpenAiResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          // Malformed entries are dropped below; arguments are validated per tool.
          tool_calls: z
            .array(
              z.object({
                id: z.unknown().optional(),
                function: z
                  .object({ name: z.unknown().optional(), arguments: z.unknown().optional() })
                  .optional(),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: Tokens.optional(),
      completion_tokens: Tokens.optional(),
      cost: z.number().nonnegative().optional(),
    })
    .optional(),
});

const AnthropicResponseSchema = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
      id: z.unknown().optional(),
      name: z.unknown().optional(),
      input: z.unknown().optional(),
    }),
  ),
  usage: z.object({ input_tokens: Tokens, output_tokens: Tokens }),
});

function parseResponse<T>(schema: z.ZodType<T>, json: unknown): T {
  const r = schema.safeParse(json);
  // Never echo the body: it may contain user content.
  if (!r.success) throw new ProviderError('invalid response', true);
  return r.data;
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
) {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    // Network errors and timeouts are worth a retry; the message never contains the key.
    throw new ProviderError(`network: ${(e as Error).name}`, true);
  }
  if (!res.ok) {
    throw new ProviderError(`http ${res.status}`, classifyStatus(res.status), res.status);
  }
  try {
    return (await res.json()) as unknown;
  } catch {
    throw new ProviderError('invalid json', true, res.status);
  }
}

export interface OpenAiCompatibleOptions {
  id: ProviderId;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  pricing: ModelPricing | null;
  contextTokens?: number;
  extraHeaders?: Record<string, string>;
  fetchImpl?: FetchLike;
}

export function createOpenAiCompatibleAdapter(opts: OpenAiCompatibleOptions): ProviderAdapter {
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    id: opts.id,
    model: opts.model,
    pricing: opts.pricing,
    capabilities: {
      streaming: true,
      toolCalling: true,
      structuredOutput: true,
      contextTokens: opts.contextTokens ?? 128_000,
      vision: false,
    },
    async generate(req) {
      const headers: Record<string, string> = { ...opts.extraHeaders };
      if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
      const messages: unknown[] = [...req.messages];
      for (const turn of req.toolTurns ?? []) {
        messages.push({
          role: 'assistant',
          content: turn.text || null,
          tool_calls: turn.calls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) },
          })),
        });
        for (const r of turn.results)
          messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
      }
      const tools = req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }
        : {};
      const json = await postJson(
        fetchImpl,
        `${opts.baseUrl.replace(/\/$/, '')}/chat/completions`,
        headers,
        {
          model: opts.model,
          messages,
          max_tokens: req.maxOutputTokens,
          temperature: 0.8,
          ...tools,
        },
        req.signal,
      );
      const body = parseResponse(OpenAiResponseSchema, json);
      const message = body.choices[0]?.message;
      const text = message?.content ?? '';
      const toolCalls: ToolCall[] = (message?.tool_calls ?? []).flatMap((c) => {
        if (typeof c.id !== 'string' || typeof c.function?.name !== 'string') return [];
        let args: unknown = null;
        try {
          args =
            typeof c.function.arguments === 'string'
              ? JSON.parse(c.function.arguments || '{}')
              : null;
        } catch {
          args = null; // rejected later by argument validation
        }
        return [{ id: c.id, name: c.function.name, arguments: args }];
      });
      const usage = body.usage ?? {};
      return {
        text,
        toolCalls,
        inputTokens:
          usage.prompt_tokens ?? estimateTokens(req.messages.map((m) => m.content).join('\n')),
        outputTokens: usage.completion_tokens ?? estimateTokens(text),
        reportedCostUsd: usage.cost ?? null,
      };
    },
  };
}

export interface AnthropicOptions {
  apiKey: string;
  model: string;
  pricing: ModelPricing | null;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

export function createAnthropicAdapter(opts: AnthropicOptions): ProviderAdapter {
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    id: 'anthropic_api',
    model: opts.model,
    pricing: opts.pricing,
    capabilities: {
      streaming: true,
      toolCalling: true,
      structuredOutput: true,
      contextTokens: 200_000,
      vision: true,
    },
    async generate(req) {
      const system = req.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');
      // The Messages API wants alternating turns that start with the user.
      const turns: { role: 'user' | 'assistant'; content: string | unknown[] }[] = [];
      for (const m of req.messages) {
        if (m.role === 'system') continue;
        const last = turns.at(-1);
        if (last && last.role === m.role && typeof last.content === 'string')
          last.content += `\n\n${m.content}`;
        else turns.push({ role: m.role, content: m.content });
      }
      if (turns[0]?.role !== 'user') turns.unshift({ role: 'user', content: '(start)' });
      for (const turn of req.toolTurns ?? []) {
        turns.push({
          role: 'assistant',
          content: [
            ...(turn.text ? [{ type: 'text', text: turn.text }] : []),
            ...turn.calls.map((c) => ({
              type: 'tool_use',
              id: c.id,
              name: c.name,
              input: c.arguments ?? {},
            })),
          ],
        });
        turns.push({
          role: 'user',
          content: turn.results.map((r) => ({
            type: 'tool_result',
            tool_use_id: r.id,
            content: r.content,
          })),
        });
      }
      const tools = req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
          }
        : {};
      const json = await postJson(
        fetchImpl,
        `${(opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`,
        { 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01' },
        { model: opts.model, max_tokens: req.maxOutputTokens, system, messages: turns, ...tools },
        req.signal,
      );
      const body = parseResponse(AnthropicResponseSchema, json);
      const text = body.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('');
      const toolCalls: ToolCall[] = body.content.flatMap((b) =>
        b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string'
          ? [{ id: b.id, name: b.name, arguments: b.input ?? null }]
          : [],
      );
      return {
        text,
        toolCalls,
        inputTokens: body.usage.input_tokens,
        outputTokens: body.usage.output_tokens,
        reportedCostUsd: null,
      };
    },
  };
}

/** Deterministic offline pet: lets development and tests run without any key. */
export function createStubAdapter(): ProviderAdapter {
  return {
    id: 'stub',
    model: 'stub-pet-1',
    pricing: { inputPerMTok: 0, outputPerMTok: 0 },
    capabilities: {
      streaming: false,
      toolCalling: false,
      structuredOutput: false,
      contextTokens: 8_000,
      vision: false,
    },
    async generate(req) {
      if (req.signal.aborted) throw new ProviderError('aborted', true);
      const de = req.messages[0]?.content.includes('Answer in German') ?? false;
      const last = [...req.messages].reverse().find((m) => m.role === 'user');
      const proactive = req.messages.at(-1)?.role === 'system';
      const text = proactive
        ? de
          ? 'Hallo! Ich habe gerade an dich gedacht. Wie läuft dein Tag?'
          : 'Hi! I was just thinking of you. How is your day going?'
        : de
          ? `*wackelt mit den Blättern* Du hast gesagt: „${(last?.content ?? '').slice(0, 80)}“. Erzähl mir mehr!`
          : `*wiggles its leaves* You said: "${(last?.content ?? '').slice(0, 80)}". Tell me more!`;
      return {
        text,
        toolCalls: [],
        inputTokens: estimateTokens(req.messages.map((m) => m.content).join('\n')),
        outputTokens: estimateTokens(text),
        reportedCostUsd: 0,
      };
    },
  };
}

/**
 * Model defaults. Prices in USD per million tokens with source and date;
 * re-check before changing the managed default (docs/COST_MODEL.md).
 */
export const MODEL_DEFAULTS: Partial<
  Record<ProviderId, { model: string; pricing: ModelPricing | null; source: string }>
> = {
  // Managed default on OpenRouter; OpenRouter also reports the real cost per call.
  openrouter: {
    model: 'openai/gpt-4o-mini',
    pricing: { inputPerMTok: 0.15, outputPerMTok: 0.6 },
    source:
      'https://developers.openai.com/api/docs/pricing (gpt-4o-mini, checked 2026-12-19; OpenRouter price assumed equal, to verify)',
  },
  openai_api: {
    model: 'gpt-6-luna',
    pricing: { inputPerMTok: 0.1, outputPerMTok: 0.5 },
    source: 'https://developers.openai.com/api/docs/pricing (checked 2026-12-19)',
  },
  anthropic_api: {
    model: 'claude-haiku-5-5',
    pricing: null,
    source: 'BYOK: billed to the user by Anthropic',
  },
  stub: { model: 'stub-pet-1', pricing: { inputPerMTok: 0, outputPerMTok: 0 }, source: 'no cost' },
};

export interface AdapterConfig {
  provider: ProviderId;
  apiKey: string | null;
  model?: string;
  pricing?: ModelPricing | null;
  fetchImpl?: FetchLike;
  /** OpenRouter attribution headers (optional). */
  appUrl?: string;
  /** Endpoint for local or OpenAI-compatible servers (runner only). */
  baseUrl?: string;
  /** Local inference is only available inside a personal runner (plan 11.6). */
  allowLocal?: boolean;
}

const LOCAL_DEFAULT_URLS: Partial<Record<ProviderId, string>> = {
  ollama: 'http://localhost:11434/v1',
  lmstudio: 'http://localhost:1234/v1',
};

export function createAdapter(cfg: AdapterConfig): ProviderAdapter {
  const defaults = MODEL_DEFAULTS[cfg.provider];
  const model = cfg.model ?? defaults?.model ?? '';
  // Default prices belong to the default model only. Another model without explicit
  // prices gets none, and managed runs are then blocked (no budget admission possible).
  const pricing =
    cfg.pricing !== undefined ? cfg.pricing : model === defaults?.model ? defaults.pricing : null;
  switch (cfg.provider) {
    case 'stub':
      return createStubAdapter();
    case 'openrouter':
      if (!cfg.apiKey) throw new ProviderError('missing api key', false);
      return createOpenAiCompatibleAdapter({
        id: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: cfg.apiKey,
        model,
        pricing,
        extraHeaders: cfg.appUrl ? { 'HTTP-Referer': cfg.appUrl, 'X-Title': 'PetOS' } : {},
        ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}),
      });
    case 'openai_api':
      if (!cfg.apiKey) throw new ProviderError('missing api key', false);
      return createOpenAiCompatibleAdapter({
        id: 'openai_api',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: cfg.apiKey,
        model,
        pricing,
        ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}),
      });
    case 'anthropic_api':
      if (!cfg.apiKey) throw new ProviderError('missing api key', false);
      return createAnthropicAdapter({
        apiKey: cfg.apiKey,
        model,
        pricing,
        ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}),
      });
    case 'ollama':
    case 'lmstudio':
    case 'openai_compatible': {
      const baseUrl = cfg.baseUrl ?? LOCAL_DEFAULT_URLS[cfg.provider];
      if (!cfg.allowLocal || !baseUrl) {
        throw new ProviderError(`provider ${cfg.provider} runs only in a personal runner`, false);
      }
      if (!model) throw new ProviderError('missing model', false);
      return createOpenAiCompatibleAdapter({
        id: cfg.provider,
        baseUrl,
        apiKey: cfg.apiKey,
        model,
        pricing: null,
        ...(cfg.fetchImpl ? { fetchImpl: cfg.fetchImpl } : {}),
      });
    }
    default:
      // Subscription logins are never available (plan 11.5).
      throw new ProviderError(
        `provider ${cfg.provider} is not available in the managed worker`,
        false,
      );
  }
}
