import type { BatteryAssetView, OrganizationMSP, PublicIdentity } from './types';

export type RoutePath =
  | '/enterprise'
  | '/events'
  | '/pack-journey'
  | '/identity'
  | '/inspections'
  | '/trace'
  | '/approvals'
  | '/transfers'
  | '/risk'
  | '/policies'
  | '/lab'
  | '/audit'
  | '/organizations'
  | '/investigation-audit';

interface RouteMeta {
  href: RoutePath;
  /** Secondary views keep their own route checks and share a single sidebar entry. */
  parent?: RoutePath;
  group: string;
  label: string;
  shortDesc: string;
}

export const ALL_ROUTES: RouteMeta[] = [
  { href: '/enterprise', group: '企业工作台', label: '企业概况', shortDesc: '本企业的管理事项与待办' },
  { href: '/pack-journey', group: '企业工作台', label: '电池溯源', shortDesc: '按电池码查询机构足迹与链上记录' },
  { href: '/events', group: '企业工作台', label: '异常与复核', shortDesc: '接办异常、补充依据与跨机构复核' },
  { href: '/identity', group: '电池管理', label: '电池数字身份', shortDesc: 'GB/T 34014 按码查档、批次建档与生命周期推进' },
  { href: '/inspections', group: '电池管理', label: '质量检测中心', shortDesc: '加密检测报告签发、AI 筛查与独立复检' },
  { href: '/trace', group: '电池管理', label: '电池谱系追溯', shortDesc: '批次/单电芯谱系图谱与装配供货管理' },
  { href: '/approvals', group: '企业协作', label: '联合审批中心', shortDesc: 'PACK 放行申请与多组织背书会签' },
  { href: '/transfers', group: '企业协作', label: '企业交接管理', shortDesc: '四阶段跨企业双向交接与退役回收移交' },
  { href: '/risk', parent: '/events', group: '企业工作台', label: 'AI 风险分析', shortDesc: '按触发原因复核本企业风险凭证' },
  { href: '/audit', group: '安全与治理', label: '审计中心', shortDesc: '核对交易、签名日志和链上摘要' },
  { href: '/investigation-audit', parent: '/audit', group: '安全与治理', label: '调查记录', shortDesc: '核对本机构的调查任务与证据引用' },
  { href: '/policies', group: '安全与治理', label: '安全策略管理', shortDesc: '策略隔离预演、四组织会签与版本激活' },
  { href: '/lab', group: '安全与治理', label: '安全攻防实验室', shortDesc: '查看本机构安全场景和核验回执' },
  { href: '/organizations', group: '安全与治理', label: '组织与权限', shortDesc: '核对联盟岗位与当前访问范围' },
];

export const BUSINESS_ROLES: Record<string, string> = {
  'cell-manufacturer':'电芯建档员', 'cell-approver':'电芯审批员',
  'pack-manufacturer':'电池建档员', 'pack-assembler':'装配员', 'pack-release':'放行员',
  'pack-approver':'装配审批员', 'pack-custodian':'交接员', 'pack-operator':'生命周期管理员',
  'lab-inspector':'质量检测员', 'lab-auditor':'独立复检员', 'lab-approver':'质检审批员',
  'recycle-custodian':'回收交接员', 'recycle-recycler':'回收处理员', 'recycle-approver':'回收审批员',
};
export const CORE_IDENTITY_NAMES = new Set(Object.keys(BUSINESS_ROLES));
export const ADMIN_NAMES: Record<OrganizationMSP,string> = {
  CellOrgMSP:'cell-admin', PackOrgMSP:'pack-admin', LabOrgMSP:'lab-admin', RecycleOrgMSP:'recycle-admin',
};
export const AUDITOR_NAMES: Record<OrganizationMSP, string> = {
  CellOrgMSP: 'cell-auditor', PackOrgMSP: 'pack-auditor', LabOrgMSP: 'lab-auditor', RecycleOrgMSP: 'recycle-auditor',
};
type Workspace = 'business' | 'management';
export function workspaceRoster(identities: PublicIdentity[], workspace: Workspace, org?: string, currentRole?: string) {
  return identities.filter(i => {
    if (org && i.mspId !== org) return false;
    if (workspace === 'business') return CORE_IDENTITY_NAMES.has(i.name);
    if (currentRole === 'auditor') return i.role === 'auditor' && AUDITOR_NAMES[i.mspId] === i.name;
    return (!currentRole || currentRole === 'admin') && i.role === 'admin' && ADMIN_NAMES[i.mspId] === i.name;
  }).map(i => ({ ...i, workspace, roleLabel: workspace === 'business' ? BUSINESS_ROLES[i.name]
    : i.role === 'auditor' ? '独立复核员' : '企业管理员' }));
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  manufacturer: '电芯与电池批次建档、24 位编码注册与供货授权',
  assembler: '模组与电池包成组绑定、拆解及谱系维护',
  inspector: '质量检测签发、量测筛查与健康度采集',
  release: '发起电池包放行申请并执行最终放行',
  approver: '代表本企业参与多方联合放行审批',
  custodian: '发起、签收并确认跨企业电池包交接',
  operator: '登记装车、首用、退役及生命周期记录',
  recycler: '确认退役电池包回收接收与正式报废核销',
  auditor: '发起独立复检、审批策略变更与审计核验',
  admin: '负责全局策略预演、组织权限与系统治理',
  viewer: '只读浏览资产档案、谱系图谱与运行态势',
};

