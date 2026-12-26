import test from 'node:test'
import assert from 'node:assert/strict'
import {createHabitTelemetry,habitMetricTag} from '../src/lib/habitTelemetry.ts'
import {parseMetricLines,summarizeMetrics} from '../scripts/habit-ai-report.mjs'
const provider={id:'groq',model:'test/model',apiKey:'secret-never-log'}
const other={id:'openrouter',model:'other/model'}
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
const fixture=()=>{let now=100;const lines=[];const telemetry=createHabitTelemetry('evaluate',line=>lines.push(line),()=>now);return {telemetry,lines,advance:n=>{now+=n},rows:()=>parseMetricLines(lines.join('\n'))}}
test('telemetry separates HTTP success from rejected and accepted drafts and counts optional review usage',async()=>{
 const f=fixture(),t=f.telemetry;t.providerAttempt(provider)
 const body={model:provider.model,choices:[{message:{content:'private answer never log'}}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}}
 await t.completion(provider,'generation',async()=>{f.advance(300);return response(body)})
 t.decision(provider,'lexical_repeat')
 await t.completion(provider,'generation',async()=>{f.advance(400);return response(body)})
 await t.completion(provider,'novelty_review',async()=>{f.advance(50);return response({...body,usage:{prompt_tokens:40,completion_tokens:5,total_tokens:45}})})
 t.decision(provider,'accepted');t.finish(200);t.finish(200)
 const rows=f.rows(),request=rows.find(r=>r.event==='request')
 assert.equal(rows.filter(r=>r.event==='request').length,1)
 assert.equal(request.durationMs,750);assert.equal(request.calls,3);assert.equal(request.drafts,2);assert.equal(request.lexicalRejected,1);assert.equal(request.accepted,1)
 assert.equal(request.promptTokens,240);assert.equal(request.completionTokens,45);assert.equal(request.reportedTotalTokens,285);assert.equal(request.usageCompleteCalls,3)
 assert.ok(!f.lines.join('').includes('private answer'));assert.ok(!f.lines.join('').includes(provider.apiKey))
 const report=summarizeMetrics(rows,{groq:{'test/model':{inputPerMillion:1,outputPerMillion:2}}})
 assert.equal(report.requests.generatedSuccesses,1)
 assert.equal(report.providers[0].estimatedCostUsd,330/1e6)
 assert.equal(report.providers[0].stages.generation.p95Ms,400)
 assert.equal(report.providers[0].rejected,1)
})
test('failure, fallback and absent usage are distinct; unmatched model cost remains unknown',async()=>{
 const f=fixture(),t=f.telemetry;t.providerAttempt(provider)
 const failure=await t.completion(provider,'generation',async()=>response({error:'private upstream body'},429))
 assert.equal(failure.ok,false)
 await assert.rejects(t.completion(provider,'generation',async()=>{throw new DOMException('private timeout','TimeoutError')}))
 await assert.rejects(t.completion(provider,'generation',async()=>new Response('invalid secret JSON')))
 t.providerAttempt(other)
 await t.completion(other,'generation',async()=>response({model:'different/model',usage:{prompt_tokens:50,completion_tokens:10}}))
 t.decision(other,'accepted');t.finish(200)
 const rows=f.rows(),calls=rows.filter(r=>r.event==='completion')
 assert.deepEqual(calls.map(r=>r.outcome),['http_error','timeout','invalid_response','ok'])
 assert.equal(calls[0].promptTokens,null);assert.equal(calls[3].modelMatched,false)
 const report=summarizeMetrics(rows,{openrouter:{'other/model':{inputPerMillion:1,outputPerMillion:2}}})
 assert.equal(report.requests.fallbackRequests,1)
 assert.equal(report.providers[0].httpErrors,1);assert.equal(report.providers[0].timeouts,1)
 assert.equal(report.providers[1].estimatedCostUsd,null);assert.equal(report.providers[1].unpricedCalls,1)
 assert.ok(!f.lines.join('').includes('private'));assert.ok(!f.lines.join('').includes('secret'))
})
test('cached request reports no calls; logging failure cannot block completion',async()=>{
 const f=fixture();f.telemetry.markCacheHit();f.telemetry.finish(200)
 assert.equal(summarizeMetrics(f.rows()).requests.cacheHits,1)
 assert.equal(summarizeMetrics(f.rows()).providers.length,0)
 const t=createHabitTelemetry('open',()=>{throw Error('sink offline')})
 assert.equal((await t.completion(provider,'generation',async()=>response({}))).ok,true)
 assert.doesNotThrow(()=>t.finish(200))
 assert.equal(parseMetricLines('noise\n'+habitMetricTag+' invalid\n'+habitMetricTag+' {"version":99}').length,0)
})
test('unknown token fields and gateway fallback never become fabricated cost',async()=>{
 const f=fixture(),p={id:'gateway',model:'model-a',fallbackModels:['model-b']}
 await f.telemetry.completion(p,'knowledge_review',async()=>response({model:'model-a',usage:{prompt_tokens:-1,completion_tokens:'25',total_tokens:30}}))
 await f.telemetry.completion(p,'generation',async()=>response({model:'model-a',usage:{prompt_tokens:10,completion_tokens:5}}))
 f.telemetry.finish(503)
 const calls=f.rows().filter(r=>r.event==='completion')
 assert.equal(calls[0].promptTokens,null);assert.equal(calls[0].completionTokens,null)
 assert.equal(calls[1].modelMatched,false)
 const report=summarizeMetrics(f.rows(),{gateway:{'model-a':{inputPerMillion:1,outputPerMillion:1}}})
 assert.equal(report.requests.successful,0);assert.equal(report.providers[0].completeUsageCalls,1);assert.equal(report.providers[0].estimatedCostUsd,null)
})

