import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {preflightConfig,runPreflight,responseJson} from './mcp-staging-preflight.mjs'
import {stagingCredential} from '../src/lib/ltcMcpStaging.ts'
import {storageAccessToken} from '../src/lib/ltcMcpResource.ts'

const ROLES=['portfolio','consentRead','consentWrite','rate']
const WRITERS=['consentWrite','rate']
const MARKER='ltc-mcp-iam-probe-v1'
const UPDATED=MARKER+'-updated'
const COLLECTION='ltcMcpIamProbe'
const GUARD='guard'
const TIMESTAMP=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/
class WriteProbeFailure extends Error {}
const check=(ok,stage)=>{if(!ok)throw new WriteProbeFailure(stage)}
const fields=marker=>({fields:{marker:{stringValue:marker}}})
const path=(project,id)=>'projects/'+project+'/databases/(default)/documents/'+COLLECTION+(id?'/'+id:'')
const url=(project,id,query)=>'https://firestore.googleapis.com/v1/'+path(project,id)+(query?'?'+new URLSearchParams(query):'')
const sender=(token,request)=>(target,method='GET',body)=>request(target,{
 method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
 ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)
})
function verifyDocument(document,project,id,marker,stage){
 check(document?.name===path(project,id)&&Object.keys(document.fields??{}).length===1&&
  Object.keys(document.fields?.marker??{}).length===1&&document.fields?.marker?.stringValue===marker&&
  typeof document.updateTime==='string'&&TIMESTAMP.test(document.updateTime),stage+' unexpected document or update time')
 return document.updateTime
}
async function denied(response,stage){
 const status=response.status
 await response.body?.cancel()
 check(status===403,stage+' not explicitly denied (HTTP '+status+'); stop and inspect disposable probe collection')
}
export async function runIamWriteProbe(env=process.env,{run,request=fetch,report=()=>{}}={}){
 check(env.LTC_MCP_IAM_WRITE_ACK==='yes','Explicit disposable IAM write-probe acknowledgement required')
 const config=preflightConfig(env)
 // Always rerun the full read-only gate. Never accept cached evidence or skip it.
 await runPreflight(env,{run,request,report})
 const projects=[config.project,config.consentProject,config.rateProject]
 const labels=['portfolio','consent','rate']
 const accounts=[]
 for(const role of ROLES){
  const {project}=stagingCredential(config,role,env)
  const token=await storageAccessToken(config,role,request,env)
  accounts.push({role,project,send:sender(token,request)})
 }
 // Verify all three exact disposable guard documents before any write attempt.
 // Check their full contents, then use updateTime preconditions so a concurrent
 // change cannot accidentally overwrite or delete a replacement document.
 const guards=new Map()
 for(const [i,project] of projects.entries()){
  const account=accounts.find(a=>a.project===project)
  const doc=await responseJson(await account.send(url(project,GUARD)),labels[i]+' guard read')
  guards.set(project,verifyDocument(doc,project,GUARD,MARKER,labels[i]+' guard'))
 }
 const nonce=randomUUID()
 let denialCount=0
 for(const {role,project,send} of accounts){
  for(const [i,target] of projects.entries()){
   const stage=role+' -> '+labels[i]
   const ownsWrite=WRITERS.includes(role)&&target===project
   const precondition={'currentDocument.updateTime':guards.get(target)}
   if(!ownsWrite){
    const id='iam-'+nonce+'-'+role+'-'+i
    await denied(await send(url(target,null,{documentId:id}),'POST',fields(MARKER)),stage+' create')
    denialCount++
    await denied(await send(url(target,GUARD,{...precondition,'updateMask.fieldPaths':'marker'}),'PATCH',fields(UPDATED)),stage+' update')
    denialCount++
   }
   await denied(await send(url(target,GUARD,precondition),'DELETE'),stage+' delete')
   denialCount++
  }
  report(role+' principal: expected write denials')
 }
 check(denialCount===32,'Incomplete negative write matrix')
 // Positive writes use two unique, newly created documents; never modify an
 // existing business document, and never grant delete access to the writers.
 for(const {role,project,send} of accounts.filter(a=>WRITERS.includes(a.role))){
  const id='iam-'+nonce+'-'+role+'-positive'
  const created=await responseJson(await send(url(project,null,{documentId:id}),'POST',fields(MARKER)),role+' create')
  const updateTime=verifyDocument(created,project,id,MARKER,role+' create')
  const updated=await responseJson(await send(url(project,id,{'currentDocument.updateTime':updateTime,'updateMask.fieldPaths':'marker'}),'PATCH',fields(UPDATED)),role+' update')
  verifyDocument(updated,project,id,UPDATED,role+' update')
  const read=await responseJson(await send(url(project,id)),role+' read-back')
  verifyDocument(read,project,id,UPDATED,role+' read-back')
  report(role+' principal: own-project disposable create/update/read-back passed')
 }
 // Ensure guard documents were not changed despite any ambiguous service response.
 for(const [i,project] of projects.entries()){
  const account=accounts.find(a=>a.project===project)
  const doc=await responseJson(await account.send(url(project,GUARD)),labels[i]+' final guard read')
  check(verifyDocument(doc,project,GUARD,MARKER,labels[i]+' final guard')===guards.get(project),labels[i]+' guard changed during test')
 }
 report('32 expected write denials, two positive create/update/read-back sequences and three unchanged guards')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  check(process.argv.length===2,'No command-line arguments supported')
  await runIamWriteProbe(process.env,{report:stage=>console.log('PASS '+stage)})
  console.log('IAM write probe passed. Operator cleanup of disposable iam-* documents and remaining hosted gates required.')
 }catch(e){
  console.error('IAM write probe failed. '+(e instanceof WriteProbeFailure?e.message:'Check isolated staging preflight, fixtures and expected permissions; inspect disposable IAM probe collection.'))
  process.exitCode=1
 }
}
