import test from 'node:test'
import assert from 'node:assert/strict'
import {loadHabitHandler} from './habit-handler-loader.mjs'
const {POST,OPTIONS,habitProgressStore}=await loadHabitHandler()
const origin='https://llevatuscuentas.vercel.app'
const day=new Date().toISOString().slice(0,10)
const monday=()=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)}
const previousDay=()=>new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10)
const root='projects/synthetic-project/databases/(default)/documents/'
const json=(body,status=200)=>Response.json(body,{status})
const strings=fields=>Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,{stringValue:value}]))
const number=(doc,key)=>Number(doc?.fields?.[key]?.integerValue||0)
const question='¿Cómo aplicarías Redis a una consulta costosa?'
const answer='Redis permite guardar resultados en memoria para evitar recalcular.'
const feedback='Guardar resultados evita repetir el cálculo; considerá cuándo invalidar la caché.'
const evaluation=JSON.stringify({feedback,eligible:true,rubric:{relevance:2,clarity:2,application:2},knowledgeObservation:{concept:'Redis',quote:answer,status:'demonstrated'}})
let seq=0
function fixture(t,{objectivePersistence=false,universalAssessment=false}={}){
 const uid='synthetic-'+(++seq),owner='users/'+uid
 const docs=new Map(),calls=[],modelCalls=[],commits=[]
 let stamp=0,providerReply=({context})=>json({choices:[{message:{content:JSON.stringify(context.answer?{feedback}:{question})}}]})
 let commitFailure=null,historyFailure=false,noveltyReply=()=>json({choices:[{message:{content:'{"duplicate":false}'}}]})
 const set=(path,fields)=>{const doc={fields,updateTime:'stamp-'+(++stamp)};docs.set(path,doc);return doc}
 const habitPath=id=>owner+'/plannerItems/'+id
 const entry=(id='learn',frequency='daily',period=frequency==='daily'?day:monday())=>owner+'/plannerHabitChallenges/'+id+'/entries/'+frequency+'-'+period
 const receipt=id=>owner+'/plannerHabitAwards/'+id+'_'+day
 const summary=owner+'/plannerHabitProgress/summary'
 const seedHabit=(id='learn',title='Aprender informática',completed=true)=>{
  set(habitPath(id),strings({type:'habit',title}))
  const p=owner+'/plannerDays/'+day,values=docs.get(p)?.fields?.habitIds?.arrayValue?.values||[]
  if(completed)set(p,{habitIds:{arrayValue:{values:[...values,{stringValue:id}]}}})
 }
 seedHabit()
 const originalFetch=globalThis.fetch,oldProject=process.env.FIREBASE_PROJECT_ID,oldMode=process.env.HABIT_ROUTING_MODE,oldObjective=process.env.HABIT_OBJECTIVE_PERSISTENCE
 const oldUniversal=process.env.HABIT_UNIVERSAL_ASSESSMENT
 process.env.HABIT_UNIVERSAL_ASSESSMENT=String(universalAssessment)
 t.after(()=>{if(oldUniversal===undefined)delete process.env.HABIT_UNIVERSAL_ASSESSMENT;else process.env.HABIT_UNIVERSAL_ASSESSMENT=oldUniversal})
 process.env.FIREBASE_PROJECT_ID='synthetic-project'
 process.env.HABIT_ROUTING_MODE='off'
 process.env.HABIT_OBJECTIVE_PERSISTENCE=String(objectivePersistence)
 t.after(()=>{globalThis.fetch=originalFetch;if(oldProject===undefined)delete process.env.FIREBASE_PROJECT_ID;else process.env.FIREBASE_PROJECT_ID=oldProject;if(oldMode===undefined)delete process.env.HABIT_ROUTING_MODE;else process.env.HABIT_ROUTING_MODE=oldMode;if(oldObjective===undefined)delete process.env.HABIT_OBJECTIVE_PERSISTENCE;else process.env.HABIT_OBJECTIVE_PERSISTENCE=oldObjective})
 const fail=()=>json({error:{status:'FAILED_PRECONDITION'}},400)
 const check=(current,pre)=>pre?.exists===false?!current:pre?.updateTime!==undefined?current?.updateTime===pre.updateTime:true
 globalThis.fetch=async(input,opts={})=>{
  const url=new URL(input),method=opts.method||'GET',body=opts.body?JSON.parse(opts.body):null
  if(url.hostname==='synthetic-ai-a.invalid'||url.hostname==='synthetic-ai-b.invalid'){
   const context=JSON.parse(body.messages[1].content)
   const call={provider:url.hostname,context,body};modelCalls.push(call)
   if(context.evidence)return json({choices:[{message:{content:'{"observations":[]}'}}]})
   if(context.candidate)return noveltyReply(call)
   return providerReply(call)
  }
  assert.equal(url.hostname,'firestore.googleapis.com','No real external calls allowed')
  const path=decodeURIComponent(url.pathname.slice('/v1/'.length))
  assert.ok(path.startsWith(root)||path===root.slice(0,-1)+':commit')
  const relative=path.slice(root.length)
  const auth=opts.headers?.Authorization
  assert.ok(auth==='Bearer '+uid||auth==='Bearer synthetic-server-token')
  calls.push({method,path:relative,body})
  if(path===root.slice(0,-1)+':commit'){
   assert.equal(auth,'Bearer synthetic-server-token')
   commits.push(body.writes)
   if(commitFailure){const failure=commitFailure;commitFailure=null;return failure()}
   for(const write of body.writes){
    assert.ok(write.update.name.startsWith(root+owner+'/'))
    if(!check(docs.get(write.update.name.slice(root.length)),write.currentDocument))return fail()
   }
   // Firestore commit is atomic: check all preconditions before writing anything.
   for(const write of body.writes)set(write.update.name.slice(root.length),write.update.fields)
   return json({})
  }
  assert.ok(relative.startsWith(owner+'/')||relative===owner+':runQuery','No cross-owner access')
  if(relative===owner+':runQuery')assert.equal(auth,'Bearer synthetic-server-token')
  if(relative.endsWith(':runQuery')){
   if(historyFailure)return json({},503)
   const parent=relative.slice(0,-':runQuery'.length),q=body.structuredQuery
   const prefix=parent+'/'+q.from[0].collectionId+'/',filter=q.where?.fieldFilter
   const rows=[...docs.entries()].filter(([p,d])=>p.startsWith(prefix)&&!p.slice(prefix.length).includes('/')&&(!filter||d.fields[filter.field.fieldPath]?.stringValue<filter.value.stringValue))
   const field=q.orderBy[0].field.fieldPath
   rows.sort((a,b)=>(b[1].fields[field]?.stringValue||'').localeCompare(a[1].fields[field]?.stringValue||''))
   return json(rows.slice(0,q.limit).map(([,document])=>({document:q.select?{...document,fields:Object.fromEntries(q.select.fields.filter(({fieldPath})=>Object.hasOwn(document.fields,fieldPath)).map(({fieldPath})=>[fieldPath,document.fields[fieldPath]]))}:document})))
  }
  if(method==='GET')return docs.has(relative)?json(docs.get(relative)):json({},404)
  if(method==='PATCH'){
   const current=docs.get(relative)
   if(url.searchParams.get('currentDocument.exists')==='false'&&current)return fail()
   if(url.searchParams.has('currentDocument.updateTime')&&current?.updateTime!==url.searchParams.get('currentDocument.updateTime'))return fail()
   return json(set(relative,body.fields))
  }
  throw Error('Unexpected synthetic Firestore operation')
 }
 const request=async(patch={},headers={})=>{
  const req=new Request('https://holalita.vercel.app/api/ltc/habit-challenges',{method:'POST',headers:{origin,authorization:'Bearer '+uid,'content-type':'application/json',...headers},body:JSON.stringify({action:'open',habitId:'learn',title:'Aprender informática',day,mode:'quiz',frequency:'daily',gamify:true,consent:true,useHistory:true,...patch})})
  const r=await POST(req);return {status:r.status,body:await r.json().catch(()=>null)}
 }
 return {docs,calls,modelCalls,commits,request,entry,receipt,summary,set,seedHabit,readProgress:async()=> (await habitProgressStore(uid)).readProgress(true),failHistory:()=>{historyFailure=true},reply:fn=>{providerReply=fn},review:fn=>{noveltyReply=fn},failCommit:fn=>{commitFailure=fn},owner}
}

