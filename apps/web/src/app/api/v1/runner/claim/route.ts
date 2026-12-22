import { handlerDeps } from '@/lib/api/deps';
import { runnerClaim } from '@/lib/api/runner-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return runnerClaim(handlerDeps, request);
}
