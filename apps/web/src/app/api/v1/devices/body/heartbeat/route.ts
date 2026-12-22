import { handlerDeps } from '@/lib/api/deps';
import { bodyHeartbeat } from '@/lib/api/body-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return bodyHeartbeat(handlerDeps, request);
}