test('actual handler: open, reopen, evaluate, replay and weekly completion award XP once',async t=>{
 const f=fixture(t)
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
 const opened=await f.request()
 assert.equal(opened.status,200);assert.equal(opened.body.challenge.question,question)
 assert.equal(f.docs.get(f.entry()).fields.feedback.stringValue,'');assert.equal(f.docs.has(f.summary),false)
 const generatedCalls=f.modelCalls.length
 assert.equal((await f.request()).body.challenge.question,question);assert.equal(f.modelCalls.length,generatedCalls)
 const completed=await f.request({action:'evaluate',answer})
 assert.equal(completed.status,200);assert.equal(completed.body.challenge.feedback,feedback)
 assert.equal(completed.body.challenge.award.xp,20);assert.equal(completed.body.challenge.newlyAwarded,true)
 assert.equal(f.commits[0].length,3);assert.equal(number(f.docs.get(f.summary),'xp'),20)
 assert.equal(JSON.parse(f.docs.get(f.entry()).fields.knowledgeObservation.stringValue).concept,'Redis')
 const calls=f.modelCalls.length
 const replay=await f.request({action:'evaluate',answer:'No debe reemplazar la respuesta'})
 assert.equal(replay.body.challenge.answer,answer);assert.equal(f.modelCalls.length,calls)
 assert.equal(f.commits.length,1)
 assert.equal((await f.request({frequency:'weekly'})).status,200)
 const weekly=await f.request({frequency:'weekly',action:'evaluate',answer})
 assert.equal(weekly.status,200);assert.equal(weekly.body.challenge.newlyAwarded,false)
 assert.equal(weekly.body.challenge.award,null);assert.equal(f.commits[1].length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),20);assert.equal(number(f.docs.get(f.summary),'completed'),1)
})

