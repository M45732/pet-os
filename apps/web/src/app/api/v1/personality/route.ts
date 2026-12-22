import { adjustPersonality, getPersonality } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getPersonality(handlerDeps, request);
}

export function POST(request: Request) {
  return adjustPersonality(handlerDeps, request);
}