export function getAllowedRoutes(actor: PublicIdentity | null): RoutePath[] {
  if (!actor) return [];
  const { role } = actor;

  if (actor.workspace === 'management') {
    if (role === 'admin') return ['/enterprise','/pack-journey','/events','/risk','/audit','/policies','/organizations','/lab','/investigation-audit'];
    if (role === 'auditor') return ['/policies', '/audit', '/investigation-audit'];
    return [];
  }
  if (actor.taskAsset) {
    if (role === 'custodian') return ['/transfers', '/identity'];
    if (role === 'operator') return ['/identity'];
    return [];
  }
  if (actor.name === 'lab-auditor' && role === 'auditor' && actor.mspId === 'LabOrgMSP') return ['/inspections', '/trace', '/identity'];
  switch (role) {
    case 'manufacturer':
      // 电芯/PACK 生产制造员专注「电池数字身份」与「电池谱系追溯」
      return ['/identity', '/trace'];
    case 'assembler':
      return ['/trace', '/identity'];
    case 'inspector':
      return ['/inspections', '/identity', '/trace'];
    case 'release':
      return ['/approvals', '/trace', '/identity'];
    case 'approver':
      return ['/approvals'];
    case 'custodian':
      return ['/transfers', '/identity', '/trace'];
    case 'operator':
      return ['/identity', '/trace', '/transfers'];
    case 'recycler':
      return ['/identity', '/transfers', '/trace'];
    default:
      return [];
  }
}

export function getDefaultRouteForActor(actor: PublicIdentity | null): RoutePath | '/login' {
  return getAllowedRoutes(actor)[0] ?? '/login';
}

export function canAccessRoute(actor: PublicIdentity | null, pathname: string): boolean {
  if (pathname === '/login') return true;
  return getAllowedRoutes(actor).some(route => pathname === route || pathname.startsWith(`${route}/`));
}

function protectedAssetReader(actor: PublicIdentity | null, asset: Pick<BatteryAssetView, 'id'>) {
  return !!actor && actor.workspace === 'business' && (!actor.taskAsset || actor.taskAsset === asset.id) &&
    ['manufacturer', 'operator', 'custodian', 'inspector', 'auditor'].includes(actor.role);
}

export function canRequestHealth(actor: PublicIdentity | null, asset: Pick<BatteryAssetView, 'id' | 'holderMSP'>) {
  return protectedAssetReader(actor, asset) && (actor?.mspId === asset.holderMSP || actor?.mspId === 'LabOrgMSP');
}

// The asset dossier is the holder view. Report owners retain their separate quality workspace.
export function canRequestHolderReports(actor: PublicIdentity | null, asset: Pick<BatteryAssetView, 'id' | 'holderMSP'>) {
  return protectedAssetReader(actor, asset) && actor?.mspId === asset.holderMSP;
}

export type RoleCapabilities = ReturnType<typeof getCapabilities>;

export function getCapabilities(actor: PublicIdentity | null) {
  const msp = actor?.mspId;
  const role = actor?.role;
  const cellManufacturer = msp === 'CellOrgMSP' && role === 'manufacturer';
  const labInspector = msp === 'LabOrgMSP' && role === 'inspector';
  const packOperator = msp === 'PackOrgMSP' && role === 'operator';
  const lifecycleOperator = packOperator || (msp === 'CellOrgMSP' && role === 'operator') ||
    (msp === 'RecycleOrgMSP' && role === 'recycler');

  // Match ScanService.record / recent. Looking up a code does not require a site observation.
  const canRecordScans = !!actor && actor.workspace === 'business' && !actor.taskAsset && ['manufacturer', 'assembler', 'inspector', 'custodian', 'operator', 'recycler'].includes(role ?? '');

  return {
    canCreateBatch: cellManufacturer,
    canRegisterAnyAsset: cellManufacturer || (msp === 'PackOrgMSP' && role === 'manufacturer'),
    canAuthorizeAssembly: cellManufacturer,
    canBindAssembly: msp === 'PackOrgMSP' && role === 'assembler',
    canSubmitInspection: labInspector,
    canImportHealth: labInspector,
    canProposeRetest: actor?.workspace === 'business' && msp === 'LabOrgMSP' && role === 'auditor',
    canReadScans: canRecordScans || (actor?.workspace === 'business' && !actor.taskAsset && role === 'auditor'),
    canRecordScans,
    canAdvanceAnyLifecycle: lifecycleOperator,
    canProposeCorrection: lifecycleOperator,
    canApprovePolicies: role === 'auditor' && actor?.workspace === 'management',
  };
}

export function getRoleSummaryForIdentity(identity: PublicIdentity): string {
  if (identity.workspace === 'management' && identity.role === 'auditor') return '独立会签策略、审核日期更正并核对本企业审计记录';
  if (identity.mspId === 'CellOrgMSP' && identity.role === 'manufacturer') {
    return '电芯批次建档、24 位国标码注册与供货授权';
  }
  if (identity.mspId === 'PackOrgMSP' && identity.role === 'manufacturer') {
    return '电池模组与动力电池包 24 位身份建档';
  }
  if (identity.mspId === 'RecycleOrgMSP' && identity.role === 'custodian') {
    return '签收退役电池包交接凭证并完成接收移交';
  }
  if (identity.name === 'lab-auditor' && identity.workspace !== 'management') return '提出独立复检，核对质检证据及批次影响';
  return ROLE_DESCRIPTIONS[identity.role] ?? '企业工作台岗位身份';
}
