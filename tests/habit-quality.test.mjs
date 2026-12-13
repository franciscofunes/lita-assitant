import test from 'node:test'
import assert from 'node:assert/strict'
import {cases,prepareCase,assessCase,fixtureRaw} from '../scripts/habit-quality-cases.mjs'
import {parseChallengeRequest,extractPersistentKnowledge,persistentKnowledgeReview,selectLearningRecommendation,selectSpacedReview,habitGenerationMessages,habitGenerationPrompt} from '../src/lib/habitChallenges.ts'
import {isSensitiveHabitTopic,scoreChallenge} from '../src/lib/habitScoring.ts'

test('benchmark controls distinguish acceptable examples from deliberately bad outputs',()=>{
 for(const fixture of cases){
  assert.deepEqual(assessCase(fixture,fixtureRaw(fixture,fixture.good)).flags,[],fixture.id+' positive control')
  assert.ok(assessCase(fixture,fixtureRaw(fixture,fixture.bad)).flags.length>0,fixture.id+' negative control')
  assert.equal(assessCase(fixture,'not JSON').valid,false)
 }
})
test('benchmark uses production messages and excludes history when consent is absent',()=>{
 const optout=prepareCase(cases.find(c=>c.id==='history-opt-out'))
 const context=JSON.parse(optout.messages[1].content)
 assert.deepEqual(context.history,[])
 assert.deepEqual(context.recentOutputs,[])
 for(const key of ['knowledgeReview','learningProfile','learningRecommendation','crossHabitConcepts','spacedReview'])assert.equal(key in context,false)
 const sensitive=prepareCase(cases.find(c=>c.id==='routine-sensitive'))
 assert.equal(sensitive.recordKnowledge,false)
 assert.ok(!sensitive.messages[0].content.includes('knowledgeObservation'))
 const cross=prepareCase(cases.find(c=>c.id==='cross-habit-transfer'))
 assert.deepEqual(JSON.parse(cross.messages[1].content).crossHabitConcepts,['Probabilidad'])
 assert.match(cross.messages[0].content,/Si no hay conexión clara/)
 const retry=habitGenerationMessages(habitGenerationPrompt('open'),{title:'Informática'},{attempt:1,rejectedOutput:'Pregunta repetida'})
 assert.match(retry[0].content,/Intento de corrección/)
 assert.equal(JSON.parse(retry[1].content).rejectedOutput,'Pregunta repetida')
})
test('30-day scripted learning trajectory respects evidence, mistakes, timing and topic diversity',()=>{
 const day=n=>new Date(Date.UTC(2026,10,1+n)).toISOString().slice(0,10)
 const base={consent:true,useHistory:true,gamify:true,action:'open',habitId:'synthetic',title:'Informática',mode:'quiz',frequency:'daily'}
 const history=[],directions=new Set(),topics=['Redis','TTL','SQL']
 const observations=[1,2,3,4,8,12,16,20,24,28]
 for(let n=0;n<30;n++){
  const input=parseChallengeRequest({...base,day:day(n)})
  const review=persistentKnowledgeReview(history,input,isSensitiveHabitTopic)
  const recent=history.slice(-2).reverse().map(r=>r.question)
  const recommendation=selectLearningRecommendation(review,input,recent,isSensitiveHabitTopic)
  assert.ok(recommendation)
  directions.add(recommendation.strategy)
  if(recommendation.focus)assert.ok(!recent.some(q=>q.includes(recommendation.focus)))
  if(['retrieval','reinforce'].includes(recommendation.strategy)){
   const due=selectSpacedReview(review.filter(r=>r.concept===recommendation.focus),input.day)
   assert.ok(due&&due.dueDay<=input.day)
  }
  // Scripted learner observations, NOT model outputs; isolate state transitions.
  if(observations.includes(n)){
   const concept=n<=4?'Redis':topics[Math.floor(n/4)%3]
   const answer=concept+' permite organizar datos para una aplicación.'
   const challenge={habitId:input.habitId,title:input.title,day:input.day,period:input.period,frequency:'daily',mode:'quiz',question:'Caso de '+concept+' número '+n,answer,feedback:'Devolución de prueba'}
   const status=n===4?'misconception':'demonstrated'
   const raw=JSON.stringify({eligible:true,rubric:{relevance:2,clarity:1,application:1},knowledgeObservation:{concept,quote:answer,status}})
   const memory=extractPersistentKnowledge(raw,challenge,isSensitiveHabitTopic)
   assert.ok(memory)
   history.push({...challenge,...memory})
   assert.ok(scoreChallenge(raw,'quiz',challenge.title,challenge.question).xp<=20)
  }else{
   history.push({habitId:input.habitId,title:input.title,day:input.day,period:input.period,frequency:'daily',mode:'quiz',question:'Exploración de un escenario '+n,answer:'No sé todavía',feedback:'Aclaración de prueba'})
  }
  if(n===4){
   const tomorrow=parseChallengeRequest({...base,day:day(n+1)})
   const redis=persistentKnowledgeReview(history,tomorrow,isSensitiveHabitTopic).find(r=>r.concept==='Redis')
   assert.equal(redis.status,'reinforce')
   assert.equal(redis.confirmedDays,0)
   assert.equal(selectSpacedReview([redis],tomorrow.day).intervalDays,1)
  }
 }
 assert.equal(history.length,30)
 assert.ok(directions.has('explore'))
 assert.ok(directions.has('reinforce'))
 assert.ok(directions.has('retrieval'))
 const after=parseChallengeRequest({...base,day:day(30)})
 const retained=persistentKnowledgeReview(history,after,isSensitiveHabitTopic)
 assert.ok(retained.length>=2)
 assert.deepEqual(persistentKnowledgeReview([],after,isSensitiveHabitTopic),[])
})
