import { createMemory, listMemories } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listMemories(handlerDeps, request);
}

export function POST(request: Request) {
  return createMemory(handlerDeps, request);
}
