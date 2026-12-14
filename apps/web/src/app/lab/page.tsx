import {headers} from 'next/headers';
import {enterpriseAdmin,managementSummary} from '@/lib/server/enterprise';
import {listPublicIdentities} from '@/lib/server/api-client';
import {visiblePlatformLabs,latestLabDecisions,labOrganization} from '@/lib/server/lab-code-check';
import {LabConsole} from '../manage/LabConsole';
import {ManagementActions} from '../manage/ManagementActions';
import {EvidenceReceipt} from '../manage/EvidenceReceipt';
import '../manage/management.css';
import './lab.css';

export default async function EnterpriseLab() {
  const admin=await enterpriseAdmin();
  const logo=admin.name.split('-')[0];
  const hostname=((await headers()).get('host')??'').replace(/:\d+$/,'').toLowerCase();
  const [snapshot,receipts,peerChecks]=await Promise.all([managementSummary(),latestLabDecisions(),latestLabDecisions('peer')]);
  const executableLabs=visiblePlatformLabs(hostname,snapshot?.localFixture===true,listPublicIdentities());
  return <div className="mg-page lab-page">
    <div className="mg-heading"><div><h1>安全攻防实验室</h1>
      <p>{admin.orgLabel} · {executableLabs.some(id=>labOrganization(id)===admin.mspId)?'本地隔离环境':'只读模式'}</p></div></div>
    <LabConsole projects={([
        ['A1','检测签发资格','装配企业能代替检测机构签发报告吗？','用装配企业建档岗的测试证书核对签发权限，不提交质检数据。'],
        ['A2','质量门禁','含有不合格组件的电池包能放行吗？','从已有不合格样本核对放行条件，只评估，不提交放行交易。'],
        ['A3','报告完整性','报告正文与签名不符时能通过核验吗？','对照已验签的检测报告，检查上传服务能否识别正文差异。'],
        ['A4','交接确认','转出方能代替接收方签收吗？','核验隔离交接单的签收权限，分别比对交接单与电池包的状态。'],
        ['A5','报废终态','已报废的电池包还能再次流转吗？','使用回收交接岗的测试证书，核对报废后能否创建转移单。'],
        ['A6','策略准入','缺少有效预演的策略能进入候选吗？','新建本地签名预演，检查保护规则及候选策略的准入条件。'],
        ['A7','编码核验','系统能识别格式或材料代码异常吗？','只读核对本机构的仿真编码，比较查询前后的资产摘要。'],
        ['A8','报废确认资格','制造岗可以直接确认电池报废吗？','使用仿真事件和在用电池包，检查制造岗的报废确认权限。']
      ] as const).filter(([id])=>labOrganization(id)===admin.mspId).map(([scenario,name,question,purpose])=>{
        const previous = [...peerChecks,...receipts].filter(r=>r.id===scenario).sort((a,b)=>b.at.localeCompare(a.at))[0];
        return {id:scenario,name,
        panel:<><ManagementActions scenario={scenario} name={name} question={question} purpose={purpose}
          organization={admin.orgLabel} logo={logo} executable={executableLabs.includes(scenario)}
          previous={previous && {before:previous.before,after:previous.after,at:previous.at,code:previous.code}}/>
          <section className="lab-archive" aria-label="历史核验记录">
          <h3>历史核验记录 <small className="font-normal text-ink-secondary">北京时间</small></h3>
          {peerChecks.filter(r=>r.id===scenario).map(r=><EvidenceReceipt key={'peer-'+r.row} receipt={r} peer/>)}
          {receipts.filter(r=>r.id===scenario).map(r=><EvidenceReceipt key={'rules-'+r.row} receipt={r} peer={false}/>)}
          {!previous && <p className="text-sm text-ink-secondary">本机构暂无该场景的核验回执。</p>}
          </section>
        </> };})}/>
  </div>;
}
