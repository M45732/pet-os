import { handlerDeps } from '@/lib/api/deps';
import { getProgress } from '@/lib/api/progress-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getProgress(handlerDeps, request);
}
