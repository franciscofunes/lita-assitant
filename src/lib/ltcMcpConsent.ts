import {createHash,randomBytes} from 'node:crypto'
import {validScopeSet,SCOPES,remoteConfig,boundedJson,type Config,type Grant,type Scope} from './ltcMcpResource.ts'

const TTL=30*86400
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const uidOk=(v:string)=>/^[A-Za-z0-9_-]{1,128}$/.test(v)
export type Consent={uid:string,clientId:string,issuer:string,resource:string,scopes:Scope[],grantedAt:number,expiresAt:number,revoked:boolean,generation?:string}
type Stored={consent:Consent,updateTime:string}
export function consentConfig(env:NodeJS.ProcessEnv=process.env):Config|null{
 if(env.LTC_MCP_CONSENT_ENABLED!=='true')return null
 const config=remoteConfig({...env,LTC_MCP_ENABLED:'true'})
 if(!config||config.allowedClientIds.length>10||new Set(config.allowedClientIds).size!==config.allowedClientIds.length||
 config.allowedClientIds.some(id=>id.length>256||/[\x00-\x1f]/.test(id)))throw Error('CONFIG')
 return config
}
export function consentPath(uid:string,clientId:string){
 if(!uidOk(uid)||!clientId||clientId.length>256)throw Error('INVALID_OWNER')
 return 'ltcMcpConsents/'+createHash('sha256').update(JSON.stringify([uid,clientId])).digest('hex')
}
export function parseConsentAction(value:unknown,config:Config){
 if(!obj(value))throw Error('INVALID_ACTION')
 if(value.action==='list'&&Object.keys(value).length===1)return {action:'list' as const}
 if(!['authorize','revoke'].includes(String(value.action))||typeof value.clientId!=='string'||!config.allowedClientIds.includes(value.clientId))throw Error('INVALID_ACTION')
 const clientId=value.clientId
 if(value.action==='revoke'&&Object.keys(value).length===2)return {action:'revoke' as const,clientId}
 if(value.action!=='authorize'||Object.keys(value).some(k=>!['action','clientId','scopes','confirmed'].includes(k))||value.confirmed!==true||!Array.isArray(value.scopes))throw Error('INVALID_ACTION')
 const scopes=SCOPES.filter(s=>(value.scopes as unknown[]).includes(s))
 if(!validScopeSet(scopes)||scopes.length!==value.scopes.length)throw Error('INVALID_SCOPE')
 return {action:'authorize' as const,clientId,scopes}
}
export function makeConsent(uid:string,clientId:string,scopes:Scope[],config:Config,now=Math.floor(Date.now()/1000)):Consent{
 consentPath(uid,clientId)
 if(!config.allowedClientIds.includes(clientId)||!validScopeSet(scopes))throw Error('INVALID_SCOPE')
 return {uid,clientId,issuer:config.issuer,resource:config.resource,scopes,grantedAt:now,expiresAt:now+TTL,revoked:false,generation:randomBytes(32).toString('hex')}
}
export function consentAllows(consent:Consent|null,grant:Grant,config:Config,now=Math.floor(Date.now()/1000)){
 return !!consent&&validScopeSet(consent.scopes)&&validScopeSet(grant.scopes)&&!consent.revoked&&consent.uid===grant.uid&&consent.clientId===grant.clientId&&
 consent.issuer===config.issuer&&consent.resource===config.resource&&consent.expiresAt>now&&
 (config.provider==='ory'?!!consent.generation&&consent.generation===grant.consentGeneration&&consent.grantedAt<=grant.issuedAt:consent.grantedAt<grant.issuedAt)&&grant.issuedAt<=now&&grant.scopes.every(s=>consent.scopes.includes(s))
}
export function publicConsent(c:Consent|null,clientId:string,config:Config,now=Math.floor(Date.now()/1000)){
 const active=!!c&&validScopeSet(c.scopes)&&!c.revoked&&c.expiresAt>now&&c.issuer===config.issuer&&c.resource===config.resource
 return {clientId,active,scopes:active?c!.scopes:[],expiresAt:active?c!.expiresAt:null}
}
export function consentStore(config:Config,access:string,request:typeof fetch=fetch){
 const database=config.consentDatabase??'(default)'
 if(database!=='(default)'&&!/^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(database))throw Error('CONFIG')
 const root='https://firestore.googleapis.com/v1/projects/'+config.project+'/databases/'+database+'/documents/'
 const call=(path:string,init:RequestInit={})=>request(root+path,{...init,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},signal:AbortSignal.timeout(5000)})
 return {
  async get(uid:string,clientId:string):Promise<Stored|null>{
   const r=await call(consentPath(uid,clientId))
   if(r.status===404)return null
   if(!r.ok)throw Error('CONSENT_STORAGE')
   const doc=await boundedJson(r,16384)
   if(!obj(doc)||!obj(doc.fields)||typeof doc.updateTime!=='string'||!obj(doc.fields.payload)||typeof doc.fields.payload.stringValue!=='string')throw Error('CONSENT_STORAGE')
   const c=JSON.parse(doc.fields.payload.stringValue) as Consent
   if(!c||c.uid!==uid||c.clientId!==clientId||typeof c.issuer!=='string'||typeof c.resource!=='string'||!Array.isArray(c.scopes)||!validScopeSet(c.scopes)||c.scopes.some(s=>!SCOPES.includes(s))||!Number.isSafeInteger(c.grantedAt)||!Number.isSafeInteger(c.expiresAt)||c.expiresAt!==c.grantedAt+TTL||typeof c.revoked!=='boolean'||(c.generation!==undefined&&!/^[a-f0-9]{64}$/.test(c.generation)))throw Error('CONSENT_STORAGE')
   return {consent:c,updateTime:doc.updateTime}
  },
  async put(c:Consent,previous:Stored|null){
   const pre=previous?'currentDocument.updateTime='+encodeURIComponent(previous.updateTime):'currentDocument.exists=false'
   const r=await call(consentPath(c.uid,c.clientId)+'?'+pre,{method:'PATCH',body:JSON.stringify({fields:{payload:{stringValue:JSON.stringify(c)}}})})
   if(r.ok)return true
   if([400,409,412].includes(r.status)){const e=await r.json().catch(()=>null);if(['ALREADY_EXISTS','FAILED_PRECONDITION','ABORTED'].includes(e?.error?.status))return false}
   throw Error('CONSENT_STORAGE')
  }
 }
}
