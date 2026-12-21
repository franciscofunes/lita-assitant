import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {stagingGate,isStagingFixture,splitProjects} from '../src/lib/ltcMcpStaging.ts'
import {consentStore} from '../src/lib/ltcMcpConsent.ts'
import {readPositions,remoteConfig,storageAccessToken} from '../src/lib/ltcMcpResource.ts'
import {createRateLimiter,firestoreRateStore} from '../src/lib/ltcMcpRate.ts'

const project='ltc-staging-fixture',consentProject='ltc-staging-consent',rateProject='ltc-staging-rate'
const config={project,consentProject,rateProject}
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}})
const credential=(target,name)=>JSON.stringify({type:'service_account',project_id:target,client_email:name+'@'+target+'.iam.gserviceaccount.com',private_key:privateKey})
const env={
 LTC_MCP_STAGING_ONLY:'true',LTC_MCP_STAGING_STORAGE:'split-projects',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'mcp-staging',
 FIREBASE_PROJECT_ID:project,LTC_MCP_STAGING_FIREBASE_PROJECT:project,LTC_MCP_STAGING_CONSENT_PROJECT:consentProject,LTC_MCP_STAGING_RATE_PROJECT:rateProject,
 LTC_MCP_STAGING_FIXTURE_UIDS:'fixture-a,fixture-b',LTC_MCP_ALLOWED_CLIENT_IDS:'fixture-client',
 LTC_MCP_STAGING_LITA_ORIGIN:'https://lita-staging.example',LTC_MCP_STAGING_LTC_ORIGIN:'https://ltc-staging.example',
 LTC_MCP_RESOURCE:'https://lita-staging.example/api/ltc/mcp',LTC_MCP_CONSENT_ORIGINS:'https://ltc-staging.example',LTC_MCP_ORY_LTC_ORIGIN:'https://ltc-staging.example',
 LTC_MCP_ENABLED:'true',LTC_MCP_ISSUER:'https://issuer.example/',LTC_MCP_INTROSPECTION_URL:'https://issuer.example/admin/oauth2/introspect',LTC_MCP_PROVIDER:'ory',LTC_MCP_ORY_INTROSPECTION_TOKEN:'fake',
 LTC_MCP_RATE_HMAC_KEY:'aa'.repeat(32),LTC_MCP_READ_SERVICE_ACCOUNT_JSON:credential(project,'portfolio'),
 LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON:credential(consentProject,'reader'),LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON:credential(consentProject,'writer'),
 LTC_MCP_RATE_SERVICE_ACCOUNT_JSON:credential(rateProject,'rate')
}
test('remote activation requires preview branch, separate Spark-capable projects, two fixtures and four distinct principals',()=>{
 assert.deepEqual(splitProjects(stagingGate(env)),config)
 assert.deepEqual(splitProjects(remoteConfig(env)),config)
 assert.equal(isStagingFixture('fixture-a',env),true)
 assert.equal(isStagingFixture('fixture-other',env),false)
 for(const patch of [
  {LTC_MCP_STAGING_ONLY:'false'},{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},
  {LTC_MCP_STAGING_STORAGE:'named-databases'},{LTC_MCP_CONSENT_DATABASE:'mcp-consent-staging'},{LTC_MCP_RATE_DATABASE:'mcp-rate-staging'},
  {FIREBASE_PROJECT_ID:'lleva-tus-cuentas',LTC_MCP_STAGING_FIREBASE_PROJECT:'lleva-tus-cuentas'},{FIREBASE_PROJECT_ID:'other-project'},
  {LTC_MCP_STAGING_CONSENT_PROJECT:project},{LTC_MCP_STAGING_RATE_PROJECT:consentProject},{LTC_MCP_STAGING_RATE_PROJECT:'lleva-tus-cuentas'},
  {LTC_MCP_STAGING_CONSENT_PROJECT:'ordinary-project'},{LTC_MCP_STAGING_RATE_PROJECT:undefined},
  {LTC_MCP_STAGING_LTC_ORIGIN:'https://llevatuscuentas.vercel.app'},{LTC_MCP_RESOURCE:'https://holalita.vercel.app/api/ltc/mcp'},
  {LTC_MCP_CONSENT_ORIGINS:'https://ltc-staging.example,https://evil.example'},
  {LTC_MCP_STAGING_FIXTURE_UIDS:'fixture-a,fixture-a'},{LTC_MCP_STAGING_FIXTURE_UIDS:'fixture-a,fixture-b,other'},{LTC_MCP_STAGING_FIXTURE_UIDS:'../other,fixture-b'},
  {LTC_MCP_ALLOWED_CLIENT_IDS:'fixture-client,other'},{LTC_MCP_RATE_HMAC_KEY:'bad'},
  {LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON:undefined},{LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON:env.LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON},
  {LTC_MCP_RATE_SERVICE_ACCOUNT_JSON:env.LTC_MCP_READ_SERVICE_ACCOUNT_JSON},{LTC_MCP_READ_SERVICE_ACCOUNT_JSON:credential('ltc-other-staging','wrong')},
  {LTC_PUSH_SERVICE_ACCOUNT_JSON:env.LTC_MCP_READ_SERVICE_ACCOUNT_JSON}
 ])assert.throws(()=>stagingGate({...env,...patch}))
 assert.throws(()=>stagingGate({}))
})
test('each storage credential mints only its own project principal; missing/swapped credentials fail before OAuth',async()=>{
 const observed=[]
 const request=async(url,init)=>{
  assert.equal(url,'https://oauth2.googleapis.com/token')
  const assertion=init.body.get('assertion')
  const claims=JSON.parse(Buffer.from(assertion.split('.')[1],'base64url'))
  observed.push(claims.iss)
  assert.equal(claims.scope,'https://www.googleapis.com/auth/datastore')
  assert.equal(init.redirect,'error')
  return Response.json({access_token:'token-'+observed.length})
 }
 for(const [i,role] of ['portfolio','consentRead','consentWrite','rate'].entries()){
  assert.equal(await storageAccessToken(config,role,request,env),'token-'+(i+1))
 }
 assert.deepEqual(observed,['portfolio@'+project+'.iam.gserviceaccount.com','reader@'+consentProject+'.iam.gserviceaccount.com','writer@'+consentProject+'.iam.gserviceaccount.com','rate@'+rateProject+'.iam.gserviceaccount.com'])
 await assert.rejects(storageAccessToken(config,'portfolio',request,{...env,LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON:env.LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON}),/CREDENTIAL/)
 await assert.rejects(storageAccessToken(config,'rate',request,{...env,LTC_MCP_RATE_SERVICE_ACCOUNT_JSON:env.LTC_MCP_READ_SERVICE_ACCOUNT_JSON}),/CREDENTIAL/)
 assert.equal(observed.length,4)
})
test('consent, quota and portfolio adapters route to separate default databases with the supplied role token',async()=>{
 const calls=[]
 const transport=async(url,init)=>{
  calls.push({url:String(url),token:init.headers.Authorization,method:init.method})
  if(String(url).includes('/portfolioPositions'))return Response.json({documents:[]})
  return new Response(null,{status:404})
 }
 assert.equal(await consentStore(config,'consent-read-token',transport).get('fixture-a','fixture-client'),null)
 await readPositions(config,{uid:'fixture-a',scopes:['portfolio:read']},'portfolio-token',transport)
 await firestoreRateStore(config,'rate-token',transport).get('a'.repeat(64))
 assert.equal(calls.length,3)
 assert.match(calls[0].url,/projects\/ltc-staging-consent\/databases\/\(default\)\/documents\/ltcMcpConsents\//)
 assert.match(calls[1].url,/projects\/ltc-staging-fixture\/databases\/\(default\)\/documents\/users\/fixture-a\/portfolioPositions/)
 assert.match(calls[2].url,/projects\/ltc-staging-rate\/databases\/\(default\)\/documents\/ltcMcpRate\//)
 assert.deepEqual(calls.map(c=>c.token),['Bearer consent-read-token','Bearer portfolio-token','Bearer rate-token'])
 assert.ok(calls.every(c=>c.method===undefined))
 assert.throws(()=>consentStore({project},'token',transport))
 assert.throws(()=>firestoreRateStore({...config,rateProject:project},'token',transport))
})
test('quota creation rejects unknown users before any counter request, reuses stable owner keys',async()=>{
 const calls=[]
 const request=async(url,init)=>{
  calls.push(String(url))
  if(String(url).includes('oauth2.googleapis.com'))return Response.json({access_token:'quota-token'})
  if(init.method==='PATCH')return Response.json({})
  return new Response(null,{status:404})
 }
 const limiter=await createRateLimiter(config,env,request)
 assert.equal(calls.length,1)
 assert.throws(()=>limiter('mcp-tool','unknown'),/RATE_IDENTITY/)
 assert.equal(calls.length,1)
 await limiter('mcp-tool','fixture-a')
 await limiter('mcp-tool','fixture-a')
 assert.equal(calls[1],calls[3])
 assert.match(calls[1],/projects\/ltc-staging-rate\/databases\/\(default\)/)
 await assert.rejects(createRateLimiter({...config,rateProject:consentProject},env,request),/RATE_CONFIG/)
})
