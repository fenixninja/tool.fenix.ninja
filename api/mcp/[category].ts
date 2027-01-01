import { isCategoryId, type CategoryId } from '@/content/categories';
import { handleMcpRequest, mcpCorsHeaders } from '@/oaw/mcp-server';

function extractCategory(request: Request): CategoryId | null {
  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter(Boolean);
  const mcpIndex = segments.lastIndexOf('mcp');
  const fromPath = mcpIndex >= 0 ? segments[mcpIndex + 1] : undefined;
  const candidate =
    fromPath && !fromPath.startsWith('[')
      ? fromPath
      : (url.searchParams.get('category') ?? undefined);
  if (!candidate) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(candidate);
  } catch {
    return null;
  }
  return isCategoryId(decoded) ? decoded : null;
}

function unknownCategoryResponse(): Response {
  const headers = mcpCorsHeaders();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(
    JSON.stringify({
      error: 'category_not_found',
      message: 'Unknown MCP tool category.',
    }),
    { status: 404, headers },
  );
}

export async function GET(request: Request): Promise<Response> {
  const category = extractCategory(request);
  if (!category) return unknownCategoryResponse();
  return handleMcpRequest(request, category);
}

export async function POST(request: Request): Promise<Response> {
  const category = extractCategory(request);
  if (!category) return unknownCategoryResponse();
  return handleMcpRequest(request, category);
}

export async function DELETE(request: Request): Promise<Response> {
  const category = extractCategory(request);
  if (!category) return unknownCategoryResponse();
  return handleMcpRequest(request, category);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleMcpRequest(request);
}
