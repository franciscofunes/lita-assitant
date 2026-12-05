import { NextRequest } from 'next/server'
import { verifyLtcFirebaseToken } from '@/lib/statementAuth'
import { isAllowedLtcAdviceOrigin } from '@/lib/ltcAdvice'
import { getProviderAttemptOrder, resolveProviderAuthToken } from '@/lib/aiProviders'
import { quoteDay, previousDays, fallbackQuote, cleanQuote, quoteContext } from '@/lib/dailyQuote'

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
   // Atomic create-only reservation: never call a model unless this request wins.
   // Persist a usable local phrase first, even if the function is interrupted.
   const claim=await call(path+'?currentDocument.exists=false',{method:'PATCH',body:JSON.stringify(fields(fallback,'local','pending'))})
   if(!claim.ok){
     const winner=await call(path)
     if(winner.ok)return json(origin,200,read(await winner.json()))
     throw Error('claim')
   }
   const reserved=await claim.json()
   let text=fallback,source='local'
   try{
     const query=call(root+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery:{from:[{collectionId:'plannerItems'}],select:{fields:[{fieldPath:'type'},{fieldPath:'done'}]},limit:300}}})})
     const records=previousDays(day).map(date=>call(root+'/plannerDays/'+date+'?mask.fieldPaths=habitIds&mask.fieldPaths=recurringTaskIds'))
     const [itemsResponse,...dayResponses]=await Promise.all([query,...records])
     if(!itemsResponse.ok||dayResponses.some(r=>!r.ok&&r.status!==404))throw Error('context')
     const rows=await itemsResponse.json()
     if(!Array.isArray(rows))throw Error('context')
     const days=await Promise.all(dayResponses.map(async r=>r.ok?(await r.json()).fields||{}:{}))
     const context=quoteContext(rows.map(row=>row.document?.fields||{}),days)
     const provider=getProviderAttemptOrder()[0]
     if(provider){
       const token=await resolveProviderAuthToken(provider)
       if(token){
         const result=await fetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{...provider.headers,Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),cache:'no-store',body:JSON.stringify({model:provider.model,messages:[{role:'system',content:'Escribí UNA frase motivadora original, cálida y no paternalista, en español rioplatense, de 20 a 180 caracteres. Usá los conteos solo como orientación temática; no menciones cantidades ni datos personales, no inventes logros ni atribuyas citas, no des consejos financieros o médicos ni generes culpa o presión. Si no hay actividad, ofrecé ánimo general. Devolvé solo la frase.'},{role:'user',content:JSON.stringify({day,activity:context})}],max_tokens:100,temperature:0.8})})
         if(result.ok){
           const payload=await result.json()
           const generated=cleanQuote(payload.choices?.[0]?.message?.content)
           if(generated){text=generated;source='ai'}
         }
       }
     }
   }catch{/* no private context logged; keep local fallback */}
   // Only the reservation's winner may finalize; never overwrite a newer document.
   if(typeof reserved.updateTime!=='string')throw Error('reservation')
   const saved=await call(path+'?currentDocument.updateTime='+encodeURIComponent(reserved.updateTime),{method:'PATCH',body:JSON.stringify(fields(text,source,'ready'))})
   if(saved.ok)return json(origin,200,read(await saved.json()))
   const winner=await call(path)
   if(winner.ok)return json(origin,200,read(await winner.json()))
   throw Error('save')
 }catch{return json(origin,503,{day,text:fallback,source:'local',pending:false,error:'No se pudo guardar la frase.'})}
}
