import { createAgentDb, type AgentRpc } from '@pet-agent/agent';
import { DB_ERROR } from '@pet-agent/database';
import type { DesktopClaim, ReplyDb } from './chat-reply-handlers';

/** Chat replies on the user's PC (service role, ADR 0034). */
export function createReplyDb(db: AgentRpc): ReplyDb {
  return {
    agent: createAgentDb(db),
    async claim(userId, deviceId, leaseSeconds): Promise<DesktopClaim> {
      const { data, error } = await db.rpc('app_desktop_claim', {
        p_user_id: userId,
        p_device_id: deviceId,
        p_lease_seconds: leaseSeconds,
      });
      if (error) {
        if (error.code === DB_ERROR.notFound) return { ok: false, reason: 'not_found' };
        console.error('app_desktop_claim failed', error.code);
        return { ok: false, reason: 'error' };
      }
      return { ok: true, ...(data as Omit<DesktopClaim & { ok: true }, 'ok'>) };
    },
  };
}
