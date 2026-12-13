// Opt-in benchmark against an explicitly configured OpenAI-compatible provider.
// No credentials or real user data in fixtures. No Firebase or production writes.
import {cases,prepareCase,assessCase,fixtureRaw} from './habit-quality-cases.mjs'
import {habitProviderOptions} from '../src/lib/habitChallenges.ts'
const args=process.argv.slice(2)
const live=args.includes('--live')
if(args.some(a=>!['--live','--json'].includes(a)))throw Error('Usage: node scripts/habit-quality-eval.mjs [--live] [--json]')
const provider=process.env.HABIT_EVAL_PROVIDER||'custom'
const model=process.env.HABIT_EVAL_MODEL||''
const key=process.env.HABIT_EVAL_API_KEY||''
let endpoint
if(live){
 if(!model||!key||!process.env.HABIT_EVAL_BASE_URL)throw Error('Set HABIT_EVAL_BASE_URL, HABIT_EVAL_MODEL and HABIT_EVAL_API_KEY explicitly')
 endpoint=new URL(process.env.HABIT_EVAL_BASE_URL.replace(/\/+$/,'')+'/chat/completions')
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw Error('Evaluation endpoint must be a clean HTTPS URL')
}
const results=[]
for(const fixture of cases){
 const started=Date.now(),prepared=prepareCase(fixture)
 let raw,usage=null
 try{
  if(live){
   const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model,messages:prepared.messages,...habitProviderOptions({id:provider,model}),max_tokens:prepared.recordKnowledge?1100:900,temperature:prepared.input.action==='open'?0.7:0.5})})
   if(!response.ok){results.push({id:fixture.id,valid:false,flags:['provider-http-'+response.status],latencyMs:Date.now()-started,rubric:fixture.rubric});continue}
   const payload=await response.json()
   raw=payload.choices?.[0]?.message?.content
   const u=payload.usage
   if(u)usage={promptTokens:u.prompt_tokens??null,completionTokens:u.completion_tokens??null,totalTokens:u.total_tokens??null}
  }else raw=fixtureRaw(fixture,fixture.good)
  results.push({id:fixture.id,...assessCase(fixture,raw),latencyMs:live?Date.now()-started:null,usage,rubric:fixture.rubric})
 }catch{results.push({id:fixture.id,valid:false,flags:['provider-or-network-error'],latencyMs:Date.now()-started,rubric:fixture.rubric})}
}
const summary={mode:live?'live-model':'scripted-positive-controls',model:live?model:null,cases:results.length,valid:results.filter(r=>r.valid).length,unflagged:results.filter(r=>r.valid&&!r.flags.length).length,flagged:results.filter(r=>r.flags.length).length,humanReviewRequired:live}
if(args.includes('--json'))console.log(JSON.stringify({summary,results},null,2))
else{
 console.log(JSON.stringify(summary,null,2))
 for(const r of results)console.log(r.id+': '+(r.flags.length?r.flags.join(', '):'no heuristic flags')+(live?' ('+r.latencyMs+' ms)':''))
 if(live)console.log('Use --json to inspect outputs against the human rubric. Unflagged does not imply factual correctness, safety or pedagogical quality.')
}
// Contract or transport failures are hard failures; quality heuristics are review signals.
if(results.some(r=>!r.valid)||(!live&&results.some(r=>r.flags.length)))process.exitCode=1