test('assessment metrics classify only confirmed fresh evaluations and reject arbitrary values',()=>{
 const rows=[]
 for(const outcome of ['graded','participation_non_quiz','participation_ungraded_quiz','participation_fallback','already_awarded_day']){
  const f=fixture();f.telemetry.markAssessment(outcome);f.telemetry.finish(200);rows.push(...f.rows())
 }
 const invalid=fixture();invalid.telemetry.markAssessment('private title');invalid.telemetry.finish(200)
 assert.equal(invalid.rows()[0].assessmentOutcome,undefined)
 assert.ok(!invalid.lines.join('').includes('private title'))
 const replay=fixture();replay.telemetry.markAssessment('graded');replay.telemetry.markCacheHit();replay.telemetry.finish(200);assert.equal(replay.rows()[0].assessmentOutcome,undefined)
 const failed=fixture();failed.telemetry.markAssessment('graded');failed.telemetry.finish(503);assert.equal(failed.rows()[0].assessmentOutcome,undefined)
 const report=summarizeMetrics([...rows,...invalid.rows(),...replay.rows(),...failed.rows()])
 assert.deepEqual(report.assessmentOutcomes,{graded:1,participation_non_quiz:1,participation_ungraded_quiz:1,participation_fallback:1,already_awarded_day:1})
})

 test('latency budgets separate fresh successful actions and require adequate samples',()=>{
 const row=(action,durationMs,extra={})=>({event:'request',action,durationMs,status:200,cacheHit:false,...extra})
 const rows=[...Array.from({length:20},()=>row('open',13000)),...Array.from({length:20},()=>row('evaluate',10000)),row('evaluate',90000,{cacheHit:true}),row('evaluate',90000,{status:503})]
 const report=summarizeMetrics(rows)
 assert.deepEqual(report.latencyBudgets.open,{sampleSize:20,budgetMs:12000,p95Ms:13000,overBudget:20,status:'exceeded'})
 assert.equal(report.latencyBudgets.evaluate.status,'within_budget')
 assert.equal(report.latencyBudgets.evaluate.sampleSize,20)
 assert.equal(summarizeMetrics([]).latencyBudgets.open.status,'insufficient_sample')
 assert.equal(summarizeMetrics([row('open',1)]).latencyBudgets.open.status,'insufficient_sample')
 })

