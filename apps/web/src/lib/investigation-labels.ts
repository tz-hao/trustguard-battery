export const investigationStates:Record<string,string>={
  unavailable:'模型未配置',ready:'等待执行',running:'正在执行',failed:'调查失败',partial:'部分完成',
  complete:'调查完成',revoked:'权限失效',cancelled:'用户取消'
};
export const investigationReasons:Record<string,string>={
  AI_NOT_CONFIGURED:'外部模型尚未配置，已保留本地核验结果。', MODEL_PROVIDER_FAILED:'模型服务未成功返回结果。',
  MODEL_CONNECTION_FAILED:'未能取得模型服务的 HTTP 响应。',
  MODEL_TIMEOUT:'等待模型响应超时。',INVALID_MODEL_DECISION:'模型工具选择、参数或证据引用未通过核验。',
  SESSION_REQUIRED:'发起调查时的岗位会话已退出、切换或到期。',USER_CANCELLED:'用户已取消，后续工具和模型调用已停止。',
  TURN_INTERRUPTED:'执行中断，未取得可核验的完整结果。',INDEX_SYNC_PENDING:'索引正在同步，请稍后复核。',
  EVIDENCE_CHANGED:'调查期间资产或证据已变化。', SIMULATED_BATCH_REQUIRED:'批次包含真实或来源未确认的数据。',
  BATCH_SCOPE_UNAVAILABLE:'没有可用于本次任务的授权批次证据。', INVESTIGATION_ERROR:'调查服务执行失败。',
  MODEL_CREDENTIAL_REJECTED:'提供商拒绝模型凭证。',MODEL_BALANCE_INSUFFICIENT:'提供商返回余额不足。',
  MODEL_RATE_LIMITED:'提供商返回请求频率限制。',MODEL_PROVIDER_UNAVAILABLE:'模型服务暂时不可用。',
  MODEL_TOOL_COUNT:'模型没有返回唯一的一次工具选择。',MODEL_DID_NOT_SELECT_TOOL:'模型没有以工具调用结束本轮。',
  MODEL_RESPONSE_FORMAT:'模型响应格式无法校验。',UNAVAILABLE_TOOL:'模型选择了本轮未授权的工具。',
  INVALID_TOOL_JSON:'工具参数未通过 JSON 解析。',INVALID_TOOL_ARGUMENTS:'业务查询带有未授权参数。',
  INVALID_REPORT_FIELDS:'结案报告的字段与约定不符。',INVALID_REFERENCES:'引用格式不符合证据清单。',
  INCOMPLETE_REFERENCES:'结案引用有缺漏、重复或无对应证据。',UNSUPPORTED_SUGGESTION:'结案建议不在证据支持的选项中。',
  INCOMPLETE_QUALITY_EVIDENCE:'模型提出结案时，质检证据尚未覆盖整批电芯。',
  INCOMPLETE_IMPACT_EVIDENCE:'模型提出结案时，待复核电芯的当前或历史关联尚未查清。',
  INCOMPLETE_CUSTODY_EVIDENCE:'模型提出结案时，已关联的 PACK 缺少持有与交接核验证据。',
  BATCH_EXTERNAL_CALL_DENIED:'此批次未获本轮外部模型调用授权。',INVESTIGATION_BUDGET_LIMIT:'模型调用配额已满。',
  CONCURRENCY_LIMIT:'其他调查正在执行，可以稍后继续。',
  AI_CONFIGURATION_INVALID:'本地模型配置无效。'
};
export const investigationTools:Record<string,string>={inspect_quality:'核对电芯量测与质检',trace_current:'追溯当前装配',trace_history:'查阅历史装配',check_custody:'核验持有与交接',finish:'提交调查报告'};
