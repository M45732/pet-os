import { handlerDeps } from '@/lib/api/deps';
import { getPresence, selectPresence } from '@/lib/api/device-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getPresence(handlerDeps, request);
}

export function PUT(request: Request) {
  return selectPresence(handlerDeps, request);
}
