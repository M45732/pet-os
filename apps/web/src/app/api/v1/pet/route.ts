import { handlerDeps } from '@/lib/api/deps';
import { createPet, getPet } from '@/lib/api/pet-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return getPet(handlerDeps, request);
}

export function POST(request: Request) {
  return createPet(handlerDeps, request);
}
