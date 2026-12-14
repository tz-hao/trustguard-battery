import {callSessionApi,getSessionActor,jsonRelay} from '@/lib/server/session';
export async function GET(){
  const {name}=await getSessionActor();
  return jsonRelay(await callSessionApi(name,'GET','/overview/policies'));
}
