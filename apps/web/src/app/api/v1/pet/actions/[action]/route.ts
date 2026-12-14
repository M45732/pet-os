import { handlerDeps } from '@/lib/api/deps';
import { petAction } from '@/lib/api/pet-handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  return petAction(handlerDeps, request, action);
}
