import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readOAuthConfig,discover,parseCallback,authorize} from '../scripts/mcp-browser-oauth.mjs'
import {withOAuthTokens} from '../scripts/mcp-hosted-smoke.mjs'

const lita='https://lita-mcp-staging.example',ltc='https://ltc-mcp-staging.example',issuer='https://issuer-staging.example/',project='ltc-staging-fixture'
const jwt=uid=>'header.'+Buffer.from(JSON.stringify({aud:project,iss:'https://securetoken.google.com/'+project,sub:uid,exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.fake-signature'
const env={LTC_SMOKE_LITA_ORIGIN:lita,LTC_SMOKE_LTC_ORIGIN:ltc,LTC_SMOKE_FIREBASE_PROJECT:project,LTC_SMOKE_SYNTHETIC_ONLY:'yes',LTC_SMOKE_BROWSER_OAUTH:'yes',LTC_SMOKE_ISSUER:issuer,LTC_SMOKE_CLIENT_ID:'fixture-client',LTC_SMOKE_FIREBASE_A:jwt('fixture-a'),LTC_SMOKE_FIREBASE_B:jwt('fixture-b')}
const cfg=readOAuthConfig(env),resource=lita+'/api/ltc/mcp',md=lita+'/.well-known/oauth-protected-resource/api/ltc/mcp'
const endpoints={authorization:issuer+'oauth2/auth',token:issuer+'oauth2/token'}
const scopes=['portfolio:read','portfolio:amounts']
const allScopes=[...scopes,'portfolio:names']
test('explicit staging, separate issuer and synthetic Firebase fixture safeguards',()=>{
 for(const patch of [{LTC_SMOKE_BROWSER_OAUTH:'no'},{LTC_SMOKE_SYNTHETIC_ONLY:'no'},{LTC_SMOKE_ISSUER:ltc},{LTC_SMOKE_ISSUER:issuer+'other'},{LTC_SMOKE_FIREBASE_PROJECT:'lleva-tus-cuentas'},{LTC_SMOKE_FIREBASE_B:env.LTC_SMOKE_FIREBASE_A}])assert.throws(()=>readOAuthConfig({...env,...patch}))
 assert.equal(cfg.resource,resource)
 assert.throws(()=>readOAuthConfig(env,'revoke'),/acknowledgement/)
 assert.equal(readOAuthConfig({...env,LTC_SMOKE_ALLOW_REVOKE:'yes'},'revoke').mode,'revoke')
 assert.throws(()=>withOAuthTokens(cfg,env.LTC_SMOKE_FIREBASE_A,'fixture-oauth-secret-1234'))
})
function discoveryTransport({wrongChallenge=false,wrongIssuer=false,wrongEndpoint=false,missingPkce=false,fallback=false}={}){
 const visited=[]
 return {visited,request:async(url,init)=>{
  visited.push(url)
  assert.equal(init.redirect,'error')
  assert.equal(init.headers?.Authorization,undefined)
  if(url===resource)return new Response(null,{status:401,headers:{'WWW-Authenticate':'Bearer resource_metadata="'+(wrongChallenge?'https://evil.invalid/metadata':md)+'"'}})
  if(url===md)return Response.json({resource,authorization_servers:[wrongIssuer?'https://evil.invalid/':issuer],scopes_supported:allScopes})
  if(url===issuer+'.well-known/oauth-authorization-server'&&fallback)return new Response(null,{status:404})
  assert.ok([issuer+'.well-known/oauth-authorization-server',issuer+'.well-known/openid-configuration'].includes(url))
  return Response.json({issuer,authorization_endpoint:endpoints.authorization,token_endpoint:wrongEndpoint?'https://evil.invalid/token':endpoints.token,code_challenge_methods_supported:missingPkce?['plain']:['S256'],response_types_supported:['code']})
 }}
}
test('discovery pins challenge, resource, issuer, same-origin endpoints and advertised PKCE',async()=>{
 for(const fallback of [false,true]){
  const d=discoveryTransport({fallback})
  assert.deepEqual(await discover(cfg,d.request),endpoints)
  assert.equal(d.visited.length,fallback?4:3)
 }
 for(const patch of [{wrongChallenge:true},{wrongIssuer:true},{wrongEndpoint:true},{missingPkce:true}]){
  const d=discoveryTransport(patch)
  await assert.rejects(discover(cfg,d.request))
  assert.ok(d.visited.every(x=>!x.includes('evil.invalid')))
 }
})
test('callback rejects duplicate parameters, wrong state, wrong issuer and error responses',()=>{
 const host='127.0.0.1:16275',base='http://'+host+'/callback'
 const parse=q=>parseCallback(new URL(base+'?'+q),host,'state-value',issuer)
 assert.equal(parse('state=state-value&code=fixture-code'),'fixture-code')
 for(const q of ['state=wrong-value&code=fixture-code','state=state-value&state=state-value&code=x','state=state-value&code=x&code=y','state=state-value&iss=https%3A%2F%2Fevil.invalid&code=x','state=state-value&error=access_denied','state=state-value&code=%0A'])assert.throws(()=>parse(q))
})

test('real loopback callback, one-time PKCE, and resource indicators at authorization and token exchange',async()=>{
 let authorization,callCount=0
 const token='synthetic-oauth-access-token-12345'
 const launch=async url=>{
  authorization=new URL(url)
  const p=authorization.searchParams
  assert.equal(authorization.origin,new URL(issuer).origin)
  assert.equal(p.get('resource'),resource)
  assert.equal(p.has('audience'),false)
  assert.equal(p.get('scope'),scopes.join(' '))
  assert.equal(p.get('code_challenge_method'),'S256')
  assert.equal(p.get('response_type'),'code')
  assert.equal(p.get('prompt'),'login')
  assert.match(p.get('redirect_uri'),/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  const cb=new URL(p.get('redirect_uri'))
  cb.searchParams.set('state',p.get('state'))
  cb.searchParams.set('code','fixture-code')
  const r=await fetch(cb)
  assert.equal(r.status,200)
  assert.ok(!(await r.text()).includes('fixture-code'))
 }
 const request=async(url,init)=>{
  callCount++
  assert.equal(url,endpoints.token)
  assert.equal(init.redirect,'error')
  assert.equal(init.headers.Authorization,undefined)
  const p=init.body
  assert.equal(p.get('resource'),resource)
  assert.equal(p.has('audience'),false)
  assert.equal(p.has('client_secret'),false)
  assert.equal(p.get('redirect_uri'),authorization.searchParams.get('redirect_uri'))
  assert.equal(p.get('code'),'fixture-code')
  assert.equal(createHash('sha256').update(p.get('code_verifier')).digest('base64url'),authorization.searchParams.get('code_challenge'))
  return Response.json({access_token:token,token_type:'Bearer',scope:scopes.join(' ')})
 }
 assert.equal(await authorize(cfg,endpoints,scopes,{launch,request,port:0,timeoutMs:2000}),token)
 assert.equal(callCount,1)
})
test('bad state or browser denial prevents token exchange; wrong endpoint never opens browser',async()=>{
 const never=()=>{throw Error('must not be called')}
 for(const patch of [{state:'wrong',code:'fixture-code'},{error:'access_denied'}]){
  const launch=async url=>{
   const p=new URL(url).searchParams,cb=new URL(p.get('redirect_uri'))
   cb.searchParams.set('state',p.get('state'))
   for(const [k,v] of Object.entries(patch))cb.searchParams.set(k,v)
   const r=await fetch(cb)
   assert.equal(r.status,400)
   await r.text()
  }
  await assert.rejects(authorize(cfg,endpoints,scopes,{launch,request:never,port:0,timeoutMs:2000}),/state mismatch|declined/)
 }
 await assert.rejects(authorize(cfg,{...endpoints,token:'https://evil.invalid/token'},scopes,{launch:never,request:never}),/Unexpected issuer/)
})
test('timeout and unexpected refresh or scope are rejected without leaking the token response',async()=>{
 await assert.rejects(authorize(cfg,endpoints,scopes,{launch:async()=>{},port:0,timeoutMs:20}),/timed out/)
 const launch=async url=>{
  const p=new URL(url).searchParams,cb=new URL(p.get('redirect_uri'))
  cb.searchParams.set('state',p.get('state'));cb.searchParams.set('code','fixture-code')
  const r=await fetch(cb);await r.text()
 }
 for(const patch of [{refresh_token:'must-not-print'},{scope:'portfolio:read portfolio:names'}]){
  await assert.rejects(authorize(cfg,endpoints,scopes,{launch,request:async()=>Response.json({access_token:'synthetic-oauth-access-token-12345',token_type:'bearer',...patch}),port:0,timeoutMs:2000}),/Unexpected/)
 }
})
