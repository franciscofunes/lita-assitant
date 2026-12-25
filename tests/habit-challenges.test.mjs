import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {persistedLearningObjective,parseChallengeRequest,challengePeriod,modelText,systemPrompt,retrieveHabitHistory,recentChallengeOutputs,suggestedChallengeAngle,isRepeatedChallengeOutput,buildHabitLearningProfile,learningProfileInstruction,noveltyReviewPrompt,parseNoveltyReview,knowledgeEvidence,buildKnowledgeReview,knowledgeReviewPrompt,knowledgeReviewInstruction,selectSpacedReview,spacedReviewInstruction,extractPersistentKnowledge,persistentKnowledgeReview,mergeKnowledgeReviews,persistentKnowledgeInstruction,selectLearningRecommendation,learningRecommendationInstruction,nextLearningStepInstruction,crossHabitConcepts,crossHabitInstruction,habitProviderOptions,runHabitProviderRecovery} from '../src/lib/habitChallenges.ts'
const base={action:'open',consent:true,habitId:'habit1',day:'2026-12-06',frequency:'weekly',mode:'auto',title:'Aprender algo nuevo'}
test('weekly period is stable and crosses month boundaries',()=>{assert.equal(challengePeriod('2026-12-06','weekly'),'2026-11-30');assert.equal(parseChallengeRequest(base).period,'2026-11-30');assert.equal(challengePeriod('2026-12-07','weekly'),'2026-12-07')})
test('rejects missing consent, invalid ID/date/mode and oversized answers',()=>{for(const patch of [{consent:false},{habitId:'../x'},{day:'2026-02-30'},{mode:'unknown'},{action:'evaluate',answer:'x'.repeat(2001)}])assert.throws(()=>parseChallengeRequest({...base,...patch}));assert.equal(parseChallengeRequest({...base,action:'evaluate',answer:' mi respuesta '}).answer,'mi respuesta')})
test('model output bounded and health feedback nonjudgmental',()=>{assert.equal(modelText('{"question":"¿Qué aprendiste?"}','question'),'¿Qué aprendiste?');assert.throws(()=>modelText('{"feedback":""}','feedback'));assert.match(systemPrompt('evaluate'),/no prescribas/);assert.match(systemPrompt('evaluate'),/incertidumbre/)})

test('history is opt-in and retrieval excludes future, unrelated, unfinished and current entries',()=>{
 assert.equal(parseChallengeRequest(base).useHistory,false)
 assert.equal(parseChallengeRequest({...base,useHistory:true}).useHistory,true)
 const entry={habitId:'habit1',day:'2026-12-04',period:'2026-12-04',frequency:'daily',question:'Redis?',answer:'Aprendí Redis',feedback:'Explicá las claves',title:base.title,mode:'auto'}
 const rows=[entry,{...entry,habitId:'other'},{...entry,day:'2026-12-07'},{...entry,answer:''},{...entry,frequency:'weekly',period:'2026-11-30'}]
 assert.deepEqual(retrieveHabitHistory(rows,parseChallengeRequest(base)).map(r=>r.day),['2026-12-04'])
 assert.equal(retrieveHabitHistory([entry],parseChallengeRequest(base))[0].answer,'Aprendí Redis')
})


