import type { MessageKey } from '@pet-agent/i18n';
import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

/**
 * MCP servers that other programs on this PC use (ADR 0035). Rust finds, starts
 * and asks (`mcp_scan.rs`, `mcp.rs`); the panel only names one of them.
 */
const ServersSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    sources: z.array(z.string()),
    /** Only `ready` ones can be switched on. */
    state: z.enum(['ready', 'remote', 'incomplete']),
    on: z.boolean(),
    /** null: off, or not started since the app started. */
    tools: z.number().nullable(),
    left_out: z.number(),
  }),
);
export type McpServer = z.infer<typeof ServersSchema>[number];

/** null if the search failed. Never throws. */
export async function mcpList(): Promise<McpServer[] | null> {
  try {
    return ServersSchema.parse(await invoke('mcp_list'));
  } catch {
    return null;
  }
}

/** Switching on opens a native question. Returns what to tell the user, if anything. */
export async function mcpSet(id: string, on: boolean, german: boolean): Promise<MessageKey | null> {
  try {
    await invoke('mcp_set', { id, on, german });
    return null;
  } catch (e) {
    switch (e) {
      case 'denied':
        return null;
      case 'mcp_unavailable':
        return 'desktop.pc.mcp.notStarted';
      case 'invalid':
        return 'desktop.pc.mcp.notShown';
      case 'changed':
        return 'desktop.pc.mcp.changed';
      default:
        return 'desktop.pc.mcp.failed';
    }
  }
}
