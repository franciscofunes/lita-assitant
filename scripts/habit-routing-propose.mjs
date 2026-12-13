// Offline policy proposal: no credentials, network calls, or automatic deployment.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const integer=v=>Number.isSafeInteger(v)&&v>=0
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(v)
const date=v=>typeof v==='string'?Date.parse(v):NaN
export function proposeHabitRouting(report,evaluation,now=Date.now()){
 const tasks={},diagnostics={}
 const from=date(evaluation?.windowStart),to=date(evaluation?.windowEnd)
 const validWindow=Number.isFinite(from)&&Number.isFinite(to)&&from<to&&to<=now&&now-to<=86400000&&to-from<=7*86400000
 for(const action of ['open','evaluate']){
  const candidates=[]
  if(validWindow&&evaluation?.completeExport===true&&Array.isArray(report?.providers)&&Array.isArray(evaluation?.reviews)){
   for(const p of report.providers){
    if(p.action!==action||!id(p.provider)||!id(p.model))continue
    const g=p.stages?.generation
    // Require an exact-model reviewed benchmark, not a heuristic score.
    const review=evaluation.reviews.find(r=>r.provider===p.provider&&r.model===p.model&&r.action===action)
    const reviewed=date(review?.reviewedAt)
    if(!review||review.approved!==true||!integer(review.cases)||review.cases<4||review.passed!==review.cases||review.criticalFindings!==0||!Number.isFinite(reviewed)||reviewed>now||now-reviewed>7*86400000)continue
    if(!integer(p.attempts)||p.attempts<50||!integer(p.accepted)||p.accepted>p.attempts||p.accepted/p.attempts<.95||!g||!integer(g.calls)||g.calls<p.accepted||!integer(g.ok)||g.ok>g.calls||g.ok<p.accepted||g.matched!==g.ok||!integer(g.p95Ms)||g.p95Ms===0)continue
    const priced=integer(p.calls)&&p.calls>=g.calls&&p.pricedCalls===p.calls&&typeof p.estimatedCostUsd==='number'&&Number.isFinite(p.estimatedCostUsd)&&p.estimatedCostUsd>=0
    candidates.push({provider:p.provider,model:p.model,attempts:p.attempts,acceptedRate:p.accepted/p.attempts,p95Ms:g.p95Ms,costPerAcceptedUsd:priced?p.estimatedCostUsd/p.accepted:null})
   }
  }
  // Do not promote solely because only one provider has qualifying samples.
  const unique=candidates.filter((c,i)=>candidates.findIndex(x=>x.provider===c.provider&&x.model===c.model)===i)
  unique.sort((a,b)=>b.acceptedRate-a.acceptedRate||a.p95Ms-b.p95Ms||a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model))
  if(unique.length>=2){
   const best=unique[0]
   // Reliability first; within two percentage points prefer lower p95.
   const comparable=unique.filter(c=>best.acceptedRate-c.acceptedRate<=.02).sort((a,b)=>a.p95Ms-b.p95Ms||b.acceptedRate-a.acceptedRate)
   // Costs are comparable only if every shortlisted candidate has complete pricing.
   // Consider cost only for candidates within 10% of the fastest p95.
   const fast=comparable.filter(c=>c.p95Ms<=comparable[0].p95Ms*1.1)
   const chosen=fast.every(c=>c.costPerAcceptedUsd!==null)?[...fast].sort((a,b)=>a.costPerAcceptedUsd-b.costPerAcceptedUsd||a.p95Ms-b.p95Ms)[0]:comparable[0]
   tasks[action]={provider:chosen.provider,model:chosen.model}
  }
  diagnostics[action]={eligible:unique,reason:tasks[action]?'candidate_for_operator_review':'insufficient_comparable_evidence'}
 }
 return {policy:{version:1,generatedAt:new Date(now).toISOString(),expiresAt:new Date(now+7*86400000).toISOString(),tasks},diagnostics}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [report,review]=process.argv.slice(2)
 if(!report||!review)throw Error('Usage: node scripts/habit-routing-propose.mjs <report.json> <human-reviewed-evidence.json>')
 console.log(JSON.stringify(proposeHabitRouting(JSON.parse(readFileSync(report,'utf8')),JSON.parse(readFileSync(review,'utf8'))),null,2))
}