test('actual handler: authorization, consent and completed-habit checks precede AI or storage writes',async t=>{
 const f=fixture(t)
 assert.equal((await f.request({}, {origin:'https://untrusted.invalid'})).status,403)
 assert.equal((await f.request({}, {authorization:'invalid'})).status,401)
 assert.equal((await f.request({consent:false})).status,400)
 assert.equal((await f.request({action:'evaluate',answer})).status,409)
 f.seedHabit('notdone','Aprender informática',false)
 assert.equal((await f.request({habitId:'notdone'})).status,409)
 assert.equal(f.modelCalls.length,0);assert.equal(f.commits.length,0)
 assert.equal(f.calls.filter(c=>c.method==='PATCH').length,0)
 assert.equal((await OPTIONS(new Request('https://holalita.vercel.app',{headers:{origin}}))).status,204)
})

test('provider outage permits local question and base XP exactly once without history',async t=>{
 const f=fixture(t)
 f.reply(()=>json({},429))
 const opened=await f.request({useHistory:false})
 assert.equal(opened.status,200);assert.ok(opened.body.challenge.question)
 const completed=await f.request({action:'evaluate',answer,useHistory:false})
 assert.equal(completed.status,200);assert.equal(completed.body.challenge.award.xp,10)
 assert.equal(completed.body.challenge.award.bonus,0)
 assert.equal(f.docs.get(f.entry()).fields.knowledgeObservation,undefined)
 assert.equal(f.calls.filter(c=>c.path.endsWith(':runQuery')).length,0)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
 assert.equal((await f.request({action:'evaluate',answer,useHistory:false})).status,200)
 assert.equal(f.commits.length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
})

test('repeated draft is rejected, fallback accepted; sensitive habits never earn quiz bonus or observation',async t=>{
 const f=fixture(t)
 const prior=previousDay()
 f.set(f.entry('learn','daily',prior),strings({habitId:'learn',day:prior,period:prior,frequency:'daily',title:'Aprender informática',mode:'quiz',question,answer,feedback}))
 const newQuestion='¿Qué pasa si dos procesos calculan simultáneamente el mismo resultado?'
 let drafts=0
 f.reply(()=>json({choices:[{message:{content:JSON.stringify({question:++drafts===1?question:newQuestion})}}]}))
 const opened=await f.request()
 assert.equal(opened.status,200);assert.equal(opened.body.challenge.question,newQuestion);assert.equal(drafts,2)
 f.seedHabit('health','Tomar vitaminas')
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question:'¿Qué recordatorio te ayudó hoy?'})}}]}))
 assert.equal((await f.request({habitId:'health',title:'Tomar vitaminas'})).status,200)
 const result=await f.request({habitId:'health',title:'Tomar vitaminas',action:'evaluate',answer})
 assert.equal(result.status,200);assert.equal(result.body.challenge.award.xp,10)
 assert.equal(f.docs.get(f.entry('health')).fields.knowledgeObservation,undefined)
})