const makeEntry=(day,patch={})=>({habitId:'habit1',day,period:day,frequency:'daily',question:'Pregunta '+day,answer:'Respuesta '+day,feedback:'Devolución '+day,title:base.title,mode:'auto',...patch})
test('latest answers stay in context and older relevance comes from the user, not model advice',()=>{
 const input=parseChallengeRequest({...base,frequency:'daily',action:'evaluate',answer:'Redis expiración de claves'})
 const entries=[1,2,3,4,5].map(n=>makeEntry('2026-12-0'+n))
 entries.push(makeEntry('2026-11-29',{answer:'Redis expiración de claves'}),makeEntry('2026-11-28',{feedback:'Redis expiración de claves'}))
 assert.deepEqual(retrieveHabitHistory(entries,input).map(r=>r.day),['2026-12-05','2026-12-04','2026-12-03','2026-12-02','2026-11-29'])
})
test('avoidance includes unanswered questions but excludes unrelated, future and same-period entries',()=>{
 const input=parseChallengeRequest(base)
 const pending=makeEntry('2026-12-05',{answer:'',feedback:'',question:'Pregunta pendiente'})
 const done=makeEntry('2026-12-04',{question:'Pregunta anterior',feedback:'Consejo anterior'})
 const rows=[pending,done,makeEntry('2026-12-07'),makeEntry('2026-12-03',{habitId:'other'}),makeEntry('2026-12-02',{frequency:'weekly',period:'2026-11-30'})]
 assert.deepEqual(recentChallengeOutputs(rows,input,'open'),['Pregunta pendiente','Pregunta anterior'])
 assert.deepEqual(recentChallengeOutputs(rows,input,'evaluate'),['Consejo anterior'])
 assert.equal(retrieveHabitHistory(rows,input).length,1)
})
test('output avoidance is bounded and lexical duplicates ignore punctuation, accents and word order',()=>{
 const input=parseChallengeRequest(base)
 const rows=Array.from({length:12},(_,i)=>makeEntry('2026-11-'+String(i+1).padStart(2,'0')))
 assert.equal(recentChallengeOutputs(rows,input,'open').length,8)
 assert.equal(isRepeatedChallengeOutput('¿Qué aprendiste?', ['Que aprendiste!']),true)
 assert.equal(isRepeatedChallengeOutput('Compará las ventajas de Redis con una base relacional usando ejemplos concretos.', ['Usando ejemplos concretos, compará las ventajas de Redis con una base relacional.']),true)
 assert.equal(isRepeatedChallengeOutput('¿Cómo afecta la expiración a la memoria de Redis?', ['¿Qué diferencia hay entre Redis y una base relacional?']),false)
 assert.equal(isRepeatedChallengeOutput('Probá un ejemplo nuevo', []),false)
})
test('daily and weekly angles rotate while preserving mode and stable period',()=>{
 const a=suggestedChallengeAngle('2026-12-06','daily','quiz')
 assert.notEqual(a,suggestedChallengeAngle('2026-12-07','daily','quiz'))
 assert.notEqual(a,suggestedChallengeAngle('2026-12-06','daily','reflection'))
 assert.notEqual(suggestedChallengeAngle('2026-11-30','weekly','auto'),suggestedChallengeAngle('2026-12-07','weekly','auto'))
 assert.equal(a,suggestedChallengeAngle('2026-12-06','daily','quiz'))
})
test('feedback prioritizes the present answer and only mentions relevant history',()=>{
 assert.match(systemPrompt('evaluate'),/pregunta actual y la respuesta actual/)
 assert.match(systemPrompt('evaluate'),/No fuerces una conexión/)
 assert.match(systemPrompt('evaluate'),/Si la respuesta es vaga/)
 assert.match(systemPrompt('open'),/No presupongas lo que hizo hoy/)
 assert.match(systemPrompt('open'),/recentOutputs/)
})

test('learning profile uses only completed same-habit past answers, counts distinct days and ignores AI text',()=>{
 const input=parseChallengeRequest({...base,frequency:'daily',mode:'quiz'})
 const rows=[
  makeEntry('2026-12-05',{answer:'Redis caché expiración',feedback:'Modelo Kubernetes'}),
  makeEntry('2026-12-05',{frequency:'weekly',period:'2026-11-30',answer:'Redis caché'}),
  makeEntry('2026-12-04',{answer:'Redis persistencia'}),
  makeEntry('2026-12-03',{answer:'Kubernetes',feedback:''}),
  makeEntry('2026-12-07',{answer:'Kubernetes'}),
  makeEntry('2026-12-02',{habitId:'other',answer:'Kubernetes'}),
  makeEntry('2026-12-06',{answer:'Kubernetes'})
 ]
 const p=buildHabitLearningProfile(rows,input,'quiz')
 assert.equal(p.observedDays,2)
 assert.equal(p.recurring.find(t=>t.term==='redis').days,2)
 assert.equal(p.emerging.some(t=>t.term==='expiracion'),true)
 assert.equal(JSON.stringify(p).includes('Kubernetes'),false)
 assert.equal(p.suggestedDepth,'apply')
 assert.equal(buildHabitLearningProfile(rows,input,'reflection').suggestedDepth,'reflect')
})
test('learning profile depth is a suggestion, bounded and safe with no history',()=>{
 const input=parseChallengeRequest({...base,frequency:'daily',mode:'quiz'})
 assert.deepEqual(buildHabitLearningProfile([],input,'quiz'),{observedDays:0,recurring:[],emerging:[],recentEvidence:[],suggestedDepth:'explore'})
 const rows=Array.from({length:12},(_,i)=>makeEntry('2026-11-'+String(i+1).padStart(2,'0'),{answer:'Redis memoria persistencia '+('palabra '.repeat(100))}))
 const p=buildHabitLearningProfile(rows,input,'quiz')
 assert.equal(p.suggestedDepth,'transfer')
 assert.ok(p.recurring.length<=8&&p.emerging.length<=6&&p.recentEvidence.length<=3)
 assert.ok(p.recentEvidence.every(x=>x.answerExcerpt.length<=240))
 assert.match(learningProfileInstruction,/no conceptos dominados/)
 assert.match(learningProfileInstruction,/no asignes nivel/)
})

