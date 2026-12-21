import {stagingProjects,stagingCredentials,stagingCredential,type StorageRole} from './ltcMcpStaging.ts'
import {parseScenarioArgs,scenarioResult,scenarioProperties} from './ltcMcpScenario.ts'
import {createSign} from 'node:crypto'
import {liveAnalytics} from './ltcMcpAnalytics.ts'

export const SCOPES=['portfolio:read','portfolio:amounts','portfolio:names','portfolio:history'] as const
export type Scope=typeof SCOPES[number]
export const validScopeSet=(scopes:readonly Scope[])=>Array.isArray(scopes)&&new Set(scopes).size===scopes.length&&scopes.every(s=>SCOPES.includes(s))&&scopes.includes('portfolio:read')&&(!scopes.includes('portfolio:history')||scopes.includes('portfolio:amounts'))
export type Config={resource:string,issuer:string,introspection:string,clientId:string,clientSecret:string,allowedClientIds:string[],project:string,allowedOrigins:string[],consentProject?:string,rateProject?:string,provider?:'ory',oryIntrospectionToken?:string}
export type Grant={uid:string,scopes:Scope[],clientId:string,issuedAt:number,consentGeneration?:string}
type Json=Record<string,unknown>
const obj=(v:unknown):v is Json=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const str=(v:unknown,max=120)=>typeof v==='string'?v.slice(0,max):null
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null
const currency=(v:unknown)=>typeof v==='string'&&/^[A-Z]{3,5}$/.test(v)?v:null
const uidOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
const https=(v:string)=>{const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search)throw Error('CONFIG');return u}
const list=(v:string)=>v.split(',').map(s=>s.trim()).filter(Boolean)
export function remoteConfig(env:NodeJS.ProcessEnv=process.env):Config|null{
 if(env.LTC_MCP_ENABLED!=='true')return null
 const resource=https(env.LTC_MCP_RESOURCE||''),issuer=https(env.LTC_MCP_ISSUER||''),introspection=https(env.LTC_MCP_INTROSPECTION_URL||'')
 if(resource.pathname!=='/api/ltc/mcp'||introspection.origin!==issuer.origin)throw Error('CONFIG')
 const project=(env.FIREBASE_PROJECT_ID||'').trim()
 const clientId=env.LTC_MCP_INTROSPECTION_CLIENT_ID||'',clientSecret=env.LTC_MCP_INTROSPECTION_CLIENT_SECRET||''
 const provider=env.LTC_MCP_PROVIDER==='ory'?'ory' as const:undefined
 const oryIntrospectionToken=env.LTC_MCP_ORY_INTROSPECTION_TOKEN
 if(provider&&(!oryIntrospectionToken||introspection.pathname!=='/admin/oauth2/introspect'))throw Error('CONFIG')
 const staging=env.LTC_MCP_STAGING_ONLY==='true'?stagingProjects(env):undefined
 const allowedClientIds=list(env.LTC_MCP_ALLOWED_CLIENT_IDS||'')
 if(!/^[a-z0-9-]{5,100}$/.test(project)||(!provider&&(!clientId||!clientSecret))||!allowedClientIds.length)throw Error('CONFIG')
 const allowedOrigins=list(env.LTC_MCP_ALLOWED_ORIGINS||'').map(v=>{const u=https(v);if(u.origin!==v)throw Error('CONFIG');return v})
 return {resource:resource.href,issuer:provider?(env.LTC_MCP_ISSUER||'').trim():issuer.href.replace(/\/$/,''),introspection:introspection.href,clientId,clientSecret,allowedClientIds,project,allowedOrigins,...(staging?{consentProject:staging.consentProject,rateProject:staging.rateProject}:{}),...(provider?{provider,oryIntrospectionToken}:{})}
}
export function metadata(config:Config){
 return {resource:config.resource,authorization_servers:[config.issuer],scopes_supported:SCOPES,bearer_methods_supported:['header']}
}
export function grantFromIntrospection(raw:unknown,config:Config,now=Math.floor(Date.now()/1000)):Grant|null{
 // The configured issuer MUST derive firebase_uid from a verified account
 // link and consent, never from a user-editable profile or client parameter.
 if(config.provider==='ory'){
  if(!obj(raw)||raw.token_use!=='access_token'||!obj(raw.ext)||raw.sub!==raw.ext.firebase_uid||typeof raw.ext.ltc_consent_generation!=='string'||!/^[a-f0-9]{64}$/.test(raw.ext.ltc_consent_generation))return null
  const generation=raw.ext.ltc_consent_generation
  const grant=grantFromIntrospection({...raw,firebase_uid:raw.ext.firebase_uid},{...config,provider:undefined},now)
  return grant?{...grant,consentGeneration:generation}:null
 }
 if(!obj(raw)||raw.active!==true||raw.iss!==config.issuer||!uidOk(raw.firebase_uid)||
   typeof raw.sub!=='string'||!raw.sub||typeof raw.client_id!=='string'||!config.allowedClientIds.includes(raw.client_id)||
   !Number.isSafeInteger(raw.iat)||Number(raw.iat)>now||Number(raw.iat)<now-900||
   !Number.isSafeInteger(raw.exp)||Number(raw.exp)<=Number(raw.iat)||Number(raw.exp)<=now||Number(raw.exp)>now+900||
   (raw.nbf!==undefined&&(!Number.isSafeInteger(raw.nbf)||Number(raw.nbf)>now))||
   !(raw.aud===config.resource||(Array.isArray(raw.aud)&&raw.aud.length===1&&raw.aud[0]===config.resource))||
   typeof raw.scope!=='string')return null
 const scopes=SCOPES.filter(s=>(raw.scope as string).split(' ').includes(s))
 if(!validScopeSet(scopes))return null
 return {uid:raw.firebase_uid,scopes,clientId:raw.client_id,issuedAt:Number(raw.iat)}
}
export async function introspect(authorization:string|null,config:Config,request:typeof fetch=fetch):Promise<Grant|null>{
 const match=/^Bearer ([A-Za-z0-9._~+\/=-]{20,4096})$/.exec(authorization||'')
 if(!match)return null
 const basic=Buffer.from(encodeURIComponent(config.clientId)+':'+encodeURIComponent(config.clientSecret)).toString('base64')
 const r=await request(config.introspection,{method:'POST',redirect:'error',cache:'no-store',
  headers:{Authorization:config.provider==='ory'?'Bearer '+config.oryIntrospectionToken:'Basic '+basic,'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
  body:new URLSearchParams({token:match[1],token_type_hint:'access_token'}),signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('AUTH_UNAVAILABLE')
 return grantFromIntrospection(await boundedJson(r,16384),config)
}
export async function boundedJson(request:Request|Response,max:number):Promise<unknown>{
 if(Number(request.headers.get('content-length')||0)>max||!request.body)throw Error('SIZE')
 const reader=request.body.getReader(),chunks:Uint8Array[]=[]
 let size=0
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('SIZE')}chunks.push(value)}
 }finally{reader.releaseLock()}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
const FIELDS=['currency','category','balance','annualRate','rateType','liquidity','institution','name','maturityDate','lastVerifiedAt','rateVerifiedAt'] as const
export type Position={trackingMode?:string|null,principal?:number|null,maxInterestBearingBalance?:number|string|null,interestCalculationBasis?:string|null,currency:string|null,category:string|null,balance:number|null,annualRatePct:number|null,rateType:string|null,liquidity:string|null,institution?:string|null,name?:string|null,maturityDate:string|null,lastVerifiedAt:string|null,rateVerifiedAt:string|null}
const enums=(v:unknown,allowed:string[])=>typeof v==='string'&&allowed.includes(v)?v:null
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z)?$/.test(v)&&Number.isFinite(Date.parse(v))?v:null
function field(value:unknown):unknown{
 if(!obj(value))return null
 if(typeof value.stringValue==='string')return value.stringValue
 if(typeof value.timestampValue==='string')return value.timestampValue
 if(typeof value.doubleValue==='number')return num(value.doubleValue)
 if(typeof value.integerValue==='string'&&/^-?\d+$/.test(value.integerValue)){const n=Number(value.integerValue);return Number.isSafeInteger(n)?n:null}
 return null
}
export function publicPosition(fields:unknown,grant:Grant,analytics=false):Position{
 const f=obj(fields)?fields:{},get=(k:string)=>field(f[k])
 const b=num(get('balance'))
 const p:Position={currency:currency(get('currency')),category:enums(get('category'),['Cuenta remunerada','Plazo fijo','FCI','ETF','Crypto / staking','Cash','Carry trade','Otro']),
  balance:grant.scopes.includes('portfolio:amounts')&&b!==null&&b>=0?b:null,annualRatePct:num(get('annualRate')),
  rateType:enums(typeof get('rateType')==='string'?String(get('rateType')).toUpperCase():null,['TNA','TEA','APY','TIR','VARIABLE','HISTORICAL']),
  liquidity:enums(get('liquidity'),['Inmediata','Inmediato','Diaria','Diario','24 h','48 h','72 h','24 hs','48 hs','72 hs','T+0','T+1','T+2','T+3','Al vencimiento','Vencimiento','Restringida','Bloqueada','A la vista','Mismo día','Rescate 24 h','Rescate 48 h','Rescate 72 h']),
  maturityDate:date(get('maturityDate')),lastVerifiedAt:date(get('lastVerifiedAt')),rateVerifiedAt:date(get('rateVerifiedAt'))}
 if(grant.scopes.includes('portfolio:names')){p.institution=str(get('institution'));p.name=str(get('name'))}
 if(analytics){
  p.trackingMode=enums(get('trackingMode'),['NAV','MATURITY','DAILY_RATE','MANUAL'])
  const basis=get('interestCalculationBasis')
  p.interestCalculationBasis=typeof basis==='string'&&basis.length<=120?basis:null
  if(grant.scopes.includes('portfolio:amounts')){
   const principal=num(get('principal')),cap=get('maxInterestBearingBalance')
   p.principal=principal!==null&&principal>=0?principal:null
   p.maxInterestBearingBalance=typeof cap==='string'&&/^sin tope$/i.test(cap.trim())?'Sin tope':typeof cap==='number'&&Number.isFinite(cap)&&cap>=0?cap:null
  }
 }
 return p
}
export async function readPositions(config:Config,grant:Grant,access:string,request:typeof fetch=fetch,analytics=false):Promise<Position[]>{
 if(!uidOk(grant.uid)||!grant.scopes.includes('portfolio:read'))throw Error('FORBIDDEN')
 const url=new URL('https://firestore.googleapis.com/v1/projects/'+config.project+'/databases/(default)/documents/users/'+encodeURIComponent(grant.uid)+'/portfolioPositions')
 url.searchParams.set('pageSize','201')
 const fields=FIELDS.filter(f=>(f!=='balance'||grant.scopes.includes('portfolio:amounts'))&&(!['name','institution'].includes(f)||grant.scopes.includes('portfolio:names')))
 const analyticsFields=analytics?['trackingMode','interestCalculationBasis',...(grant.scopes.includes('portfolio:amounts')?['principal','maxInterestBearingBalance']:[])]:[]
 ;[...fields,...analyticsFields].forEach(f=>url.searchParams.append('mask.fieldPaths',f))
 const r=await request(url,{headers:{Authorization:'Bearer '+access},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('STORAGE_UNAVAILABLE')
 const body=await boundedJson(r,1024*1024)
 if(!obj(body)||body.nextPageToken||(body.documents!==undefined&&!Array.isArray(body.documents)))throw Error('POSITION_LIMIT')
 const docs=Array.isArray(body.documents)?body.documents:[]
 if(docs.length>200)throw Error('POSITION_LIMIT')
 return docs.map(d=>{if(!obj(d))throw Error('STORAGE_UNAVAILABLE');return publicPosition(d.fields,grant,analytics)})
}
// Dedicated service account only: never fall back to the push/admin account.
export async function storageAccessToken(config:Config,role:StorageRole,request:typeof fetch=fetch,env:NodeJS.ProcessEnv=process.env):Promise<string>{
 // Validate all four principals before any OAuth request, including the separate consent reader/writer.
 stagingCredentials(config,env)
 const credential=stagingCredential(config,role,env)
 return serviceAccessToken(credential.project,credential.raw,request)
}
export async function readOnlyAccessToken(config:Config,request:typeof fetch=fetch):Promise<string>{
 return storageAccessToken(config,'portfolio',request)
}
async function serviceAccessToken(project:string,credential:string,request:typeof fetch=fetch):Promise<string>{
 const raw=JSON.parse(credential||'null')
 if(!obj(raw)||raw.project_id!==project||typeof raw.client_email!=='string'||!raw.client_email.endsWith('@'+project+'.iam.gserviceaccount.com')||typeof raw.private_key!=='string')throw Error('CONFIG')
 const now=Math.floor(Date.now()/1000),b64=(v:object)=>Buffer.from(JSON.stringify(v)).toString('base64url')
 const assertion=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:raw.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+600})
 const signer=createSign('RSA-SHA256');signer.update(assertion)
 const r=await request('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',cache:'no-store',
  headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signer.sign(raw.private_key,'base64url')}),signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('STORAGE_UNAVAILABLE')
 const data=await boundedJson(r,16384)
 if(!obj(data)||typeof data.access_token!=='string')throw Error('STORAGE_UNAVAILABLE')
 return data.access_token
}
export const TOOLS=[
 {name:'portfolio_scenario',description:'Hypothetical same-currency investment allocation or rate changes. Requires amounts. First call mode=list with currency; then use returned revision and asset aliases. Explicit costs required. No execution or writes.',inputSchema:{type:'object',properties:scenarioProperties,required:['mode','currency'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'portfolio_performance',description:'Reconciled recorded-period XIRR, TWR and annualized TWR per current position. Optional hypothetical effective annual benchmark in native currency. Requires explicit history and amounts permissions.',inputSchema:{type:'object',properties:{benchmarkAnnualPct:{type:'number',minimum:-100,maximum:10000}},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'portfolio_history',description:'Recorded movements and reconciled periods of current positions; requires explicit history and amounts permissions. Paginated observations are unverified inputs; no historical return percentage.',inputSchema:{type:'object',properties:{offset:{type:'integer',minimum:0,maximum:1000},limit:{type:'integer',minimum:1,maximum:50}},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'portfolio_analytics',description:'Current recorded rate comparability, gross projections, liquidity, concentration and data quality by native currency; no historical returns or market quotes.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'portfolio_summary',description:'Read current registered position counts and known balances by native currency; no market quotes.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'portfolio_positions',description:'List current registered positions with bounded pagination and granted fields.',inputSchema:{type:'object',properties:{currency:{type:'string',pattern:'^[A-Z]{3,5}$'},offset:{type:'integer',minimum:0,maximum:200},limit:{type:'integer',minimum:1,maximum:20}},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
]
export function parseTool(name:unknown,args:unknown){
 if(name!=='portfolio_summary'&&name!=='portfolio_positions'&&name!=='portfolio_analytics'&&name!=='portfolio_history'&&name!=='portfolio_performance'&&name!=='portfolio_scenario')throw Error('Unknown tool')
 if(!obj(args))throw Error('Invalid arguments')
 if(name==='portfolio_scenario')return {name,currency:null,offset:0,limit:20,benchmarkAnnualPct:null,scenario:parseScenarioArgs(args)}
 if(Object.keys(args).some(k=>!(name==='portfolio_positions'?['currency','offset','limit']:name==='portfolio_history'?['offset','limit']:name==='portfolio_performance'?['benchmarkAnnualPct']:[]).includes(k)))throw Error('Unexpected argument')
 if(args.currency!==undefined&&!currency(args.currency))throw Error('Invalid currency')
 if(args.benchmarkAnnualPct!==undefined&&(typeof args.benchmarkAnnualPct!=='number'||!Number.isFinite(args.benchmarkAnnualPct)||args.benchmarkAnnualPct< -100||args.benchmarkAnnualPct>10000))throw Error('Invalid benchmark')
 const offset=args.offset===undefined?0:args.offset,limit=args.limit===undefined?20:args.limit
 if(!Number.isInteger(offset)||Number(offset)<0||Number(offset)>(name==='portfolio_history'?1000:200)||!Number.isInteger(limit)||Number(limit)<1||Number(limit)>(name==='portfolio_history'?50:20))throw Error('Invalid pagination')
 return {name,currency:currency(args.currency),offset:Number(offset),limit:Number(limit),benchmarkAnnualPct:typeof args.benchmarkAnnualPct==='number'?args.benchmarkAnnualPct:null,scenario:null}
}
export function toolResult(positions:Position[],grant:Grant,parsed:ReturnType<typeof parseTool>){
 if(parsed.name==='portfolio_history'||parsed.name==='portfolio_performance')throw Error('HISTORY_REQUIRES_SEPARATE_READ')
 if(parsed.name==='portfolio_scenario'){if(!parsed.scenario)throw Error('INVALID_SCENARIO');return scenarioResult(positions,grant,parsed.scenario)}
 if(parsed.name==='portfolio_analytics')return liveAnalytics(positions,grant)
 const base={source:'live registered LTC positions; not market verified',readAt:new Date().toISOString(),privacy:{amounts:grant.scopes.includes('portfolio:amounts'),names:grant.scopes.includes('portfolio:names')},interpretation:'Do not combine currencies. Null is unavailable or withheld. These are recorded balances and rates, not audited returns.'}
 if(parsed.name==='portfolio_positions'){
  const items=positions.filter(p=>!parsed.currency||p.currency===parsed.currency)
  return {...base,total:items.length,nextOffset:parsed.offset+parsed.limit<items.length?parsed.offset+parsed.limit:null,items:items.slice(parsed.offset,parsed.offset+parsed.limit)}
 }
 const groups=new Map<string,{currency:string,positionCount:number,knownBalanceCount:number,knownBalanceTotal:number|null}>()
 for(const p of positions){
  if(!p.currency)continue
  const g=groups.get(p.currency)||{currency:p.currency,positionCount:0,knownBalanceCount:0,knownBalanceTotal:null}
  g.positionCount++
  if(p.balance!==null){g.knownBalanceCount++;g.knownBalanceTotal=(g.knownBalanceTotal??0)+p.balance}
  groups.set(p.currency,g)
 }
 return {...base,positionCount:positions.length,unallocatedCurrencyCount:positions.filter(p=>!p.currency).length,currencyTotals:Array.from(groups.values())}
}
