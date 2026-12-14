import { handlerDeps } from '@/lib/api/deps';
import { exportData } from '@/lib/api/handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return exportData(handlerDeps, request);
}
