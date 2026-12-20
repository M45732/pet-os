import { handlerDeps } from '@/lib/api/deps';
import { getSocial, socialCommand } from '@/lib/api/social-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getSocial(handlerDeps, request);
}

export function POST(request: Request) {
  return socialCommand(handlerDeps, request);
}
