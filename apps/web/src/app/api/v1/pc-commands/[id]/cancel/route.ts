import { handlerDeps } from '@/lib/api/deps';
import { cancelPcCommand } from '@/lib/api/pc-handlers';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return cancelPcCommand(handlerDeps, request, (await params).id);
}
