import { handlerDeps } from '@/lib/api/deps';
import { createCheckout } from '@/lib/api/billing-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return createCheckout(handlerDeps, request);
}
