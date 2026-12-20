import { handlerDeps } from '@/lib/api/deps';
import { equipItem } from '@/lib/api/progress-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return equipItem(handlerDeps, request);
}
