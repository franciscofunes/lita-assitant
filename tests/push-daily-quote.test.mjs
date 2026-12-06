import test from 'node:test'
import assert from 'node:assert/strict'
import {getPushDailyQuote,safePushQuote} from '../src/lib/pushDailyQuote.ts'
import {recommendedQuote} from '../src/lib/quoteCatalog.ts'
const day='2026-12-05',pref='users/a/plannerQuotePreferences/favorites',path='users/a/plannerQuotes/'+day
function fixture(){
 const docs=new Map();let reads=0
 docs.set(pref,{fields:{ids:{arrayValue:{values:[{stringValue:'robinson-economics'}]}}}})
 const store={get:async path=>{reads++;return docs.get(path)||null},put:async(path,fields,previous)=>{if((docs.get(path)||null)!==previous)return false;docs.set(path,{fields});return true}}
 const opts={store,uid:'a',day,personalize:true,stillAllowed:async()=>true}
 return {opts,docs,reads:()=>reads}
}
test('nonpersonalized delivery never reads favorites',async()=>{
 const {opts,docs,reads}=fixture()
 assert.equal(await getPushDailyQuote({...opts,personalize:false}),recommendedQuote(day,'a').text)
 assert.equal(reads(),0);assert.equal(docs.has(path),false)
})
test('reservation shares a favorite-ranked daily quote and never overwrites it',async()=>{
 const {opts,docs}=fixture()
 const expected=recommendedQuote(day,'a',['robinson-economics']).text
 const results=await Promise.all([getPushDailyQuote(opts),getPushDailyQuote(opts)])
 assert.deepEqual(results,[expected,expected])
 assert.equal(docs.get(path).fields.state.stringValue,'ready')
 docs.set(pref,{fields:{ids:{arrayValue:{values:[{stringValue:'carson-nature'}]}}}})
 assert.equal(await getPushDailyQuote(opts),expected)
})
test('revoked consent or inaccessible preferences falls back safely',async()=>{
 const {opts,docs}=fixture()
 assert.equal(safePushQuote('Visita https://example.com'),null)
 assert.equal(await getPushDailyQuote({...opts,stillAllowed:async()=>false}),recommendedQuote(day,'a').text)
 assert.equal(docs.has(path),false)
 const store={...opts.store,get:async key=>{if(key===pref)throw Error('permissions');return opts.store.get(key)}}
 assert.equal(await getPushDailyQuote({...opts,store}),recommendedQuote(day,'a').text)
})
