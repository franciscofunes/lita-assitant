import test from 'node:test'
import assert from 'node:assert/strict'
import {getPushDailyQuote,safePushQuote} from '../src/lib/pushDailyQuote.ts'
const day='2026-12-05',phrase='Cada pequeño paso también construye tu camino.'
function fixture(){
 const docs=new Map();let generated=0,reads=0
 const store={get:async path=>docs.get(path)||null,put:async(path,fields,previous)=>{if((docs.get(path)||null)!==previous)return false;docs.set(path,{fields});return true}}
 const opts={store,uid:'a',day,personalize:true,context:async()=>{reads++;return {}},generate:async()=>{generated++;return phrase},stillAllowed:async()=>true}
 return {opts,docs,counts:()=>[reads,generated]}
}
test('nonpersonalized delivery never reads activity or generates a quote',async()=>{
 const {opts,docs,counts}=fixture();const result=await getPushDailyQuote({...opts,personalize:false})
 assert.ok(safePushQuote(result));assert.deepEqual(counts(),[0,0]);assert.equal(docs.size,0)
})
test('reservation reuses existing daily quote and bounds concurrent model calls',async()=>{
 const {opts,counts,docs}=fixture()
 await Promise.all([getPushDailyQuote(opts),getPushDailyQuote(opts)])
 assert.deepEqual(counts(),[1,1]);assert.equal(await getPushDailyQuote(opts),phrase)
 assert.equal(docs.get('users/a/plannerQuotes/'+day).fields.state.stringValue,'ready')
})
test('invalid output and revoked consent avoid model output',async()=>{
 const {opts}=fixture()
 assert.equal(safePushQuote('Visita https://example.com'),null)
 assert.ok(safePushQuote(await getPushDailyQuote({...opts,generate:async()=> '123456789012345678901234'})))
 const a=fixture();await getPushDailyQuote({...a.opts,stillAllowed:async()=>false});assert.deepEqual(a.counts(),[0,0])
})
