import { getAiSettings, updateAiSettings } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getAiSettings(handlerDeps, request);
}

export function PATCH(request: Request) {
  return updateAiSettings(handlerDeps, request);
}
