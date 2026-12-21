import {createRateLimiter} from '@/lib/ltcMcpRate'
import {stagingGate,isStagingFixture} from '@/lib/ltcMcpStaging'
import {verifyLtcFirebaseToken} from '@/lib/statementAuth'
import {boundedJson,storageAccessToken} from '@/lib/ltcMcpResource'
import {consentStore} from '@/lib/ltcMcpConsent'
import {oryConfig,parseOryAction,inspectChallenge,consentSession,issuerRedirect,oryRequest} from '@/lib/ltcMcpOry'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=30
const headers=(origin:string)=>({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Expose-Headers':'Retry-After','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Origin'})
const json=(origin:string,status:number,body:object,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),'Content-Type':'application/json',...extra}})
export async function OPTIONS(req:Request){
 const origin=req.headers.get('origin')||''
 return origin===process.env.LTC_MCP_ORY_LTC_ORIGIN?new Response(null,{status:204,headers:headers(origin)}):new Response(null,{status:403})
}
export async function POST(req:Request){
 const origin=req.headers.get('origin')||''
 if(!origin||origin!==process.env.LTC_MCP_ORY_LTC_ORIGIN)return new Response(null,{status:403})
 let cfg:ReturnType<typeof oryConfig>
 try{cfg=oryConfig()}catch{return json(origin,503,{error:'Integración no configurada.'})}
 if(!cfg)return json(origin,404,{error:'Integración todavía no habilitada.'})
 try{stagingGate()}catch{return json(origin,503,{error:'Entorno de pruebas no habilitado.'})}
 let rate:Awaited<ReturnType<typeof createRateLimiter>>
 try{
  rate=await createRateLimiter(cfg.config)
  const entry=await rate('ory-entry')
  if(!entry.allowed)return json(origin,429,{error:'Demasiadas solicitudes. Reintentá en unos segundos.'},{'Retry-After':String(entry.retryAfter)})
 }catch{return json(origin,503,{error:'Control de solicitudes no disponible.'})}
 let uid:string
 try{uid=await verifyLtcFirebaseToken(req.headers.get('authorization'),600)}catch{return json(origin,401,{error:'Volvé a iniciar sesión en LTC y reiniciá la conexión desde el asistente.'})}
 if(!isStagingFixture(uid))return json(origin,403,{error:'Usuario de prueba no autorizado.'})
 try{
  const owner=await rate('ory-owner',uid)
  if(!owner.allowed)return json(origin,429,{error:'Demasiadas solicitudes. Reintentá en unos segundos.'},{'Retry-After':String(owner.retryAfter)})
 }catch{return json(origin,503,{error:'Control de solicitudes no disponible.'})}
 let input:ReturnType<typeof parseOryAction>
 try{if(!req.headers.get('content-type')?.startsWith('application/json'))throw Error();input=parseOryAction(await boundedJson(req,8192))}catch{return json(origin,400,{error:'Solicitud inválida.'})}
 try{
  const challenge=await oryRequest(cfg,input.phase,input.challenge)
  const view=inspectChallenge(challenge,input.phase,uid,cfg.config)
  if(input.action==='inspect')return json(origin,200,{phase:input.phase,...view})
  let body:object
  if(input.action==='reject')body={error:'access_denied',error_description:'User denied access'}
  else if(input.phase==='login')body={subject:uid,remember:false}
  else{
   const access=await storageAccessToken(cfg.config,'consentRead')
   const record=await consentStore(cfg.config,access).get(uid,view.clientId)
   body=consentSession(record?.consent??null,uid,view.clientId,view.scopes,cfg.config)
  }
  const result=await oryRequest(cfg,input.phase,input.challenge,input.action,body)
  return json(origin,200,{redirectTo:issuerRedirect(result,cfg.config),issuer:cfg.config.issuer})
 }catch(e){return json(origin,403,{error:e instanceof Error&&e.message==='OWNER_CONSENT_REQUIRED'?'Primero autorizá el cliente y los permisos solicitados desde Portfolio → Integraciones IA; luego reiniciá la conexión.':'No se pudo validar la solicitud de conexión. Reiniciá el flujo desde el asistente.'})}
}
