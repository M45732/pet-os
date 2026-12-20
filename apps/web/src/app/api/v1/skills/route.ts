import { handlerDeps } from '@/lib/api/deps';
import { listSkills } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listSkills(handlerDeps, request);
}
