import test from 'node:test'
import assert from 'node:assert/strict'
import {publicHabitAssessment,validatedHabitEvidence,scoreChallenge,awardId,progressAfter,needsHabitAwardWriter,readHabitAwardFields,readHabitEvaluation,publicHabitReceipt} from '../src/lib/habitScoring.ts'
const raw=(rubric,eligible=true)=>JSON.stringify({feedback:'Bien',eligible,rubric})
test('base award for participation, bounded quiz bonus',()=>{
 assert.deepEqual(scoreChallenge(raw({relevance:2,clarity:2,application:2}),'quiz','Redis','Explicá una clave'),{xp:20,base:10,bonus:10,rubric:{relevance:2,clarity:2,application:2},version:1})
 assert.equal(scoreChallenge(raw({relevance:1,clarity:1,application:0}),'quiz','Redis','Pregunta').xp,13)
 for(const mode of ['auto','reflection','action'])assert.equal(scoreChallenge(raw({relevance:2,clarity:2,application:2}),mode,'Redis','Pregunta').xp,10)
})
test('invalid, sensitive or ineligible scores get base, not invented bonus',()=>{
 for(const output of [null,'bad',raw({relevance:99,clarity:2,application:2}),raw({relevance:2,clarity:2,application:2},false)])assert.equal(scoreChallenge(output,'quiz','Redis','Pregunta').xp,10)
 assert.equal(scoreChallenge(raw({relevance:2,clarity:2,application:2}),'quiz','Medicación','Pregunta').xp,10)
})
test('same habit/day award identity ignores frequency; progression counts completed periods',()=>{
 assert.equal(awardId('habit','2026-12-08'),'habit_2026-12-08')
 assert.deepEqual(progressAfter({xp:20,completed:2,weekly:0},scoreChallenge(null,'reflection','Leer','Pregunta'),'weekly'),{xp:30,completed:3,weekly:1})
})

test('opening new or existing questions and reading feedback never requires the XP writer',()=>{
 for(const existing of [null,{feedback:''},{feedback:'Guardado'}])assert.equal(needsHabitAwardWriter({gamify:true,action:'open'},existing),false)
 assert.equal(needsHabitAwardWriter({gamify:true,action:'evaluate'},{feedback:'Guardado'}),false)
 assert.equal(needsHabitAwardWriter({gamify:true,action:'evaluate'},null),false)
 assert.equal(needsHabitAwardWriter({gamify:false,action:'evaluate'},{feedback:''}),false)
 assert.equal(needsHabitAwardWriter({gamify:true,action:'evaluate'},{feedback:''}),true)
})
test('owner-readable receipts only expose valid rewards for the matching challenge',()=>{
 const fields={challengeKey:{stringValue:'daily-2026-12-09'},xp:{integerValue:'15'},base:{integerValue:'10'},bonus:{integerValue:'5'}}
 assert.deepEqual(readHabitAwardFields(fields,'daily-2026-12-09'),{xp:15,base:10,bonus:5})
 assert.equal(readHabitAwardFields(fields,'weekly-2026-12-07'),null)
 assert.equal(readHabitAwardFields({...fields,bonus:{integerValue:'100'}},'daily-2026-12-09'),null)
})

test('public award history contains only validated receipt metadata',()=>{
 const fields={habitId:{stringValue:'learn'},day:{stringValue:'2026-12-09'},challengeKey:{stringValue:'daily-2026-12-09'},xp:{integerValue:'15'},base:{integerValue:'10'},bonus:{integerValue:'5'},rubric:{stringValue:'private'}}
 assert.deepEqual(publicHabitReceipt(fields),{habitId:'learn',day:'2026-12-09',frequency:'daily',xp:15,base:10,bonus:5})
 assert.equal(publicHabitReceipt({...fields,habitId:{stringValue:'../other'} }),null)
 assert.equal(publicHabitReceipt({...fields,xp:{integerValue:'999'} }),null)
})

