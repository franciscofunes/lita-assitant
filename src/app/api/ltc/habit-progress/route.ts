import {NextRequest} from 'next/server'
import {verifyLtcFirebaseToken} from '@/lib/statementAuth'
import {isAllowedLtcAdviceOrigin} from '@/lib/ltcAdvice'
import {habitProgressStore} from '@/lib/habitProgress'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=30
const headers=(origin:string)=>({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'private, no-store',Vary:'Origin','X-Content-Type-Options':'nosniff'})
const json=(origin:string,status:number,data:object)=>new Response(JSON.stringify(data),{status,headers:{...headers(origin),'Content-Type':'application/json'}})
export async function OPTIONS(req:NextRequest){
 const origin=req.headers.get('origin')||''
 return isAllowedLtcAdviceOrigin(origin)?new Response(null,{status:204,headers:headers(origin)}):new Response(null,{status:403})
}
const hits=new Map<string,number[]>()
export async function POST(req:NextRequest){
 const origin=req.headers.get('origin')||''
 if(!isAllowedLtcAdviceOrigin(origin))return new Response(null,{status:403})
 let uid:string
 try{uid=await verifyLtcFirebaseToken(req.headers.get('authorization'))}catch{return json(origin,401,{error:'Sesión inválida.'})}
 // Never accept a user ID, path or query from the client.
 if(uid.includes('/')||uid==='.'||uid==='..')return json(origin,401,{error:'Sesión inválida.'})
 let includeHistory=false
 try{
  if(Number(req.headers.get('content-length')||0)>512)throw Error()
  const raw=await req.text();if(raw.length>512)throw Error()
  const input=JSON.parse(raw)
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='includeHistory')||typeof input.includeHistory!=='boolean')throw Error()
  includeHistory=input.includeHistory
 }catch{return json(origin,400,{error:'Solicitud inválida.'})}
 const now=Date.now(),recent=(hits.get(uid)||[]).filter(t=>now-t<60000)
 if(hits.size>=500)for(const [key,times] of Array.from(hits.entries()))if(!times.some(t=>now-t<60000))hits.delete(key)
 if(recent.length>=20||(hits.size>=500&&!hits.has(uid)))return json(origin,429,{error:'Demasiadas consultas. Reintentá en un momento.'})
 hits.set(uid,[...recent,now])
 try{
  const store=await habitProgressStore(uid)
  return json(origin,200,await store.readProgress(includeHistory))
 }catch{console.warn('[habit-progress] unavailable');return json(origin,503,{error:'No se pudo consultar tu progreso. Reintentá más tarde.'})}
}
