import { handlerDeps } from '@/lib/api/deps';
import { updateProfile } from '@/lib/api/handlers';

export const dynamic = 'force-dynamic';

export function PATCH(request: Request) {
  return updateProfile(handlerDeps, request);
}
