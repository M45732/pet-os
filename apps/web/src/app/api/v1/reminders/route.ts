import { handlerDeps } from '@/lib/api/deps';
import { createReminder, listReminders } from '@/lib/api/skill-handlers';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return listReminders(handlerDeps, request);
}

export function POST(request: Request) {
  return createReminder(handlerDeps, request);
}
