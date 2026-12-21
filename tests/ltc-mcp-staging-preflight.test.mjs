import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {preflightConfig,runPreflight} from '../scripts/mcp-staging-preflight.mjs'
import {runIamWriteProbe} from '../scripts/mcp-staging-iam-writes.mjs'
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

const IAM_MARKER='ltc-mcp-iam-probe-v1'
const IAM_TIME='2026-01-01T00:00:00Z'
const IAM_UPDATED_TIME='2026-01-01T00:00:01Z'
const iamEnv={...env,LTC_MCP_IAM_WRITE_ACK:'yes'}
function iamFixture({preflight={},badGuard=false,denyStatus=403,allowReader=false,allowCross=false,allowDelete=false,denyWriter=false,badReadback=false,changedGuard=false}={}){
 const base=fixture(preflight),writes=[],reads=[],documents=new Map()
 const markerFields=marker=>({marker:{stringValue:marker}})
 const doc=(p,id,marker=IAM_MARKER,time=IAM_TIME)=>({name:'projects/'+p+'/databases/(default)/documents/ltcMcpIamProbe/'+id,fields:markerFields(marker),updateTime:time})
 const request=async(url,init)=>{
  if(!String(url).includes('/documents/ltcMcpIamProbe'))return base.request(url,init)
  const u=new URL(url),segments=u.pathname.split('/'),p=segments[3]
  const a=principals.find(a=>'Bearer token-'+a.role===init.headers.Authorization)
  assert.ok(a&&projects.includes(p))
  assert.equal(u.origin,'https://firestore.googleapis.com')
  assert.equal(init.redirect,'error')
  assert.equal(segments.slice(4,8).join('/'),'databases/(default)/documents/ltcMcpIamProbe')
  const id=segments[8]??u.searchParams.get('documentId'),key=p+'/'+id
  if(init.method==='GET'){
   assert.equal(p,a.project)
   reads.push({p,id})
   if(id==='guard'){
    const d=doc(p,id,badGuard&&p===rateProject?'not-a-fixture':IAM_MARKER,changedGuard&&reads.filter(r=>r.p===p&&r.id==='guard').length>1?IAM_UPDATED_TIME:IAM_TIME)
    return Response.json(d)
   }
   assert.ok(documents.has(key))
   return Response.json(badReadback?doc(p,id,'incorrect',IAM_UPDATED_TIME):documents.get(key))
  }
  const body=init.body?JSON.parse(init.body):null
  writes.push({role:a.role,p,id,method:init.method})
  if(init.method==='POST'){
   assert.match(id,/^iam-[0-9a-f-]{36}-[a-zA-Z]+-(?:positive|[0-2])$/)
   assert.deepEqual(body,{fields:markerFields(IAM_MARKER)})
  }else{
   assert.ok(id==='guard'||id.endsWith('-positive'))
   assert.equal(u.searchParams.get('currentDocument.updateTime'),IAM_TIME)
   if(init.method==='PATCH'){
    assert.equal(u.searchParams.get('updateMask.fieldPaths'),'marker')
    assert.deepEqual(body,{fields:markerFields(IAM_MARKER+'-updated')})
   }else assert.equal(init.method,'DELETE')
  }
  const allowed=a.project===p&&['consentWrite','rate'].includes(a.role)&&init.method!=='DELETE'
  if(!allowed){
   if(allowReader&&a.role==='portfolio'&&a.project===p&&init.method==='POST')return Response.json(doc(p,id))
   if(allowCross&&a.project!==p&&init.method==='PATCH')return Response.json(doc(p,id))
   if(allowDelete&&init.method==='DELETE')return Response.json({})
   return new Response(null,{status:denyStatus})
  }
  if(denyWriter)return new Response(null,{status:403})
  if(init.method==='POST'){
   assert.ok(!documents.has(key)&&id.endsWith('-positive'))
   documents.set(key,doc(p,id))
  }else{
   assert.ok(documents.has(key)&&id.endsWith('-positive'))
   documents.set(key,doc(p,id,IAM_MARKER+'-updated',IAM_UPDATED_TIME))
  }
  return Response.json(documents.get(key))
 }
 return {...base,request,writes,reads,documents}
}
test('IAM write probe executes all 32 negative cases before two create/update/read-back sequences',async()=>{
 const f=iamFixture()
 await runIamWriteProbe(iamEnv,f)
 assert.equal(f.writes.length,36)
 assert.equal(f.documents.size,2)
 assert.equal(f.writes.slice(0,32).filter(x=>x.method==='DELETE').length,12)
 assert.ok(f.writes.slice(0,32).every(x=>!x.id.endsWith('-positive')))
 assert.deepEqual(f.writes.slice(32).map(x=>x.method),['POST','PATCH','POST','PATCH'])
 assert.equal(f.reads.filter(x=>x.id==='guard').length,6)
 assert.equal(f.reads.filter(x=>x.id.endsWith('-positive')).length,2)
 assert.ok(f.reports.every(s=>!s.includes('@')&&!s.includes('iam-')))
})
test('IAM write gate requires explicit additional acknowledgement, read-only preflight and valid guards in all projects',async()=>{
 for(const [patch,opts] of [
  [{LTC_MCP_IAM_WRITE_ACK:undefined},{}],
  [{LTC_MCP_ORY_ENABLED:'true'},{}],
  [{},{preflight:{billing:true}}],
  [{},{badGuard:true}]
 ]){
  const f=iamFixture(opts)
  await assert.rejects(runIamWriteProbe({...iamEnv,...patch},f))
  assert.equal(f.writes.length,0)
 }
})
test('IAM write gate fails closed on unexpected reader, cross-project, delete and ambiguous 404 responses',async()=>{
 for(const opts of [{allowReader:true},{allowCross:true},{allowDelete:true},{denyStatus:404}]){
  const f=iamFixture(opts)
  await assert.rejects(runIamWriteProbe(iamEnv,f),/not explicitly denied/)
  assert.ok(f.writes.every(x=>!x.id.endsWith('-positive')))
 }
})
test('IAM write gate rejects missing writer permissions and incorrect read-back',async()=>{
 for(const opts of [{denyWriter:true},{badReadback:true}]){
  const f=iamFixture(opts)
  await assert.rejects(runIamWriteProbe(iamEnv,f))
  assert.ok(f.writes.length>32)
  assert.ok(f.writes.length<36)
 }
})
test('IAM write gate rejects guard changes after the probe',async()=>{
 const f=iamFixture({changedGuard:true})
 await assert.rejects(runIamWriteProbe(iamEnv,f),/guard changed/)
 assert.equal(f.writes.length,36)
})
