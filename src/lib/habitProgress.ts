import {pushConfiguration,pushAccessToken} from './ltcPush'
import {awardId,progressAfter,publicHabitAssessment, type Award} from './habitScoring'
import type {Challenge} from './habitChallenges'
type Value={stringValue?:string,integerValue?:string}
type Doc={fields?:Record<string,Value>,updateTime?:string}
const string=(value:string):Value=>({stringValue:value})
const integer=(value:number):Value=>({integerValue:String(value)})
const count=(v:Value|undefined)=>{const n=Number(v?.integerValue||0);if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_PROGRESS');return n}
export async function habitProgressStore(uid:string){
 const config=pushConfiguration(),access=await pushAccessToken(config)
 const root='projects/'+config.project+'/databases/(default)/documents/'
 const url='https://firestore.googleapis.com/v1/'+root
 const owner='users/'+encodeURIComponent(uid)
 const call=(path:string,init:RequestInit={})=>fetch((path.startsWith(':')?url.slice(0,-1):url)+path,{...init,headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(5000)})
 const get=async(path:string):Promise<Doc|null>=>{const response=await call(path);if(response.status===404)return null;if(!response.ok){console.warn('[habit-progress] firestore read status',response.status);throw Error('PROGRESS_STORAGE')}return response.json()}
 const summaryPath=owner+'/plannerHabitProgress/summary'
 const receiptPath=(c:Challenge)=>owner+'/plannerHabitAwards/'+awardId(c.habitId,c.day)
 const challengeKey=(c:Challenge)=>c.frequency+'-'+c.period
 const readAward=async(c:Challenge)=>{
  const doc=await get(receiptPath(c)),f=doc?.fields
  if(!f||f.challengeKey?.stringValue!==challengeKey(c))return null
  const xp=count(f.xp),base=count(f.base),bonus=count(f.bonus)
  if(base!==10||bonus>10||xp!==base+bonus)return null
  return {xp,base,bonus}
 }
 const save=async(c:Challenge,updateTime:string,award:Award)=>{
  const awardPath=receiptPath(c)
  const challengePath=owner+'/plannerHabitChallenges/'+c.habitId+'/entries/'+challengeKey(c)
  for(let attempt=0;attempt<3;attempt++){
   const [existing,summary]=await Promise.all([get(awardPath),get(summaryPath)])
   // A different frequency on the same habit/day can still complete without additional XP.
   const challengeWrite={update:{name:root+challengePath,fields:Object.fromEntries(Object.entries(c).map(([k,v])=>[k,string(v)]))},currentDocument:{updateTime}}
   const writes:object[]=[challengeWrite]
   if(!existing){
    const previous={xp:count(summary?.fields?.xp),completed:count(summary?.fields?.completed),weekly:count(summary?.fields?.weekly)}
    const next=progressAfter(previous,award,c.frequency)
    writes.push({update:{name:root+awardPath,fields:{habitId:string(c.habitId),day:string(c.day),challengeKey:string(challengeKey(c)),xp:integer(award.xp),base:integer(award.base),bonus:integer(award.bonus),version:integer(award.version),...(award.rubric?{assessmentKind:string(c.mode==='quiz'?'knowledge':'response_quality')}:{}),rubric:string(JSON.stringify(award.rubric)),...(award.evidence?{evidence:string(JSON.stringify(award.evidence))}:{})}},currentDocument:{exists:false}})
    writes.push({update:{name:root+summaryPath,fields:{xp:integer(next.xp),completed:integer(next.completed),weekly:integer(next.weekly)}},currentDocument:summary?{updateTime:summary.updateTime}:{exists:false}})
   }
   const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})})
   if(response.ok)return {saved:true,newlyAwarded:!existing,award:existing?await readAward(c):{xp:award.xp,base:award.base,bonus:award.bonus}}
   const error=await response.json().catch(()=>null)
   if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(error?.error?.status)){console.warn('[habit-progress] firestore commit status',response.status);throw Error('PROGRESS_STORAGE')}
   // Another request may have completed the challenge. Never overwrite it.
   const current=await get(challengePath)
   if(current?.updateTime!==updateTime)return {saved:false,newlyAwarded:false,award:null}
  }
  throw Error('PROGRESS_CONFLICT')
 }
 const readProgress=async(includeHistory=false)=>{
  const summary=await get(summaryPath)
  const progress={xp:count(summary?.fields?.xp),completed:count(summary?.fields?.completed),weekly:count(summary?.fields?.weekly)}
  if(!includeHistory)return {progress}
  const response=await call(owner+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery:{from:[{collectionId:'plannerHabitAwards'}],orderBy:[{field:{fieldPath:'day'},direction:'DESCENDING'}],limit:20,select:{fields:['habitId','day','challengeKey','xp','base','bonus','version','rubric','assessmentKind'].map(fieldPath=>({fieldPath}))}}})})
  if(!response.ok){console.warn('[habit-progress] firestore history status',response.status);throw Error('PROGRESS_STORAGE')}
  const rows=await response.json() as {document?:Doc}[]
  const awards=rows.flatMap(row=>{const entry=publicHabitAssessment(row.document?.fields);return entry?[entry]:[]})
  if(!summary&&awards.length)throw Error('INVALID_PROGRESS')
  return {progress,awards}
 }
 return {readAward,save,readProgress}
}
