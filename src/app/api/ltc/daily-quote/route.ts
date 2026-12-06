import { NextRequest } from 'next/server'
import { verifyLtcFirebaseToken } from '@/lib/statementAuth'
import { isAllowedLtcAdviceOrigin } from '@/lib/ltcAdvice'
import { quoteDay, fallbackQuote, cleanQuote } from '@/lib/dailyQuote'
import { recommendedQuote, favoritesFromFields } from '@/lib/quoteCatalog'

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
 const authorization=req.headers.get('authorization')
 let uid:string
 try{uid=await verifyLtcFirebaseToken(authorization)}catch{return json(origin,401,{error:'Sesión inválida.'})}
 try{
  if(Number(req.headers.get('content-length')||0)>256)throw Error()
  const raw=await req.text()
  if(new TextEncoder().encode(raw).byteLength>256)throw Error()
  const body=JSON.parse(raw)
  if(body?.personalize!==true||Object.keys(body).length!==1)throw Error()
 }catch{return json(origin,400,{error:'Se requiere activar la personalización.'})}
 const day=quoteDay(), fallback=fallbackQuote(uid,day)
 const project=(process.env.FIREBASE_PROJECT_ID||process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID||'').trim().replace(/^["']([a-z0-9-]{5,100})["']$/,'$1')
 const root='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/users/'+encodeURIComponent(uid)
 const path=root+'/plannerQuotes/'+day
 const call=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{Authorization:authorization!,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(4000)})
 const fields=(text:string,source:string,state:string)=>({fields:{text:{stringValue:text},source:{stringValue:source},state:{stringValue:state}}})
 const read=(doc:any)=>{
   const f=doc?.fields
   const text=cleanQuote(f?.text?.stringValue)||fallback
   return {day,text,source:f?.source?.stringValue==='ai'?'ai':'local',pending:f?.state?.stringValue==='pending'}
 }
 try{
   const existing=await call(path)
   if(existing.ok)return json(origin,200,read(await existing.json()))
   if(existing.status!==404)throw Error('read')
   // Favorites are private, verified-UID scoped. A missing or not-yet-deployed
   // preference rule safely falls back to editorial rotation.
   let selected=fallback
   try{
     const prefs=await call(root+'/plannerQuotePreferences/favorites')
     if(prefs.ok)selected=recommendedQuote(day,uid,favoritesFromFields((await prefs.json()).fields)).text
   }catch{/* editorial fallback */}
   // Atomic reservation, shared with push. The chosen quote is already usable.
   const claim=await call(path+'?currentDocument.exists=false',{method:'PATCH',body:JSON.stringify(fields(selected,'local','pending'))})
   if(!claim.ok){
     const winner=await call(path)
     if(winner.ok)return json(origin,200,read(await winner.json()))
     throw Error('claim')
   }
   const reserved=await claim.json()
   if(typeof reserved.updateTime!=='string')throw Error('reservation')
   const saved=await call(path+'?currentDocument.updateTime='+encodeURIComponent(reserved.updateTime),{method:'PATCH',body:JSON.stringify(fields(selected,'local','ready'))})
   if(saved.ok)return json(origin,200,read(await saved.json()))
   const winner=await call(path)
   if(winner.ok)return json(origin,200,read(await winner.json()))
   throw Error('save')
 }catch{return json(origin,503,{day,text:fallback,source:'local',pending:false,error:'No se pudo guardar la frase.'})}
}
