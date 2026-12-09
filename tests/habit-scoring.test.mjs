import test from 'node:test'
import assert from 'node:assert/strict'
import {scoreChallenge,awardId,progressAfter} from '../src/lib/habitScoring.ts'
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
