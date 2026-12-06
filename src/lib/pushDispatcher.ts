import {randomUUID} from 'node:crypto'
import {pushConfiguration,pushAccessToken,firestorePushClient,validDeviceId,validPushToken} from './ltcPush'
import {localSchedule,shift,dueCandidates,unclaimed,scheduledMessage,reminderQueryOptions} from './pushSchedule'
import type {Kind} from './pushSchedule'
import {getPushDailyQuote,quoteContext,previousDays} from './pushDailyQuote'
import {fallbackQuote} from './dailyQuote'
import {getProviderAttemptOrder,resolveProviderAuthToken} from './aiProviders'
type V=any
const str=(v:V)=>typeof v?.stringValue==='string'?v.stringValue:''
const num=(v:V)=>Number(v?.integerValue??v?.doubleValue)
const bool=(v:V)=>v?.booleanValue===true
const arr=(v:V):V[]=>Array.isArray(v?.arrayValue?.values)?v.arrayValue.values:[]
const stringArray=(v:V):string[]=>arr(v).map(str).filter(Boolean)
const sv=(v:string)=>({stringValue:v}),iv=(v:number)=>({integerValue:String(v)})
const list=(v:string[])=>({arrayValue:{values:v.map(sv)}})
// Spark-first: bound each hourly sweep. Larger installations need an indexed queue.
const deviceBatch=2
const leaseMs=120000
const controlPath='ltcPushControl/dispatcher'
const idOf=(d:V)=>String(d.name||'').split('/').pop()||''
const fields=(d:V)=>d?.fields||{}
export async function dispatchPush(now=new Date()){
 const config=pushConfiguration(),access=await pushAccessToken(config),store=firestorePushClient(config.project,access)
 const root='https://firestore.googleapis.com/v1/projects/'+config.project+'/databases/(default)/documents'
 const resource='projects/'+config.project+'/databases/(default)/documents'
 const call=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},signal:AbortSignal.timeout(5000),cache:'no-store'})
 async function query(parent:string,collection:string,selection:string[],limit:number,cursor?:string,options:Record<string,unknown>={}):Promise<V[]>{
  const structuredQuery:any={from:[{collectionId:collection}],select:{fields:selection.map(fieldPath=>({fieldPath}))},orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit,...options}
  if(cursor)structuredQuery.startAt={values:[{referenceValue:resource+'/'+collection+'/'+cursor}],before:false}
  const response=await call(root+(parent?'/'+parent:'')+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery})})
  if(response.status===429)throw Error('FIRESTORE_QUOTA')
  if(!response.ok)throw Error('DISPATCH_QUERY')
  const rows=await response.json()
  if(!Array.isArray(rows))throw Error('DISPATCH_QUERY')
  return rows.filter(row=>row.document).map(row=>row.document)
 }
 async function getDay(parent:string,day:string){
  const response=await call(root+'/'+parent+'/plannerDays/'+day+'?mask.fieldPaths=habitIds&mask.fieldPaths=recurringTaskIds')
  if(response.status===404)return {}
  if(response.status===429)throw Error('FIRESTORE_QUOTA')
  if(!response.ok)throw Error('DISPATCH_DAY')
  const f=fields(await response.json())
  return {habitIds:stringArray(f.habitIds),recurringTaskIds:stringArray(f.recurringTaskIds)}
 }
 const previous=await store.get(controlPath),control=fields(previous),start=now.getTime()
 if(num(control.leaseUntil)>start)return {busy:true,scanned:0,accepted:0,failed:0}
 const lease=randomUUID(),cursor=str(control.cursor)
 if(!await store.put(controlPath,{cursor:sv(cursor),lease:sv(lease),leaseUntil:iv(start+leaseMs)},previous))return {busy:true,scanned:0,accepted:0,failed:0}
 let next=cursor,scanned=0,accepted=0,failed=0
 try{
  const {day,clock}=localSchedule(now)
  const devices=await query('','ltcPushDevices',['uid','token','updatedAtMs','preferences'],deviceBatch,validDeviceId(cursor)?cursor:undefined)
  const shared=new Map<string,Promise<any>>()
  function once<T>(key:string,load:()=>Promise<T>):Promise<T>{
   if(!shared.has(key))shared.set(key,load());return shared.get(key) as Promise<T>
  }
  await Promise.all(devices.map(async device=>{
   const id=idOf(device),f=fields(device),uid=str(f.uid),token=str(f.token),prefs=f.preferences?.mapValue?.fields||{}
   if(!validDeviceId(id)||!uid||uid.length>128||uid.includes('/')||!validPushToken(token)||!(num(f.updatedAtMs)>=start-90*86400000))return
   const preferences={tasks:bool(prefs.tasks),habits:bool(prefs.habits),finance:bool(prefs.finance),quote:bool(prefs.quote)}
   if(!Object.values(preferences).some(Boolean))return
   try{
    const parent='users/'+encodeURIComponent(uid),tomorrow=shift(day,1)
    const [items,todayRecord,tomorrowRecord,finance]=await Promise.all([
      preferences.tasks||preferences.habits?once(uid+':reminders',()=>query(parent,'plannerItems',['type','date','time','remind','done','weekdays'],300,undefined,reminderQueryOptions('plannerItems',day))):Promise.resolve([]),
      preferences.tasks||preferences.habits?once(uid+':day:'+day,()=>getDay(parent,day)):Promise.resolve({}),
      preferences.tasks?once(uid+':day:'+tomorrow,()=>getDay(parent,tomorrow)):Promise.resolve({}),
      preferences.finance&&clock>='09:00'?once(uid+':finance',()=>query(parent,'notifications',['dueDate','status','leadDays','sourceType'],300,undefined,reminderQueryOptions('notifications',day))):Promise.resolve([])
    ])
    const candidates=dueCandidates(items.map(d=>{const f=fields(d);return {id:idOf(d),type:str(f.type),date:str(f.date),time:str(f.time),remind:bool(f.remind),done:bool(f.done),weekdays:arr(f.weekdays).map(num)}}),{[day]:todayRecord,[tomorrow]:tomorrowRecord},finance.map(d=>{const f=fields(d);return {id:idOf(d),dueDate:str(f.dueDate),status:str(f.status),leadDays:num(f.leadDays),sourceType:str(f.sourceType)}}),day,clock,preferences)
    if(!candidates.length)return
    const path='ltcPushDispatch/'+id
    const state=await store.get(path),old=fields(state)
    const keys=str(old.day)===day?stringArray(old.keys):[]
    const pending=unclaimed(candidates,keys)
    if(!pending.length)return
    // Check device still belongs to same owner and preferences have not changed.
    const current=await store.get('ltcPushDevices/'+id)
    if(!current||current.updateTime!==device.updateTime)return
    // Durable CAS reservation BEFORE FCM. Ambiguous failures are not retried
    // that day: prefer missed reminders to duplicate delivery on lock screens.
    if(!await store.put(path,{day:sv(day),keys:list([...keys,...pending.map(c=>c.key)])},state))return
    const kinds=Array.from(new Set(pending.map(c=>c.kind)))
    const stillAllowed=async()=>{const latest=await store.get('ltcPushDevices/'+id);return !!latest&&latest.updateTime===current.updateTime}
    const loadQuote=async()=>getPushDailyQuote({store,uid,day,personalize:bool(prefs.quotePersonalize),stillAllowed,
     context:async()=>{
      const [rows,...records]=await Promise.all([once(uid+':quote-context',()=>query(parent,'plannerItems',['type','done'],300)),...previousDays(day).map(async date=>{
       const r=await call(root+'/'+parent+'/plannerDays/'+date+'?mask.fieldPaths=habitIds&mask.fieldPaths=recurringTaskIds');if(r.status===404)return {};if(!r.ok)throw Error('QUOTE_CONTEXT');return fields(await r.json())
      })]);return quoteContext(rows.map(fields),records)
     },
     generate:async activity=>{
      const provider=getProviderAttemptOrder()[0];if(!provider)return null
      const auth=await resolveProviderAuthToken(provider);if(!auth)return null
      const r=await fetch(provider.baseUrl+'/chat/completions',{method:'POST',headers:{...provider.headers,Authorization:'Bearer '+auth,'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),cache:'no-store',body:JSON.stringify({model:provider.model,messages:[{role:'system',content:'Escribí UNA frase motivadora original y cálida, en español rioplatense, de 20 a 180 caracteres. Usá los conteos solo como orientación temática. No menciones cantidades, nombres, datos personales, hábitos concretos ni logros inventados. No des consejos financieros o médicos. Sin atribuciones, culpa ni presión. Devolvé solo la frase.'},{role:'user',content:JSON.stringify({day,activity})}],max_tokens:100,temperature:0.8})});if(!r.ok)return null;return (await r.json()).choices?.[0]?.message?.content
     }})
    for(const kind of kinds){
     try{
      const quote=kind==='quote'?await loadQuote().catch(()=>fallbackQuote(uid,day)):undefined
      if(!await stillAllowed())break
      const r=await call('https://fcm.googleapis.com/v1/projects/'+config.project+'/messages:send',{method:'POST',body:JSON.stringify(scheduledMessage(token,kind as Kind,quote))})
      if(r.ok){accepted++;continue}
      failed++
      const error=await r.json().catch(()=>null)
      if(error?.error?.details?.some((d:V)=>d?.errorCode==='UNREGISTERED')){await store.remove('ltcPushDevices/'+id,current);break}
     }catch{failed++}
    }
   }catch{failed++}
  }))
  scanned=devices.length
  next=devices.length===deviceBatch?idOf(devices[devices.length-1]):''
  return {busy:false,scanned,accepted,failed}
 }finally{
  const state=await store.get(controlPath)
  if(str(fields(state).lease)===lease)await store.put(controlPath,{cursor:sv(next),lease:sv(''),leaseUntil:iv(0)},state)
 }
}
