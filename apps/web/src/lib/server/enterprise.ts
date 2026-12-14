import 'server-only';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {getRuntimeDir} from './api-client';
import {SESSION_COOKIE} from './demo-sessions';
import {sessionIdentity} from './session';
import type {PackJourneyRecord} from '@/app/manage/PackJourney';

export async function enterpriseAdmin() {
  const actor=sessionIdentity((await cookies()).get(SESSION_COOKIE)?.value);
  if(actor?.workspace!=='management' || actor.role!=='admin' || actor.taskAsset) redirect('/login');
  return actor;
}

export async function managementSummary(){
  try{
    const api=new URL(process.env.TRUSTGUARD_API_BASE_URL??'https://localhost:13000/api/v1');
    const filename=path.join(getRuntimeDir(),'platform-summary-'+(api.port||'443')+'.json');
    const snapshot=JSON.parse(await readFile(/*turbopackIgnore: true*/ filename,'utf8')) as {updatedAt:string;metrics:Record<string,number|string|null>;channel:string;localFixture?:boolean;journeys?:PackJourneyRecord[]|null};
    const age=Date.now()-Date.parse(snapshot.updatedAt);
    return Number.isFinite(age) && age>=0 && age<90000 && snapshot.metrics?snapshot:null;
  }catch{return null;}
}
