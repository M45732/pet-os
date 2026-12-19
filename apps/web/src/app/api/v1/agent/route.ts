import { getAgentOverview } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getAgentOverview(handlerDeps, request);
}
