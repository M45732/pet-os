import { handlerDeps } from '@/lib/api/deps';
import { integrationCallback } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  return integrationCallback(handlerDeps, request, provider);
}
