import {boundedJson,type Config,type Grant} from './ltcMcpResource.ts'
import {reconcilePortfolioPeriod} from './ltcMcpReconciliationCore.mjs'
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null
const idOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
const currency=(v:unknown)=>typeof v==='string'&&/^[A-Z]{3,5}$/.test(v)?v:null
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(v)&&Number.isFinite(Date.parse(v))?v:null
const type=(v:unknown)=>typeof v==='string'&&['deposit','withdrawal','earning','mixed','valuation','adjustment','unclassified'].includes(v)?v:'unclassified'
export const canReadHistory=(grant:Grant)=>['portfolio:read','portfolio:amounts','portfolio:history'].every(s=>grant.scopes.includes(s as Grant['scopes'][number]))
function field(f:unknown,k:string):unknown{
 if(!obj(f))return null
 const v=f[k]
 if(!obj(v))return null
 if(typeof v.stringValue==='string')return v.stringValue
 if(typeof v.timestampValue==='string')return v.timestampValue
 if(typeof v.doubleValue==='number')return finite(v.doubleValue)
 if(typeof v.integerValue==='string'&&/^-?\d+$/.test(v.integerValue)&&Number.isSafeInteger(Number(v.integerValue)))return Number(v.integerValue)
 return null
}
type Current={id:string,currency:string|null,balance:number|null,category:string|null,trackingMode:string|null,name?:string|null,institution?:string|null}
type Snapshot={id:string,positionId:string|null,currency:string|null,capturedAt:string|null,balance:number|null,observedEarning:number|null,confirmedEarning:number|null,cashFlow:number|null,changeType:string,nav:number|null,shares:number|null}
const currentFields=['currency','balance','category','trackingMode']
const historyFields=['positionId','currency','capturedAt','balance','observedEarning','confirmedEarning','cashFlow','changeType','nav','shares']
const safeText=(v:unknown)=>typeof v==='string'?v.slice(0,120):null
async function list(config:Config,grant:Grant,access:string,collection:'portfolioPositions'|'portfolioSnapshots',fields:string[],limit:number,request:typeof fetch){
 const parent='projects/'+config.project+'/databases/(default)/documents/users/'+grant.uid+'/'+collection
 const url=new URL('https://firestore.googleapis.com/v1/'+parent)
 url.searchParams.set('pageSize',String(limit+1))
 fields.forEach(f=>url.searchParams.append('mask.fieldPaths',f))
 const r=await request(url,{headers:{Authorization:'Bearer '+access},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('HISTORY_STORAGE')
 const data=await boundedJson(r,2*1024*1024)
 if(!obj(data)||data.nextPageToken||(data.documents!==undefined&&!Array.isArray(data.documents)))throw Error('HISTORY_LIMIT')
 const docs=Array.isArray(data.documents)?data.documents:[]
 if(docs.length>limit)throw Error('HISTORY_LIMIT')
 const seen=new Set<string>()
 return docs.map(d=>{
  if(!obj(d)||typeof d.name!=='string'||!d.name.startsWith(parent+'/')||!obj(d.fields))throw Error('HISTORY_STORAGE')
  const id=d.name.slice(parent.length+1)
  if(!idOk(id)||seen.has(id))throw Error('HISTORY_STORAGE')
  seen.add(id)
  return {id,fields:d.fields}
 })
}
export async function readHistory(config:Config,grant:Grant,access:string,request:typeof fetch=fetch){
 if(!canReadHistory(grant)||!idOk(grant.uid)||!/^[a-z0-9-]{5,100}$/.test(config.project))throw Error('FORBIDDEN')
 const names=grant.scopes.includes('portfolio:names')
 const [current,snapshots]=await Promise.all([
  list(config,grant,access,'portfolioPositions',[...currentFields,...(names?['name','institution']:[])],200,request),
  list(config,grant,access,'portfolioSnapshots',historyFields,1000,request)
 ])
 const positions:Current[]=current.map(({id,fields:f})=>({
  id,currency:currency(field(f,'currency')),balance:finite(field(f,'balance')),category:safeText(field(f,'category')),trackingMode:safeText(field(f,'trackingMode')),
  ...(names?{name:safeText(field(f,'name')),institution:safeText(field(f,'institution'))}:{})
 }))
 const rows:Snapshot[]=snapshots.map(({id,fields:f})=>({
  id,positionId:idOk(field(f,'positionId'))?String(field(f,'positionId')):null,currency:currency(field(f,'currency')),capturedAt:date(field(f,'capturedAt')),
  balance:finite(field(f,'balance')),observedEarning:finite(field(f,'observedEarning')),confirmedEarning:finite(field(f,'confirmedEarning')),cashFlow:finite(field(f,'cashFlow')),
  changeType:type(field(f,'changeType')),nav:finite(field(f,'nav')),shares:finite(field(f,'shares'))
 }))
 return {positions,rows}
}
export function historyResult(input:{positions:Current[],rows:Snapshot[]},grant:Grant,offset=0,limit=20){
 if(!canReadHistory(grant))throw Error('FORBIDDEN')
 if(!Number.isInteger(offset)||offset<0||offset>1000||!Number.isInteger(limit)||limit<1||limit>50)throw Error('INVALID_PAGE')
 const names=grant.scopes.includes('portfolio:names')
 const byId=new Map<string,Snapshot[]>()
 for(const p of input.positions)byId.set(p.id,[])
 let excluded=0
 for(const r of input.rows){const bucket=r.positionId?byId.get(r.positionId):undefined;if(bucket)bucket.push(r);else excluded++}
 const observations:{asset:string,currency:string|null,capturedAt:string|null,recordedChangeType:string,balance:number|null,observedChange:number|null,recordedCashFlow:number|null,recordedInterest:number|null,openingObservation:boolean}[]=[]
 const positions=input.positions.slice().sort((a,b)=>a.id.localeCompare(b.id)).map((p,i)=>{
  const asset='asset-'+String(i+1).padStart(3,'0')
  const rows=byId.get(p.id)??[]
  const r=reconcilePortfolioPeriod(p,rows)
  const verified=r.status==='reconciled_recorded_period'
  const ordered=rows.slice().sort((a,b)=>(Date.parse(a.capturedAt??'')||0)-(Date.parse(b.capturedAt??'')||0)||a.id.localeCompare(b.id))
  ordered.forEach((s,j)=>observations.push({asset,currency:s.currency,capturedAt:s.capturedAt,recordedChangeType:s.changeType,balance:s.balance,observedChange:j===0?null:s.observedEarning,recordedCashFlow:j===0?null:s.cashFlow,recordedInterest:j===0?null:s.confirmedEarning,openingObservation:j===0}))
  return {asset,currency:p.currency,...(names?{name:p.name??null,institution:p.institution??null}:{}),
   status:r.status,observationCount:r.observationCount,periodStart:r.periodStart,periodEnd:r.periodEnd,
   openingBalance:r.openingBalance,closingBalance:r.closingBalance,
   deposits:verified?r.deposits:null,withdrawals:verified?r.withdrawals:null,creditedInterest:verified?r.creditedEarnings:null,valuationChange:verified?r.valuationChange:null,
   periodGain:verified?r.periodGain:null,unexplainedChange:r.unexplainedChange,
   issues:Array.from(new Set(r.issues.map((issue:{code:string})=>issue.code)))}
 })
 observations.sort((a,b)=>(Date.parse(b.capturedAt??'')||0)-(Date.parse(a.capturedAt??'')||0)||a.asset.localeCompare(b.asset))
 return {methodologyVersion:'ltc-reconciliation-1.0.0',asOf:new Date().toISOString(),privacy:{history:true,amounts:true,names},
  positions,excludedSnapshotCount:excluded,observationCount:observations.length,offset,nextOffset:offset+limit<observations.length?offset+limit:null,observations:observations.slice(offset,offset+limit),
  interpretation:'Current positions only; excluded snapshots have no matching current position. Asset aliases are response-local and can change when the portfolio changes. First observations are opening valuations, not flows. Observations are recorded inputs, not independently verified movements. Period gains and classified totals are withheld unless reconciliation succeeds. No aggregation across currencies or periods, no lifetime return, XIRR or TWR. Separate reads may observe concurrent edits; rerun if data changes.'}
}
