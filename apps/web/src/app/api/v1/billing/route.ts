import { handlerDeps } from '@/lib/api/deps';
import { getBilling } from '@/lib/api/billing-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getBilling(handlerDeps, request);
}
