import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/server/demo-sessions';
import { sessionIdentity, verifyCsrf, jsonRelay } from '@/lib/server/session';
import { callBackendApi, sha256Hex } from '@/lib/server/api-client';

export async function POST(request:Request){
  const csrf=verifyCsrf(request);
  if(csrf) return csrf;
  const token=(await cookies()).get(SESSION_COOKIE)?.value;
  const actor=sessionIdentity(token);
  if(!token || !actor) return NextResponse.json({code:'SESSION_REQUIRED'},{status:401});
  if(actor.workspace !== 'business' || actor.mspId!=='LabOrgMSP' || !['inspector','auditor'].includes(actor.role)) return NextResponse.json({code:'FORBIDDEN'},{status:403});
  const input=await request.json().catch(()=>null);
  if(!input || !['open','advance','cancel'].includes(input.action)) return NextResponse.json({code:'INVALID_INPUT'},{status:400});
  const {action,...body}=input;
  const result=await callBackendApi(actor.name,'POST','/batch-investigations/'+action,{...body,lease:sha256Hex(token)},sha256Hex(token));
  if(!sessionIdentity(token)) return NextResponse.json({code:'SESSION_CHANGED'},{status:401});
  return jsonRelay(result);
}
