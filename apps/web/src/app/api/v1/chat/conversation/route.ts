import { openConversation } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function PUT(request: Request) {
  return openConversation(handlerDeps, request);
}
