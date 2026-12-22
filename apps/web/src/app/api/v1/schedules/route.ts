import { handlerDeps } from '@/lib/api/deps';
import { listSchedules, upsertSchedule } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listSchedules(handlerDeps, request);
}

export function PUT(request: Request) {
  return upsertSchedule(handlerDeps, request);
}
