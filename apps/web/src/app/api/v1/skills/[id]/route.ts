import { handlerDeps } from '@/lib/api/deps';
import { updateSkill } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return updateSkill(handlerDeps, request, id);
}
