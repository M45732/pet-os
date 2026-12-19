import { handlerDeps } from '@/lib/api/deps';
import { listDevices, registerDevice } from '@/lib/api/device-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listDevices(handlerDeps, request);
}

export function POST(request: Request) {
  return registerDevice(handlerDeps, request);
}
