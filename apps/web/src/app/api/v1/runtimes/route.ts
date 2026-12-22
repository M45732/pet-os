import { handlerDeps } from '@/lib/api/deps';
import { listRuntimes } from '@/lib/api/runner-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listRuntimes(handlerDeps, request);
}
