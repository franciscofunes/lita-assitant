import test from 'node:test'
import assert from 'node:assert/strict'
import {releaseIdentity} from '../src/lib/releaseIdentity.ts'
import {matchesRelease,verifyProductionRelease,productionVersionUrl} from '../scripts/verify-production-release.mjs'
const sha='a'.repeat(40),old='b'.repeat(40)
test('public release identity exposes only validated commit and environment',()=>{
 assert.deepEqual(releaseIdentity({VERCEL_GIT_COMMIT_SHA:sha,VERCEL_ENV:'production',SECRET:'never expose'}),{commit:sha,environment:'production'})
 assert.deepEqual(releaseIdentity({VERCEL_GIT_COMMIT_SHA:'invalid',VERCEL_ENV:'custom'}),{commit:null,environment:null})
 assert.deepEqual(releaseIdentity({}),{commit:null,environment:null})
})
test('only exact production identity matches',()=>{
 assert.equal(matchesRelease({commit:sha,environment:'production'},sha),true)
 for(const value of [{commit:old,environment:'production'},{commit:sha,environment:'preview'},{commit:sha},{commit:null,environment:'production'},null])assert.equal(matchesRelease(value,sha),false)
 assert.equal(matchesRelease({commit:'invalid',environment:'production'},'invalid'),false)
})
test('bounded verifier tolerates missing endpoint, stale production and preview until exact release',async()=>{
 let time=0,calls=0
 const responses=[new Response('',{status:404}),Response.json({commit:old,environment:'production'}),Response.json({commit:sha,environment:'preview'}),Response.json({commit:sha,environment:'production'})]
 const ok=await verifyProductionRelease(sha,{fetcher:async(url,opts)=>{assert.equal(url,productionVersionUrl);assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');return responses[calls++]},clock:()=>time,sleep:async n=>{time+=n},timeoutMs:100,intervalMs:10})
 assert.equal(ok,true);assert.equal(calls,4)
})
test('stale deployment fails within the deadline; invalid SHA never fetches',async()=>{
 let time=0,calls=0
 const opts={fetcher:async()=>{calls++;throw Error('transient')},clock:()=>time,sleep:async n=>{time+=n},timeoutMs:30,intervalMs:10}
 assert.equal(await verifyProductionRelease(sha,opts),false);assert.equal(time,30);assert.equal(calls,3)
 await assert.rejects(verifyProductionRelease('bad',opts));assert.equal(calls,3)
})