test('provider health separates rate limits, server errors and task samples without recommending a winner',()=>{
 const base={provider:'groq',model:'test/model',action:'open'}
 const rows=[{...base,event:'provider_attempt'},{...base,event:'draft_decision',decision:'accepted'},...[[429,'http_error'],[503,'http_error'],[null,'timeout'],[200,'ok']].map(([status,outcome])=>({...base,event:'completion',stage:'generation',status,outcome,durationMs:100})),{...base,action:'evaluate',event:'completion',stage:'generation',status:200,outcome:'ok',durationMs:50}]
 const [open,evaluate]=summarizeMetrics(rows).providerHealth
 assert.equal(open.rateLimited,1);assert.equal(open.serverErrors,1);assert.equal(open.timeouts,1);assert.equal(open.completionSuccessRate,.25);assert.equal(open.acceptedPerAttempt,1);assert.equal(open.sampleStatus,'insufficient_sample');assert.equal(evaluate.acceptedPerAttempt,null);assert.equal(evaluate.completionSuccessRate,1)
 assert.deepEqual(summarizeMetrics([]).providerHealth,[])
 assert.equal(summarizeMetrics(Array.from({length:50},()=>({...base,event:'provider_attempt'}))).providerHealth[0].sampleStatus,'review_required')
})


test('retry diagnostics separate generation work, reviews, provider attempts and final outcomes',()=>{
 const row=(extra={})=>({event:'request',action:'open',status:200,durationMs:100,cacheHit:false,calls:1,drafts:1,providersTried:1,accepted:1,...extra})
 const rows=[
  row(),row({calls:4,drafts:2,durationMs:300}),row({calls:2,drafts:1,providersTried:2}),
  row({calls:5,drafts:4,providersTried:3,accepted:0,status:503,durationMs:900}),
  row({status:503}),row({calls:0,drafts:0,providersTried:0,accepted:0}),
  row({cacheHit:true,calls:0,drafts:0,providersTried:0,accepted:0}),
  row({drafts:undefined}),row({calls:1,drafts:2}),row({accepted:-1}),
  row({action:'evaluate',calls:7,drafts:5,providersTried:4})
 ]
 const {open,evaluate}=summarizeMetrics(rows).retryDiagnostics
 assert.deepEqual(open,{freshRequests:9,sampleSize:6,excludedCounters:3,noDraftRequests:1,multiDraftRequests:2,multiDraftSuccesses:1,multiProviderRequests:2,multiProviderSuccesses:1,multiDraftP95Ms:900,totalDraftCalls:9,totalReviewCalls:4,acceptedButFailedRequests:1,bounds:{maxDrafts:4,maxProviders:3},draftLimitExceeded:0,providerLimitExceeded:0,sampleStatus:'insufficient_sample'})
 assert.equal(evaluate.draftLimitExceeded,1);assert.equal(evaluate.providerLimitExceeded,1)
 assert.equal(summarizeMetrics([]).retryDiagnostics.open.multiDraftP95Ms,null)
 assert.equal(summarizeMetrics(Array.from({length:20},()=>row())).retryDiagnostics.open.sampleStatus,'review_required')
})

test('retry report accepts real telemetry shape without exposing request content',async()=>{
 const f=fixture(),t=f.telemetry
 t.providerAttempt(provider)
 await t.completion(provider,'generation',async()=>response({model:provider.model}))
 t.decision(provider,'lexical_repeat')
 await t.completion(provider,'generation',async()=>response({model:provider.model}))
 await t.completion(provider,'novelty_review',async()=>response({model:provider.model}))
 t.decision(provider,'accepted');t.finish(200)
 const report=summarizeMetrics(f.rows()).retryDiagnostics.evaluate
 assert.equal(report.multiDraftRequests,1);assert.equal(report.multiProviderRequests,0)
 assert.equal(report.totalDraftCalls,2);assert.equal(report.totalReviewCalls,1)
 assert.equal(report.multiDraftSuccesses,1)
})
