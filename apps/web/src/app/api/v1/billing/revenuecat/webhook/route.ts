import { handlerDeps } from '@/lib/api/deps';
import { revenueCatWebhook } from '@/lib/api/billing-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return revenueCatWebhook(handlerDeps, request);
}
