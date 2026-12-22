import { handlerDeps } from '@/lib/api/deps';
import { revokeRuntime } from '@/lib/api/runner-handlers';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return revokeRuntime(handlerDeps, request, await ctx.params);
}
