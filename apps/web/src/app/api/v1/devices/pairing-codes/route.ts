import { handlerDeps } from '@/lib/api/deps';
import { createDevicePairingCode } from '@/lib/api/body-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return createDevicePairingCode(handlerDeps, request);
}
