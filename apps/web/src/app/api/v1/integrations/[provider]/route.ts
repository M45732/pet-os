import { handlerDeps } from '@/lib/api/deps';
import { removeIntegration, startIntegration } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  return startIntegration(handlerDeps, request, provider);
}

export async function DELETE(request: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  return removeIntegration(handlerDeps, request, provider);
}
