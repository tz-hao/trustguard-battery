import { callSessionApi, getSessionActor, jsonRelay, verifyCsrf } from '@/lib/server/session';

export async function GET(request: Request) {
  const { name } = await getSessionActor();
  const id = new URL(request.url).searchParams.get('review');
  if (id !== null) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(id)) return Response.json({code:'INVALID_ID'}, {status:400});
    const result = await callSessionApi(name, 'GET', '/releases/' + id + '/review');
    if ((await getSessionActor()).name !== name) return Response.json({code:'SESSION_CHANGED'}, {status:403});
    const response = jsonRelay(result);
    response.headers.set('Cache-Control','private, no-store');
    return response;
  }
  const res = await callSessionApi(name, 'GET', '/overview/releases');
  return jsonRelay(res);
}

export async function POST(request: Request) {
  const rejection = verifyCsrf(request);
  if (rejection) return rejection;
  const {name} = await getSessionActor();
  const id = new URL(request.url).searchParams.get('review');
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(id)) return Response.json({code:'INVALID_ID'}, {status:400});
  const result = await callSessionApi(name,'POST','/releases/' + id + '/current-analysis',{});
  if ((await getSessionActor()).name !== name) return Response.json({code:'SESSION_CHANGED'}, {status:403});
  const response = jsonRelay(result);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}