import { NextResponse } from 'next/server';
import { getSessionActor, verifyCsrf } from '@/lib/server/session';
import { platformCodeLabEnabled,labOrganization,checkPlatformCode,checkPlatformFixture } from '@/lib/server/lab-code-check';

export async function POST(request:Request) {
  const csrf=verifyCsrf(request);
  if(csrf) return csrf;
  const host = (request.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  if (!platformCodeLabEnabled() || !['localhost','127.0.0.1','[::1]'].includes(host)) {
    return NextResponse.json({code:'LAB_NOT_ENABLED'},{status:403});
  }
  try {
    const body=await request.json().catch(()=>null);
    if(!body || typeof body!=='object' || Object.keys(body).length!==1 || typeof body.attackId!=='string' ||
       !/^(A[1-8]|ALL)$/.test(body.attackId)) {
      return NextResponse.json({code:'INVALID_ATTACK_ID'},{status:400});
    }
    const {identity}=await getSessionActor();
    if(identity.workspace!=='management' || identity.role!=='admin' || identity.taskAsset ||
      labOrganization(body.attackId)!==identity.mspId || !['127.0.0.1','localhost','[::1]'].includes(new URL(request.url).hostname)) {
      return NextResponse.json({code:'FORBIDDEN'},{status:403});
    }
    const fixtures={A1:'a1',A2:'a2',A3:'a3',A4:'a4',A5:'a5',A6:'a6',A8:'a8'} as const;
    const fixture=fixtures[body.attackId as keyof typeof fixtures];
    const result=body.attackId==='A7'?await checkPlatformCode():await checkPlatformFixture(fixture);
    return NextResponse.json({results:[result]});
  } catch(error) {
    const reason=error instanceof Error?error.message:'';
    if(reason==='LAB_NOT_ENABLED') return NextResponse.json({code:reason,message:'本机未启用该项隔离实验。'},{status:403});
    if(reason==='SESSION_REQUIRED'||reason==='SESSION_CHANGED') {
      return NextResponse.json({code:reason,message:'管理会话已退出或岗位已变化，请重新进入。'},{status:403});
    }
    if(['LAB_DECISION_UNCONFIRMED','LAB_PREVIEW_NOT_VERIFIED','LAB_SAMPLE_CHANGED'].includes(reason))
      return NextResponse.json({code:reason,message:'未取得可核验的判定，本次不计通过。'},{status:409});
    if(reason==='LAB_TRANSFER_EXPIRED') return NextResponse.json({code:reason,message:'A4 交接单已过期，本次未取得有效期内的核验回执。'},{status:409});
    if(reason==='LAB_SAMPLE_UNAVAILABLE') {
      return NextResponse.json({code:reason,message:'未找到符合本项前置条件的本地仿真样本。'},{status:404});
    }
    return NextResponse.json({code:'LAB_READ_FAILED',message:'未取得完整的链上查询结果，请稍后重试。'},{status:502});
  }
}
