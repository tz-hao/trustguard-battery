import { callSessionApi, getSessionActor, jsonRelay } from '@/lib/server/session';

export async function GET(request: Request, context: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await context.params;
  const { name } = await getSessionActor();
  const detail = new URL(request.url).searchParams.get('include') === 'report' ? '?include=report' : '';
  const res = await callSessionApi(name, 'GET', `/transactions/${encodeURIComponent(requestId)}${detail}`);
  const response = jsonRelay(res);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
