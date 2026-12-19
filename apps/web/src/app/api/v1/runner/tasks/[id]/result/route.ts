import { handlerDeps } from '@/lib/api/deps';
import { runnerResult } from '@/lib/api/runner-handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return runnerResult(handlerDeps, request, await ctx.params);
}
