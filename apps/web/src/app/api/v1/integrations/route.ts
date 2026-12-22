import { handlerDeps } from '@/lib/api/deps';
import { listIntegrations } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listIntegrations(handlerDeps, request);
}
