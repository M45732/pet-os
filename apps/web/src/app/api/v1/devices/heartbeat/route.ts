import { handlerDeps } from '@/lib/api/deps';
import { heartbeat } from '@/lib/api/device-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return heartbeat(handlerDeps, request);
}
