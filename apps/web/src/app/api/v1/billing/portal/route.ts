import { handlerDeps } from '@/lib/api/deps';
import { createPortal } from '@/lib/api/billing-handlers';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return createPortal(handlerDeps, request);
}
