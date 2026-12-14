import type {PlatformEvent} from './platform-events';

export const caseStages={assigned:'待接办',following:'跟进中',review:'待独立复核',returned:'已退回补证',closed:'已复核'} as const;
export const caseActions={assign:'分派机构',take:'认领并指定复核机构',claim:'接办异常',submit:'提交复核',return:'退回补证',close:'完成复核'} as const;
export const caseResults={confirmed:'异常已核实',cleared:'复核后排除异常'} as const;
export type CaseStage=keyof typeof caseStages;
export type CaseAction=keyof typeof caseActions;
export type CaseResult=keyof typeof caseResults;
export type EvidenceRef={key:string; label:string; reference:string};
export type CaseEntry={revision:number; action:CaseAction; actor:string; org:string|null; at:string; note:string; evidence:EvidenceRef[]; outcome:CaseResult|null};
export type CaseRecord={event:PlatformEvent; owner:string; reviewer:string; stage:CaseStage; revision:number; entries:CaseEntry[]; references:EvidenceRef[]};
export type CasePackLink={id:string;code:string;matchingTx:string|null};
export type CaseDetail={record:CaseRecord|null; references:EvidenceRef[]; actions:CaseAction[]; orgs:string[]; owner:string; links:CasePackLink[]};
export type CaseListItem={id:string; label:string; ref:string|null; kind:PlatformEvent['kind']; owner:string; reviewer:string; stage:CaseStage; updated:string};
export type CaseActor={name:string; org:string};

export function permittedCaseActions(record:Pick<CaseRecord,'owner'|'reviewer'|'stage'>|null, actor:CaseActor): CaseAction[] {
  if(!record) return ['take'];
  if(actor.org===record.owner) {
    if(record.stage==='assigned') return ['claim'];
    if(record.stage==='following' || record.stage==='returned') return ['submit'];
  }
  if(record.stage==='review' && actor.org===record.reviewer && actor.org!==record.owner) return ['close','return'];
  return [];
}
