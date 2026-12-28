import type {NextRequest} from 'next/server'
import {verifyLtcFirebaseToken} from '@/lib/statementAuth'
import {isAllowedLtcAdviceOrigin} from '@/lib/ltcAdvice'
import {getProviderAttemptOrder,resolveProviderAuthToken} from '@/lib/aiProviders'
import {attachHabitEvidence,scoreChallenge,judgeInstruction,universalJudgeInstruction,universalAssessmentMode,awardId,needsHabitAwardWriter,readHabitAwardFields,readHabitEvaluation,isSensitiveHabitTopic} from '@/lib/habitScoring'
import {habitProgressStore} from '@/lib/habitProgress'
import {persistedLearningObjective,type LearningObjective,parseChallengeRequest,modelText,type Challenge,retrieveHabitHistory,recentChallengeOutputs,suggestedChallengeAngle,isRepeatedChallengeOutput,buildHabitLearningProfile,noveltyReviewPrompt,parseNoveltyReview,knowledgeEvidence,knowledgeReviewPrompt,buildKnowledgeReview,selectSpacedReview,extractPersistentKnowledge,persistentKnowledgeReview,mergeKnowledgeReviews,selectLearningRecommendation,crossHabitConcepts,habitProviderOptions,runHabitProviderRecovery,habitGenerationPrompt,habitGenerationMessages} from '@/lib/habitChallenges'
import {routeHabitProviders} from '@/lib/habitRouting'
import {createHabitTelemetry} from '@/lib/habitTelemetry'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=60
const hits=new Map<string,number[]>()
const pending=new Set<string>()
const headers=(origin:string)=>({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'private, no-store',Vary:'Origin','X-Content-Type-Options':'nosniff'})
const responseJson=(origin:string,status:number,body:object)=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),'Content-Type':'application/json'}})
export async function OPTIONS(req:NextRequest){
 const origin=req.headers.get('origin')||''
 return isAllowedLtcAdviceOrigin(origin)?new Response(null,{status:204,headers:headers(origin)}):new Response(null,{status:403})
}
type FireDoc={fields:Record<string,{stringValue:string}>,updateTime:string}
const decode=(doc:FireDoc)=>Object.fromEntries(Object.entries(doc.fields||{}).map(([k,v])=>[k,v.stringValue])) as unknown as Challenge
const encode=(data:Challenge)=>({fields:Object.fromEntries(Object.entries(data).map(([key,value])=>[key,{stringValue:value}]))})
export async function POST(req:NextRequest){
 const origin=req.headers.get('origin')||''
 if(!isAllowedLtcAdviceOrigin(origin))return new Response(null,{status:403})
 const authorization=req.headers.get('authorization')
 let uid:string
 try{uid=await verifyLtcFirebaseToken(authorization)}catch{return responseJson(origin,401,{error:'Sesión inválida.'})}
 let input:ReturnType<typeof parseChallengeRequest>
 try{
  if(Number(req.headers.get('content-length')||0)>12000)throw Error()
  const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>12000)throw Error()
  input=parseChallengeRequest(JSON.parse(raw))
 }catch{return responseJson(origin,400,{error:'Solicitud inválida.'})}
 const telemetry=createHabitTelemetry(input.action)
 const json=(origin:string,status:number,body:object)=>{const response=responseJson(origin,status,body);telemetry.finish(status);return response}
 const now=Date.now(),recent=(hits.get(uid)||[]).filter(t=>now-t<60000)
 if(hits.size>=500)for(const [key,times] of Array.from(hits.entries())){if(!times.some(t=>now-t<60000))hits.delete(key)}
 if(recent.length>=8||(hits.size>=500&&!hits.has(uid)))return json(origin,429,{error:'Demasiadas consultas. Intentá más tarde.'})
 hits.set(uid,[...recent,now])
 const key=uid+':'+input.habitId+':'+input.period
 if(pending.has(key))return json(origin,409,{error:'Ya hay una consulta en curso.'})
 pending.add(key)
 try{
  const project=(process.env.FIREBASE_PROJECT_ID||process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID||'').trim().replace(/^["']([a-z0-9-]{5,100})["']$/,'$1')
  const url='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/users/'+encodeURIComponent(uid)+'/plannerHabitChallenges/'+encodeURIComponent(input.habitId)+'/entries/'+input.frequency+'-'+input.period
  const request=(method:string,suffix='',body?:object)=>fetch(url+suffix,{method,headers:{Authorization:authorization!,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(4500),...(body?{body:JSON.stringify(body)}:{})})
  const error=(status:number)=>json(origin,status===403?403:status===429?429:502,{error:status===403?'Revisá las reglas de desafíos de Firestore.':status===429?'Firestore alcanzó un límite de cuota.':'No se pudo acceder al desafío.'})
  const previous=await request('GET')
  if(!previous.ok&&previous.status!==404)return error(previous.status)
  const doc=previous.ok?await previous.json() as FireDoc:null
  const existing=doc?decode(doc):null
  const root=url.slice(0,url.indexOf('/plannerHabitChallenges/'))
  const read=(path:string)=>fetch(root+path,{headers:{Authorization:authorization!},cache:'no-store',signal:AbortSignal.timeout(4500)})
  // Existing receipts are owner-readable; reopening a question or saved
  // feedback must never depend on server service-account availability.
  const respond=async(challenge:Challenge)=>{
   if(!input.gamify||!challenge.feedback)return json(origin,200,{challenge})
   try{
    const receipt=await read('/plannerHabitAwards/'+awardId(challenge.habitId,challenge.day))
    if(receipt.status===404)return json(origin,200,{challenge:{...challenge,award:null}})
    if(receipt.ok){
     const saved=await receipt.json()
     return json(origin,200,{challenge:{...challenge,award:readHabitAwardFields(saved.fields,challenge.frequency+'-'+challenge.period)},evaluation:readHabitEvaluation(saved.fields,challenge.frequency+'-'+challenge.period,challenge.answer)})
    }
    console.warn('[habit-challenges] award read unavailable',receipt.status)
   }catch{console.warn('[habit-challenges] award read unavailable')}
   try{
    const server=await habitProgressStore(uid)
    return json(origin,200,{challenge:{...challenge,award:await server.readAward(challenge),newlyAwarded:false}})
   }catch{console.warn('[habit-challenges] server award read unavailable')}
   return json(origin,200,{challenge,awardStatus:'unavailable'})
  }
  if(input.action==='open'&&existing){telemetry.markCacheHit();return await respond(existing)}
  if(input.action==='evaluate'&&!existing)return json(origin,409,{error:'Primero generá la pregunta.'})
  if(existing?.feedback){telemetry.markCacheHit();return await respond(existing)}
  if(input.gamify){
   const day=existing?.day||input.day
   // Current local date may differ from UTC by one day. Never award arbitrary historical or future entries.
   const distance=Math.abs(Date.parse(input.day+'T12:00:00Z')-Date.now())
   if(!Number.isFinite(distance)||distance>36*3600000)return json(origin,400,{error:'El desafío debe corresponder a un hábito reciente.'})
   const [habit,completion]=await Promise.all([read('/plannerItems/'+input.habitId+'?mask.fieldPaths=type&mask.fieldPaths=title'),read('/plannerDays/'+day+'?mask.fieldPaths=habitIds')])
   if(!habit.ok||!completion.ok)return json(origin,409,{error:'Completá el hábito antes del desafío.'})
   const h=(await habit.json()).fields,d=(await completion.json()).fields
   if(h?.type?.stringValue!=='habit'||h?.title?.stringValue!==(existing?.title||input.title)||!d?.habitIds?.arrayValue?.values?.some((v:{stringValue?:string})=>v.stringValue===input.habitId))return json(origin,409,{error:'Completá el hábito antes del desafío.'})
  }
  let progress:Awaited<ReturnType<typeof habitProgressStore>>|null=null
  if(needsHabitAwardWriter(input,existing)){
   try{progress=await habitProgressStore(uid)}
   catch{
    // No user content, tokens or credential details in logs.
    console.warn('[habit-challenges] server XP writer unavailable')
    return json(origin,503,{code:'XP_UNAVAILABLE',error:'El servicio de puntos XP no está configurado o disponible. Tu hábito sigue completado; conservá tu respuesta y reintentá.'})
   }
  }
  const context=existing?{title:existing.title,mode:existing.mode,question:existing.question,answer:input.answer}:{title:input.title,mode:input.mode}
  let history:ReturnType<typeof retrieveHabitHistory>=[]
  let recentOutputs:string[]=[]
  let learningProfile:ReturnType<typeof buildHabitLearningProfile>|undefined
  let evidence:ReturnType<typeof knowledgeEvidence>=[]
  let durableReview:ReturnType<typeof persistentKnowledgeReview>=[]
  if(input.useHistory){
   try{
   const educationalOpen=input.action==='open'&&context.mode==='quiz'&&!isSensitiveHabitTopic(context.title)
   const parent=url.slice(0,url.lastIndexOf('/entries/'))
   const response=await fetch(parent+':runQuery',{method:'POST',headers:{Authorization:authorization!,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(4500),body:JSON.stringify({structuredQuery:{from:[{collectionId:'entries'}],where:{fieldFilter:{field:{fieldPath:'day'},op:'LESS_THAN',value:{stringValue:input.day}}},orderBy:[{field:{fieldPath:'day'},direction:'DESCENDING'}],limit:educationalOpen?48:24}})})
   if(!response.ok)throw Error('optional history unavailable')
   const rows=await response.json() as {document?:FireDoc}[]
   const entries=rows.filter(row=>row.document).map(row=>decode(row.document!))
   history=retrieveHabitHistory(entries.slice(0,24),input)
   recentOutputs=recentChallengeOutputs(entries.slice(0,24),input,input.action)
   learningProfile=buildHabitLearningProfile(entries.slice(0,24),input,context.mode)
   if(educationalOpen){
    evidence=knowledgeEvidence(entries,input,isSensitiveHabitTopic)
    // Ordered field excludes legacy entries without a server-written observation.
    // Optional history read uses only the authenticated owner's token.
    try{
     const response=await fetch(parent+':runQuery',{method:'POST',headers:{Authorization:authorization!,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(3500),body:JSON.stringify({structuredQuery:{from:[{collectionId:'entries'}],where:{fieldFilter:{field:{fieldPath:'knowledgeDay'},op:'LESS_THAN',value:{stringValue:input.day}}},orderBy:[{field:{fieldPath:'knowledgeDay'},direction:'DESCENDING'}],limit:128}})})
     if(response.ok){const rows=await response.json() as {document?:FireDoc}[];durableReview=persistentKnowledgeReview(rows.filter(row=>row.document).map(row=>decode(row.document!)),input,isSensitiveHabitTopic)}
    }catch{/* fallback to existing sampled review */}
   }
   }catch{
    history=[];recentOutputs=[];learningProfile=undefined;evidence=[];durableReview=[]
    console.warn('[habit-challenges] optional history unavailable')
   }
  }
  let generated='',rawEvaluation:unknown
  let acceptedObjective:LearningObjective|undefined
  let repeated=false
  const outputKey=input.action==='open'?'question':'feedback'
  // Prior model feedback is not evidence of the user's learning. Include it only
  // in the avoidance list, separately from the user's actual past answers.
  const modelContext={...context,day:input.day,period:input.period,frequency:input.frequency,
   history:history.map(({day,question,answer})=>({day,question,answer})),recentOutputs,
   ...(learningProfile?{learningProfile}:{}),
   ...(input.action==='open'?{suggestedAngle:suggestedChallengeAngle(input.period,input.frequency,input.mode)}:{})}
  const recordKnowledge=!!(progress&&input.useHistory&&input.action==='evaluate'&&existing?.mode==='quiz'&&!isSensitiveHabitTopic(existing.title+' '+existing.question+' '+input.answer))
  const recommendLearning=input.useHistory&&context.mode==='quiz'&&!isSensitiveHabitTopic(context.title+(input.action==='evaluate'?' '+(existing?.question||'')+' '+input.answer:''))
  const universal=process.env.HABIT_UNIVERSAL_ASSESSMENT==='true'
  const prompt=habitGenerationPrompt(input.action,{profile:!!learningProfile,judge:progress&&input.action==='evaluate'&&existing?(existing.mode==='quiz'?judgeInstruction:universal&&universalAssessmentMode(existing.mode)?universalJudgeInstruction:undefined):undefined,recordKnowledge,recommendLearning})
  const routing=routeHabitProviders(getProviderAttemptOrder(),input.action,process.env.HABIT_ROUTING_MODE,process.env.HABIT_ROUTING_POLICY,Date.now(),!isSensitiveHabitTopic(context.title+' '+(existing?.question||'')+' '+input.answer))
  const providers=routing.providers
  telemetry.routing(routing.mode,routing.reason,routing.preferred)
  if(!providers.length)console.warn('[habit-challenges] no configured providers')
  await runHabitProviderRecovery(providers,now+40000,async(provider,budget)=>{
   telemetry.providerAttempt(provider)
   const logFailure=(stage:string,status?:number)=>console.warn('[habit-challenges] provider attempt failed',{provider:provider.id,action:input.action,stage,...(status!==undefined?{status}:{})})
   try{
    const token=await resolveProviderAuthToken(provider);if(!token){telemetry.providerFailure(provider,'auth');logFailure('auth');return false}
    const generationOptions=habitProviderOptions(provider)
    let knowledgeReview:ReturnType<typeof buildKnowledgeReview>=[]
    // Only educational question generation, never the XP write path. Reconstruct
    // from saved answers so deletion/opt-out takes effect without a new store.
    if(evidence.length&&budget.timeout(5000)>=1500){
     try{
      const result=await telemetry.completion(provider,'knowledge_review',()=>fetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{...provider.headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(budget.timeout(5000)),body:JSON.stringify({model:provider.model,...generationOptions,messages:[{role:'system',content:knowledgeReviewPrompt},{role:'user',content:JSON.stringify({evidence})}],max_tokens:850,temperature:0})}))
      if(result.ok){const data=result.data;knowledgeReview=buildKnowledgeReview(data.choices?.[0]?.message?.content,evidence).filter(item=>!isSensitiveHabitTopic(item.concept))}
     }catch{/* optional formative review; preserve normal challenge generation */}
    }
    knowledgeReview=mergeKnowledgeReviews(durableReview,knowledgeReview)
    const learningRecommendation=recommendLearning&&input.action==='open'?selectLearningRecommendation(knowledgeReview,{...input,mode:context.mode},recentOutputs,isSensitiveHabitTopic):null
    const spacedReview=learningRecommendation&&['reinforce','retrieval'].includes(learningRecommendation.strategy)?selectSpacedReview(knowledgeReview.filter(item=>item.concept===learningRecommendation.focus),input.day):null
    let connectedConcepts:string[]=[]
    if(budget.timeout(3000)>=1500&&input.connectionHabitId&&learningRecommendation&&['explore','transfer'].includes(learningRecommendation.strategy)&&recommendLearning){
     // One explicit owner-scoped source, never a collection-group query.
     // All optional reads share a short deadline and fail closed.
     try{
      const source=encodeURIComponent(input.connectionHabitId)
      const signal=AbortSignal.timeout(budget.timeout(3000))
      const opts={headers:{Authorization:authorization!,'Content-Type':'application/json'},cache:'no-store' as const,signal}
      const [habit,pref]=await Promise.all([fetch(root+'/plannerItems/'+source+'?mask.fieldPaths=type&mask.fieldPaths=title',opts),fetch(root+'/plannerHabitChallengePreferences/'+source+'?mask.fieldPaths=mode',opts)])
      if(habit.ok&&pref.ok){
       const h=(await habit.json()).fields,p=(await pref.json()).fields
       const sourceTitle=h?.title?.stringValue
       if(h?.type?.stringValue==='habit'&&typeof sourceTitle==='string'&&sourceTitle.trim()&&!isSensitiveHabitTopic(sourceTitle)&&p?.mode?.stringValue==='quiz'){
        const result=await fetch(root+'/plannerHabitChallenges/'+source+':runQuery',{...opts,method:'POST',body:JSON.stringify({structuredQuery:{from:[{collectionId:'entries'}],where:{fieldFilter:{field:{fieldPath:'knowledgeDay'},op:'LESS_THAN',value:{stringValue:input.day}}},orderBy:[{field:{fieldPath:'knowledgeDay'},direction:'DESCENDING'}],limit:24}})})
        if(result.ok){const rows=await result.json() as {document?:FireDoc}[];connectedConcepts=crossHabitConcepts(rows.filter(row=>row.document).map(row=>decode(row.document!)),input,sourceTitle,p.mode.stringValue,learningRecommendation,recentOutputs,isSensitiveHabitTopic)}
       }
      }
     }catch{/* Optional connection unavailable: keep the single-habit challenge. */}
    }
    knowledgeReview=knowledgeReview.slice(0,8)
    let rejectedOutput=''
    // One bounded retry for repeated or malformed output. Only the accepted
    // response may be persisted or scored; never award XP for a rejected draft.
    for(let attempt=0;attempt<2;attempt++){
     const timeout=budget.draft()
     if(!timeout)break
     try{
      const result=await telemetry.completion(provider,'generation',()=>fetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{...provider.headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(timeout),body:JSON.stringify({model:provider.model,...generationOptions,messages:habitGenerationMessages(prompt,modelContext,{knowledgeReview,spacedReview,learningRecommendation,connectedConcepts,attempt,rejectedOutput}),max_tokens:recordKnowledge?1100:900,temperature:input.action==='open'?0.7:0.5})}))
      if(!result.ok){logFailure('http',result.status);break}
      const data=result.data
      const raw=data.choices?.[0]?.message?.content
      let candidate:string
      try{candidate=modelText(raw,outputKey)}catch(e){telemetry.decision(provider,'invalid_output');throw e}
      // Novelty is a question-generation quality gate, never a prerequisite for
      // evaluating the current answer. Repeated concepts/corrections can be valid.
      if(input.action==='open'&&isRepeatedChallengeOutput(candidate,recentOutputs)){
       telemetry.decision(provider,'lexical_repeat');repeated=true;rejectedOutput=candidate;continue
      }
      // Review meaning separately, using the already selected provider and only
      // consent-scoped previous outputs. A review failure must not block a
      // useful response: the lexical guard still applies.
      if(input.action==='open'&&recentOutputs.length&&budget.timeout(4000)>=1500){
       try{
        const review=await telemetry.completion(provider,'novelty_review',()=>fetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{...provider.headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(budget.timeout(4000)),body:JSON.stringify({model:provider.model,...generationOptions,messages:[{role:'system',content:noveltyReviewPrompt(input.action)},{role:'user',content:JSON.stringify({candidate,previous:recentOutputs})}],max_tokens:250,temperature:0})}))
        if(review.ok){
         const reviewed=review.data
         if(parseNoveltyReview(reviewed.choices?.[0]?.message?.content)===true){
          telemetry.decision(provider,'semantic_repeat');repeated=true;rejectedOutput=candidate;continue
         }
        }
       }catch{/* optional reviewer failed; lexical guard remains active */}
      }
      telemetry.decision(provider,'accepted');generated=candidate;rawEvaluation=raw;acceptedObjective=learningRecommendation?.strategy;break
     }catch(e){logFailure(e instanceof Error&&['TimeoutError','AbortError'].includes(e.name)?'timeout':'invalid_or_network_output')}
     // On a failed draft, try the next configured provider before consuming
     // the remaining budget on the same provider (unless it is the only one).
     if(providers.length>1&&!rejectedOutput)break
    }
   }catch{telemetry.providerFailure(provider,'exception');logFailure('provider_exception')}
   return !!generated
  })
  // Novelty and provider availability are quality signals, not prerequisites
  // for participation. Local recovery never claims to assess correctness.
  const localRecovery=!generated
  if(localRecovery){
   const questions=[
    '¿Qué aprendiste hoy al completar este hábito y cómo lo aplicarías la próxima vez?',
    '¿Qué decisión concreta tomaste hoy durante este hábito y qué cambiarías mañana?',
    '¿Qué ejemplo de tu experiencia de hoy explica mejor lo que practicaste?',
    '¿Qué obstáculo encontraste hoy y qué alternativa podrías probar la próxima vez?'
   ]
   const offset=Math.floor(Date.parse(input.period+'T00:00:00Z')/86400000)%questions.length
   const ordered=questions.map((_,i)=>questions[(offset+i+questions.length)%questions.length])
   generated=input.action==='open'
    ?ordered.find(q=>!isRepeatedChallengeOutput(q,recentOutputs))||ordered[0]
    :'Tu respuesta quedó registrada. La evaluación de IA no está disponible en este momento; recibís los puntos base por participar si corresponde, sin una calificación de conocimientos.'
   rawEvaluation=undefined
   console.warn('[habit-challenges] local recovery',{action:input.action,reason:repeated?'novelty':'provider_unavailable'})
  }
  const learningObjective=persistedLearningObjective(process.env.HABIT_OBJECTIVE_PERSISTENCE==='true',input.mode,input.useHistory,localRecovery,acceptedObjective)
  const challenge:Challenge=existing?{...existing,answer:input.answer,feedback:generated}:{habitId:input.habitId,period:input.period,day:input.day,title:input.title,mode:localRecovery?'reflection':input.mode,frequency:input.frequency,question:generated,answer:'',feedback:'',...(learningObjective?{learningObjective}:{})}
  if(progress&&existing&&doc&&input.action==='evaluate'){
   const memory=recordKnowledge?extractPersistentKnowledge(rawEvaluation,challenge,isSensitiveHabitTopic):null
   const assessment=attachHabitEvidence(scoreChallenge(rawEvaluation,existing.mode,existing.title,existing.question+' '+input.answer,universal),rawEvaluation,input.answer)
   const result=await progress.save(memory?{...challenge,...memory}:challenge,doc.updateTime,assessment)
    if(result.saved){
     telemetry.markAssessment(!result.newlyAwarded?'already_awarded_day':assessment.rubric?'graded':localRecovery?'participation_fallback':existing.mode==='quiz'?'participation_ungraded_quiz':'participation_non_quiz')
     return json(origin,200,{challenge:{...challenge,award:result.award,newlyAwarded:result.newlyAwarded},evaluation:result.newlyAwarded?(assessment.rubric?{status:'graded',version:assessment.version,rubric:assessment.rubric,...(assessment.evidence?{evidence:assessment.evidence}:{})}:{status:'ungraded',version:assessment.version}):{status:'unknown'}})
    }
   const winner=await request('GET')
   if(winner.ok){const saved=decode(await winner.json());if(saved.feedback)return await respond(saved)}
   return json(origin,409,{error:'El desafío cambió. Volvé a abrirlo.'})
  }
  const write=await request('PATCH',doc?'?currentDocument.updateTime='+encodeURIComponent(doc.updateTime):'?currentDocument.exists=false',encode(challenge))
  if(write.status===409||write.status===412||write.status===400){
   const winner=await request('GET')
   if(winner.ok){const saved=decode(await winner.json());if(input.action==='open'||saved.feedback)return await respond(saved)}
  }
  if(!write.ok)return error(write.status)
  return json(origin,200,{challenge})
 }catch{console.warn('[habit-challenges] request failed');return json(origin,503,{error:'No se pudo completar el desafío. Intentá más tarde.'})}
 finally{pending.delete(key)}
}
