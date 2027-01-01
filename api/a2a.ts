import { handleA2aRequest } from '@/oaw/a2a-server';

export async function GET(request: Request): Promise<Response> {
  return handleA2aRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleA2aRequest(request);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleA2aRequest(request);
}
