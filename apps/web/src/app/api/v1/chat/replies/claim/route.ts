import { claimChatReply } from '@/lib/api/chat-reply-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return claimChatReply(handlerDeps, request);
}
