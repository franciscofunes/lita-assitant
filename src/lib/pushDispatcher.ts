import {randomUUID} from 'node:crypto'
import {pushConfiguration,pushAccessToken,firestorePushClient,validDeviceId,validPushToken} from './ltcPush'
import {localSchedule,shift,dueCandidates,unclaimed,scheduledMessage} from './pushSchedule'
import type {Kind} from './pushSchedule'
type V=any
const str=(v:V)=>typeof v?.stringValue==='string'?v.stringValue:''
const num=(v:V)=>Number(v?.integerValue??v?.doubleValue)
const bool=(v:V)=>v?.booleanValue===true
const arr=(v:V):V[]=>Array.isArray(v?.arrayValue?.values)?v.arrayValue.values:[]
const stringArray=(v:V):string[]=>arr(v).map(str).filter(Boolean)
const sv=(v:string)=>({stringValue:v}),iv=(v:number)=>({integerValue:String(v)})
const list=(v:string[])=>({arrayValue:{values:v.map(sv)}})
const deviceBatch=6
const leaseMs=120000
const controlPath='ltcPushControl/dispatcher'
const idOf=(d:V)=>String(d.name||'').split('/').pop()||''
const fields=(d:V)=>d?.fields||{}
export async function dispatchPush(now=new Date()){
 const config=pushConfiguration(),access=await pushAccessToken(config),store=firestorePushClient(config.project,access)
 const root='https://firestore.googleapis.com/v1/projects/'+config.project+'/databases/(default)/documents'
 const resource='projects/'+config.project+'/databases/(default)/documents'
 const call=(url:string,init:RequestInit={})=>fetch(url,{...init,headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},signal:AbortSignal.timeout(5000),cache:'no-store'})
 async function query(parent:string,collection:string,selection:string[],limit:number,cursor?:string):Promise<V[]>{
  const structuredQuery:any={from:[{collectionId:collection}],select:{fields:selection.map(fieldPath=>({fieldPath}))},orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit}
  if(cursor)structuredQuery.startAt={values:[{referenceValue:resource+'/'+collection+'/'+cursor}],before:false}
  const response=await call(root+(parent?'/'+parent:'')+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery})})
  if(!response.ok)throw Error('DISPATCH_QUERY')
  const rows=await response.json()
  if(!Array.isArray(rows))throw Error('DISPATCH_QUERY')
  return rows.filter(row=>row.document).map(row=>row.document)
 }
 async function getDay(parent:string,day:string){
  const response=await call(root+'/'+parent+'/plannerDays/'+day+'?mask.fieldPaths=habitIds&mask.fieldPaths=recurringTaskIds')
  if(response.status===404)return {}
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
  await Promise.all(devices.map(async device=>{
   const id=idOf(device),f=fields(device),uid=str(f.uid),token=str(f.token),prefs=f.preferences?.mapValue?.fields||{}
   if(!validDeviceId(id)||!uid||uid.length>128||uid.includes('/')||!validPushToken(token)||!(num(f.updatedAtMs)>=start-90*86400000))return
   const preferences={tasks:bool(prefs.tasks),habits:bool(prefs.habits),finance:bool(prefs.finance)}
   if(!Object.values(preferences).some(Boolean))return
   try{
    const parent='users/'+encodeURIComponent(uid),tomorrow=shift(day,1)
    const [items,todayRecord,tomorrowRecord,finance]=await Promise.all([
      preferences.tasks||preferences.habits?query(parent,'plannerItems',['type','date','time','remind','done','weekdays'],300):Promise.resolve([]),
      preferences.tasks||preferences.habits?getDay(parent,day):Promise.resolve({}),
      preferences.tasks?getDay(parent,tomorrow):Promise.resolve({}),
      preferences.finance?query(parent,'notifications',['dueDate','status','leadDays','sourceType'],300):Promise.resolve([])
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
    for(const kind of kinds){
     try{
      const r=await call('https://fcm.googleapis.com/v1/projects/'+config.project+'/messages:send',{method:'POST',body:JSON.stringify(scheduledMessage(token,kind as Kind))})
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
