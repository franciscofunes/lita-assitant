import test from 'node:test'
import assert from 'node:assert/strict'
import {parseChallengeRequest,challengePeriod,modelText,systemPrompt,retrieveHabitHistory} from '../src/lib/habitChallenges.ts'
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

