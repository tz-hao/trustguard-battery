import { z } from 'zod';

export const investigationTools = ['inspect_quality', 'trace_current', 'trace_history', 'check_custody'] as const;
export type InvestigationTool = typeof investigationTools[number];
export const suggestions = ['当前证据未提示批次影响', '复核电芯量测', '核对历史换件', '人工评估召回范围', '补充检测证据'] as const;
export type Suggestion = typeof suggestions[number];

export interface ToolObservation {
  reference: string;
  query: InvestigationTool;
  records: number;
  needsReview?: number;
  statistical?: number;
  missing?: number;
  failedInspection?: number;
  timeOrderUnknown?: number;
  handovers?: number;
}

// Check a proposed conclusion against tool results. This never selects the next query.
export function incompleteInvestigation(observations: readonly ToolObservation[], cellCount: number, objective:'full_impact'|'current_installation'='full_impact') {
  const quality = observations.find(o => o.query === 'inspect_quality');
  if (!quality || cellCount < 1 || quality.records !== cellCount || typeof quality.needsReview !== 'number' ||
      !Number.isInteger(quality.needsReview) || quality.needsReview < 0 || quality.needsReview > cellCount) return 'INCOMPLETE_QUALITY_EVIDENCE';
  if (quality.needsReview === 0) return null;

  const current = observations.find(o => o.query === 'trace_current');
  const history = observations.find(o => o.query === 'trace_history');
  if (objective==='current_installation') return current ? null : 'INCOMPLETE_IMPACT_EVIDENCE';
  if (!current || !history) return 'INCOMPLETE_IMPACT_EVIDENCE';
  if (current.records + history.records > 0 && !observations.some(o => o.query === 'check_custody' && o.records > 0)) {
    return 'INCOMPLETE_CUSTODY_EVIDENCE';
  }
  return null;
}

const envelope = z.object({
  model: z.string().max(100),
  choices: z.array(z.object({
    finish_reason: z.literal('tool_calls'),
    message: z.object({tool_calls:z.array(z.object({
      type: z.literal('function'),
      function: z.object({name:z.string().max(40), arguments:z.string().max(2000)})
    })).length(1)})
  })).length(1),
  usage: z.object({
    prompt_tokens:z.number().int().nonnegative(),
    completion_tokens:z.number().int().nonnegative(),
    total_tokens:z.number().int().nonnegative(),
    prompt_cache_hit_tokens:z.number().int().nonnegative().optional(),
    prompt_cache_miss_tokens:z.number().int().nonnegative().optional()
  }).optional()
});
const report = z.object({
  references:z.array(z.string().regex(/^E[1-4]$/)).min(1).max(4),
  suggestion:z.enum(suggestions)
}).strict();

// Preserve the model's attempted tool on invalid arguments without retaining arbitrary response text.
export function proposedTool(value:unknown, available:readonly string[]) {
  const response=z.object({choices:z.array(z.object({message:z.object({tool_calls:z.array(z.object({
    type:z.literal('function'),function:z.object({name:z.string().max(40)})
  })).length(1)})})).length(1)}).safeParse(value);
  if(!response.success)return null;
  const name=response.data.choices[0].message.tool_calls[0].function.name;
  return available.includes(name)?name:null;
}

class DecisionError extends Error {}
export function decisionFailure(error:unknown) {
  return error instanceof DecisionError ? error.message : 'INVALID_MODEL_DECISION';
}

export function modelDecision(value:unknown, available:readonly string[], references:readonly string[], allowedSuggestions:readonly Suggestion[]){
  const checked=envelope.safeParse(value);
  if(!checked.success){
    const fields=checked.error.issues.map(i=>i.path.join('.'));
    if(fields.includes('choices.0.finish_reason')) throw new DecisionError('MODEL_DID_NOT_SELECT_TOOL');
    if(fields.includes('choices.0.message.tool_calls')) throw new DecisionError('MODEL_TOOL_COUNT');
    throw new DecisionError('MODEL_RESPONSE_FORMAT');
  }
  const message=checked.data;
  const call=message.choices[0].message.tool_calls[0].function;
  if (!available.includes(call.name)) throw new DecisionError('UNAVAILABLE_TOOL');
  let args:unknown;
  try{args=JSON.parse(call.arguments);}catch{throw new DecisionError('INVALID_TOOL_JSON');}
  const usage=message.usage??null;
  if (call.name==='finish'){
    const parsed=report.safeParse(args);
    if(!parsed.success){
      const fields=parsed.error.issues.map(i=>i.path[0]);
      if(fields.includes('references')) throw new DecisionError('INVALID_REFERENCES');
      if(fields.includes('suggestion')) throw new DecisionError('UNSUPPORTED_SUGGESTION');
      throw new DecisionError('INVALID_REPORT_FIELDS');
    }
    const conclusion=parsed.data;
    const cited = new Set(conclusion.references);
    if (cited.size !== conclusion.references.length || cited.size !== references.length ||
        references.some(ref=>!cited.has(ref))) throw new DecisionError('INCOMPLETE_REFERENCES');
    if (!allowedSuggestions.includes(conclusion.suggestion)) throw new DecisionError('UNSUPPORTED_SUGGESTION');
    return {name:'finish' as const,conclusion,usage,model:message.model};
  }
  if(!z.object({}).strict().safeParse(args).success) throw new DecisionError('INVALID_TOOL_ARGUMENTS');
  return {name:z.enum(investigationTools).parse(call.name),usage,model:message.model};
}
