import test from 'node:test'
import assert from 'node:assert/strict'
import {rateKey,consumeRate,firestoreRateStore,createRateLimiter,RATE_LIMITS} from '../src/lib/ltcMcpRate.ts'
const secret='ab'.repeat(32),now=600000+1250,kind='mcp-tool'
const key=rateKey(kind,secret,'fixture-a')
function memoryStore(){
 const records=new Map()
 let version=0
 return {
  async get(k){const v=records.get(k);return v?{...v}:null},
  async put(k,next,previous){
   const actual=records.get(k)
   if((actual?.updateTime??null)!==(previous?.updateTime??null))return false
   records.set(k,{...next,updateTime:String(++version)})
   return true
  }
 }
}
test('global buckets are fixed; owner keys are scoped, pseudonymous and not caller-selectable',()=>{
 assert.equal(rateKey(kind,secret,'fixture-a'),key)
 assert.match(key,/^[a-f0-9]{64}$/)
 assert.ok(!key.includes('fixture-a'))
 assert.notEqual(rateKey(kind,secret,'fixture-b'),key)
 assert.notEqual(rateKey('mcp-owner',secret,'fixture-a'),key)
 assert.notEqual(rateKey(kind,'cd'.repeat(32),'fixture-a'),key)
 assert.notEqual(rateKey('mcp-entry',secret),rateKey('ory-entry',secret))
 assert.throws(()=>rateKey('mcp-entry',secret,'attacker'))
 assert.throws(()=>rateKey(kind,secret))
 assert.throws(()=>rateKey(kind,'bad','fixture-a'))
 assert.throws(()=>rateKey(kind,secret,'../other'))
 assert.throws(()=>rateKey('unknown',secret,'fixture-a'))
})
test('fixed window quota is shared across instances and resets without waiting for TTL',async()=>{
 const store=memoryStore()
 for(let i=0;i<RATE_LIMITS[kind];i++)assert.deepEqual(await consumeRate(store,key,kind,now),{allowed:true,retryAfter:0})
 assert.deepEqual(await consumeRate(store,key,kind,now),{allowed:false,retryAfter:59})
 assert.equal((await consumeRate(store,rateKey(kind,secret,'fixture-b'),kind,now)).allowed,true)
 assert.equal((await consumeRate(store,key,kind,660000)).allowed,true)
 const current=await store.get(key)
 assert.equal(current.count,1)
 assert.equal(current.window,11)
 assert.equal(Date.parse(current.expiresAt),720000+7*86400000)
})
test('concurrent callers cannot exceed budget, even with CAS contention',async()=>{
 const store=memoryStore(),k=rateKey('consent-authorize',secret,'fixture-a')
 const results=await Promise.allSettled(Array.from({length:24},()=>consumeRate(store,k,'consent-authorize',now)))
 const admitted=results.filter(r=>r.status==='fulfilled'&&r.value.allowed).length
 assert.ok(admitted>0&&admitted<=5)
 for(let i=admitted;i<5;i++)assert.equal((await consumeRate(store,k,'consent-authorize',now)).allowed,true)
 assert.equal((await consumeRate(store,k,'consent-authorize',now)).allowed,false)
 assert.equal((await store.get(k)).count,5)
})
test('storage outage, corrupt counter, clock rollback and unresolved conflicts fail closed',async()=>{
 const store=memoryStore()
 await consumeRate(store,key,kind,now+60000)
 await assert.rejects(consumeRate(store,key,kind,now),/RATE_STORAGE/)
 for(const bad of [{window:10,count:0},{window:10,count:11},{window:10,count:1.5},{window:-1,count:1}]){
  await assert.rejects(consumeRate({get:async()=>bad,put:async()=>{throw Error('unexpected write')}},key,kind,now),/RATE_STORAGE/)
 }
 await assert.rejects(consumeRate({get:async()=>{throw Error('offline')},put:async()=>true},key,kind,now),/offline/)
 let attempts=0
 await assert.rejects(consumeRate({get:async()=>null,put:async()=>{attempts++;return false}},key,kind,now),/RATE_CONTENTION/)
 assert.equal(attempts,4)
})
test('Firestore adapter isolates quota records and enforces create/update preconditions',async()=>{
 const requests=[]
 const config={project:'ltc-staging-fixture',consentDatabase:'mcp-consent-staging'}
 const version='2026-12-12T00:00:00.000Z'
 const request=async(url,init)=>{
  requests.push({url:new URL(url),init})
  if(init.method==='PATCH')return Response.json({})
  if(requests.length===1)return new Response(null,{status:404})
  return Response.json({updateTime:version,fields:{window:{integerValue:'10'},count:{integerValue:'1'}}})
 }
 const store=firestoreRateStore(config,'fixture-token',request)
 assert.equal((await consumeRate(store,key,kind,now)).allowed,true)
 assert.equal((await consumeRate(store,key,kind,now)).allowed,true)
 assert.equal(requests.length,4)
 for(const {url,init} of requests){
  assert.equal(url.origin,'https://firestore.googleapis.com')
  assert.equal(url.pathname,'/v1/projects/ltc-staging-fixture/databases/mcp-rate-staging/documents/ltcMcpRate/'+key)
  assert.equal(init.redirect,'error')
  assert.equal(init.cache,'no-store')
  assert.ok(!url.href.includes('fixture-a'))
 }
 assert.equal(requests[1].url.searchParams.get('currentDocument.exists'),'false')
 assert.equal(requests[3].url.searchParams.get('currentDocument.updateTime'),version)
 const payload=JSON.parse(requests[3].init.body)
 assert.deepEqual(Object.keys(payload.fields).sort(),['count','expiresAt','window'])
 assert.equal(payload.fields.count.integerValue,'2')
 assert.ok(payload.fields.expiresAt.timestampValue)
})
test('Firestore only retries confirmed conflicts, not ambiguous write failures',async()=>{
 const config={project:'ltc-staging-fixture',consentDatabase:'mcp-consent-staging'}
 const next={window:10,count:1,expiresAt:new Date(now).toISOString()}
 const conflict=firestoreRateStore(config,'fake',async()=>Response.json({error:{status:'FAILED_PRECONDITION'}},{status:412}))
 assert.equal(await conflict.put(key,next,null),false)
 const outage=firestoreRateStore(config,'fake',async()=>new Response(null,{status:503}))
 await assert.rejects(outage.put(key,next,null),/RATE_STORAGE/)
 const malformed=firestoreRateStore(config,'fake',async()=>Response.json({updateTime:'not-a-date',fields:{window:{integerValue:'10'},count:{integerValue:'1'}}}))
 await assert.rejects(malformed.get(key),/RATE_STORAGE/)
})
test('configuration fails before network access on missing credentials or shared service account',async()=>{
 const config={project:'ltc-staging-fixture',consentDatabase:'mcp-consent-staging'}
 await assert.rejects(createRateLimiter(config,{}),/RATE_CONFIG/)
 const credential=JSON.stringify({client_email:'shared@example.iam.gserviceaccount.com'})
 const env={LTC_MCP_RATE_DATABASE:'mcp-rate-staging',LTC_MCP_RATE_HMAC_KEY:secret,LTC_MCP_RATE_SERVICE_ACCOUNT_JSON:credential,LTC_MCP_READ_SERVICE_ACCOUNT_JSON:credential}
 await assert.rejects(createRateLimiter(config,env),/RATE_CONFIG/)
 await assert.rejects(createRateLimiter({...config,consentDatabase:'mcp-rate-staging'},env),/RATE_CONFIG/)
})
