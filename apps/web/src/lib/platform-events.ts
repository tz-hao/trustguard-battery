import {ERROR_DESCRIPTIONS} from './types';

export const eventKinds = {transaction:'交易异常',risk:'高风险凭证',investigation:'调查异常'} as const;
export type EventKind = keyof typeof eventKinds;
export type PlatformEvent = {
  id:string;kind:EventKind;org:string|null;action:string|null;resource:string|null;ref:string|null;
  evidenceHash?:string|null;state:string;reason:string|null;createdAt:string;updatedAt:string;tx:string|null;block:string|null;
  steps:{at:string;label:string;ref:string}[];
};
export type PlatformFeed = {version:1;updatedAt:string;events:PlatformEvent[]};

export const eventStates:Record<string,string>={invalid:'交易无效',rejected:'请求被拒绝',unknown:'交易结果待确认',high:'高风险',failed:'调查失败',revoked:'调查授权已失效',partial:'调查部分完成',unavailable:'调查不可用'};
// Audit entries describe the request at the time it was made, not the reader's permissions.
export const eventReasons: Record<string,string> = {
  ...ERROR_DESCRIPTIONS,
  FORBIDDEN: '该次操作未通过当时的机构、岗位或资产持有权校验',
  INVALID_STATE: '操作时的资产状态不符合要求',
  AI_NOT_CONFIGURED: '调查服务未配置，任务未能启动',
  SESSION_REQUIRED: '原调查会话已失效，需要重新取得授权',
  TURN_INTERRUPTED: '该轮调查中断，未收到完整回执',
  STATISTICAL_OUTLIER: '量测记录命中统计离群规则',
  MISSING_MEASUREMENTS: '凭证记录了缺失量测',
  OPERATION_RULE: '凭证命中机构操作风险规则',
};
