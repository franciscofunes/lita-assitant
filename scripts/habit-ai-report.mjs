// Analyze exported structured metric lines (not raw prompts or provider payloads).
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const marker='[habit-ai-metric] '
const integer=v=>Number.isSafeInteger(v)&&v>=0
const percentile=(values,p)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?sorted[Math.ceil(p*sorted.length)-1]:null}
export function parseMetricLines(source){
 const rows=[]
 for(const line of source.split(/\r?\n/)){
  const i=line.indexOf(marker)
  if(i<0)continue
  try{
   const row=JSON.parse(line.slice(i+marker.length))
   if(row.version===1&&['open','evaluate'].includes(row.action)&&['request','completion','draft_decision','provider_attempt','provider_failure','routing'].includes(row.event))rows.push(row)
  }catch{/* incomplete or unrelated log line */}
 }
 return rows
}
export function summarizeMetrics(rows,rates={}){
 const groups=new Map(),requests=rows.filter(r=>r.event==='request'&&integer(r.status)&&integer(r.durationMs))
 for(const r of rows){
  if(!['completion','draft_decision','provider_attempt','provider_failure'].includes(r.event)||typeof r.provider!=='string'||typeof r.model!=='string')continue
  const key=JSON.stringify([r.provider,r.model,r.action])
  if(!groups.has(key))groups.set(key,{provider:r.provider,model:r.model,action:r.action,attempts:0,providerFailures:0,calls:0,httpErrors:0,rateLimited:0,serverErrors:0,timeouts:0,otherErrors:0,accepted:0,rejected:0,invalidDrafts:0,completeUsageCalls:0,promptTokens:0,completionTokens:0,pricedCalls:0,costUsd:0,latencies:[],stages:{}})
  const g=groups.get(key)
  if(r.event==='provider_attempt'){g.attempts++;continue}
  if(r.event==='provider_failure'){g.providerFailures++;continue}
  if(r.event==='draft_decision'){
   if(r.decision==='accepted')g.accepted++
   else if(r.decision==='invalid_output')g.invalidDrafts++
   else if(['lexical_repeat','semantic_repeat'].includes(r.decision))g.rejected++
   continue
  }
  if(!['generation','knowledge_review','novelty_review'].includes(r.stage)||!integer(r.durationMs))continue
  g.calls++;g.latencies.push(r.durationMs)
  const stage=g.stages[r.stage]??={calls:0,ok:0,matched:0,latencies:[]};stage.calls++;stage.latencies.push(r.durationMs)
  if(r.outcome==='ok'){stage.ok++;if(r.modelMatched===true)stage.matched++}
  else if(r.outcome==='http_error'){g.httpErrors++;if(r.status===429)g.rateLimited++;if(integer(r.status)&&r.status>=500&&r.status<=599)g.serverErrors++}
  else if(r.outcome==='timeout')g.timeouts++
  else g.otherErrors++
  if(integer(r.promptTokens))g.promptTokens+=r.promptTokens
  if(integer(r.completionTokens))g.completionTokens+=r.completionTokens
  if(integer(r.promptTokens)&&integer(r.completionTokens)){
   g.completeUsageCalls++
   const rate=rates?.[r.provider]?.[r.model]
   if(r.modelMatched===true&&rate&&Number.isFinite(rate.inputPerMillion)&&rate.inputPerMillion>=0&&Number.isFinite(rate.outputPerMillion)&&rate.outputPerMillion>=0){
    g.pricedCalls++;g.costUsd+=(r.promptTokens*rate.inputPerMillion+r.completionTokens*rate.outputPerMillion)/1e6
   }
  }
 }
 const providers=[...groups.values()].map(({latencies,stages,costUsd,...g})=>({...g,estimatedCostUsd:g.pricedCalls?costUsd:null,unpricedCalls:g.calls-g.pricedCalls,p50Ms:percentile(latencies,.5),p95Ms:percentile(latencies,.95),stages:Object.fromEntries(Object.entries(stages).map(([name,{latencies,...s}])=>[name,{...s,p50Ms:percentile(latencies,.5),p95Ms:percentile(latencies,.95)}]))}))
 const providerHealth=providers.map(p=>{
  const failures=p.httpErrors+p.timeouts+p.otherErrors
  const generation=p.stages.generation
  return {provider:p.provider,model:p.model,action:p.action,calls:p.calls,rateLimited:p.rateLimited,serverErrors:p.serverErrors,timeouts:p.timeouts,completionSuccessRate:p.calls?(p.calls-failures)/p.calls:null,acceptedPerAttempt:p.attempts?p.accepted/p.attempts:null,generationP95Ms:generation?.p95Ms??null,sampleStatus:p.attempts>=50?'review_required':'insufficient_sample'}
 })
 const routing=rows.filter(r=>r.event==='routing').reduce((acc,r)=>{const key=['off','shadow','active'].includes(r.mode)?r.mode:'unknown';acc[key]=(acc[key]||0)+1;return acc},{})
 const outcomeKeys=['graded','participation_non_quiz','participation_ungraded_quiz','participation_fallback','already_awarded_day']
 const assessmentOutcomes=Object.fromEntries(outcomeKeys.map(key=>[key,requests.filter(r=>r.action==='evaluate'&&r.status>=200&&r.status<300&&!r.cacheHit&&r.assessmentOutcome===key).length]))
 const latencyBudgets=Object.fromEntries(['open','evaluate'].map(action=>{
  const sample=requests.filter(r=>r.action===action&&r.cacheHit===false&&r.status>=200&&r.status<300)
  const budgetMs=action==='open'?12000:15000
  const p95Ms=percentile(sample.map(r=>r.durationMs),.95)
  return [action,{sampleSize:sample.length,budgetMs,p95Ms,overBudget:sample.filter(r=>r.durationMs>budgetMs).length,status:sample.length<20?'insufficient_sample':p95Ms>budgetMs?'exceeded':'within_budget'}]
 }))
 // Request counters describe observed work, not retry causes or a generation-only deadline.
 // A provider can fail before issuing a draft; never subtract provider attempts as an exact retry count.
 const retryDiagnostics=Object.fromEntries(['open','evaluate'].map(action=>{
  const fresh=requests.filter(r=>r.action===action&&r.cacheHit===false)
  const valid=r=>integer(r.calls)&&integer(r.drafts)&&integer(r.providersTried)&&integer(r.accepted)&&r.calls>=r.drafts&&r.accepted<=r.drafts
  const sample=fresh.filter(valid)
  const multiDrafts=sample.filter(r=>r.drafts>1)
  const multipleProviders=sample.filter(r=>r.providersTried>1)
  const succeeded=r=>r.status>=200&&r.status<300
  const bounds={maxDrafts:4,maxProviders:3}
  return [action,{
   freshRequests:fresh.length,sampleSize:sample.length,excludedCounters:fresh.length-sample.length,
   noDraftRequests:sample.filter(r=>r.drafts===0).length,
   multiDraftRequests:multiDrafts.length,multiDraftSuccesses:multiDrafts.filter(succeeded).length,
   multiProviderRequests:multipleProviders.length,multiProviderSuccesses:multipleProviders.filter(succeeded).length,
   multiDraftP95Ms:percentile(multiDrafts.map(r=>r.durationMs),.95),
   totalDraftCalls:sample.reduce((n,r)=>n+r.drafts,0),
   totalReviewCalls:sample.reduce((n,r)=>n+r.calls-r.drafts,0),
   acceptedButFailedRequests:sample.filter(r=>r.accepted>0&&!succeeded(r)).length,
   bounds,draftLimitExceeded:sample.filter(r=>r.drafts>bounds.maxDrafts).length,
   providerLimitExceeded:sample.filter(r=>r.providersTried>bounds.maxProviders).length,
   sampleStatus:sample.length<20?'insufficient_sample':'review_required'
  }]
 }))
 return {routing,assessmentOutcomes,latencyBudgets,providerHealth,retryDiagnostics,requests:{total:requests.length,successful:requests.filter(r=>r.status>=200&&r.status<300).length,cacheHits:requests.filter(r=>r.cacheHit===true).length,fallbackRequests:requests.filter(r=>r.fallbackUsed===true).length,generatedSuccesses:requests.filter(r=>r.accepted>0&&r.status>=200&&r.status<300).length,p50Ms:percentile(requests.map(r=>r.durationMs),.5),p95Ms:percentile(requests.map(r=>r.durationMs),.95)},providers}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [path,ratePath]=process.argv.slice(2)
 if(!path)throw Error('Usage: node scripts/habit-ai-report.mjs <metric-lines.txt> [rates.json]')
 console.log(JSON.stringify(summarizeMetrics(parseMetricLines(readFileSync(path,'utf8')),ratePath?JSON.parse(readFileSync(ratePath,'utf8')):{}),null,2))
}
