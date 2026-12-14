'use client';

import React, { useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { TxResultBanner } from '@/components/Badges';
import { SlideDrawer } from '@/components/Visuals';
import { useIdentity } from '@/components/IdentityProvider';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { submitWithReceipt } from '@/lib/commands';

const YEAR_CODES = '123456789ABCDEFGHJKLMNPRSTVWXY';
const MONTH_CODES = '123456789ABC';
const DAY_CODES = '123456789ABCDEFGHJKLMNPRSTVWXY0';
const PRODUCT_PREFIX = { CELL: 'SMAC', MODULE: 'DMAM', PACK: 'DMAP' } as const;

function encodeGbtDate(isoDate: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2011 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  const yChar = YEAR_CODES[(year - 2011) % 30];
  const mChar = MONTH_CODES[month - 1];
  const dChar = DAY_CODES[day - 1];
  return `${yChar}${mChar}${dChar}`;
}

function buildStandardCode(kind: 'CELL' | 'MODULE' | 'PACK', chem: 'B' | 'E' | 'J', mfgDate: string): string {
  const prefix = PRODUCT_PREFIX[kind];
  const dateCode = encodeGbtDate(mfgDate) ?? 'E11';
  const serial = String(Math.floor(1000000 + Math.random() * 8000000));
  return `${prefix}${chem}010000001${dateCode}${serial}`;
}

export function RegistrationDrawer({
  open,
  onClose,
  initialBatchId,
  onRegistered, registeredCode,
}: {
  open: boolean;
  onClose: () => void;
  initialBatchId: string;
  onRegistered: (code: string) => void;
  registeredCode: string;
}) {
  const { actor, loading, switching } = useIdentity();
  const command = useCommandReceipt({ unavailable: loading || switching });
  const [prepared, setPrepared] = useState('');
  return (
    <SlideDrawer
      open={open}
      onClose={onClose}
      title="新增模拟电芯批次与 24 位标准编码建档"
      subtitle={`当前操作证书：${actor?.name ?? '加载中...'} · 严格执行 GB/T 34014 编码、日期与组织归属校验`}
    >
      {open && (
        <RegistrationDrawerBody
          key={`${initialBatchId}-${actor?.mspId ?? ''}`}
          command={command}
          prepared={prepared}
          setPrepared={setPrepared}
          initialBatchId={initialBatchId}
          registeredCode={registeredCode}
          onRegistered={onRegistered}
        />
      )}
    </SlideDrawer>
  );
}

function RegistrationDrawerBody({
  command, prepared, setPrepared,
  initialBatchId,
  onRegistered, registeredCode,
}: {
  command: ReturnType<typeof useCommandReceipt>;
  prepared: string;
  setPrepared: (id: string) => void;
  initialBatchId: string;
  onRegistered: (code: string) => void;
  registeredCode: string;
}) {
  const { actor } = useIdentity();

  const initialKind: 'CELL' | 'MODULE' | 'PACK' =
    actor?.mspId === 'PackOrgMSP' && actor.role === 'manufacturer' ? 'MODULE' : 'CELL';

  const { busy: regBusy, blocked } = command;
  const [regBatchId, setRegBatchId] = useState(initialBatchId);
  const [regKind, setRegKind] = useState<'CELL' | 'MODULE' | 'PACK'>(initialKind);
  const [regChem, setRegChem] = useState<'B' | 'E' | 'J'>('B');
  const [regMfgDate, setRegMfgDate] = useState('2024-01-01');
  const [regCode, setRegCode] = useState(() => buildStandardCode(initialKind, 'B', '2024-01-01'));
  const [regLifeMonths, setRegLifeMonths] = useState('96');

  const canCreateBatch = actor?.mspId === 'CellOrgMSP' && actor?.role === 'manufacturer';
  const normalized = regCode.trim().toUpperCase();
  const formatOk = /^[0-9A-Z]{24}$/.test(normalized);
  const dateMatches = encodeGbtDate(regMfgDate) === normalized.slice(14, 17);
  const parts = [['厂商',0,3],['类型',3,4],['材料',4,5],['规格',5,7],['追溯',7,14],['日期',14,17],['序列号',17,24]] as const;
  const requiredActorForKind = regKind === 'CELL' ? 'cell-manufacturer' : 'pack-manufacturer';
  const requiredMspForKind = regKind === 'CELL' ? 'CellOrgMSP' : 'PackOrgMSP';
  const canRegisterSelectedKind = actor?.mspId === requiredMspForKind && actor?.role === 'manufacturer';

  const validDate = !!encodeGbtDate(regMfgDate) && regMfgDate === regMfgDate.trim() && regMfgDate <= new Date().toISOString().slice(0,10);
  const matchesKind = normalized.startsWith(PRODUCT_PREFIX[regKind] + regChem);
  const lifeMonths = Number(regLifeMonths);
  const validLifetime = Number.isInteger(lifeMonths) && lifeMonths >= 1 && lifeMonths <= 1200;
  const confirmed = !!registeredCode && registeredCode === normalized;
  const canRegister = !confirmed && !blocked && canRegisterSelectedKind && formatOk && matchesKind && dateMatches && validDate &&
    validLifetime && (regKind !== 'CELL' || !!regBatchId.trim());

  async function createBatchFlow(e: React.FormEvent) {
    e.preventDefault();
    const batchId = regBatchId.trim();
    if (!batchId || blocked || !canCreateBatch || !actor) return;
    const lotId = `${batchId}-lot`;
    if (prepared !== batchId) {
      const lot = await command.submit(() => submitWithReceipt('commands/material-lots', actor, {
        data: { id: lotId, ownerMSP: 'CellOrgMSP', simulation: true },
        autoHashes: { sourceHash: `lot:${lotId}` },
      }, { success: '原料批次已创建', failure: `创建原料批次失败（${lotId}）` }),
      { onVerified: () => setPrepared(batchId) });
      // A later receipt check can only confirm the lot. Continuing requires a new user action.
      if (!lot || (!lot.ok && lot.errorCode !== 'ALREADY_EXISTS')) return;
    }
    await command.submit(() => submitWithReceipt('commands/batches', actor, {
      data: { id: batchId, makerMSP: 'CellOrgMSP', materialLotIds: [lotId], simulation: true },
    }, {
      success: `已创建原料与电芯生产批次 ${batchId}`,
      failure: `创建生产批次失败（${batchId}），原料批次已存在`,
    }), { onVerified: () => setPrepared('') });
  }

  async function registerBatteryFlow(e: React.FormEvent) {
    e.preventDefault();
    if (!actor || !canRegister) return;
    const code = normalized;
    await command.submit(() => {
      const assetId = `ui-${regKind.toLowerCase()}-${Date.now().toString(36)}`;
      return submitWithReceipt('commands/assets', actor, {
        data: {
          id: assetId, code, batchId: regKind === 'CELL' ? regBatchId.trim() : '',
          model: 'sim-3000', manufacturedAt: regMfgDate, designLifeMonths: lifeMonths,
        },
        autoHashes: {
          manufactureSourceHash: `mfg:${assetId}:${code}`,
          specSourceHash: `spec:${assetId}:${code}`,
        },
      }, {
        success: `24 位编码建档成功：${assetId}`,
        failure: `编码建档被拒绝（当前 ${actor.name}）`,
        forbidden: `建档需 ${requiredActorForKind} 岗位，请核对当前身份。`,
      });
    }, { onVerified: () => onRegistered(code) });
  }

  return (
    <div className="space-y-5 text-xs">
        <TxResultBanner {...command.banner} />

        {/* Step 1: Create Batch */}
        {canCreateBatch && <form onSubmit={e => void createBatchFlow(e)} className="subtle-surface space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold text-ink">创建原料与电芯生产批次</div>
            <span className="inline-flex items-center gap-1 rounded bg-success/12 px-2 py-0.5 text-[10px] font-semibold text-success">
              <CheckCircle2 className="h-3 w-3" /> 证书匹配
            </span>
          </div>
          <div>
            <label htmlFor="reg-batch-id" className="mb-1 block font-semibold text-ink-secondary">
              批次号 (batchId)
            </label>
            <input
              id="reg-batch-id"
              type="text"
              required disabled={regBusy}
              value={regBatchId}
              onChange={e => setRegBatchId(e.target.value)}
              className="mono w-full rounded-lg border border-line bg-white px-3 py-2 text-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
            />
          </div>
          <button
            type="submit"
            disabled={blocked || !regBatchId.trim()}
            className="work-primary w-full"
          >
            {regBusy ? '处理中...' : prepared && prepared === regBatchId.trim() ? '继续创建生产批次' : '提交并创建生产批次'}
          </button>
        </form>}

        {/* Step 2: Register 24-Char Asset */}
        <form onSubmit={e => void registerBatteryFlow(e)} className="subtle-surface p-4">
          <fieldset disabled={regBusy} className="min-w-0 space-y-3">
          <div className="font-bold text-ink">登记电池数字身份</div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="reg-kind" className="mb-1 block font-semibold text-ink-secondary">
                层级类型（按组织授权）
              </label>
              <select
                id="reg-kind"
                value={regKind}
                onChange={e => {
                  const k = e.target.value as 'CELL' | 'MODULE' | 'PACK';
                  setRegKind(k);
                  setRegCode(buildStandardCode(k, regChem, regMfgDate));
                }}
                className="w-full rounded-lg border border-line bg-white px-2.5 py-2 text-xs outline-none focus:border-brand"
              >
                {canCreateBatch ? <option value="CELL">电芯单体 (CELL · SMA)</option> : <>
                  <option value="MODULE">电池模组 (MODULE · DMA)</option>
                  <option value="PACK">动力电池包 (PACK · DMA)</option>
                </>}
              </select>
            </div>
            <div>
              <label htmlFor="reg-chem" className="mb-1 block font-semibold text-ink-secondary">
                材料体系 (X5)
              </label>
              <select
                id="reg-chem"
                value={regChem}
                onChange={e => {
                  const ch = e.target.value as 'B' | 'E' | 'J';
                  setRegChem(ch);
                  setRegCode(buildStandardCode(regKind, ch, regMfgDate));
                }}
                className="w-full rounded-lg border border-line bg-white px-2.5 py-2 text-xs outline-none focus:border-brand"
              >
                <option value="B">B · 磷酸铁锂 (LFP)</option>
                <option value="E">E · 三元材料 (TERNARY)</option>
                <option value="J">J · 钠离子 (修改单)</option>
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor="reg-code" className="font-semibold text-ink-secondary">
                24 位标准编码（X15–X17 自动与制造日期同步）
              </label>
              <button
                type="button"
                onClick={() => setRegCode(buildStandardCode(regKind, regChem, regMfgDate))}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-brand hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                重新生成流水号
              </button>
            </div>
            <input
              id="reg-code"
              type="text"
              aria-describedby="registration-segments"
              value={regCode}
              onChange={e => setRegCode(e.target.value.toUpperCase())}
              className="mono w-full rounded-lg border border-line bg-white px-3 py-2 font-bold outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
            />
          </div>

          <div id="registration-segments">
            <dl className="registration-code">{parts.map(([label,start,end]) => (
              <div key={label} data-warning={label === '日期' && !dateMatches}>
                <dt>{label}</dt><dd>{normalized.slice(start,end) || '—'}</dd>
              </div>
            ))}</dl>
            <p className={formatOk && matchesKind && validDate && dateMatches ? 'mt-1 text-ink-secondary' : 'mt-1 text-danger'} role="status">
              {!formatOk ? `已输入 ${normalized.length} 位，请填写 24 位大写字母或数字`
                : !matchesKind ? '编码前 5 位与所选厂商、层级或材料不符，请核对'
                : !validDate ? '请按 YYYY-MM-DD 填写有效制造日期，不能晚于今天'
                : dateMatches ? '24 位 · 日期段与制造日期一致' : '第 15–17 位与制造日期不一致，请核对'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="reg-mfg-date" className="mb-1 block font-semibold text-ink-secondary">
                制造日期
              </label>
              <input
                id="reg-mfg-date"
                type="text"
                value={regMfgDate}
                onChange={e => {
                  const nextDate = e.target.value;
                  setRegMfgDate(nextDate);
                  const dc = encodeGbtDate(nextDate);
                  if (dc && regCode.length === 24) {
                    setRegCode(prev => `${prev.slice(0, 14)}${dc}${prev.slice(17)}`);
                  }
                }}
                className="mono w-full rounded-lg border border-line bg-white px-2.5 py-2 outline-none focus:border-brand"
              />
            </div>
            <div>
              <label htmlFor="reg-life" className="mb-1 block font-semibold text-ink-secondary">
                设计寿命 (月)
              </label>
              <input
                id="reg-life"
                type="number"
                required min={1} max={1200} step={1} aria-invalid={!validLifetime}
                value={regLifeMonths}
                onChange={e => setRegLifeMonths(e.target.value)}
                className="mono w-full rounded-lg border border-line bg-white px-2.5 py-2 outline-none focus:border-brand"
              />
            </div>
          </div>

          {!validLifetime && <p role="status" className="text-danger">设计寿命须为 1 至 1200 个月的整数。</p>}
          {regKind === 'CELL' && !regBatchId.trim() && <p role="status" className="text-danger">请先填写电芯批次号。</p>}
          <button
            type="submit"
            disabled={!canRegister}
            className="work-primary w-full"
          >
            {regBusy ? '处理中...' : confirmed ? '此编码已建档' : `以 ${actor?.name ?? '当前身份'} 写入 24 位标准电池数字身份`}
          </button>
          </fieldset>
        </form>
      </div>
  );
}
