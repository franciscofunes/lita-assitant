import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {pathToFileURL} from 'node:url'
import {stagingProjects,stagingCredentials,stagingCredential,stagingFixtureUids} from '../src/lib/ltcMcpStaging.ts'
import {storageAccessToken} from '../src/lib/ltcMcpResource.ts'

const exec=promisify(execFile)
const ROLE_NAMES=['portfolio','consentRead','consentWrite','rate']
const PERMISSIONS={
 portfolio:['datastore.entities.get','datastore.entities.list'],
 consentRead:['datastore.entities.get'],
 consentWrite:['datastore.entities.get','datastore.entities.create','datastore.entities.update'],
 rate:['datastore.entities.get','datastore.entities.create','datastore.entities.update']
}
const MARKER='ltc-mcp-staging-preflight-v1'
class PreflightFailure extends Error {}
const requireCheck=(value,stage)=>{if(!value)throw new PreflightFailure(stage)}
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const sameSet=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===a.length&&b.every(v=>a.includes(v))
export function preflightConfig(env=process.env){
 requireCheck(env.LTC_MCP_PREFLIGHT_ACK==='yes','Explicit synthetic-only preflight acknowledgement required')
 requireCheck(env.LTC_MCP_STAGING_ONLY==='true'&&['LTC_MCP_ENABLED','LTC_MCP_CONSENT_ENABLED','LTC_MCP_ORY_ENABLED'].every(k=>env[k]==='false'),'All staging activation flags must be explicitly false')
 const projects=stagingProjects(env)
 stagingFixtureUids(env)
 stagingCredentials(projects,env)
 return projects
}
export async function gcloudRead(args){
 // Only the fixed subcommands authored below reach this helper. No shell,
 // automatic login, component install, billing changes or quota-project override.
 // Respect the locally authenticated gcloud profile, but never expose MCP keys
 // (or other app secrets) to the subprocess environment.
 const childEnv={}
 for(const key of ['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','TMP','TEMP','LANG','LC_ALL','CLOUDSDK_CONFIG','SSL_CERT_FILE','SSL_CERT_DIR','HTTPS_PROXY','HTTP_PROXY','NO_PROXY'])if(process.env[key]!==undefined)childEnv[key]=process.env[key]
 try{
  const {stdout}=await exec('gcloud',[...args,'--quiet','--format=json','--verbosity=error'],{timeout:30000,maxBuffer:512*1024,env:childEnv})
  return JSON.parse(stdout)
 }catch{throw new PreflightFailure('Read-only gcloud command failed; confirm gcloud installation, selected account, API availability and viewer permissions')}
}
export async function auditProjects(config,env,{run=gcloudRead,report=()=>{}}={}){
 const accounts=ROLE_NAMES.map(role=>({role,...stagingCredential(config,role,env)}))
 const locations=[['portfolio',config.project],['consent',config.consentProject],['rate',config.rateProject]]
 for(const [label,project] of locations){
  const scope=['--project='+project]
  const info=await run(['projects','describe',project,...scope])
  requireCheck(info?.projectId===project&&info?.lifecycleState==='ACTIVE',label+' project not active or ambiguous')
  const billing=await run(['billing','projects','describe',project,...scope])
  requireCheck(billing?.projectId===project&&billing.billingEnabled===false&&(billing.billingAccountName===undefined||billing.billingAccountName===''),label+' project is billed or has an associated billing account')
  const databases=await run(['firestore','databases','list',...scope])
  requireCheck(Array.isArray(databases)&&databases.length===1&&databases[0]?.name==='projects/'+project+'/databases/(default)'&&databases[0]?.type==='FIRESTORE_NATIVE'&&(databases[0].databaseEdition===undefined||databases[0].databaseEdition==='STANDARD'),label+' project must contain exactly one standard Native default database')
  const ttls=await run(['firestore','fields','ttls','list','--database=(default)',...scope])
  requireCheck(Array.isArray(ttls)&&ttls.length===0,label+' database has TTL configuration or result is ambiguous')
  report(label+' project: active, no billing account, one Native default database, no TTL')
  const policy=await run(['projects','get-iam-policy',project,...scope])
  requireCheck(object(policy)&&Array.isArray(policy.bindings),label+' IAM policy unavailable')
  for(const a of accounts){
   const bindings=policy.bindings.filter(b=>Array.isArray(b?.members)&&b.members.includes('serviceAccount:'+a.email))
   if(a.project!==project){
    requireCheck(bindings.length===0,label+' project contains a cross-project MCP grant')
    continue
   }
   requireCheck(bindings.length===1&&!bindings[0].condition&&typeof bindings[0].role==='string',a.role+' must have exactly one unconditional project-local role')
   const prefix='projects/'+project+'/roles/',role=bindings[0].role
   requireCheck(role.startsWith(prefix)&&/^[A-Za-z0-9_.]{3,64}$/.test(role.slice(prefix.length)),a.role+' must use a project-local custom role')
   const details=await run(['iam','roles','describe',role.slice(prefix.length),...scope])
   requireCheck(details?.name===role&&details.deleted!==true&&sameSet(details.includedPermissions,PERMISSIONS[a.role]),a.role+' role contains unexpected or missing permissions')
  }
  report(label+' project: direct service-account IAM bindings match the least-privilege matrix')
 }
}
export async function responseJson(response,stage){
 requireCheck(response.ok,stage+' failed (HTTP '+response.status+')')
 const reader=response.body?.getReader()
 requireCheck(reader,'Missing response body')
 let size=0;const chunks=[]
 try{
  while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>16384){await reader.cancel();throw new PreflightFailure(stage+' response too large')}chunks.push(item.value)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new PreflightFailure(stage+' invalid response')}
 }finally{reader.releaseLock()}
}
export async function auditReads(config,env,{request=fetch,report=()=>{}}={}){
 const projects=[config.project,config.consentProject,config.rateProject]
 for(const role of ROLE_NAMES){
  const {project}=stagingCredential(config,role,env)
  const token=await storageAccessToken(config,role,request,env)
  for(const target of projects){
   const root='https://firestore.googleapis.com/v1/projects/'+target+'/databases/(default)/documents/ltcMcpPreflight'
   const send=path=>request(path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})
   const probe=await send(root+'/probe?mask.fieldPaths=marker')
   if(target!==project){
    const status=probe.status
    await probe.body?.cancel()
    requireCheck(status===403,role+' cross-project document read not explicitly denied (HTTP '+status+')')
    continue
   }
   const document=await responseJson(probe,role+' own-project sentinel read')
   requireCheck(document?.name==='projects/'+target+'/databases/(default)/documents/ltcMcpPreflight/probe'&&document?.fields?.marker?.stringValue===MARKER,role+' own-project sentinel mismatch')
   const list=await send(root+'?pageSize=1&mask.fieldPaths=marker')
   if(role==='portfolio'){
    const data=await responseJson(list,'Portfolio sentinel list')
    requireCheck(Array.isArray(data?.documents)&&data.documents.length===1&&!data.nextPageToken&&data.documents[0]?.name===document.name&&data.documents[0]?.fields?.marker?.stringValue===MARKER,'Portfolio sentinel list mismatch')
   }else{
    const status=list.status
    await list.body?.cancel()
    requireCheck(status===403,role+' unexpected list access (HTTP '+status+')')
   }
  }
  report(role+' principal: expected own-project GET/list behavior and cross-project read denial')
 }
}
export async function runPreflight(env=process.env,{run=gcloudRead,request=fetch,report=()=>{}}={}){
 const config=preflightConfig(env)
 await auditProjects(config,env,{run,report})
 await auditReads(config,env,{request,report})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  requireCheck(process.argv.length===2,'No command-line arguments supported')
  await runPreflight(process.env,{report:stage=>console.log('PASS '+stage)})
  console.log('Read-only staging preflight passed. Write-denial, provider, deployment and live OAuth checks still required.')
 }catch(e){
  // Do not print CLI stderr, HTTP bodies, secrets, IDs, tokens or raw exceptions.
  console.error('Staging preflight failed. '+(e instanceof PreflightFailure?e.message:'Check isolated fixture configuration and authenticated read access.'))
  process.exitCode=1
 }
}