test('semantic review accepts only boolean decisions, and unavailable reviews are unknown',()=>{
 assert.equal(parseNoveltyReview('{"duplicate":true}'),true)
 assert.equal(parseNoveltyReview('{"duplicate":false}'),false)
 for(const raw of [null,{},'{"duplicate":"true"}','invalid','{}','x'.repeat(1001)])assert.equal(parseNoveltyReview(raw),null)
 assert.match(noveltyReviewPrompt('open'),/aunque use otras palabras/)
 assert.match(noveltyReviewPrompt('open'),/perspectiva realmente distinta NO es duplicado/)
 assert.match(noveltyReviewPrompt('evaluate'),/Corregir un error que persiste/)
 assert.match(noveltyReviewPrompt('evaluate'),/respuesta actual/)
})

test('knowledge evidence excludes non-quizzes, sensitive topics, current and unrelated entries',()=>{
 const input=parseChallengeRequest({...base,frequency:'daily',mode:'quiz'})
 const quiz=(day,patch={})=>makeEntry(day,{mode:'quiz',answer:'Redis guarda claves en memoria',...patch})
 const rows=[quiz('2026-12-05'),quiz('2026-12-04',{answer:'Medicacion diaria'}),quiz('2026-12-03',{mode:'reflection'}),quiz('2026-12-02',{feedback:''}),quiz('2026-12-06'),quiz('2026-12-07'),quiz('2026-12-01',{habitId:'other'})]
 assert.deepEqual(knowledgeEvidence(rows,input,s=>/medicacion/i.test(s)),[{id:0,day:'2026-12-05',question:'Pregunta 2026-12-05',answer:'Redis guarda claves en memoria'}])
 assert.equal(knowledgeEvidence(Array.from({length:12},(_,i)=>quiz('2026-11-'+String(i+1).padStart(2,'0'))),input,()=>false).length,8)
})
test('knowledge observations require literal evidence and distinct days; recent mistakes override prior success',()=>{
 const evidence=[{id:0,day:'2026-12-05',answer:'Redis guarda claves en memoria',question:'Redis?'},{id:1,day:'2026-12-04',answer:'Redis permite expiracion de claves',question:'TTL?'},{id:2,day:'2026-12-04',answer:'Redis soporta expiracion de claves',question:'TTL?'},{id:3,day:'2026-12-03',answer:'Redis utiliza memoria',question:'Redis?'}]
 const observation=(id,status,patch={})=>({id,concept:'Redis',quote:evidence[id]?.answer||'inexistente',status,...patch})
 const assess=observations=>buildKnowledgeReview(JSON.stringify({observations}),evidence)
 assert.deepEqual(assess([observation(1,'demonstrated'),observation(2,'demonstrated')]),[{concept:'Redis',status:'demonstrated_once',lastDay:'2026-12-04',confirmedDays:1}])
 assert.equal(assess([observation(0,'demonstrated'),observation(1,'demonstrated')])[0].status,'demonstrated_multiple_days')
 assert.equal(assess([observation(0,'misconception'),observation(1,'demonstrated'),observation(3,'demonstrated')])[0].status,'reinforce')
 assert.equal(assess([observation(1,'demonstrated'),observation(2,'partial')])[0].status,'reinforce')
 assert.deepEqual(assess([observation(0,'demonstrated',{quote:'Redis inventado por el modelo'}),observation(1,'demonstrated',{concept:'Kubernetes'}),observation(99,'demonstrated')]),[])
 assert.deepEqual(buildKnowledgeReview('invalid',evidence),[])
 assert.match(knowledgeReviewPrompt,/Omití respuestas vagas/)
 assert.match(knowledgeReviewInstruction,/no un certificado de dominio/)
})

