import { handlerDeps } from '@/lib/api/deps';
import { reportPcCommand } from '@/lib/api/pc-handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return reportPcCommand(handlerDeps, request, (await params).id);
}
