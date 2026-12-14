import {getSessionActor,callSessionApi,jsonRelay} from '@/lib/server/session';
export async function GET(request:Request){
  const {name,identity}=await getSessionActor();
  if(identity.workspace!=='management' || !['admin','auditor'].includes(identity.role)) return Response.json({code:'FORBIDDEN'},{status:403});
  const id=new URL(request.url).searchParams.get('id');
  if(id!==null && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return Response.json({code:'INVALID_ID'},{status:400});
  return jsonRelay(await callSessionApi(name,'GET','/overview/investigation-audit'+(id?'?id='+encodeURIComponent(id):'')));
}
