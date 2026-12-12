import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {inspectChallenge,consentSession,issuerRedirect,oryRequest} from '../../src/lib/ltcMcpOry.ts'
import {grantFromIntrospection,introspect,readPositions,parseTool,toolResult} from '../../src/lib/ltcMcpResource.ts'
import {makeConsent,consentAllows} from '../../src/lib/ltcMcpConsent.ts'

// This harness is exclusively for the disposable local Hydra container.
// Never accept a remote hostname, credential, Firebase project or real data.
const publicOrigin='http://127.0.0.1:14444'
const adminOrigin='http://127.0.0.1:14445'
const reviewOrigin='http://127.0.0.1:13000'
const callback='http://127.0.0.1:16275/callback'
const resource='https://ltc-fixture.invalid/api/ltc/mcp'
const clientId='ltc-integration-fixture'
const scopes=['portfolio:read','portfolio:amounts','portfolio:names']
const now=()=>Math.floor(Date.now()/1000)
const rand=()=>randomBytes(32).toString('base64url')
const ensure=(condition,message)=>{if(!condition)throw Error(message)}
async function fetchLocal(url,init={}){
 const u=new URL(url)
 ensure([publicOrigin,adminOrigin].includes(u.origin),'Fixture request must stay on loopback Hydra')
 return fetch(u,{...init,redirect:'manual',signal:AbortSignal.timeout(8000)})
}
async function requireJson(r,stage){
 ensure(r.ok,stage+' failed (HTTP '+r.status+')')
 return r.json()
}
async function discover(){
 const data=await requireJson(await fetchLocal(publicOrigin+'/.well-known/openid-configuration'),'Discovery')
 ensure(new URL(data.issuer).origin===publicOrigin,'Unexpected issuer')
 return data.issuer
}
async function register(){
 const r=await fetchLocal(adminOrigin+'/admin/clients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
  client_id:clientId,client_name:'Synthetic LTC integration',grant_types:['authorization_code'],response_types:['code'],
  token_endpoint_auth_method:'none',redirect_uris:[callback],scope:scopes.join(' '),audience:[resource],
  skip_consent:false,access_token_strategy:'opaque'
 })})
 ensure(r.status===201,'Fixture registration failed (HTTP '+r.status+')')
 await r.body?.cancel()
}
function browser(){
 const jar=new Map()
 return async url=>{
  const r=await fetchLocal(url,{headers:{Cookie:Array.from(jar.values()).join('; ')}})
  for(const cookie of r.headers.getSetCookie()){
   const pair=cookie.split(';')[0],key=pair.split('=')[0]
   if(pair.endsWith('='))jar.delete(key);else jar.set(key,pair)
  }
  ensure(r.status>=300&&r.status<400,'Expected browser redirect (HTTP '+r.status+')')
  const location=r.headers.get('location')
  ensure(location,'Missing redirect location')
  await r.body?.cancel()
  return new URL(location,url)
 }
}
async function exchange(code,verifier){
 return fetchLocal(publicOrigin+'/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
  grant_type:'authorization_code',client_id:clientId,code,redirect_uri:callback,code_verifier:verifier
 })})
}
async function authorize(cfg,owner,requested,{wrongVerifier=false}={}){
 const consent=makeConsent(owner,clientId,requested,cfg.config,now())
 const verifier=rand(),state=rand(),challenge=createHash('sha256').update(verifier).digest('base64url')
 const start=new URL(publicOrigin+'/oauth2/auth')
 for(const [k,v] of Object.entries({client_id:clientId,response_type:'code',redirect_uri:callback,scope:requested.join(' '),audience:resource,state,code_challenge:challenge,code_challenge_method:'S256'}))start.searchParams.set(k,v)
 const navigate=browser()
 const login=await navigate(start)
 ensure(login.origin===reviewOrigin&&login.pathname==='/login','Unexpected login redirect')
 const loginChallenge=login.searchParams.get('login_challenge')
 ensure(loginChallenge,'Missing login challenge')
 const loginData=await oryRequest(cfg,'login',loginChallenge,undefined,undefined,fetchLocal)
 const loginView=inspectChallenge(loginData,'login',owner,cfg.config)
 assert.deepEqual(loginView.scopes,requested)
 const accepted=await oryRequest(cfg,'login',loginChallenge,'accept',{subject:owner,remember:false},fetchLocal)
 const review=await navigate(issuerRedirect(accepted,cfg.config))
 ensure(review.origin===reviewOrigin&&review.pathname==='/consent','Unexpected consent redirect')
 const consentChallenge=review.searchParams.get('consent_challenge')
 ensure(consentChallenge,'Missing consent challenge')
 const data=await oryRequest(cfg,'consent',consentChallenge,undefined,undefined,fetchLocal)
 const view=inspectChallenge(data,'consent',owner,cfg.config)
 assert.deepEqual(view.scopes,requested)
 assert.throws(()=>inspectChallenge(data,'consent',owner==='fixture-a'?'fixture-b':'fixture-a',cfg.config),/OWNER_MISMATCH/)
 assert.throws(()=>consentSession({...consent,revoked:true},owner,view.clientId,view.scopes,cfg.config),/OWNER_CONSENT_REQUIRED/)
 const decision=consentSession(consent,owner,view.clientId,view.scopes,cfg.config)
 const acceptedConsent=await oryRequest(cfg,'consent',consentChallenge,'accept',decision,fetchLocal)
 const done=await navigate(issuerRedirect(acceptedConsent,cfg.config))
 ensure(done.origin+done.pathname===callback,'Unexpected client callback')
 ensure(done.searchParams.get('state')===state,'OAuth state mismatch')
 const code=done.searchParams.get('code')
 ensure(code,'Missing authorization code')
 if(wrongVerifier){
  const rejected=await exchange(code,rand())
  ensure(!rejected.ok,'Wrong PKCE verifier was accepted')
  await rejected.body?.cancel()
  return null
 }
 const result=await requireJson(await exchange(code,verifier),'Token exchange')
 ensure(typeof result.access_token==='string','Missing access token')
 assert.equal(result.refresh_token,undefined)
 return {consent,token:result.access_token,code,verifier}
}
const fields=(owner)=>({
 currency:{stringValue:'USD'},category:{stringValue:'Cuenta remunerada'},balance:{integerValue:owner==='fixture-a'?'1000':'2000'},
 annualRate:{integerValue:'4'},name:{stringValue:owner==='fixture-a'?'Fixture A':'Fixture B'},institution:{stringValue:'Synthetic bank'},
 cbu:{stringValue:'NEVER-RETURN'},notes:{stringValue:'NEVER-RETURN'}
})
test('real Hydra code flow, two synthetic owners, token introspection, masked reads and revocation',async()=>{
 const issuer=await discover()
 // Build a test-only config directly. Production config still rejects HTTP.
 const config={resource,issuer,introspection:adminOrigin+'/admin/oauth2/introspect',clientId:'',clientSecret:'',
  allowedClientIds:[clientId],project:'fixture-only',allowedOrigins:[],provider:'ory',oryIntrospectionToken:'fixture-not-a-secret'}
 const cfg={config,adminOrigin,adminToken:'fixture-not-a-secret',ltcOrigin:reviewOrigin}
 await register()
 await authorize(cfg,'fixture-pkce',['portfolio:read'],{wrongVerifier:true})
 const a=await authorize(cfg,'fixture-a',['portfolio:read','portfolio:amounts'])
 const b=await authorize(cfg,'fixture-b',['portfolio:read','portfolio:names'])
 const ga=await introspect('Bearer '+a.token,config,fetchLocal)
 const gb=await introspect('Bearer '+b.token,config,fetchLocal)
 ensure(ga?.uid==='fixture-a'&&gb?.uid==='fixture-b','Unexpected verified subject')
 assert.equal(consentAllows(a.consent,ga,config),true)
 assert.equal(consentAllows(b.consent,gb,config),true)
 assert.equal(consentAllows(a.consent,gb,config),false)
 assert.equal(consentAllows(b.consent,ga,config),false)
 assert.equal(consentAllows({...a.consent,revoked:true},ga,config),false)
 assert.equal(consentAllows(makeConsent('fixture-a',clientId,ga.scopes,config),ga,config),false)
 const wrongResource={...config,resource:'https://other-fixture.invalid/api/ltc/mcp'}
 assert.equal(await introspect('Bearer '+a.token,wrongResource,fetchLocal),null)
 // Mock only Firestore transport, never contact a live Google service.
 const paths=[]
 const fakeFirestore=async(url,init)=>{
  ensure(url.origin==='https://firestore.googleapis.com','Unexpected storage origin')
  ensure(init.method===undefined,'Unexpected financial write')
  const owner=/\/users\/(fixture-[ab])\/portfolioPositions$/.exec(url.pathname)?.[1]
  ensure(owner,'Unexpected Firestore owner path')
  paths.push(owner)
  return Response.json({documents:[{fields:fields(owner)}]})
 }
 const pa=await readPositions(config,ga,'fixture-access',fakeFirestore)
 const pb=await readPositions(config,gb,'fixture-access',fakeFirestore)
 const summary=toolResult(pa,ga,parseTool('portfolio_summary',{}))
 assert.equal(summary.currencyTotals[0].knownBalanceTotal,1000)
 assert.equal(pa[0].name,undefined)
 assert.equal(pb[0].balance,null)
 assert.equal(pb[0].name,'Fixture B')
 assert.deepEqual(paths,['fixture-a','fixture-b'])
 assert.ok(!JSON.stringify([pa,pb]).includes('NEVER-RETURN'))
 assert.throws(()=>parseTool('portfolio_positions',{uid:'fixture-b'}))
 const revoke=await fetchLocal(publicOrigin+'/oauth2/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:a.token,client_id:clientId,token_type_hint:'access_token'})})
 ensure(revoke.ok,'Issuer revocation failed (HTTP '+revoke.status+')')
 await revoke.body?.cancel()
 assert.equal(await introspect('Bearer '+a.token,config,fetchLocal),null)
 ensure((await introspect('Bearer '+b.token,config,fetchLocal))?.uid==='fixture-b','Revocation affected unrelated owner')
 // Replay can also revoke tokens associated with the reused code, so test last.
 const replay=await exchange(b.code,b.verifier)
 ensure(!replay.ok,'Authorization code replay was accepted')
 await replay.body?.cancel()
})
