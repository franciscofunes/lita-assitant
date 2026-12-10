import {NextRequest} from 'next/server'
import {verifyLtcFirebaseToken} from '@/lib/statementAuth'
import {isAllowedLtcAdviceOrigin} from '@/lib/ltcAdvice'
import {hashPushKey,validDeviceId,validPushToken,parsePushPreferences,pushConfiguration,pushAccessToken,firestorePushClient,consumePushRate,deviceFields,updateDevicePreferences,publicDevice,sendPushTest} from '@/lib/ltcPush'

export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=30
const headers=(origin:string)=>({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',Vary:'Origin'})
const json=(origin:string,status:number,body:object)=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),'Content-Type':'application/json'}})
export async function OPTIONS(req:NextRequest){
 const origin=req.headers.get('origin')||''
 return isAllowedLtcAdviceOrigin(origin)?new Response(null,{status:204,headers:headers(origin)}):new Response(null,{status:403})
}
export async function POST(req:NextRequest){
 const origin=req.headers.get('origin')||''
 if(!isAllowedLtcAdviceOrigin(origin))return new Response(null,{status:403})
 let uid:string
 try{uid=await verifyLtcFirebaseToken(req.headers.get('authorization'))}catch{return json(origin,401,{error:'Sesión inválida.'})}
 let body:any
 try{
   if(Number(req.headers.get('content-length')||0)>8192)throw Error()
   const raw=await req.text();if(new TextEncoder().encode(raw).byteLength>8192)throw Error()
   body=JSON.parse(raw)
   if(!body||typeof body!=='object'||!['register','status','preferences','test','revoke'].includes(body.action))throw Error()
   const keys=body.action==='register'?['action','token','preferences']:body.action==='preferences'?['action','deviceId','preferences']:['action','deviceId']
   if(Object.keys(body).some(k=>!keys.includes(k)))throw Error()
   if(body.action==='register'){if(!validPushToken(body.token))throw Error();parsePushPreferences(body.preferences)}
   else if(!validDeviceId(body.deviceId))throw Error()
   if(body.action==='preferences')parsePushPreferences(body.preferences)
 }catch{return json(origin,400,{error:'Solicitud inválida.'})}
 let config:ReturnType<typeof pushConfiguration>
 try{config=pushConfiguration()}catch{return json(origin,503,{error:'El servidor de notificaciones aún no está configurado.'})}
 try{
   const access=await pushAccessToken(config),store=firestorePushClient(config.project,access)
   const deviceId=body.action==='register'?hashPushKey(body.token):body.deviceId
   const path='ltcPushDevices/'+deviceId,existing=await store.get(path)
   const owner=existing?.fields?.uid?.stringValue
   if(body.action==='register'){
     if(existing&&owner!==uid)return json(origin,409,{error:'Esta suscripción pertenece a otra cuenta. Volvé a activar el dispositivo.'})
     if(!await consumePushRate(store,uid,false))return json(origin,429,{error:'Demasiadas solicitudes. Intentá más tarde.'})
     const prefs=parsePushPreferences(body.preferences)
     if(!await store.put(path,deviceFields(uid,body.token,prefs),existing))return json(origin,409,{error:'La suscripción cambió. Reintentá.'})
     return json(origin,200,{enabled:true,deviceId,preferences:prefs})
   }
   if(!existing||owner!==uid)return json(origin,404,{error:'Suscripción no encontrada.'})
   if(body.action==='status')return json(origin,200,publicDevice(existing))
   if(body.action==='preferences'){
     if(!await consumePushRate(store,uid,false))return json(origin,429,{error:'Demasiadas solicitudes. Intentá más tarde.'})
     const prefs=parsePushPreferences(body.preferences)
     if(!await store.put(path,updateDevicePreferences(existing,prefs),existing))return json(origin,409,{error:'La suscripción cambió. Reintentá.'})
     return json(origin,200,{enabled:true,deviceId,preferences:prefs})
   }
   if(body.action==='revoke'){
     if(!await store.remove(path,existing))return json(origin,409,{error:'La suscripción cambió. Reintentá.'})
     return json(origin,200,{enabled:false})
   }
   if(!await consumePushRate(store,uid,true))return json(origin,429,{error:'Máximo tres pruebas por hora.'})
   const token=existing.fields?.token?.stringValue
   if(!validPushToken(token))return json(origin,409,{error:'Suscripción inválida.'})
   console.info('[ltc-push] test requested')
   const result=await sendPushTest(config.project,access,token)
   if(result==='expired'){
     await store.remove(path,existing)
     return json(origin,410,{error:'La suscripción venció. Volvé a activarla.'})
   }
   console.info('[ltc-push] test accepted by FCM')
   return json(origin,200,{accepted:true})
 }catch(error){
   const code=error instanceof Error?error.message:''
   const failures:Record<string,string>={
    PUSH_IAM_DENIED:'La cuenta de servicio de Lita no tiene permiso para enviar mensajes FCM. Revisá Firebase Cloud Messaging API Admin.',
    PUSH_API_DISABLED:'La API de Firebase Cloud Messaging no está habilitada en Google Cloud.',
    PUSH_WEB_AUTH:'Firebase no pudo autenticar el envío web. Revisá la configuración VAPID.',
    PUSH_SENDER_MISMATCH:'La suscripción pertenece a otro proyecto de Firebase. Desactivá y volvé a activar este dispositivo.',
    PUSH_RATE_LIMIT:'Firebase limitó temporalmente los envíos. Reintentá más tarde.',
    PUSH_SEND_FAILED:'Firebase rechazó la notificación de prueba.',
    PUSH_AUTH_UNAVAILABLE:'Lita no pudo autenticarse con Firebase.',
    PUSH_STORAGE:'No se pudo consultar o guardar la suscripción en Firebase.'
   }
   const known=Object.prototype.hasOwnProperty.call(failures,code)
   console.warn('[ltc-push] request failed',body.action,known?code:'UNKNOWN')
   return json(origin,502,{code:known?code:'PUSH_UNAVAILABLE',error:known?failures[code]:'No se pudo procesar la notificación.'})
 }
}
