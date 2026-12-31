import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpList, mcpSet } from './mcp';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const server = {
  id: 'a1',
  name: 'files',
  sources: ['Claude'],
  state: 'ready',
  on: true,
  tools: 3,
  left_out: 1,
};

describe('MCP servers', () => {
  beforeEach(() => invoke.mockReset());

  it('lists what Rust found and survives nonsense', async () => {
    invoke.mockResolvedValueOnce([server]);
    expect(await mcpList()).toEqual([server]);
    invoke.mockResolvedValueOnce([{ ...server, state: 'other' }]);
    expect(await mcpList()).toBeNull();
    invoke.mockRejectedValueOnce('failed');
    expect(await mcpList()).toBeNull();
  });

  it('explains a failure, but a no needs no explanation', async () => {
    invoke.mockResolvedValueOnce(null);
    expect(await mcpSet('a1', true, true)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('mcp_set', { id: 'a1', on: true, german: true });
    for (const [failure, key] of [
      ['denied', null],
      ['mcp_unavailable', 'desktop.pc.mcp.notStarted'],
      ['invalid', 'desktop.pc.mcp.notShown'],
      ['changed', 'desktop.pc.mcp.changed'],
      ['failed', 'desktop.pc.mcp.failed'],
    ] as const) {
      invoke.mockRejectedValueOnce(failure);
      expect(await mcpSet('a1', true, true)).toBe(key);
    }
  });
});