test('spaced review is due on 1/3/7/15/30 calendar days and never before',()=>{
 const cases=[['reinforce',0,1],['demonstrated_once',1,3],['demonstrated_multiple_days',2,7],['demonstrated_multiple_days',3,15],['demonstrated_multiple_days',4,30],['demonstrated_multiple_days',8,30]]
 const day=n=>new Date(Date.UTC(2026,10,30+n)).toISOString().slice(0,10)
 for(const [status,confirmedDays,intervalDays] of cases){
  const items=[{concept:'Redis',status,confirmedDays,lastDay:day(0)}]
  assert.equal(selectSpacedReview(items,day(intervalDays-1)),null)
  assert.deepEqual(selectSpacedReview(items,day(intervalDays)),{concept:'Redis',reason:status==='reinforce'?'reinforce':'retrieval_practice',dueDay:day(intervalDays),intervalDays,overdueDays:0})
 }
})
test('spaced review selects one overdue concept, breaks ties by reinforcement and rejects inconsistent data',()=>{
 const older={concept:'TTL',status:'demonstrated_once',confirmedDays:1,lastDay:'2026-12-01'}
 const error={concept:'Cache',status:'reinforce',confirmedDays:0,lastDay:'2026-12-03'}
 const invalid=[{...older,lastDay:'2026-12-08'},{...older,lastDay:'2026-02-30'},{...older,confirmedDays:0},{...error,confirmedDays:3},{...older,status:'unknown'}]
 assert.equal(selectSpacedReview([older,error,...invalid],'2026-12-06').concept,'Cache')
 assert.equal(selectSpacedReview([older,{...error,lastDay:'2026-12-04'}],'2026-12-06').concept,'TTL')
 assert.equal(selectSpacedReview(invalid,'2026-12-06'),null)
 assert.equal(selectSpacedReview([older],'invalid'),null)
 assert.match(spacedReviewInstruction,/no revele la respuesta/)
 assert.match(spacedReviewInstruction,/No repitas el ejercicio/)
})
test('quiz evidence sampling includes recent answers and older review horizons within eight entries',()=>{
 const input=parseChallengeRequest({...base,day:'2026-12-06',frequency:'daily',mode:'quiz'})
 const day=age=>new Date(Date.UTC(2026,11,6-age)).toISOString().slice(0,10)
 const rows=Array.from({length:40},(_,i)=>makeEntry(day(i+1),{mode:'quiz',answer:'Redis guarda claves en memoria'}))
 const selected=knowledgeEvidence(rows,input,()=>false)
 assert.deepEqual(selected.map(x=>x.day),[1,2,3,4,5,7,15,30].map(day))
 assert.deepEqual(selected.map(x=>x.id),[0,1,2,3,4,5,6,7])
})

