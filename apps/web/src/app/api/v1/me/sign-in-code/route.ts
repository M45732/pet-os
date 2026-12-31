import { handlerDeps } from '@/lib/api/deps';
import { createSignInCode } from '@/lib/api/sign-in-code';

export const dynamic = 'force-dynamic';

export function POST(request: Request) {
  return createSignInCode(handlerDeps, request);
}
