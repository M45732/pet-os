import { handlerDeps } from '@/lib/api/deps';
import { createPairingCode } from '@/lib/api/runner-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return createPairingCode(handlerDeps, request);
}
