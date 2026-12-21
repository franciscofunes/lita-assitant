import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {preflightConfig,runPreflight} from '../scripts/mcp-staging-preflight.mjs'
const project='ltc-staging-fixture',consentProject='ltc-staging-consent',rateProject='ltc-staging-rate'
const projects=[project,consentProject,rateProject]
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}})
const principals=[
 ['portfolio',project,['get','list'],'LTC_MCP_READ_SERVICE_ACCOUNT_JSON'],
 ['consentRead',consentProject,['get'],'LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON'],
 ['consentWrite',consentProject,['get','create','update'],'LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON'],
 ['rate',rateProject,['get','create','update'],'LTC_MCP_RATE_SERVICE_ACCOUNT_JSON']
].map(([role,project,permissions,key])=>({role,project,permissions:permissions.map(p=>'datastore.entities.'+p),key,email:role.toLowerCase()+'@'+project+'.iam.gserviceaccount.com',id:'ltcMcp'+role}))
const env={
 LTC_MCP_PREFLIGHT_ACK:'yes',LTC_MCP_STAGING_ONLY:'true',LTC_MCP_STAGING_STORAGE:'split-projects',
 LTC_MCP_ENABLED:'false',LTC_MCP_CONSENT_ENABLED:'false',LTC_MCP_ORY_ENABLED:'false',
 FIREBASE_PROJECT_ID:project,LTC_MCP_STAGING_FIREBASE_PROJECT:project,LTC_MCP_STAGING_CONSENT_PROJECT:consentProject,LTC_MCP_STAGING_RATE_PROJECT:rateProject,
 LTC_MCP_STAGING_FIXTURE_UIDS:'fixture-a,fixture-b',
 ...Object.fromEntries(principals.map(a=>[a.key,JSON.stringify({type:'service_account',project_id:a.project,client_email:a.email,private_key:privateKey})]))
}
function fixture({billing=false,linked=false,named=false,ttl=false,badRole=false,crossGrant=false,listGrant=false,crossRead=false,missingProbe=false,ambiguous=false}={}){
 const commands=[],calls=[],reports=[]
 const run=async args=>{
  commands.push(args)
  const p=args.find(a=>a.startsWith('--project=')).slice(10)
  assert.ok(projects.includes(p))
  if(args[0]==='projects'&&args[1]==='describe')return {projectId:p,lifecycleState:'ACTIVE'}
  if(args[0]==='billing')return {projectId:p,billingEnabled:billing&&p===project,billingAccountName:linked&&p===project?'billingAccounts/synthetic':''}
  if(args.slice(0,3).join(' ')==='firestore databases list')return [{name:'projects/'+p+'/databases/(default)',type:'FIRESTORE_NATIVE',databaseEdition:'STANDARD'},...(named?[{name:'projects/'+p+'/databases/extra'}]:[])]
  if(args.slice(0,4).join(' ')==='firestore fields ttls list')return ttl?[{name:'ttl'}]:[]
  if(args[0]==='projects'&&args[1]==='get-iam-policy'){
   const bindings=principals.filter(a=>a.project===p).map(a=>({members:['serviceAccount:'+a.email],role:'projects/'+p+'/roles/'+a.id}))
   if(crossGrant&&p===project)bindings.push({members:['serviceAccount:'+principals[3].email],role:'roles/editor'})
   return {bindings}
  }
  if(args.slice(0,3).join(' ')==='iam roles describe'){
   const a=principals.find(a=>a.id===args[3]&&a.project===p)
   assert.ok(a)
   return {name:'projects/'+p+'/roles/'+a.id,includedPermissions:[...a.permissions,...(badRole&&a.role==='portfolio'?['datastore.entities.delete']:[])]}
  }
  throw Error('unexpected command')
 }
 const marker='ltc-mcp-staging-preflight-v1'
 const request=async(url,init)=>{
  calls.push({url:String(url),method:init.method})
  if(url==='https://oauth2.googleapis.com/token'){
   const jwt=init.body.get('assertion'),claims=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'))
   const a=principals.find(v=>v.email===claims.iss)
   assert.ok(a)
   assert.equal(claims.scope,'https://www.googleapis.com/auth/datastore')
   return Response.json({access_token:'token-'+a.role})
  }
  assert.equal(init.method,'GET')
  assert.equal(init.redirect,'error')
  const u=new URL(url),p=u.pathname.split('/')[3],a=principals.find(a=>'Bearer token-'+a.role===init.headers.Authorization)
  assert.ok(a&&projects.includes(p))
  assert.equal(u.origin,'https://firestore.googleapis.com')
  assert.ok(u.pathname.includes('/databases/(default)/documents/ltcMcpPreflight'))
  const name='projects/'+p+'/databases/(default)/documents/ltcMcpPreflight/probe'
  const doc={name,fields:{marker:{stringValue:missingProbe?'bad':marker}}}
  if(p!==a.project)return crossRead?Response.json(doc):new Response(null,{status:ambiguous?404:403})
  if(u.pathname.endsWith('/probe'))return Response.json(doc)
  return a.role==='portfolio'||listGrant?Response.json({documents:[doc]}):new Response(null,{status:403})
 }
 return {commands,calls,reports,run,request,report:s=>reports.push(s)}
}
test('preflight explicitly rejects active feature flags, nonfixture projects and missing acknowledgement',()=>{
 assert.deepEqual(preflightConfig(env),{project,consentProject,rateProject})
 for(const patch of [{LTC_MCP_PREFLIGHT_ACK:'no'},{LTC_MCP_ENABLED:'true'},{LTC_MCP_CONSENT_ENABLED:undefined},{LTC_MCP_STAGING_RATE_PROJECT:project},{LTC_MCP_STAGING_FIREBASE_PROJECT:'lleva-tus-cuentas',FIREBASE_PROJECT_ID:'lleva-tus-cuentas'},{LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON:undefined}])assert.throws(()=>preflightConfig({...env,...patch}))
})
test('checks all three billing/database/TTL states and each custom role before live read-only boundary probes',async()=>{
 const f=fixture()
 await runPreflight(env,f)
 assert.equal(f.commands.length,19)
 assert.equal(f.calls.filter(c=>c.url==='https://oauth2.googleapis.com/token').length,4)
 assert.equal(f.calls.filter(c=>c.method==='GET').length,16)
 assert.ok(f.calls.every(c=>c.method==='GET'||c.url==='https://oauth2.googleapis.com/token'))
 assert.equal(f.reports.length,10)
 assert.ok(f.reports.every(s=>!s.includes('token-')&&!s.includes('@')))
})
test('any associated billing account, extra database, TTL or excessive direct permissions blocks token minting',async()=>{
 for(const opts of [{billing:true},{linked:true},{named:true},{ttl:true},{badRole:true},{crossGrant:true}]){
  const f=fixture(opts)
  await assert.rejects(runPreflight(env,f))
  assert.equal(f.calls.length,0)
 }
})
test('cross-project GET must deny with 403; incorrect sentinel or unexpected list grant fails',async()=>{
 for(const opts of [{crossRead:true},{ambiguous:true},{listGrant:true},{missingProbe:true}]){
  const f=fixture(opts)
  await assert.rejects(runPreflight(env,f))
  assert.ok(f.calls.every(c=>c.method==='GET'||c.url==='https://oauth2.googleapis.com/token'))
 }
})
test('unknown command output and invalid configuration fail closed before probes',async()=>{
 let invoked=0
 await assert.rejects(runPreflight({...env,LTC_MCP_PREFLIGHT_ACK:undefined},{run:()=>{invoked++;throw Error('unexpected')},request:()=>{invoked++;throw Error('unexpected')}}))
 assert.equal(invoked,0)
 const f=fixture()
 await assert.rejects(runPreflight(env,{...f,run:async()=>null}))
 assert.equal(f.calls.length,0)
})
