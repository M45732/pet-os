import { handlerDeps } from '@/lib/api/deps';
import { getBodyState } from '@/lib/api/body-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getBodyState(handlerDeps, request);
}
