import { handlerDeps } from '@/lib/api/deps';
import { stripeWebhook } from '@/lib/api/billing-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return stripeWebhook(handlerDeps, request);
}
