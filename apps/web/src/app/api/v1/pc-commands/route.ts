import { handlerDeps } from '@/lib/api/deps';
import { createPcCommand, listPcCommands } from '@/lib/api/pc-handlers';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => listPcCommands(handlerDeps, request);
export const POST = (request: Request) => createPcCommand(handlerDeps, request);