test('real atomic writer retries a summary conflict without losing unrelated XP',async t=>{
 const f=fixture(t)
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
 assert.equal((await f.request()).status,200)
 f.failCommit(()=>{f.set(f.summary,{xp:{integerValue:'10'},completed:{integerValue:'1'},weekly:{integerValue:'0'}});return json({error:{status:'ABORTED'}},409)})
 const result=await f.request({action:'evaluate',answer})
 assert.equal(result.status,200);assert.equal(f.commits.length,2)
 assert.equal(number(f.docs.get(f.summary),'xp'),30)
 assert.equal(number(f.docs.get(f.summary),'completed'),2)
 assert.equal(number(f.docs.get(f.receipt('learn')),'xp'),20)
})

test('real writer returns the winning completion on a stale challenge conflict',async t=>{
 const f=fixture(t)
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
 assert.equal((await f.request()).status,200)
 f.failCommit(()=>{
  const before=f.docs.get(f.entry()).fields
  f.set(f.entry(),{...before,...strings({answer:'Otra respuesta ganadora',feedback:'Devolución ganadora'})})
  f.set(f.receipt('learn'),{...strings({challengeKey:'daily-'+day}),xp:{integerValue:'10'},base:{integerValue:'10'},bonus:{integerValue:'0'}})
  f.set(f.summary,{xp:{integerValue:'10'},completed:{integerValue:'1'},weekly:{integerValue:'0'}})
  return json({error:{status:'FAILED_PRECONDITION'}},400)
 })
 const result=await f.request({action:'evaluate',answer})
 assert.equal(result.status,200);assert.equal(result.body.challenge.feedback,'Devolución ganadora')
 assert.equal(result.body.challenge.award.xp,10);assert.equal(f.commits.length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
})

test('optional history outage does not block generation or atomic XP',async t=>{
 const f=fixture(t)
 f.failHistory()
 const opened=await f.request()
 assert.equal(opened.status,200)
 assert.equal(opened.body.challenge.question,question)
 const completed=await f.request({action:'evaluate',answer})
 assert.equal(completed.status,200)
 assert.equal(completed.body.challenge.award.xp,10)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
 assert.equal(f.commits.length,1)
 assert.ok(f.modelCalls.every(c=>c.context.history.length===0))
})

test('local fallback stays reflection after reopen and cannot earn knowledge bonus',async t=>{
 const f=fixture(t,{objectivePersistence:true})
 f.reply(()=>json({},429))
 const opened=await f.request()
 assert.equal(opened.status,200)
 assert.equal(opened.body.challenge.mode,'reflection')
 assert.equal(f.docs.get(f.entry()).fields.mode.stringValue,'reflection')
 assert.equal(opened.body.challenge.learningObjective,undefined)
 assert.equal(f.docs.get(f.entry()).fields.learningObjective,undefined)
 assert.equal((await f.request()).body.challenge.mode,'reflection')
 f.reply(()=>json({choices:[{message:{content:evaluation}}]}))
 const completed=await f.request({action:'evaluate',answer,mode:'quiz'})
 assert.equal(completed.status,200)
 assert.equal(completed.body.challenge.mode,'reflection')
 assert.equal(completed.body.challenge.award.xp,10)
 assert.equal(completed.body.challenge.award.bonus,0)
 assert.equal(f.docs.get(f.entry()).fields.knowledgeObservation,undefined)
 assert.equal((await f.request({action:'evaluate',answer})).status,200)
 assert.equal(f.commits.length,1)
})

test('accepted learning objective, rubric and literal evidence survive submit, reopen and replay; history omits excerpts',async t=>{
 const f=fixture(t,{objectivePersistence:true})
 const rubric={relevance:2,clarity:1,application:2}
 const evidence={relevance:'guardar resultados',clarity:'cita inventada',application:'evitar recalcular'}
 const raw=JSON.stringify({feedback,eligible:true,rubric,evidence,knowledgeObservation:{concept:'Redis',quote:answer,status:'demonstrated'}})
 f.reply(({context})=>json({choices:[{message:{content:context.answer?raw:JSON.stringify({question,learningObjective:'reinforce'})}}]}))
 const opened=await f.request()
 assert.equal(opened.status,200)
 assert.equal(f.modelCalls[0].context.learningRecommendation.strategy,'explore')
 assert.equal(opened.body.challenge.learningObjective,'explore','persist accepted strategy, not model-supplied objective')
 assert.deepEqual(f.docs.get(f.entry()).fields.learningObjective,{stringValue:'explore'})
 assert.equal(f.docs.has(f.receipt('learn')),false)
 assert.equal(f.docs.has(f.summary),false)
 const completed=await f.request({action:'evaluate',answer})
 assert.equal(completed.status,200)
 const expected={status:'graded',version:1,rubric,evidence:{relevance:'guardar resultados',application:'evitar recalcular'}}
 const award={xp:18,base:10,bonus:8}
 assert.deepEqual(completed.body.evaluation,expected)
 assert.deepEqual(completed.body.challenge.award,award)
 assert.equal(completed.body.challenge.newlyAwarded,true)
 const saved=f.docs.get(f.entry()),receipt=f.docs.get(f.receipt('learn')),summary=f.docs.get(f.summary)
 assert.equal(saved.fields.learningObjective.stringValue,'explore')
 assert.equal(saved.fields.knowledgeDay.stringValue,day)
 assert.deepEqual(JSON.parse(saved.fields.knowledgeObservation.stringValue),{concept:'Redis',quote:answer,status:'demonstrated'})
 assert.deepEqual(JSON.parse(receipt.fields.rubric.stringValue),rubric)
 assert.deepEqual(receipt.fields.assessmentKind,{stringValue:'knowledge'})
 assert.deepEqual(JSON.parse(receipt.fields.evidence.stringValue),expected.evidence)
 assert.equal(number(summary,'xp'),18)
 const modelCount=f.modelCalls.length
 for(const request of [{action:'open'},{action:'evaluate',answer:'Respuesta distinta'}]){
  const replay=await f.request(request)
  assert.equal(replay.status,200)
  assert.equal(replay.body.challenge.answer,answer)
  assert.equal(replay.body.challenge.feedback,feedback)
  assert.equal(replay.body.challenge.learningObjective,'explore')
  assert.notEqual(replay.body.challenge.newlyAwarded,true)
  assert.deepEqual(replay.body.challenge.award,award)
  assert.deepEqual(replay.body.evaluation,expected)
 }
 assert.equal(f.modelCalls.length,modelCount)
 assert.equal(f.commits.length,1)
 assert.deepEqual(f.docs.get(f.entry()),saved)
 assert.deepEqual(f.docs.get(f.receipt('learn')),receipt)
 assert.deepEqual(f.docs.get(f.summary),summary)
 assert.deepEqual(await f.readProgress(),{progress:{xp:18,completed:1,weekly:0},awards:[{habitId:'learn',day,frequency:'daily',...award,assessmentKind:'knowledge',evaluation:{status:'graded',version:1,rubric}}]})
})

test('invalid rubric with usable feedback grants only participation, persists ungraded and replays without extra XP',async t=>{
 const f=fixture(t)
 const invalid=JSON.stringify({feedback,eligible:true,rubric:{relevance:200,clarity:2,application:2},evidence:{relevance:answer}})
 f.reply(({context})=>json({choices:[{message:{content:context.answer?invalid:JSON.stringify({question})}}]}))
 const opened=await f.request()
 assert.equal(opened.status,200)
 assert.equal(opened.body.challenge.learningObjective,undefined,'flag defaults off in fixture')
 const completed=await f.request({action:'evaluate',answer})
 assert.equal(completed.status,200)
 assert.equal(completed.body.challenge.feedback,feedback)
 assert.deepEqual(completed.body.challenge.award,{xp:10,base:10,bonus:0})
 assert.deepEqual(completed.body.evaluation,{status:'ungraded',version:1})
 assert.equal(f.docs.get(f.receipt('learn')).fields.rubric.stringValue,'null')
 assert.equal(f.docs.get(f.receipt('learn')).fields.evidence,undefined)
 assert.equal(f.docs.get(f.entry()).fields.knowledgeObservation,undefined)
 const modelCount=f.modelCalls.length
 const reopened=await f.request()
 assert.equal(reopened.status,200)
 assert.deepEqual(reopened.body.evaluation,completed.body.evaluation)
 assert.deepEqual(reopened.body.challenge.award,completed.body.challenge.award)
 assert.notEqual(reopened.body.challenge.newlyAwarded,true)
 assert.equal(f.modelCalls.length,modelCount)
 assert.equal(f.commits.length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
})

test('overlapping submissions are rejected while the winner is pending, then replay returns its only receipt', {timeout:10000},async t=>{
 const f=fixture(t)
 assert.equal((await f.request()).status,200)
 let entered,release
 const started=new Promise(resolve=>{entered=resolve})
 const gate=new Promise(resolve=>{release=resolve})
 f.reply(async()=>{entered();await gate;return json({choices:[{message:{content:evaluation}}]})})
 const first=f.request({action:'evaluate',answer})
 try{
  await Promise.race([started,first.then(()=>{throw Error('Evaluation completed before provider barrier')})])
  const duplicate=await f.request({action:'evaluate',answer:'Otra respuesta'})
  assert.equal(duplicate.status,409)
  assert.equal(f.commits.length,0)
  assert.equal(f.docs.has(f.summary),false)
 }finally{release();await first}
 const winner=await first
 assert.equal(winner.status,200)
 assert.equal(winner.body.challenge.newlyAwarded,true)
 const count=f.modelCalls.length
 const replay=await f.request({action:'evaluate',answer:'Otra respuesta'})
 assert.equal(replay.status,200)
 assert.equal(replay.body.challenge.answer,answer)
 assert.notEqual(replay.body.challenge.newlyAwarded,true)
 assert.deepEqual(replay.body.challenge.award,winner.body.challenge.award)
 assert.equal(f.modelCalls.length,count)
 assert.equal(f.commits.length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),20)
 assert.equal(number(f.docs.get(f.summary),'completed'),1)
})

test('failed atomic commit leaves no completion or XP; explicit retry grants exactly one receipt',async t=>{
 const f=fixture(t)
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
 assert.equal((await f.request()).status,200)
 const original=f.docs.get(f.entry())
 f.failCommit(()=>json({error:{status:'UNAVAILABLE'}},503))
 const failed=await f.request({action:'evaluate',answer})
 assert.equal(failed.status,503)
 assert.deepEqual(f.docs.get(f.entry()),original)
 assert.equal(f.docs.has(f.receipt('learn')),false)
 assert.equal(f.docs.has(f.summary),false)
 const retry=await f.request({action:'evaluate',answer})
 assert.equal(retry.status,200)
 assert.equal(retry.body.challenge.newlyAwarded,true)
 assert.equal(f.commits.length,2)
 assert.equal(number(f.docs.get(f.receipt('learn')),'xp'),20)
 assert.equal(number(f.docs.get(f.summary),'xp'),20)
 assert.equal(number(f.docs.get(f.summary),'completed'),1)
})

test('automatic challenges are answered but ungraded even with a valid rubric; changing preference cannot regrade a saved answer',async t=>{
 const logs=t.mock.method(console,'info',()=>{})
 const f=fixture(t)
 f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
 assert.equal((await f.request({mode:'auto'})).status,200)
 const completed=await f.request({mode:'auto',action:'evaluate',answer})
 assert.equal(completed.status,200)
 assert.equal(completed.body.challenge.mode,'auto')
 assert.equal(completed.body.challenge.answer,answer)
 assert.deepEqual(completed.body.challenge.award,{xp:10,base:10,bonus:0})
 assert.deepEqual(completed.body.evaluation,{status:'ungraded',version:1})
 assert.equal(f.docs.get(f.entry()).fields.knowledgeObservation,undefined)
 const modelCount=f.modelCalls.length
 const reopened=await f.request({mode:'quiz',action:'evaluate',answer:'Otra respuesta'})
 assert.equal(reopened.status,200)
 assert.equal(reopened.body.challenge.mode,'auto')
 assert.equal(reopened.body.challenge.answer,answer)
 assert.deepEqual(reopened.body.evaluation,completed.body.evaluation)
 assert.notEqual(reopened.body.challenge.newlyAwarded,true)
 assert.equal(f.modelCalls.length,modelCount)
 assert.equal(f.commits.length,1)
 assert.equal(number(f.docs.get(f.summary),'xp'),10)
 // A new explicit quiz can be evaluated, unlike a historical automatic entry.
 f.seedHabit('new-quiz')
 assert.equal((await f.request({habitId:'new-quiz',mode:'quiz'})).status,200)
 const graded=await f.request({habitId:'new-quiz',mode:'quiz',action:'evaluate',answer})
 assert.equal(graded.status,200)
 assert.equal(graded.body.evaluation.status,'graded')
 assert.equal(graded.body.challenge.award.xp,20)
 assert.equal(f.commits.length,2)
 assert.equal(number(f.docs.get(f.summary),'xp'),30)
 assert.equal(number(f.docs.get(f.summary),'completed'),2)
 const requests=logs.mock.calls.map(call=>JSON.parse(call.arguments[0].split('[habit-ai-metric] ')[1])).filter(row=>row.event==='request'&&row.action==='evaluate')
 assert.deepEqual(requests.map(row=>row.assessmentOutcome),['participation_non_quiz',undefined,'graded'])
 assert.ok(requests[1].cacheHit)
})

for(const mode of ['auto','reflection','action','quiz']){
 test('universal assessment lifecycle: '+mode,async t=>{
  const f=fixture(t,{universalAssessment:true})
  f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
  const opened=await f.request({mode})
  assert.equal(opened.status,200)
  assert.equal(opened.body.challenge.mode,mode)
  const completed=await f.request({mode,action:'evaluate',answer})
  assert.equal(completed.status,200)
  assert.deepEqual(completed.body.challenge.award,{xp:20,base:10,bonus:10})
  assert.equal(completed.body.evaluation.status,'graded')
  const kind=mode==='quiz'?'knowledge':'response_quality'
  const receipt=f.docs.get(f.receipt('learn'))
  assert.equal(receipt.fields.assessmentKind.stringValue,kind)
  assert.equal((await f.readProgress()).awards[0].assessmentKind,kind)
  if(mode!=='quiz')assert.equal(f.docs.get(f.entry()).fields.knowledgeObservation,undefined)
  const replay=await f.request({mode:'quiz',action:'evaluate',answer:'Otra respuesta'})
  assert.equal(replay.status,200)
  assert.equal(replay.body.challenge.answer,answer)
  assert.deepEqual(f.docs.get(f.receipt('learn')),receipt)
  assert.equal(f.commits.length,1)
  assert.equal(number(f.docs.get(f.summary),'xp'),20)
 })
}
for(const scenario of ['sensitive','outage','invalid']){
 test('universal assessment preserves base XP: '+scenario,async t=>{
  const f=fixture(t,{universalAssessment:true})
  f.reply(({context})=>json({choices:[{message:{content:context.answer?evaluation:JSON.stringify({question})}}]}))
  assert.equal((await f.request({mode:'reflection'})).status,200)
  if(scenario==='outage')f.reply(()=>json({},429))
  if(scenario==='invalid')f.reply(()=>json({choices:[{message:{content:JSON.stringify({feedback,eligible:true,rubric:{relevance:99,clarity:2,application:2}})}}]}))
  const completed=await f.request({mode:'reflection',action:'evaluate',answer:scenario==='sensitive'?'Mi medicación y salud':answer})
  assert.equal(completed.status,200)
  assert.deepEqual(completed.body.challenge.award,{xp:10,base:10,bonus:0})
  assert.equal(completed.body.evaluation.status,'ungraded')
  assert.equal(f.docs.get(f.receipt('learn')).fields.assessmentKind,undefined)
  assert.equal((await f.readProgress()).awards[0].assessmentKind,undefined)
  assert.equal(f.commits.length,1)
 })
}

// Production incident: a usable evaluation was semantically rejected, then
// retry/fallback providers exhausted quota, tokens or returned HTTP 410.
for(const [label,priorFeedback] of [['lexical',feedback],['semantic','Una caché permite reutilizar cálculos y requiere una política de invalidación.']])test('current evaluation wins over '+label+' novelty and preserves the atomic graded receipt on replay',async t=>{
 const f=fixture(t)
 const prior=previousDay()
 f.set(f.entry('learn','daily',prior),strings({habitId:'learn',day:prior,period:prior,frequency:'daily',title:'Aprender informática',mode:'quiz',question,answer,feedback:priorFeedback}))
 f.set(f.entry(),strings({habitId:'learn',day,period:day,frequency:'daily',title:'Aprender informática',mode:'quiz',question,answer:'',feedback:''}))
 const graded=JSON.stringify({...JSON.parse(evaluation),evidence:{relevance:'Redis permite guardar resultados'}})
 let drafts=0
 f.reply(()=>++drafts===1?json({choices:[{message:{content:graded}}]}):json({},429))
 f.review(()=>json({choices:[{message:{content:'{"duplicate":true}'}}]}))
 const result=await f.request({action:'evaluate',answer})
 assert.equal(result.status,200);assert.equal(result.body.challenge.feedback,feedback)
 assert.equal(result.body.evaluation.status,'graded');assert.equal(result.body.challenge.award.xp,20)
 assert.equal(drafts,1);assert.equal(f.modelCalls.length,1)
 assert.equal(f.modelCalls[0].context.recentOutputs[0],priorFeedback)
 assert.equal(f.commits.length,1);assert.equal(number(f.docs.get(f.summary),'xp'),20)
 const replay=await f.request({action:'evaluate',answer:'No debe volver a evaluar'})
 assert.deepEqual(replay.body.evaluation,result.body.evaluation)
 assert.equal(replay.body.challenge.answer,answer);assert.equal(f.modelCalls.length,1);assert.equal(f.commits.length,1)
})

test('semantic novelty still rejects repeated questions before accepting a different one',async t=>{
 const f=fixture(t)
 const prior=previousDay()
 f.set(f.entry('learn','daily',prior),strings({habitId:'learn',day:prior,period:prior,frequency:'daily',title:'Aprender informática',mode:'quiz',question,answer,feedback}))
 const first='¿Qué uso concreto de una caché evitaría trabajo repetido?'
 const second='¿Qué ocurriría si el almacenamiento temporal se reinicia?'
 let drafts=0,reviews=0
 f.reply(()=>json({choices:[{message:{content:JSON.stringify({question:++drafts===1?first:second})}}]}))
 f.review(()=>json({choices:[{message:{content:JSON.stringify({duplicate:++reviews===1})}}]}))
 const result=await f.request()
 assert.equal(result.status,200);assert.equal(result.body.challenge.question,second)
 assert.equal(drafts,2);assert.equal(reviews,2)
 assert.equal(f.commits.length,0)
})
