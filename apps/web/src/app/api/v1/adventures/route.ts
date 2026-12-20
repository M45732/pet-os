import { handlerDeps } from '@/lib/api/deps';
import { startAdventure } from '@/lib/api/progress-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return startAdventure(handlerDeps, request);
}
