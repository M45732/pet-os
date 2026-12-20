import { handlerDeps } from '@/lib/api/deps';
import { pairBody } from '@/lib/api/body-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return pairBody(handlerDeps, request);
}
