'use client';

import React, { useState } from 'react';
import { submitWithReceipt } from '@/lib/commands';
import { useOverview } from '@/lib/use-overview';
import {
  CheckCircle2,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import './policies.css';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { useIdentity } from '@/components/IdentityProvider';
import {
  EmptyState,
  HashChip,
  OrgBadge,
  OverviewLoadNotice,
  PageBanner,
  SectionHeader,
  TxResultBanner,
} from '@/components/Badges';
import {PagedRecords} from '@/components/Visuals';
import { PolicyImpactBars } from './PolicyImpactBars';
import { ORG_PROFILES, formatDateTime, orgName, type PolicyData } from '@/lib/types';

interface PolicyPreviewRecord {
  id: string;
  policyHash: string;
  baseVersion: string;
  testsHash: string;
  passed: boolean;
  createdAt: string;
  report: {
    candidateVersion: number;
    releaseWindow?: {before: number; after: number};
    changedFields: string[];
    authorizationDifference: { before: string[]; after: string[] };
    newUnauthorizedReleasePathsInPresetCases: number | null;
    ruleProof?: { packageId: string; ruleSourceHash: string; verified: boolean };
    tests: { name: string; result: string; elapsedSeconds: number }[];
  };
}

interface PolicyCandidate {
  id: string;
  baseVersion: number;
  state: string;
  testsHash: string;
  approvals: { msp: string; at: string }[];
  policy: PolicyData;
}

interface PoliciesPayload {
  currentPolicy: PolicyData;
  candidates: PolicyCandidate[];
  previews: PolicyPreviewRecord[];
}

const policyOrganizations = (ids:string[]) => ids.map(orgName).join('、');

export default function PoliciesPage() {
  const { actor, capabilities, switching } = useIdentity();
  const { data, loading, error, load } = useOverview<PoliciesPayload>('/api/bff/policies', actor?.name);
  const [expandedId,setExpandedId] = useState<string | null>();
  const [candidateDrafts, setCandidateDrafts] = useState<
    Record<string, { id: string; policy: PolicyData; testsHash: string }>
  >({});
  const [previewing, setPreviewing] = useState(false);
  const [secondsInput, setSecondsInput] = useState<string | null>(null);
  const secondsText = secondsInput ?? String(Math.max(60, (data?.currentPolicy.releaseSeconds ?? 600) - 60));
  const seconds = Number(secondsText);
  const validSeconds = /^\d+$/.test(secondsText) && Number.isSafeInteger(seconds) && seconds >= 60 && seconds <= 3600;
  const command = useCommandReceipt({ data, load, unavailable: loading || switching || error !== null || previewing });
  const busy = previewing || command.busy;
  const [confirmActivateId, setConfirmActivateId] = useState<string | null>(null);

  const unavailable = command.blocked;
  function refresh() {
    setConfirmActivateId(null);
    void command.refresh();
  }

  async function runPolicyPreview(mode: 'weak' | 'safe') {
    if (unavailable || !data?.currentPolicy || (mode === 'safe' && !validSeconds)) return;
    setPreviewing(true);
    command.show(null);
    try {
      const id = `ui-pol-${mode}-${Date.now().toString(36)}`;
      const candidatePolicy =
        mode === 'weak'
          ? { ...data.currentPolicy, version: data.currentPolicy.version + 1, requiredOrgs: ['PackOrgMSP'] }
          : {
              ...data.currentPolicy,
              version: data.currentPolicy.version + 1,
              releaseSeconds: seconds,
            };

      const res = await fetch('/api/bff/policy-preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, policy: candidatePolicy }),
      });
      const json = await res.json();
      if (!res.ok) {
        command.show({
          ok: false,
          title: res.status === 403 ? '当前岗位无权预演策略' : '策略预演未完成，请检查策略状态',
          errorCode: json.code ?? `HTTP_${res.status}`,
        });
      } else {
        const passed = Boolean(json.report?.passed);
        if (passed && json.testsHash) {
          setCandidateDrafts(prev => ({
            ...prev,
            [id]: { id, policy: candidatePolicy, testsHash: String(json.testsHash) },
          }));
        }
        command.show({
          ok: passed,
          title: passed
            ? `候选策略 v${candidatePolicy.version} 通过本次隔离回归`
            : '本次隔离回归未通过，候选策略已停止提议。可在执行明细中查看结果。',
          errorCode: passed ? undefined : 'UNSAFE_POLICY_BLOCKED',
        });
        setExpandedId(id);
        await load();
      }
    } catch {
      command.show({ok:false, title:'未收到预演结果，请先刷新策略状态核对报告。'});
    } finally {
      setPreviewing(false);
    }
  }

  function executePolicyCmd(
    resource: 'policy-candidates' | 'policy-approvals' | 'policy-activations',
    payload: { id: string },
    label: string,
  ) {
    if (!actor || !data || unavailable) return;
    const version = data.currentPolicy.version;
    return command.submit(() => submitWithReceipt(`commands/${resource}`, actor, { data: payload }, {
      success: `${label} 已上链确认`, failure: `${label} 被拦截`,
    }), {
      visible: fresh => {
        if (fresh.currentPolicy.version > version) return true;
        const candidate = fresh.candidates.find(c => c.id === payload.id);
        if (resource === 'policy-candidates') return !!candidate;
        if (resource === 'policy-approvals') return !!candidate?.approvals.some(a => a.msp === actor.mspId);
        return candidate?.state === 'ACTIVE';
      },
    });
  }

  return (
    <div className="space-y-5">
      <PageBanner
        title="安全策略管理"
        right={
          <button
            onClick={refresh}
            disabled={loading || busy}
            className="work-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新策略状态
          </button>
        }
      />

      <OverviewLoadNotice loading={loading} error={error} hasData={Boolean(data)} onRetry={refresh} />
      <TxResultBanner {...command.banner} />

      {data && (
        <div className="space-y-5">
          <div className="policy-overview card-surface">
            <div className="policy-active">
              <SectionHeader
                title={`生效策略 v${data.currentPolicy.version}`}
                icon={<Shield className="h-4 w-4 text-[#159B76]" />}
              />

              <dl className="policy-facts">
                <div>
                  <dt className="text-ink-secondary">常规放行会签机构</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {data.currentPolicy.requiredOrgs.map(o => (
                      <OrgBadge key={o} mspId={o} />
                    ))}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-secondary">高风险放行所需机构</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {data.currentPolicy.highRiskOrgs.map(o => (
                      <OrgBadge key={o} mspId={o} />
                    ))}
                  </dd>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-ink-secondary">风控凭证最长有效期</dt>
                    <dd className="mono mt-1 text-base font-bold text-[#172B3A]">{data.currentPolicy.maxRiskSeconds} 秒</dd>
                  </div>
                  <div>
                    <dt className="text-ink-secondary">放行审批窗口</dt>
                    <dd className="mono mt-1 text-base font-bold text-[#172B3A]">{data.currentPolicy.releaseSeconds} 秒</dd>
                  </div>
                </div>
              </dl>

              </div>
            <div className="policy-actions">
              {actor?.role === 'admin' && <div>
                <SectionHeader title="隔离预演" subtitle="预演结果仅供核对，生效策略保持不变。"/>
                <label className="mb-3 inline-flex items-center gap-2 text-xs font-semibold text-ink">
                  <span>候选放行窗口（秒）</span>
                  <input
                    type="number"
                    min={60}
                    max={3600}
                    step={1}
                    className="mono w-24 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-ink shadow-2xs transition focus:border-brand focus:outline-none"
                    value={secondsText}
                    onChange={e => setSecondsInput(e.target.value)}
                    aria-invalid={!validSeconds}
                  />
                </label>
                {validSeconds ? <PolicyImpactBars currentWindowSec={data.currentPolicy.releaseSeconds}
                  candidateWindowSec={seconds}/> : <p role="alert" className="mb-2 text-sm text-red-700">请输入 60 到 3600 之间的整数。</p>}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    disabled={unavailable}
                    onClick={() => void runPolicyPreview('weak')}
                    className="work-secondary"
                  >
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
                    推演弱化策略（单方）
                  </button>
                  <button
                    disabled={unavailable || !validSeconds || actor?.role !== 'admin'}
                    onClick={() => void runPolicyPreview('safe')}
                    className="work-primary"
                  >
                    <Play className="h-3.5 w-3.5" />
                    推演合规策略
                  </button>
                </div>
              </div>}

            <div className="policy-versions">
              <SectionHeader
                title={`候选策略与四方会签（${data.candidates.length}）`}
              />
              {data.candidates.length === 0 ? (
                <EmptyState title="暂无候选策略记录" />
              ) : (
                <div className="space-y-2.5 text-xs">
                  {data.candidates.map(c => (
                    <div key={c.id} className="subtle-surface p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="mono truncate font-bold text-[#172B3A]">{c.id}</span>
                        <span
                          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${
                            c.state === 'ACTIVE' ? 'bg-[#159B76]/15 text-[#159B76]' : 'bg-[#D99A2B]/15 text-[#b07612]'
                          }`}
                        >
                          {c.state==='ACTIVE'?'已生效':c.state==='CANDIDATE'?'候选':c.state} (v{c.policy.version})
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {c.approvals.map(a => (
                          <OrgBadge key={a.msp} mspId={a.msp} />
                        ))}
                      </div>
                      {c.state === 'CANDIDATE' && c.baseVersion !== data.currentPolicy.version &&
                        <p className="mt-2 text-ink-secondary">生效策略已变更，请重新预演。</p>}
                      {c.state === 'CANDIDATE' && c.baseVersion === data.currentPolicy.version && (() => {
                        const alreadySigned = Boolean(actor?.mspId && c.approvals.some(a => a.msp === actor.mspId));
                        const allFourApproved = ORG_PROFILES.every(org=>c.approvals.some(a=>a.msp===org.mspId));
                        const canActivate = actor?.role === 'admin' && allFourApproved;
                        const confirming = confirmActivateId === c.id;
                        return (
                          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#dce4ee] pt-2">
                            {actor?.role==='admin' && !allFourApproved &&
                              <p className="w-full text-xs text-ink-secondary">等待独立复核方签署 · 已收到 {c.approvals.length}/4 家机构的会签</p>}
                            {capabilities.canApprovePolicies && (alreadySigned ?
                              <span className="text-ink-secondary">本组织已批准</span> : <button
                                type="button"
                                disabled={unavailable}
                                title="批准该候选策略"
                                onClick={() => void executePolicyCmd('policy-approvals', { id: c.id }, `批准候选 ${c.id}`)}
                                className="work-secondary"
                              >审计员批准 ({actor?.mspId})</button>)}
                            {canActivate && <button
                              type="button"
                              disabled={unavailable}
                              title="点击激活该策略"
                              onClick={() => {
                                if (!confirming) {
                                  setConfirmActivateId(c.id);
                                  return;
                                }
                                setConfirmActivateId(null);
                                void executePolicyCmd('policy-activations', { id: c.id }, `激活策略 ${c.id}`);
                              }}
                              className={confirming ? 'policy-confirm' : 'work-primary'}
                            >
                              {confirming ? '再次点击确认正式激活' : `正式激活 (${c.approvals.length}/4)`}
                            </button>}
                            {canActivate && confirming && (
                              <button
                                type="button"
                                onClick={() => setConfirmActivateId(null)}
                                className="cursor-pointer text-[11px] font-medium text-[#64748B] hover:text-[#172B3A]"
                              >
                                取消
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              )}
            </div>
            </div>
          </div>

          <div className="card-surface p-5">
            <SectionHeader
              title="预演报告与授权变更"
            />
            {data.previews.length === 0 ? (
              <EmptyState title="暂无策略预演报告" />
            ) : (
              <PagedRecords items={data.previews} label="预演报告分页" size={6} key={data.previews[0]?.id}>
                {rows=>rows.map(prev => {
                  const window = prev.report.releaseWindow;
                  const reconstructable = window && window.before === data.currentPolicy.releaseSeconds &&
                    prev.report.changedFields.every(k => k === 'version' || k === 'releaseSeconds');
                  const draft = Number(prev.baseVersion) === data.currentPolicy.version
                    ? candidateDrafts[prev.id] ?? (reconstructable ? {id:prev.id,testsHash:prev.testsHash,
                        policy:{...data.currentPolicy,version:prev.report.candidateVersion,releaseSeconds:window.after}} : null) : null;
                  const actionable = actor?.role === 'admin' && prev.passed && !!draft && !data.candidates.some(c => c.id === prev.id);
                  const open = expandedId === undefined
                    ? actionable && data.previews[0]?.id === prev.id
                    : expandedId === prev.id;
                  return (
                    <details key={prev.id} className="work-disclosure policy-report" open={open}>
                      <summary onClick={event=>{
                        event.preventDefault();
                        setExpandedId(open ? null : prev.id);
                      }}>
                        <span data-passed={prev.passed}>
                          {prev.passed ? <CheckCircle2 size={17}/> : <XCircle size={17}/>}
                          {prev.passed ? '回归通过' : '未通过，已阻止发布'}
                        </span>
                        <strong>v{prev.baseVersion} → v{prev.report.candidateVersion}</strong>
                        <span>{prev.report.tests?.length
                          ? `${prev.report.tests.filter(t=>t.result==='pass').length} / ${prev.report.tests.length} 项通过`
                          : '暂无测试明细'}</span>
                        <time dateTime={prev.createdAt}>{formatDateTime(prev.createdAt)}</time>
                      </summary>
                      <div className="policy-evidence">
                      <code>{prev.id}</code>
                      <div className="mt-3 grid grid-cols-1 gap-2.5 rounded-lg border border-[#dce4ee] bg-white p-3 sm:grid-cols-2">
                        <div>
                          <div className="text-[10px] text-[#64748B]">变更前必需组织</div>
                          <div className="mono mt-0.5 font-semibold text-[#172B3A]">
                            {policyOrganizations(prev.report.authorizationDifference.before)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-[#64748B]">变更后必需组织</div>
                          <div className={`mono mt-0.5 font-bold ${prev.passed ? 'text-[#159B76]' : 'text-[#DC5353]'}`}>
                            {policyOrganizations(prev.report.authorizationDifference.after)}
                          </div>
                        </div>
                      </div>

                      {window && <p className="mt-2 text-xs">放行窗口 {window.before} 秒 → {window.after} 秒</p>}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <HashChip value={prev.testsHash} label="回归证据哈希" />
                        {prev.report.ruleProof && (
                          <HashChip value={prev.report.ruleProof.ruleSourceHash} label="部署源码核验" />
                        )}
                        {actionable && (
                          <button
                            type="button"
                            disabled={unavailable || actor?.role !== 'admin'}
                            onClick={() =>
                              void executePolicyCmd(
                                'policy-candidates',
                                draft,
                                `提交候选策略 ${prev.id}`,
                              )
                            }
                            className="work-primary"
                          >
                            提交为链上候选提案
                          </button>
                        )}

                      </div>

                      {prev.report.tests?.length > 0 && (
                        <details className="work-disclosure policy-checks">
                          <summary>测试明细（{prev.report.tests.length} 项）</summary>
                          <ul>
                            {[...prev.report.tests].sort((a,b)=>Number(a.result==='pass')-Number(b.result==='pass')).map(t => (
                              <li key={t.name}>
                                <code>{t.name}</code>
                                <strong data-passed={t.result==='pass'}>{t.result==='pass'?'通过':t.result==='fail'?'失败':t.result}</strong>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      </div>
                    </details>
                  );
                })}
              </PagedRecords>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
