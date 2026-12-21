import test from 'node:test'
import assert from 'node:assert/strict'
import {consentConfig,consentPath,parseConsentAction,makeConsent,consentAllows,publicConsent,consentStore} from '../src/lib/ltcMcpConsent.ts'
const env={LTC_MCP_CONSENT_ENABLED:'true',LTC_MCP_RESOURCE:'https://lita.example/api/ltc/mcp',LTC_MCP_ISSUER:'https://auth.example',LTC_MCP_INTROSPECTION_URL:'https://auth.example/introspect',LTC_MCP_INTROSPECTION_CLIENT_ID:'resource',LTC_MCP_INTROSPECTION_CLIENT_SECRET:'secret',LTC_MCP_ALLOWED_CLIENT_IDS:'client,other',FIREBASE_PROJECT_ID:'test-project'}
const config={...consentConfig(env),project:'ltc-staging-fixture',consentProject:'ltc-staging-consent',rateProject:'ltc-staging-rate'},now=10000
const grant={uid:'a',clientId:'client',scopes:['portfolio:read','portfolio:amounts'],issuedAt:now+1}
const c=makeConsent('a','client',grant.scopes,config,now)
test('disabled by default and owner/client paths are distinct',()=>{
 assert.equal(consentConfig({}),null)
 assert.notEqual(consentPath('a','client'),consentPath('b','client'))
 assert.notEqual(consentPath('a','client'),consentPath('a','other'))
 assert.throws(()=>consentPath('../b','client'))
 assert.throws(()=>consentConfig({...env,LTC_MCP_ALLOWED_CLIENT_IDS:'client,client'}))
})
test('explicit confirmation, allowed client and exact scopes required',()=>{
 assert.deepEqual(parseConsentAction({action:'authorize',clientId:'client',confirmed:true,scopes:grant.scopes},config),{action:'authorize',clientId:'client',scopes:grant.scopes})
 for(const patch of [{uid:'b'},{confirmed:false},{clientId:'unknown'},{scopes:['portfolio:write']},{scopes:['portfolio:read','portfolio:read']},{scopes:['portfolio:amounts']}])assert.throws(()=>parseConsentAction({action:'authorize',clientId:'client',confirmed:true,scopes:grant.scopes,...patch},config))
 assert.throws(()=>parseConsentAction({action:'revoke',clientId:'client',uid:'b'},config))
})
test('independent consent blocks revoked, expired, cross-owner, cross-client and excess scope tokens',()=>{
 assert.equal(consentAllows(c,grant,config,now+2),true)
 for(const candidate of [null,{...c,revoked:true},{...c,uid:'b'},{...c,clientId:'other'},{...c,issuer:'https://other.example'},{...c,resource:'https://other.example/mcp'},{...c,expiresAt:now+1},{...c,scopes:['portfolio:read']}])assert.equal(consentAllows(candidate,grant,config,now+2),false)
})
test('reauthorization never revives a token issued before or during new consent',()=>{
 const next=makeConsent('a','client',grant.scopes,config,now+10)
 assert.equal(consentAllows(next,grant,config,now+20),false)
 assert.equal(consentAllows(next,{...grant,issuedAt:now+10},config,now+20),false)
 assert.equal(consentAllows(next,{...grant,issuedAt:now+11},config,now+20),true)
 assert.deepEqual(publicConsent({...next,revoked:true},'client',config,now+20),{clientId:'client',active:false,scopes:[],expiresAt:null})
})
test('persistent consent writes use fixed hashed paths and compare-and-set',async()=>{
 const calls=[]
 const fetcher=async(url,init)=>{calls.push({url,init});if(init.method==='PATCH')return Response.json({});return Response.json({updateTime:'version-1',fields:{payload:{stringValue:JSON.stringify(c)}}})}
 const store=consentStore(config,'secret',fetcher)
 const existing=await store.get('a','client')
 assert.equal(existing.consent.uid,'a')
 assert.equal(await store.put({...c,revoked:true},existing),true)
 assert.match(calls[1].url,/currentDocument.updateTime=version-1/)
 assert.ok(calls.every(r=>r.url.includes(consentPath('a','client'))))
 assert.ok(calls.every(r=>!r.url.includes('portfolioPositions')))
 assert.ok(calls.every(r=>r.init.redirect==='error'))
})
test('storage owner mismatch and conflicting update fail closed',async()=>{
 const wrong=consentStore(config,'secret',async()=>Response.json({updateTime:'version',fields:{payload:{stringValue:JSON.stringify({...c,uid:'b'})}}}))
 await assert.rejects(wrong.get('a','client'),/CONSENT_STORAGE/)
 const conflict=consentStore(config,'secret',async()=>Response.json({error:{status:'FAILED_PRECONDITION'}},{status:412}))
 assert.equal(await conflict.put(c,null),false)
})
