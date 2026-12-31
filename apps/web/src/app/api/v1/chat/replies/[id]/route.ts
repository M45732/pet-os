import { finishChatReply } from '@/lib/api/chat-reply-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return finishChatReply(handlerDeps, request, await ctx.params);
}
