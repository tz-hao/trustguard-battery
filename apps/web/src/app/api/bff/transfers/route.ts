import { callSessionApi, getSessionActor, jsonRelay } from '@/lib/server/session';

export async function GET() {
  const { name } = await getSessionActor();
  const res = await callSessionApi(name, 'GET', '/overview/transfers');
  return jsonRelay(res);
}
