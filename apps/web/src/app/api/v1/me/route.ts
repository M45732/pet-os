import { handlerDeps } from '@/lib/api/deps';
import { deleteAccount, getMe } from '@/lib/api/handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getMe(handlerDeps, request);
}

export function DELETE(request: Request) {
  return deleteAccount(handlerDeps, request);
}
