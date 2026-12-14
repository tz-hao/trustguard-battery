/** Only the approval window is adjustable in the compliant preview. */
export function PolicyImpactBars({currentWindowSec,candidateWindowSec}:{
  currentWindowSec:number;
  candidateWindowSec:number;
}) {
  const delta=candidateWindowSec-currentWindowSec;
  const extent=Math.max(currentWindowSec,candidateWindowSec);
  return <div className="policy-window">
    <output>
      {delta===0 ? '与当前放行窗口相同' : `合规方案将${delta>0?'延长':'缩短'} ${Math.abs(delta)} 秒`}
    </output>
    {delta!==0 && <div aria-hidden="true">
      <span>当前</span>
      <i style={{width:currentWindowSec/extent*100+'%'}}/>
      <span>{currentWindowSec} 秒</span>
      <span>候选</span>
      <i style={{width:candidateWindowSec/extent*100+'%'}}/>
      <span>{candidateWindowSec} 秒</span>
    </div>}
  </div>;
}
