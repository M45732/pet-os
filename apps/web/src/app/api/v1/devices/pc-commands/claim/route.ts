import { handlerDeps } from '@/lib/api/deps';
import { claimPcCommand } from '@/lib/api/pc-handlers';

export const dynamic = 'force-dynamic';

export const POST = (request: Request) => claimPcCommand(handlerDeps, request);