test('durable observation requires a literal concept and quote, an eligible quiz, and a non-sensitive subject',()=>{
 const quiz=makeEntry('2026-12-05',{mode:'quiz',answer:'Redis guarda claves en memoria',feedback:'Devolución válida'})
 const raw=(patch={})=>JSON.stringify({eligible:true,knowledgeObservation:{concept:'Redis',quote:quiz.answer,status:'demonstrated',...patch}})
 const memory=extractPersistentKnowledge(raw(),quiz,()=>false)
 assert.equal(memory.knowledgeDay,quiz.day)
 assert.deepEqual(JSON.parse(memory.knowledgeObservation),{concept:'Redis',quote:quiz.answer,status:'demonstrated'})
 assert.equal(extractPersistentKnowledge(raw({quote:'Redis inventado por el modelo'}),quiz,()=>false),null)
 assert.equal(extractPersistentKnowledge(raw({concept:'Red'}),quiz,()=>false),null)
 assert.equal(extractPersistentKnowledge(raw({status:'mastered'}),quiz,()=>false),null)
 assert.equal(extractPersistentKnowledge(raw(),{...quiz,mode:'reflection'},()=>false),null)
 assert.equal(extractPersistentKnowledge(raw(),quiz,()=>true),null)
 assert.equal(extractPersistentKnowledge(JSON.stringify({eligible:false,knowledgeObservation:JSON.parse(memory.knowledgeObservation)}),quiz,()=>false),null)
 assert.match(persistentKnowledgeInstruction,/No inventes citas/)
})
test('durable memory survives the short history window, respects scope and counts distinct days',()=>{
 const input=parseChallengeRequest({...base,day:'2026-12-06',frequency:'daily',mode:'quiz'})
 const quiz=(day,status='demonstrated',patch={})=>{
  const c=makeEntry(day,{mode:'quiz',answer:'Redis guarda claves en memoria',...patch})
  return {...c,knowledgeDay:day,knowledgeObservation:JSON.stringify({concept:'Redis',quote:'Redis guarda claves en memoria',status})}
 }
 const rows=[quiz('2026-09-02'),quiz('2026-09-03'),quiz('2026-09-03','demonstrated',{frequency:'weekly',period:'2026-08-31'}),quiz('2026-12-07'),quiz('2026-12-06'),quiz('2026-12-05','misconception',{habitId:'other'}),quiz('2026-12-04','misconception',{answer:'Otra respuesta'})]
 const memory=persistentKnowledgeReview(rows,input,()=>false)
 assert.deepEqual(memory,[{concept:'Redis',status:'demonstrated_multiple_days',lastDay:'2026-09-03',confirmedDays:2}])
 assert.equal(selectSpacedReview(memory,input.day).concept,'Redis')
 const corrected=persistentKnowledgeReview([...rows,quiz('2026-12-05','misconception')],input,()=>false)
 assert.equal(corrected[0].status,'reinforce')
 assert.equal(persistentKnowledgeReview(rows,input,()=>true).length,0)
 assert.equal(persistentKnowledgeReview([],input,()=>false).length,0)
})
test('merge retains durable evidence without double counting and honors newer correction',()=>{
 const durable=[{concept:'Redis',status:'demonstrated_multiple_days',lastDay:'2026-12-04',confirmedDays:4}]
 const sampled=[{concept:'redis',status:'demonstrated_once',lastDay:'2026-12-04',confirmedDays:1}]
 assert.deepEqual(mergeKnowledgeReviews(durable,sampled),durable)
 const correction={concept:'Redis',status:'reinforce',lastDay:'2026-12-05',confirmedDays:0}
 assert.deepEqual(mergeKnowledgeReviews(durable,[correction]),[correction])
 assert.equal(mergeKnowledgeReviews(durable,[{...correction,lastDay:'2026-12-04'}])[0].status,'reinforce')
})

const recommendationInput={day:'2026-12-06',period:'2026-12-06',frequency:'daily',mode:'quiz',useHistory:true}
const recommendationItem=(concept,lastDay,status='demonstrated_once',confirmedDays=1)=>({concept,lastDay,status,confirmedDays})
const recommend=(items,questions=[],patch={},sensitive=()=>false)=>selectLearningRecommendation(items,{...recommendationInput,...patch},questions,sensitive)
test('recommendations prioritize overdue evidence but skip concepts recently asked',()=>{
 const error=recommendationItem('Redis','2026-12-01','reinforce',0)
 const recall=recommendationItem('TTL','2026-12-02')
 assert.equal(recommend([error,recall]).strategy,'reinforce')
 assert.equal(recommend([error,recall],['¿Cómo funciona Redis?']).strategy,'retrieval')
 assert.equal(recommend([error,recall],['¿Cómo funciona Redis?','¿Para qué sirve TTL?']).strategy,'explore')
 assert.deepEqual(recommend([error,recall],['¿Cómo funciona Redis?','¿Para qué sirve TTL?']).avoidConcepts,['Redis','TTL'])
 assert.equal(recommend([error],['¿Qué es Redistribución?']).strategy,'reinforce')
})
test('recommendations promote transfer or adjacent exploration only from positive evidence',()=>{
 const anchor=recommendationItem('Redis','2026-12-05','demonstrated_multiple_days',2)
 const neighbor=recommendationItem('TTL','2026-12-04')
 const result=recommend([anchor,neighbor])
 assert.equal(result.strategy,'transfer')
 assert.equal(result.focus,'Redis')
 assert.equal(result.relatedConcept,'TTL')
 assert.equal(recommend([neighbor]).strategy,'explore')
 assert.equal(recommend([neighbor]).focus,'TTL')
 assert.equal(recommend([]).focus,undefined)
 assert.equal(recommend([recommendationItem('Redis','2026-12-06','reinforce',0)]).focus,undefined)
})
test('recommendation guardrails exclude sensitive, invalid and future evidence and honor opt-out',()=>{
 const good=recommendationItem('Redis','2026-12-04')
 assert.equal(recommend([good],[],{mode:'reflection'}),null)
 assert.equal(recommend([good],[],{useHistory:false}),null)
 assert.equal(recommend([good],[],{period:'invalid'}),null)
 const rows=[recommendationItem('Salud','2026-12-01','reinforce',0),recommendationItem('Redis','2026-12-08'),recommendationItem('TTL','2026-02-30'),recommendationItem('Cache','2026-12-04','demonstrated_multiple_days',1)]
 assert.equal(recommend(rows,[],{},s=>s==='Salud').focus,undefined)
 assert.notEqual(recommend([],[],{period:'2026-12-06'}).angle,recommend([],[],{period:'2026-12-07'}).angle)
 assert.match(learningRecommendationInstruction,/no presupongas/)
 assert.match(nextLearningStepInstruction,/Si no aporta valor, omití/)
})

