import test from 'node:test'
import assert from 'node:assert/strict'
import {oryConfig,parseOryAction,inspectChallenge,consentSession,issuerRedirect,oryRequest} from '../src/lib/ltcMcpOry.ts'
import {grantFromIntrospection} from '../src/lib/ltcMcpResource.ts'
import {makeConsent,consentAllows} from '../src/lib/ltcMcpConsent.ts'
const env={LTC_MCP_ORY_ENABLED:'true',LTC_MCP_CONSENT_ENABLED:'true',LTC_MCP_PROVIDER:'ory',LTC_MCP_RESOURCE:'https://lita.example/api/ltc/mcp',LTC_MCP_ISSUER:'https://auth.example/',LTC_MCP_INTROSPECTION_URL:'https://auth.example/admin/oauth2/introspect',LTC_MCP_ORY_INTROSPECTION_TOKEN:'introspection-secret',LTC_MCP_ORY_ADMIN_ORIGIN:'https://admin.example',LTC_MCP_ORY_ADMIN_TOKEN:'admin-secret',LTC_MCP_ORY_LTC_ORIGIN:'https://ltc.example',LTC_MCP_ALLOWED_CLIENT_IDS:'registered',FIREBASE_PROJECT_ID:'test-project'}
const cfg=oryConfig(env),config=cfg.config,now=10000
const uid='owner-a',clientId='registered',scopes=['portfolio:read','portfolio:amounts']
const request=new URL('https://auth.example/oauth2/auth')
const callback='https://client.example/callback'
for(const [k,v] of Object.entries({client_id:clientId,response_type:'code',code_challenge_method:'S256',code_challenge:'x'.repeat(43),redirect_uri:callback,state:'state'}))request.searchParams.set(k,v)
const challenge={client:{client_id:clientId,redirect_uris:[callback]},requested_scope:scopes,requested_access_token_audience:[config.resource],request_url:request.href,subject:uid}
test('provider disabled by default and requires exact secure configuration',()=>{
 assert.equal(oryConfig({}),null);assert.throws(()=>oryConfig({...env,LTC_MCP_ORY_ADMIN_ORIGIN:'http://admin.example'}))
 assert.equal(config.issuer,'https://auth.example/');assert.equal(config.provider,'ory')
})
test('only explicit challenge decisions; no caller identity or redirect fields',()=>{
 const input={phase:'login',action:'accept',challenge:'a'.repeat(32),confirmed:true}
 assert.equal(parseOryAction(input).phase,'login')
 for(const patch of [{uid:'b'},{redirectTo:callback},{confirmed:false},{challenge:'../private'},{action:'inspect'}])assert.throws(()=>parseOryAction({...input,...patch}))
})
test('trusted challenge is restricted to registered client, PKCE, exact callback, resource and Firebase owner',()=>{
 assert.deepEqual(inspectChallenge(challenge,'consent',uid,config),{clientId,scopes})
 for(const patch of [{subject:'owner-b'},{requested_scope:['portfolio:read','offline_access']},{requested_access_token_audience:[config.resource,'other']},{request_url:request.href.replace('S256','plain')},{request_url:request.href+'&client_id=other'},{client:{client_id:clientId,redirect_uris:[]}}])assert.throws(()=>inspectChallenge({...challenge,...patch},'consent',uid,config))
 assert.throws(()=>inspectChallenge({...challenge,skip:true,subject:'owner-b'},'login',uid,config))
})
test('consent requires existing owner grant, scopes and a unique generation',()=>{
 const c=makeConsent(uid,clientId,scopes,config,now)
 const payload=consentSession(c,uid,clientId,scopes,config,now)
 assert.equal(payload.session.access_token.firebase_uid,uid)
 assert.equal(payload.session.access_token.ltc_consent_generation,c.generation)
 assert.deepEqual(payload.grant_access_token_audience,[config.resource])
 for(const bad of [null,{...c,revoked:true},{...c,scopes:['portfolio:read']},{...c,generation:undefined},{...c,uid:'other'}])assert.throws(()=>consentSession(bad,uid,clientId,scopes,config,now))
 const raw={active:true,token_use:'access_token',iss:config.issuer,sub:uid,client_id:clientId,aud:[config.resource],scope:scopes.join(' '),iat:now,exp:now+300,ext:payload.session.access_token}
 const grant=grantFromIntrospection(raw,config,now)
 assert.ok(grant);assert.equal(consentAllows(c,grant,config,now),true)
 const renewed=makeConsent(uid,clientId,scopes,config,now)
 assert.equal(consentAllows(renewed,grant,config,now),false)
 assert.equal(grantFromIntrospection({...raw,token_use:'refresh_token'},config,now),null)
 assert.equal(grantFromIntrospection({...raw,sub:'owner-b'},config,now),null)
 assert.equal(grantFromIntrospection({...raw,ext:{}},config,now),null)
})
test('admin requests use fixed path and bearer credential; redirect only to configured issuer',async()=>{
 const result=await oryRequest(cfg,'login','a'.repeat(32),'accept',{subject:uid},async(url,init)=>{
  assert.equal(url.origin,'https://admin.example');assert.equal(url.pathname,'/admin/oauth2/auth/requests/login/accept')
  assert.equal(init.headers.Authorization,'Bearer admin-secret');assert.equal(init.redirect,'error');assert.equal(init.method,'PUT')
  return Response.json({redirect_to:'https://auth.example/oauth2/auth?login_verifier=abc'})
 })
 assert.match(issuerRedirect(result,config),/^https:\/\/auth.example\/oauth2\/auth/)
 for(const url of ['https://evil.example/oauth2/auth','https://auth.example/other','https://user@auth.example/oauth2/auth'])assert.throws(()=>issuerRedirect({redirect_to:url},config))
})
