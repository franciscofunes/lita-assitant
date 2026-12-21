import {createRateLimiter} from '@/lib/ltcMcpRate'
import {stagingGate,isStagingFixture} from '@/lib/ltcMcpStaging'
import {verifyLtcFirebaseToken} from '@/lib/statementAuth'
import {boundedJson,storageAccessToken} from '@/lib/ltcMcpResource'
import {consentConfig,consentStore,parseConsentAction,makeConsent,publicConsent} from '@/lib/ltcMcpConsent'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=30
// Exact first-party HTTPS origins only; never enable arbitrary deploy previews.
const origins=()=>new Set((process.env.LTC_MCP_CONSENT_ORIGINS||'https://llevatuscuentas.vercel.app').split(',').map(v=>v.trim()).filter(v=>/^https:\/\/[^/]+$/.test(v)))
const headers=(origin:string)=>({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Expose-Headers':'Retry-After','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',Vary:'Origin'})
const json=(origin:string,status:number,body:object,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),'Content-Type':'application/json',...extra}})
export async function OPTIONS(req:Request){
 const origin=req.headers.get('origin')||''
 return origins().has(origin)?new Response(null,{status:204,headers:headers(origin)}):new Response(null,{status:403})
}
export async function POST(req:Request){
 const origin=req.headers.get('origin')||''
 if(!origins().has(origin))return new Response(null,{status:403})
 let config:ReturnType<typeof consentConfig>
 try{config=consentConfig()}catch{return json(origin,503,{error:'Integraciones no configuradas.'})}
 if(!config)return json(origin,404,{error:'Integraciones todavía no habilitadas.'})
 try{stagingGate()}catch{return json(origin,503,{error:'Entorno de pruebas no habilitado.'})}
 let rate:Awaited<ReturnType<typeof createRateLimiter>>
 try{
  rate=await createRateLimiter(config)
  const entry=await rate('consent-entry')
  if(!entry.allowed)return json(origin,429,{error:'Demasiadas solicitudes. Reintentá en unos segundos.'},{'Retry-After':String(entry.retryAfter)})
 }catch{return json(origin,503,{error:'Control de solicitudes no disponible.'})}
 let uid:string
 try{uid=await verifyLtcFirebaseToken(req.headers.get('authorization'));if(!/^[A-Za-z0-9_-]{1,128}$/.test(uid))throw Error()}catch{return json(origin,401,{error:'Sesión inválida.'})}
 if(!isStagingFixture(uid))return json(origin,403,{error:'Usuario de prueba no autorizado.'})
 let action:ReturnType<typeof parseConsentAction>
 try{if(!req.headers.get('content-type')?.startsWith('application/json'))throw Error();action=parseConsentAction(await boundedJson(req,4096),config)}catch{return json(origin,400,{error:'Solicitud inválida.'})}
 try{
  const owner=await rate(action.action==='list'?'consent-list':action.action==='authorize'?'consent-authorize':'consent-revoke',uid)
  if(!owner.allowed)return json(origin,429,{error:'Demasiadas solicitudes. Reintentá en unos segundos.'},{'Retry-After':String(owner.retryAfter)})
 }catch{return json(origin,503,{error:'Control de solicitudes no disponible.'})}
 try{
  // Dedicated grant writer credential. Never reuse portfolio reader or push account.
  const access=await storageAccessToken(config,action.action==='list'?'consentRead':'consentWrite')
  const store=consentStore(config,access)
  if(action.action==='list'){
   const rows=await Promise.all(config.allowedClientIds.map(async id=>publicConsent((await store.get(uid,id))?.consent??null,id,config!)))
   return json(origin,200,{connections:rows,remoteEnabled:process.env.LTC_MCP_ENABLED==='true'})
  }
  const existing=await store.get(uid,action.clientId)
  if(action.action==='revoke'){
   if(existing&&!existing.consent.revoked&&!await store.put({...existing.consent,revoked:true},existing))return json(origin,409,{error:'La conexión cambió. Actualizá y reintentá.'})
   return json(origin,200,{connection:publicConsent(null,action.clientId,config)})
  }
  const next=makeConsent(uid,action.clientId,action.scopes,config)
  if(!await store.put(next,existing))return json(origin,409,{error:'La conexión cambió. Actualizá y reintentá.'})
  return json(origin,200,{connection:publicConsent(next,action.clientId,config)})
 }catch{return json(origin,503,{error:'No se pudo consultar o actualizar la autorización.'})}
}
