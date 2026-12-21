import { getChat, sendChat } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getChat(handlerDeps, request);
}

export function POST(request: Request) {
  return sendChat(handlerDeps, request);
}
