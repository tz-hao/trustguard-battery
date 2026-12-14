import { NextRequest } from 'next/server';
import { checkIpRateLimit } from '@/lib/server/rate-limit';
import { callSessionApi, getSessionActor, jsonRelay } from '@/lib/server/session';

export async function GET(req: NextRequest) {
  const limited = checkIpRateLimit(req, 'assets-list', 120);
  if (limited) return limited;
  const { name, identity } = await getSessionActor();
  const qs = req.nextUrl.searchParams.toString();
  const res = await callSessionApi<{assets: {id:string}[]}>(name, 'GET', `/overview/assets${qs ? `?${qs}` : ''}`);
  if (identity.taskAsset && res.status === 200) {
    return Response.json({ assets: res.data.assets.filter(item=>item.id===identity.taskAsset) });
  }
  return jsonRelay(res);
}
