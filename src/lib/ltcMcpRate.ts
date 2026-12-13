import {createHmac} from 'node:crypto'
import {boundedJson,serviceAccessToken,type Config} from './ltcMcpResource.ts'

// Conservative fixed UTC-minute limits for the isolated staging client.
// The pre-auth buckets are shared across all callers of each endpoint;
// unverified callers cannot choose document keys or create extra buckets.
export const RATE_LIMITS={
 'mcp-entry':60,'consent-entry':30,'ory-entry':30,
 'mcp-owner':30,'mcp-tool':10,'consent-list':15,
 'consent-authorize':5,'consent-revoke':15,'ory-owner':20
} as const
export type RateKind=keyof typeof RATE_LIMITS
type Counter={window:number,count:number,updateTime:string}
type NextCounter={window:number,count:number,expiresAt:string}
type Store={get:(key:string)=>Promise<Counter|null>,put:(key:string,next:NextCounter,previous:Counter|null)=>Promise<boolean>}
const ENTRY=new Set<RateKind>(['mcp-entry','consent-entry','ory-entry'])
const obj=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const integer=(v:unknown)=>obj(v)&&typeof v.integerValue==='string'&&/^\d+$/.test(v.integerValue)&&Number.isSafeInteger(Number(v.integerValue))?Number(v.integerValue):null
export const RATE_DATABASE='mcp-rate-staging'
export function rateKey(kind:RateKind,secret:string,uid?:string){
 if(!Object.prototype.hasOwnProperty.call(RATE_LIMITS,kind)||!/^[a-f0-9]{64}$/.test(secret))throw Error('RATE_CONFIG')
 if(ENTRY.has(kind)?uid!==undefined:typeof uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(uid))throw Error('RATE_IDENTITY')
 // No raw token, IP, UID, client-supplied identifier or financial field stored.
 return createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(['ltc-mcp-rate-v1',kind,uid??null])).digest('hex')
}
export async function consumeRate(store:Store,key:string,kind:RateKind,now=Date.now()){
 const limit=RATE_LIMITS[kind]
 if(!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(now)||now<0||!Object.prototype.hasOwnProperty.call(RATE_LIMITS,kind))throw Error('RATE_CONFIG')
 const window=Math.floor(now/60000)
 const retryAfter=Math.max(1,Math.ceil(((window+1)*60000-now)/1000))
 for(let attempt=0;attempt<4;attempt++){
  const previous=await store.get(key)
  if(previous&&(!Number.isSafeInteger(previous.window)||previous.window<0||!Number.isSafeInteger(previous.count)||previous.count<1||previous.count>limit||previous.window>window))throw Error('RATE_STORAGE')
  const count=previous?.window===window?previous.count:0
  if(count>=limit)return {allowed:false,retryAfter}
  // A stable bucket is reused every minute; TTL is cleanup only, never the reset.
  const next={window,count:count+1,expiresAt:new Date((window+1)*60000+7*86400000).toISOString()}
  if(await store.put(key,next,previous))return {allowed:true,retryAfter:0}
 }
 // Unknown commit outcome or sustained contention must not permit a read.
 throw Error('RATE_CONTENTION')
}
export function firestoreRateStore(config:Config,access:string,request:typeof fetch=fetch,signal=AbortSignal.timeout(4000)):Store{
 if(!/^[a-z0-9-]{5,100}$/.test(config.project)||config.consentDatabase===RATE_DATABASE||!access)throw Error('RATE_CONFIG')
 const root='https://firestore.googleapis.com/v1/projects/'+config.project+'/databases/'+RATE_DATABASE+'/documents/ltcMcpRate/'
 const call=(key:string,init:RequestInit={},query='')=>{
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('RATE_CONFIG')
  return request(root+key+query,{...init,headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},cache:'no-store',redirect:'error',signal})
 }
 return {
  async get(key){
   const r=await call(key)
   if(r.status===404)return null
   if(!r.ok)throw Error('RATE_STORAGE')
   const doc=await boundedJson(r,4096)
   if(!obj(doc)||!obj(doc.fields)||typeof doc.updateTime!=='string'||!Number.isFinite(Date.parse(doc.updateTime)))throw Error('RATE_STORAGE')
   const window=integer(doc.fields.window),count=integer(doc.fields.count)
   if(window===null||count===null)throw Error('RATE_STORAGE')
   return {window,count,updateTime:doc.updateTime}
  },
  async put(key,next,previous){
   const query=previous?'?currentDocument.updateTime='+encodeURIComponent(previous.updateTime):'?currentDocument.exists=false'
   const r=await call(key,{method:'PATCH',body:JSON.stringify({fields:{
    window:{integerValue:String(next.window)},count:{integerValue:String(next.count)},expiresAt:{timestampValue:next.expiresAt}
   }})},query)
   if(r.ok){await r.body?.cancel();return true}
   if([400,404,409,412].includes(r.status)){
    const error=await boundedJson(r,4096).catch(()=>null)
    if(obj(error)&&obj(error.error)&&(['ALREADY_EXISTS','FAILED_PRECONDITION','ABORTED'].includes(String(error.error.status))||(!!previous&&error.error.status==='NOT_FOUND')))return false
   }
   throw Error('RATE_STORAGE')
  }
 }
}
function serviceEmail(raw:string|undefined){
 const account:unknown=JSON.parse(raw||'null')
 if(!obj(account)||typeof account.client_email!=='string'||!account.client_email)throw Error('RATE_CONFIG')
 return account.client_email
}
export async function createRateLimiter(config:Config,env:NodeJS.ProcessEnv=process.env){
 const secret=env.LTC_MCP_RATE_HMAC_KEY||'',credential=env.LTC_MCP_RATE_SERVICE_ACCOUNT_JSON
 if(env.LTC_MCP_RATE_DATABASE!==RATE_DATABASE||config.consentDatabase!=='mcp-consent-staging'||!/^[a-f0-9]{64}$/.test(secret))throw Error('RATE_CONFIG')
 const email=serviceEmail(credential)
 for(const other of [env.LTC_MCP_READ_SERVICE_ACCOUNT_JSON,env.LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON,env.LTC_PUSH_SERVICE_ACCOUNT_JSON]){
  if(other&&serviceEmail(other)===email)throw Error('RATE_CONFIG')
 }
 const access=await serviceAccessToken(config,credential)
 // Each stage has its own bounded storage deadline; the access token is reused
 // only within this HTTP request. No per-instance quota fallback.
 return (kind:RateKind,uid?:string)=>consumeRate(firestoreRateStore(config,access),rateKey(kind,secret,uid),kind)
}