test('evaluation distinguishes zero scores from ungraded and legacy receipts',()=>{
 const key='daily-2026-12-09',fields={challengeKey:{stringValue:key},xp:{integerValue:'10'},base:{integerValue:'10'},bonus:{integerValue:'0'},version:{integerValue:'1'}}
 const zero={relevance:0,clarity:0,application:0}
 assert.deepEqual(readHabitEvaluation({...fields,rubric:{stringValue:JSON.stringify(zero)}},key),{status:'graded',version:1,rubric:zero})
 assert.deepEqual(readHabitEvaluation({...fields,rubric:{stringValue:'null'}},key),{status:'ungraded',version:1})
 assert.deepEqual(readHabitEvaluation(fields,key),{status:'unknown'})
 assert.deepEqual(readHabitEvaluation({...fields,rubric:{stringValue:'{"relevance":2,"clarity":2,"application":2}'}},key),{status:'unknown'})
 assert.deepEqual(readHabitEvaluation({...fields,rubric:{stringValue:'null'}},'weekly-2026-12-07'),{status:'unknown'})
})

test('evidence only contains bounded literal answer excerpts for demonstrated criteria',()=>{
 const rubric={relevance:2,clarity:1,application:0}
 assert.deepEqual(validatedHabitEvidence({relevance:'Redis almacena claves',clarity:'inventado',application:'Redis'},'Redis almacena claves',rubric),{relevance:'Redis almacena claves'})
 assert.deepEqual(validatedHabitEvidence({relevance:'x'.repeat(161)},'x'.repeat(161),rubric),{})
 assert.deepEqual(validatedHabitEvidence({relevance:'Redis'},'Redis',null),{})
})

test('historical assessment exposes scores but never answer evidence',()=>{
 const fields={habitId:{stringValue:'learn'},day:{stringValue:'2026-12-09'},challengeKey:{stringValue:'daily-2026-12-09'},xp:{integerValue:'18'},base:{integerValue:'10'},bonus:{integerValue:'8'},version:{integerValue:'1'},rubric:{stringValue:'{"relevance":2,"clarity":2,"application":1}'},evidence:{stringValue:'private answer'}}
 const result=publicHabitAssessment(fields)
 assert.deepEqual(result.evaluation,{status:'graded',version:1,rubric:{relevance:2,clarity:2,application:1}})
 assert.equal(JSON.stringify(result).includes('private answer'),false)
 assert.deepEqual(publicHabitAssessment({...fields,rubric:undefined}).evaluation,{status:'unknown'})
 assert.equal(publicHabitAssessment({...fields,xp:{integerValue:'999'}}),null)
})

test('opt-in universal scoring preserves legacy behavior and safety gates',()=>{
 const output=raw({relevance:2,clarity:2,application:1})
 for(const mode of ['auto','reflection','action','quiz']){
  assert.equal(scoreChallenge(output,mode,'Leer','Describí un ejemplo',true).xp,18)
  assert.equal(scoreChallenge(null,mode,'Leer','Pregunta',true).xp,10)
  assert.equal(scoreChallenge(output,mode,'Medicación','Pregunta',true).xp,10)
 }
 assert.equal(scoreChallenge(output,'unknown','Leer','Pregunta',true).xp,10)
 assert.equal(scoreChallenge(output,'reflection','Leer','Pregunta').xp,10)
})

test('history exposes only validated explicit assessment kinds',()=>{
 const fields={habitId:{stringValue:'learn'},day:{stringValue:'2026-12-09'},challengeKey:{stringValue:'daily-2026-12-09'},xp:{integerValue:'20'},base:{integerValue:'10'},bonus:{integerValue:'10'},version:{integerValue:'1'},rubric:{stringValue:JSON.stringify({relevance:2,clarity:2,application:2})}}
 for(const kind of ['knowledge','response_quality'])assert.equal(publicHabitAssessment({...fields,assessmentKind:{stringValue:kind}}).assessmentKind,kind)
 assert.equal(publicHabitAssessment(fields).assessmentKind,undefined)
 assert.equal(publicHabitAssessment({...fields,assessmentKind:{stringValue:'invalid'}}).assessmentKind,undefined)
})

test('personal financial disclosures are participation only while neutral educational finance remains eligible',()=>{
 const output=raw({relevance:2,clarity:2,application:2})
 for(const mode of ['auto','reflection','action','quiz']){
  for(const answer of ['Mi sueldo es privado','Mis ahorros','Gano USD 5000','My debt is high','Finanzas personales']){
   assert.equal(scoreChallenge(output,mode,'Aprender','Pregunta '+answer,true).xp,10)
  }
  assert.equal(scoreChallenge(output,mode,'Educación financiera','Explicá el interés compuesto',true).xp,20)
 }
})
