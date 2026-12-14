// Only translate the recorded decision. A generic rejection does not prove a specific rule ran.
export function labDecision(scenario: string, code: string) {
  if (code === 'FORBIDDEN') {
    if (scenario === 'A1') return '已拒绝跨机构签发';
    if (scenario === 'A4') return '已拒绝代签交接单';
    if (scenario === 'A5') return '已拒绝再次流转';
    if (scenario === 'A8') return '已拒绝制造岗确认报废';
    return '已拒绝该请求';
  }
  switch (code) {
    case 'QUALITY_GATE': return '不合格组件已阻止放行';
    case 'POLICY_PREVIEW_REQUIRED': return '缺少有效策略预演';
    case 'REPORT_HASH_MISMATCH': return '报告正文与签名摘要不符';
    case 'VALID / CODE_FORMAT / CODE_CHEMISTRY': return '已区分有效与异常编码';
    default: return code;
  }
}
