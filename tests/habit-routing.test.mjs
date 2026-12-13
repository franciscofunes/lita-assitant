import test from 'node:test'
import assert from 'node:assert/strict'
import {routeHabitProviders} from '../src/lib/habitRouting.ts'
import {proposeHabitRouting} from '../scripts/habit-routing-propose.mjs'
import {createHabitTelemetry} from '../src/lib/habitTelemetry.ts'
import {parseMetricLines,summarizeMetrics} from '../scripts/habit-ai-report.mjs'
const now=Date.parse('2026-12-13T12:00:00Z'),iso=ms=>new Date(ms).toISOString()
const a={id:'groq',model:'a',apiKey:'secret'},b={id:'openrouter',model:'b'},c={id:'gateway',model:'c',fallbackModels:['d']}
const providers=[a,b,c]
const policy={version:1,generatedAt:iso(now-3600000),expiresAt:iso(now+86400000),tasks:{open:{provider:b.id,model:b.model}}}
const route=(mode='active',p=policy,action='open',allow=true)=>routeHabitProviders(providers,action,mode,JSON.stringify(p),now,allow)
test('active policy promotes only the exact configured model and preserves fallback order',()=>{
 assert.deepEqual(route().providers,[b,a,c])
 assert.deepEqual(route('shadow').providers,providers)
 assert.deepEqual(route('shadow').preferred,{provider:b.id,model:b.model})
 assert.deepEqual(route('off').providers,providers)
 assert.deepEqual(route('active',policy,'evaluate').providers,providers)
 assert.deepEqual(route('active',policy,'open',false).providers,providers)
})
test('missing, expired, oversized or ambiguous policies fail closed',()=>{
 for(const p of [{...policy,expiresAt:iso(now)},{...policy,generatedAt:iso(now+1)},{...policy,expiresAt:iso(now+8*86400000)},{...policy,version:99},{...policy,tasks:{open:{provider:'openrouter',model:'changed'}}},{...policy,tasks:{open:{provider:'gateway',model:'c'}}}]){
  assert.deepEqual(route('active',p).providers,providers)
  assert.equal(route('active',p).preferred,null)
 }
 assert.deepEqual(routeHabitProviders(providers,'open','active','{',now).providers,providers)
 assert.deepEqual(routeHabitProviders(providers,'open','active','x'.repeat(8193),now).providers,providers)
 assert.equal(routeHabitProviders([...providers,b],'open','active',JSON.stringify(policy),now).preferred,null)
})
const group=(p,patch={})=>({provider:p.id,model:p.model,action:'open',attempts:100,accepted:98,calls:120,pricedCalls:120,estimatedCostUsd:.12,stages:{generation:{calls:100,ok:99,matched:99,p95Ms:2000}},...patch})
const review=p=>({provider:p.id,model:p.model,action:'open',approved:true,cases:4,passed:4,criticalFindings:0,reviewedAt:iso(now-3600000)})
const evaluation={windowStart:iso(now-2*86400000),windowEnd:iso(now-3600000),completeExport:true,reviews:[review(a),review(b)]}
test('proposal requires comparable samples, exact-model coverage and explicit human quality review',()=>{
 const groups=[group(a),group(b)]
 assert.deepEqual(proposeHabitRouting({providers:groups},evaluation,now).policy.tasks.open,{provider:a.id,model:a.model})
 for(const bad of [{...evaluation,completeExport:false},{...evaluation,windowEnd:iso(now-2*86400000),windowStart:iso(now-3*86400000)},{...evaluation,reviews:[review(a)]},{...evaluation,reviews:[review(a),{...review(b),criticalFindings:1}]},{...evaluation,reviews:[review(a),{...review(b),passed:3}]}]){
  assert.deepEqual(proposeHabitRouting({providers:groups},bad,now).policy.tasks,{})
 }
 for(const patch of [{attempts:49},{accepted:94},{stages:{generation:{calls:100,ok:99,matched:98,p95Ms:500}}}]){
  assert.deepEqual(proposeHabitRouting({providers:[group(a),group(b,patch)]},evaluation,now).policy.tasks,{})
 }
})
test('reliability precedes latency and cost is used only with complete comparable pricing',()=>{
 const faster={generation:{calls:100,ok:99,matched:99,p95Ms:1000}}
 assert.equal(proposeHabitRouting({providers:[group(a,{accepted:100,stages:{generation:{calls:100,ok:100,matched:100,p95Ms:2000}}}),group(b,{accepted:95,stages:faster})]},evaluation,now).policy.tasks.open.provider,a.id)
 assert.equal(proposeHabitRouting({providers:[group(a),group(b,{stages:faster})]},evaluation,now).policy.tasks.open.provider,b.id)
 assert.equal(proposeHabitRouting({providers:[group(a),group(b,{estimatedCostUsd:.01})]},evaluation,now).policy.tasks.open.provider,b.id)
 assert.equal(proposeHabitRouting({providers:[group(a),group(b,{estimatedCostUsd:.01,pricedCalls:119})]},evaluation,now).policy.tasks.open.provider,a.id)
})
test('shadow routing logs only model identity and mode, and report preserves exact model coverage',async()=>{
 const lines=[],t=createHabitTelemetry('open',line=>lines.push(line))
 t.routing('shadow','approved_policy',{provider:b.id,model:b.model})
 t.routing('off','default_context',null)
 await t.completion(a,'generation',async()=>new Response(JSON.stringify({model:a.model,choices:[{message:{content:'private content'}}]})))
 t.finish(200)
 const r=summarizeMetrics(parseMetricLines(lines.join('\n')))
 assert.deepEqual(r.routing,{shadow:1,off:1})
 assert.equal(r.providers[0].stages.generation.matched,1)
 assert.ok(!lines.join('').includes('secret'));assert.ok(!lines.join('').includes('private content'));assert.ok(!lines.join('').includes('default_context'))
})