test('cross-habit source is explicit, scoped to open quiz with history consent',()=>{
 const input={...base,mode:'quiz',frequency:'daily',useHistory:true,connectionHabitId:'source'}
 assert.equal(parseChallengeRequest(input).connectionHabitId,'source')
 for(const patch of [{useHistory:false},{mode:'auto'},{action:'evaluate',answer:'respuesta'}])assert.equal(parseChallengeRequest({...input,...patch}).connectionHabitId,undefined)
 assert.equal(parseChallengeRequest({...input,connectionHabitId:undefined}).connectionHabitId,undefined)
 for(const id of ['habit1','../source','','x'.repeat(129)])assert.throws(()=>parseChallengeRequest({...input,connectionHabitId:id}))
})
test('cross-habit bridge only exposes up to two verified positive concept labels, not source answers',()=>{
 const input=parseChallengeRequest({...base,mode:'quiz',frequency:'daily',useHistory:true,connectionHabitId:'source'})
 const rec={strategy:'explore',angle:'caso nuevo',focus:'Redis',avoidConcepts:['SQL']}
 const row=(concept,day='2026-12-05',status='demonstrated',patch={})=>{
  const answer=concept+' tiene un ejemplo de aplicación'
  return makeEntry(day,{habitId:'source',title:'Matemática',mode:'quiz',answer,knowledgeDay:day,knowledgeObservation:JSON.stringify({concept,quote:answer,status}),...patch})
 }
 const rows=[row('Probabilidad'),row('Estadística','2026-12-04'),row('Álgebra','2026-12-03'),row('Redis'),row('SQL'),row('TTL'),row('Medicación'),row('Física','2026-12-02','partial'),row('Cálculo','2026-12-06'),row('Futuro','2026-12-07'),row('Otro','2026-12-01','demonstrated',{habitId:'unselected'}),row('Renombrado','2026-11-30','demonstrated',{title:'Anterior'}),row('Invención','2026-11-29','demonstrated',{answer:'No coincide'}),row('Fracción','2026-11-28','demonstrated',{mode:'reflection'})]
 const project=(r=rows,sourceMode='quiz',recommendation=rec,request=input,title='Matemática')=>crossHabitConcepts(r,request,title,sourceMode,recommendation,['¿Cómo funciona TTL?'],s=>/medicaci[oó]n/i.test(s))
 assert.deepEqual(project(),['Probabilidad','Estadística'])
 assert.deepEqual(project(rows,'off'),[])
 assert.deepEqual(project(rows,'quiz',{...rec,strategy:'reinforce'}),[])
 assert.deepEqual(project(rows,'quiz',{...rec,strategy:'retrieval'}),[])
 assert.deepEqual(project(rows,'quiz',rec,{...input,useHistory:false}),[])
 assert.deepEqual(project(rows,'quiz',rec,input,'Medicación'),[])
 assert.deepEqual(project([row('Probabilidad'),row('Probabilidad','2026-12-05','misconception',{frequency:'weekly',period:'2026-11-30'})]),[])
 assert.match(crossHabitInstruction,/Si no hay conexión clara/)
})

