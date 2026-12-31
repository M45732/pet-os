import type { MessageKey } from '@pet-agent/i18n';
import { useCallback, useEffect, useState } from 'react';
import { locale, t } from '../lib/i18n';
import { mcpList, mcpSet, type McpServer } from '../lib/mcp';

function details(server: McpServer): string {
  const parts = [t('desktop.pc.mcp.from', { sources: server.sources.join(', ') })];
  if (server.state !== 'ready') parts.push(t(`desktop.pc.mcp.${server.state}`));
  if (server.tools !== null) {
    parts.push(t('desktop.pc.mcp.tools', { count: String(server.tools) }));
    if (server.left_out > 0)
      parts.push(t('desktop.pc.mcp.leftOut', { count: String(server.left_out) }));
  }
  return parts.join(' · ');
}

/** MCP servers found on this PC (ADR 0035). Rust asks natively before one is switched on. */
export function McpServers({
  ready,
  busy,
}: {
  /** ChatGPT is connected; only it can choose tools. */
  ready: boolean;
  /** A task runs. */
  busy: boolean;
}) {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [searching, setSearching] = useState(true);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);

  const search = useCallback(async () => {
    setSearching(true);
    const found = await mcpList();
    setServers(found);
    setSearching(false);
    return found !== null;
  }, []);

  // Again after a task: servers started meanwhile, so their tools are known.
  useEffect(() => {
    if (busy) return;
    let current = true;
    void mcpList().then((found) => {
      if (!current) return;
      setServers(found);
      setSearching(false);
      if (!found) setProblem('desktop.pc.mcp.listFailed');
    });
    return () => {
      current = false;
    };
  }, [busy]);

  const change = async (server: McpServer, on: boolean) => {
    setProblem(null);
    setAsking(on);
    const failure = await mcpSet(server.id, on, locale === 'de');
    setAsking(false);
    const listed = await search();
    setProblem(failure ?? (listed ? null : 'desktop.pc.mcp.listFailed'));
  };

  return (
    <fieldset className="pc-trust" disabled={asking || busy}>
      <legend>{t('desktop.pc.mcp.title')}</legend>
      <p className="muted small">{t('desktop.pc.mcp.hint')}</p>
      {!ready && <p className="small">{t('desktop.pc.mcp.needsChatgpt')}</p>}
      {servers?.map((server) => (
        <div key={server.id} className="mcp-server">
          <label className="check">
            <input
              type="checkbox"
              checked={server.on}
              disabled={!server.on && (!ready || server.state !== 'ready')}
              onChange={(e) => void change(server, e.target.checked)}
            />
            {server.name}
          </label>
          <p className="muted small">{details(server)}</p>
        </div>
      ))}
      <div role="status" aria-live="polite">
        {searching && <p className="small">{t('desktop.pc.mcp.searching')}</p>}
        {!searching && servers?.length === 0 && <p>{t('desktop.pc.mcp.none')}</p>}
        {asking && <p className="small">{t('desktop.pc.mcp.asking')}</p>}
        {problem && <p className="small">{t(problem)}</p>}
      </div>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={searching}
        onClick={() => {
          setProblem(null);
          void search().then((ok) => !ok && setProblem('desktop.pc.mcp.listFailed'));
        }}
      >
        {t('desktop.pc.mcp.refresh')}
      </button>
    </fieldset>
  );
}
