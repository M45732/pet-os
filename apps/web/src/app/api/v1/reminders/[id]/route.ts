import { handlerDeps } from '@/lib/api/deps';
import { cancelReminder } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return cancelReminder(handlerDeps, request, id);
}
