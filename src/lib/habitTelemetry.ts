// Structured, content-free telemetry. No persistence, credentials or user identifiers.
export const habitMetricTag='[habit-ai-metric]'
type Stage='generation'|'knowledge_review'|'novelty_review'
type Provider={id:string,model:string,fallbackModels?:string[]}
type Decision='accepted'|'lexical_repeat'|'semantic_repeat'|'invalid_output'
type AssessmentOutcome='graded'|'participation_non_quiz'|'participation_ungraded_quiz'|'participation_fallback'|'already_awarded_day'
const assessmentOutcomes=new Set<AssessmentOutcome>(['graded','participation_non_quiz','participation_ungraded_quiz','participation_fallback','already_awarded_day'])
type Outcome='ok'|'http_error'|'invalid_response'|'timeout'|'network_error'
type Sink=(line:string)=>void
const safeModel=(model:unknown)=>typeof model==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model)?model:'unknown'
const providerIds=new Set(['gateway','groq','openrouter','nvidia','google','legacy','legacy-fallback'])
const providerFields=(p:Provider)=>({provider:providerIds.has(p.id)?p.id:'unknown',model:safeModel(p.model)})
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null
const duration=(v:number)=>Math.max(0,Math.round(v))
function usageFields(data:any,p:Provider){
 const usage=data?.usage
 return {promptTokens:count(usage?.prompt_tokens),completionTokens:count(usage?.completion_tokens),totalTokens:count(usage?.total_tokens),cachedPromptTokens:count(usage?.prompt_tokens_details?.cached_tokens),reasoningTokens:count(usage?.completion_tokens_details?.reasoning_tokens),modelMatched:safeModel(p.model)!=='unknown'&&data?.model===p.model&&!p.fallbackModels?.length}
}
export function createHabitTelemetry(action:'open'|'evaluate',sink:Sink=line=>console.info(line),clock:()=>number=Date.now){
 const start=clock()
 let calls=0,drafts=0,accepted=0,lexicalRejected=0,semanticRejected=0,invalidDrafts=0,providersTried=0,cacheHit=false,finished=false
 let promptTokens=0,completionTokens=0,reportedTotalTokens=0,usageCompleteCalls=0
 let winner:ReturnType<typeof providerFields>|null=null
 let assessment:AssessmentOutcome|undefined
 const emit=(event:string,fields:object)=>{try{sink(habitMetricTag+' '+JSON.stringify({version:1,event,action,...fields}))}catch{/* Observability must never affect the user request. */}}
 const providerAttempt=(p:Provider)=>{providersTried++;emit('provider_attempt',{...providerFields(p),attempt:providersTried})}
 const providerFailure=(p:Provider,reason:'auth'|'exception')=>emit('provider_failure',{...providerFields(p),reason})
 const decision=(p:Provider,value:Decision)=>{
  if(value==='accepted'){accepted++;winner=providerFields(p)}
  if(value==='lexical_repeat')lexicalRejected++
  if(value==='semantic_repeat')semanticRejected++
  if(value==='invalid_output')invalidDrafts++
  emit('draft_decision',{...providerFields(p),decision:value})
 }
 async function completion(p:Provider,stage:Stage,send:()=>Promise<Response>){
  const started=clock();calls++;if(stage==='generation')drafts++
  let status:number|null=null,outcome:Outcome='network_error',data:any=null
  try{
   const response=await send();status=response.status
   if(!response.ok){outcome='http_error';return {ok:false,status,data:null}}
   outcome='invalid_response';data=await response.json();outcome='ok'
   return {ok:true,status,data}
  }catch(e){
   if(e instanceof Error&&['AbortError','TimeoutError'].includes(e.name))outcome='timeout'
   throw e
  }finally{
   const usage=usageFields(data,p)
   promptTokens+=usage.promptTokens??0;completionTokens+=usage.completionTokens??0;reportedTotalTokens+=usage.totalTokens??0
   if(usage.promptTokens!==null&&usage.completionTokens!==null)usageCompleteCalls++
   emit('completion',{...providerFields(p),stage,outcome,status,durationMs:duration(clock()-started),...usage})
  }
 }
 const routing=(mode:'off'|'shadow'|'active',reason:string,preferred:{provider:string,model:string}|null)=>{
  // No context, policy payload or habit classification in logs.
  emit('routing',{mode,reason:reason==='default_context'?'unchanged':reason,preferred:preferred?providerFields({id:preferred.provider,model:preferred.model}):null})
 }
 return {providerAttempt,providerFailure,decision,completion,routing,markAssessment:(value:AssessmentOutcome)=>{if(action==='evaluate'&&assessmentOutcomes.has(value))assessment=value},markCacheHit:()=>{cacheHit=true},finish:(status:number)=>{
  if(finished)return;finished=true
  emit('request',{status,durationMs:duration(clock()-start),calls,drafts,accepted,lexicalRejected,semanticRejected,invalidDrafts,providersTried,fallbackUsed:providersTried>1,cacheHit,promptTokens,completionTokens,reportedTotalTokens,usageCompleteCalls,winner,...(assessment&&!cacheHit&&status>=200&&status<300?{assessmentOutcome:assessment}:{})})
 }}
}
