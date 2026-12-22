import { handlerDeps } from '@/lib/api/deps';
import { claimAdventure } from '@/lib/api/progress-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return claimAdventure(handlerDeps, request);
}
