import { handlerDeps } from '@/lib/api/deps';
import { revokeDevice, updateDevice } from '@/lib/api/device-handlers';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return updateDevice(handlerDeps, request, id);
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return revokeDevice(handlerDeps, request, id);
}
