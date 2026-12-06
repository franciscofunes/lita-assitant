import {createHash,timingSafeEqual} from 'node:crypto'
export type Kind='tasks'|'habits'|'finance'|'quote'
export type Candidate={kind:Kind,key:string}
type Item={id:string,type?:string,date?:string,time?:string,remind?:boolean,done?:boolean,weekdays?:number[]}
type Due={id:string,dueDate?:string,status?:string,leadDays?:number,sourceType?:string}
type DayRecord={habitIds?:string[],recurringTaskIds?:string[]}
export const defaultTime='09:00'
export function localSchedule(now:Date){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now)
 const get=(key:string)=>parts.find(p=>p.type===key)?.value||''
 return {day:[get('year'),get('month'),get('day')].join('-'),clock:get('hour')+':'+get('minute')}
}
export function validDay(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
 const ms=Date.parse(value+'T00:00:00Z')
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value
}
export const shift=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
const weekday=(day:string)=>(new Date(day+'T12:00:00Z').getUTCDay()+6)%7+1
const scheduled=(item:Item,day:string)=>validDay(item.date)&&item.date<=day&&Array.isArray(item.weekdays)&&item.weekdays.includes(weekday(day))
const timeOf=(value:unknown)=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)?value:defaultTime
const has=(list:unknown,id:string)=>Array.isArray(list)&&list.includes(id)
const key=(kind:string,id:string,day:string)=>createHash('sha256').update(JSON.stringify([kind,id,day])).digest('hex')
export function dueCandidates(items:Item[],records:Record<string,DayRecord>,finance:Due[],day:string,clock:string,prefs:Record<string,boolean>):Candidate[]{
 if(!validDay(day))return []
 const result:Candidate[]=[],tomorrow=shift(day,1)
 const add=(kind:Kind,id:string,occurrence:string)=>result.push({kind,key:key(kind,id,occurrence)})
 for(const item of items){
  if(item.remind!==true||!validDay(item.date)||!item.id)continue
  if(item.type==='habit'){
   if(prefs.habits&&scheduled(item,day)&&!has(records[day]?.habitIds,item.id)&&clock>=timeOf(item.time))add('habits',item.id,day)
  }else if(prefs.tasks&&['task','event','countdown','recurringTask'].includes(item.type||'')){
   const recurring=item.type==='recurringTask'
   for(const occurrence of [day,tomorrow]){
    const occurs=recurring?scheduled(item,occurrence):item.date===occurrence
    const done=recurring?has(records[occurrence]?.recurringTaskIds,item.id):item.done===true
    if(occurs&&!done&&clock>=(occurrence===day?timeOf(item.time):defaultTime))add('tasks',item.id,occurrence)
   }
  }
 }
 if(prefs.finance&&clock>=defaultTime)for(const item of finance){
  if(!validDay(item.dueDate)||item.status!=='active'||(item.sourceType&&item.sourceType!=='expense'))continue
  const lead=Number.isInteger(item.leadDays)?Math.min(30,Math.max(0,item.leadDays!)):5
  if(item.dueDate>=day&&item.dueDate<=shift(day,lead))add('finance',item.id,item.dueDate)
 }
 if(prefs.quote&&clock>=defaultTime)add('quote','daily',day)
 return Array.from(new Map(result.map(c=>[c.key,c])).values())
}
export function unclaimed(candidates:Candidate[],keys:string[],limit=1000){
 const seen=new Set(keys)
 return candidates.filter(c=>!seen.has(c.key)).slice(0,Math.max(0,limit-keys.length))
}
export function schedulerAuthorized(header:string|null,secret:string|undefined){
 if(!secret||secret.length<32||!header)return false
 const a=createHash('sha256').update(header).digest(),b=createHash('sha256').update('Bearer '+secret).digest()
 return timingSafeEqual(a,b)
}
export function scheduledMessage(token:string,kind:Kind,quote?:string){
 const data=kind==='quote'&&quote?{kind,text:quote}:{kind}
 return {message:{token,data,webpush:{headers:{TTL:'3600',Urgency:'normal'}}}}
}

// A single-field filter avoids scanning completed/unconfigured history.
// A date interval matches the maximum lead time supported by dueCandidates.
export function reminderQueryOptions(collection:string,day:string){
 if(collection==='plannerItems')return {where:{fieldFilter:{field:{fieldPath:'remind'},op:'EQUAL',value:{booleanValue:true}}}}
 if(collection==='notifications')return {
  where:{compositeFilter:{op:'AND',filters:[
   {fieldFilter:{field:{fieldPath:'dueDate'},op:'GREATER_THAN_OR_EQUAL',value:{stringValue:day}}},
   {fieldFilter:{field:{fieldPath:'dueDate'},op:'LESS_THAN_OR_EQUAL',value:{stringValue:shift(day,30)}}}
  ]}},
  orderBy:[{field:{fieldPath:'dueDate'},direction:'ASCENDING'}]
 }
 return {}
}
