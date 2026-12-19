import { revokeProvider } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return revokeProvider(handlerDeps, request, id);
}
