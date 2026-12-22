import { handlerDeps } from '@/lib/api/deps';
import { listActivity } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listActivity(handlerDeps, request);
}
