import { connectProvider, listProviders } from '@/lib/api/ai-handlers';
import { handlerDeps } from '@/lib/api/deps';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listProviders(handlerDeps, request);
}

export function POST(request: Request) {
  return connectProvider(handlerDeps, request);
}
