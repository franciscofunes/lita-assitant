import {canReadHistory,type readHistory} from './ltcMcpHistory.ts'
import type {Grant} from './ltcMcpResource.ts'
import {buildPositionHistoricalReturns,compareHistoricalBenchmark} from './ltcMcpPerformanceCore.mjs'
type HistoryInput=Awaited<ReturnType<typeof readHistory>>
export const validBenchmark=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=-100&&v<=10000
type Metric={status:string,valuePct:number|null,reason:string|null}
function metric(value:Metric):Metric{
 if(value.status==='available'&&typeof value.valuePct==='number'&&Number.isFinite(value.valuePct))return {status:'available',valuePct:value.valuePct,reason:null}
 return {status:'unavailable',valuePct:null,reason:value.status==='available'?'root_out_of_range':value.reason??'unavailable'}
}
export function performanceResult(input:HistoryInput,grant:Grant,benchmarkAnnualPct:number|null=null){
 if(!canReadHistory(grant))throw Error('FORBIDDEN')
 if(benchmarkAnnualPct!==null&&!validBenchmark(benchmarkAnnualPct))throw Error('INVALID_BENCHMARK')
 const names=grant.scopes.includes('portfolio:names')
 const groups=new Map<string,HistoryInput['rows']>()
 for(const p of input.positions)groups.set(p.id,[])
 let excludedSnapshotCount=0
 for(const row of input.rows){
  const group=row.positionId?groups.get(row.positionId):undefined
  if(group)group.push(row);else excludedSnapshotCount++
 }
 const positions=input.positions.slice().sort((a,b)=>a.id.localeCompare(b.id)).map((p,index)=>{
  const result=buildPositionHistoricalReturns(p,groups.get(p.id)??[])
  const xirr=metric(result.xirr),twr=metric(result.twr),annualizedTwr=metric(result.annualizedTwr)
  const comparison=benchmarkAnnualPct!==null&&twr.status==='available'?compareHistoricalBenchmark(result,benchmarkAnnualPct):null
  const benchmark=comparison&&Number.isFinite(comparison.periodReturnPct)&&Number.isFinite(comparison.differencePercentagePoints)?{
   annualEffectivePct:benchmarkAnnualPct,periodReturnPct:comparison.periodReturnPct,differencePercentagePoints:comparison.differencePercentagePoints
  }:null
  return {asset:'asset-'+String(index+1).padStart(3,'0'),currency:p.currency,...(names?{name:p.name??null,institution:p.institution??null}:{}),
   periodStart:result.periodStart,periodEnd:result.periodEnd,durationDays:result.durationDays,observationCount:result.observationCount,
   periodGain:typeof result.periodGain==='number'&&Number.isFinite(result.periodGain)?result.periodGain:null,reconciliationStatus:result.reconciliationStatus,
   capitalFlowCount:result.capitalFlowCount,mixedFlowCount:result.mixedFlowCount,shortPeriod:result.shortPeriod,
   xirr,twr,annualizedTwr,benchmark}
 })
 return {methodologyVersion:'ltc-performance-1.0.0',asOf:new Date().toISOString(),privacy:{history:true,amounts:true,names},benchmarkAnnualPct,
  positionCount:positions.length,reconciledPositionCount:positions.filter(p=>p.reconciliationStatus==='reconciled_recorded_period').length,
  xirrAvailableCount:positions.filter(p=>p.xirr.status==='available').length,twrAvailableCount:positions.filter(p=>p.twr.status==='available').length,
  excludedSnapshotCount,positions,interpretation:'Recorded periods of current positions only. XIRR is a money-weighted annualized rate (ACT/365, UTC dates); ambiguous roots are withheld. TWR links recorded subperiod valuations assuming classified capital movements occur at the end of their subperiod; mixed flow timing and zero opening denominators preclude TWR. Short periods under 90 days can annualize to misleadingly large rates. User-entered benchmark is a hypothetical effective annual reference in each position native currency, not a market index or quote. No aggregate return across different assets, periods or currencies; no fees, taxes or FX adjustment beyond recorded balances. Aliases are response-local. Separate storage reads can observe concurrent edits.'}
}