test('habit feedback tries the next configured provider and stops after success',async()=>{
 const visited=[]
 const result=await runHabitProviderRecovery(['gateway','groq','openrouter'],40000,async(provider,budget)=>{
  visited.push(provider);assert.equal(budget.draft(),12000)
  return provider==='groq'
 },()=>1000)
 assert.equal(result,true)
 assert.deepEqual(visited,['gateway','groq'])
})
test('habit recovery respects global deadline, provider count and draft cap',async()=>{
 let now=1000;const visited=[]
 assert.equal(await runHabitProviderRecovery(['first','second'],10000,async(provider,budget)=>{
  visited.push(provider);assert.equal(budget.draft(),9000);now=9500
  assert.equal(budget.draft(),0);return false
 },()=>now),false)
 assert.deepEqual(visited,['first'])
 let drafts=0
 await runHabitProviderRecovery(['a','b','c','d'],50000,async(_,budget)=>{
  for(let i=0;i<3;i++)if(budget.draft())drafts++
  return false
 },()=>1000)
 assert.equal(drafts,4)
 const missing=[]
 await runHabitProviderRecovery(['a','b','c','d'],50000,async(provider)=>{missing.push(provider);return false},()=>1000)
 assert.deepEqual(missing,['a','b','c'])
})
test('habit completions use compatible Groq reasoning and gateway fallback settings',()=>{
 assert.deepEqual(habitProviderOptions({id:'groq',model:'openai/gpt-oss-120b'}),{reasoning_effort:'low',reasoning_format:'hidden'})
 assert.deepEqual(habitProviderOptions({id:'gateway',model:'x',fallbackModels:['y','z']}),{models:['y','z']})
 assert.deepEqual(habitProviderOptions({id:'openrouter',model:'x',fallbackModels:['y']}),{})
})

test('adaptive recommendation prioritizes due reinforcement but respects recent question cooldown and consent',()=>{
 const input={day:'2026-12-25',period:'2026-12-25',frequency:'daily',mode:'quiz',useHistory:true};
 const review=[{concept:'Redis',lastDay:'2026-12-01',status:'demonstrated_once',confirmedDays:1},{concept:'invalidación',lastDay:'2026-12-24',status:'reinforce',confirmedDays:0}];
 const safe=()=>false;
 assert.equal(selectLearningRecommendation(review,input,[],safe).focus,'invalidación');
 assert.equal(selectLearningRecommendation(review,input,['¿Cómo funciona la invalidación?'],safe).focus,'Redis');
 assert.equal(selectLearningRecommendation(review,{...input,useHistory:false},[],safe),null);
 assert.equal(selectLearningRecommendation(review,input,[],s=>s==='invalidación').focus,'Redis');
});

test('objective persistence is opt-in and excludes fallback, non-quiz and invalid values',()=>{
 assert.equal(persistedLearningObjective(true,'quiz',true,false,'reinforce'),'reinforce');
 for(const args of [[false,'quiz',true,false,'reinforce'],[true,'reflection',true,false,'reinforce'],[true,'quiz',false,false,'reinforce'],[true,'quiz',true,true,'reinforce'],[true,'quiz',true,false,'unknown']])assert.equal(persistedLearningObjective(...args),undefined);
});

const parityCases=JSON.parse(readFileSync(new URL('./fixtures/habitReviewParity.json',import.meta.url),'utf8'))
for(const scenario of parityCases)test('shared scheduling policy: '+scenario.name,()=>{
 const input=parseChallengeRequest({...base,day:scenario.today,frequency:'daily',mode:'quiz',useHistory:true})
 const rows=scenario.observations.map(([concept,day,status])=>{
  const answer=concept+' permite guardar claves en memoria'
  return makeEntry(day,{mode:'quiz',frequency:'daily',period:day,answer,feedback:'Devolución válida',knowledgeDay:day,knowledgeObservation:JSON.stringify({concept,quote:answer,status})})
 })
 const review=persistentKnowledgeReview(rows,input,()=>false)
 const rec=selectLearningRecommendation(review,input,[],()=>false)
 assert.equal(rec&&['reinforce','retrieval'].includes(rec.strategy)?rec.focus:null,scenario.expected)
})
