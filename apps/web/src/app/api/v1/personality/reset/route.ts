import { resetPersonality } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return resetPersonality(handlerDeps, request);
}
