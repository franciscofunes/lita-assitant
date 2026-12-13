import test from 'node:test'
import assert from 'node:assert/strict'
import {performanceResult,validBenchmark} from '../src/lib/ltcMcpPerformance.ts'
import {parseTool,toolResult,TOOLS} from '../src/lib/ltcMcpResource.ts'
import {calculateXirr} from '../src/lib/ltcMcpPerformanceCore.mjs'
const grant={uid:'fixture-a',clientId:'fixture-client',issuedAt:100,scopes:['portfolio:read','portfolio:amounts','portfolio:history']}
const position={id:'PRIVATE-ASSET',currency:'USD',category:'Cuenta remunerada',trackingMode:'DAILY_RATE',balance:1100,name:'PRIVATE-NAME',institution:'PRIVATE-BANK'}
const start='2025-01-01T12:00:00Z',end='2026-01-01T12:00:00Z'
const row=(id,capturedAt,balance,changeType='unclassified',observedEarning=0,extra={})=>({id:'PRIVATE-ROW-'+id,positionId:position.id,currency:'USD',capturedAt,balance,changeType,observedEarning,confirmedEarning:null,cashFlow:null,nav:null,shares:null,...extra})
const simple=[row(1,start,1000),row(2,end,1100,'earning',100,{confirmedEarning:100})]
const result=(p,rows,benchmark=null,g=grant)=>performanceResult({positions:[p],rows},g,benchmark)
const near=(actual,expected)=>assert.ok(typeof actual==='number'&&Math.abs(actual-expected)<1e-7)
test('reconciled annual gain produces XIRR, TWR and same-period hypothetical benchmark',()=>{
 const out=result(position,simple,4),p=out.positions[0]
 assert.equal(p.reconciliationStatus,'reconciled_recorded_period')
 assert.equal(p.periodGain,100);assert.equal(p.durationDays,365)
 near(p.xirr.valuePct,10);near(p.twr.valuePct,10);near(p.annualizedTwr.valuePct,10)
 near(p.benchmark.periodReturnPct,4);near(p.benchmark.differencePercentagePoints,6)
 assert.equal(out.reconciledPositionCount,1);assert.equal(out.xirrAvailableCount,1);assert.equal(out.twrAvailableCount,1)
 assert.doesNotMatch(JSON.stringify(out),/PRIVATE/)
})
test('capital contributions and withdrawals do not count as investment performance',()=>{
 const p={...position,balance:1800}
 const rows=[row(1,start,1000),row(2,'2025-04-01T00:00:00Z',1100,'earning',100,{confirmedEarning:100}),row(3,'2025-07-01T00:00:00Z',2100,'deposit',1000,{cashFlow:1000}),row(4,'2025-10-01T00:00:00Z',2300,'earning',200,{confirmedEarning:200}),row(5,end,1800,'withdrawal',-500,{cashFlow:-500})]
 const r=result(p,rows).positions[0]
 assert.equal(r.periodGain,300);assert.equal(r.capitalFlowCount,2)
 near(r.twr.valuePct,(1.1*2300/2100-1)*100)
 assert.equal(r.xirr.status,'available');assert.equal(r.benchmark,null)
})
test('mixed timing permits a unique dated XIRR but withholds TWR and its benchmark',()=>{
 const p={...position,balance:1510},rows=[row(1,start,1000),row(2,'2025-07-01T00:00:00Z',1510,'mixed',510,{cashFlow:500,confirmedEarning:10}),row(3,end,1510,'earning',0,{confirmedEarning:0})]
 const r=result(p,rows,4).positions[0]
 assert.equal(r.xirr.status,'available');assert.equal(r.mixedFlowCount,1)
 assert.deepEqual(r.twr,{status:'unavailable',valuePct:null,reason:'mixed_flow_timing_unknown'})
 assert.equal(r.annualizedTwr.valuePct,null);assert.equal(r.benchmark,null)
})
test('unreconciled or insufficient history withholds all returns and gain',()=>{
 for(const rows of [[simple[0]], [simple[0],row(2,end,1100,'unclassified',100)], [simple[0],{...simple[1],currency:'ARS'}]]){
  const r=result(position,rows,4).positions[0]
  assert.notEqual(r.reconciliationStatus,'reconciled_recorded_period')
  assert.equal(r.periodGain,null);assert.equal(r.benchmark,null)
  for(const k of ['xirr','twr','annualizedTwr'])assert.equal(r[k].valuePct,null)
 }
})
test('negative NAV returns require verified shares; short and zero opening periods are explicit',()=>{
 const fund={...position,category:'FCI',trackingMode:'NAV',balance:900}
 const rows=[row(1,start,1000,'unclassified',0,{shares:100,nav:10}),row(2,end,900,'valuation',-100,{shares:100,nav:9})]
 const r=result(fund,rows).positions[0]
 near(r.xirr.valuePct,-10);near(r.twr.valuePct,-10)
 assert.equal(result(fund,[rows[0],{...rows[1],shares:90,nav:10}]).positions[0].xirr.valuePct,null)
 const short=result({...position,balance:110},[row(1,start,0),row(2,'2025-01-02T12:00:00Z',100,'deposit',100,{cashFlow:100}),row(3,'2025-01-31T12:00:00Z',110,'earning',10,{confirmedEarning:10})]).positions[0]
 assert.equal(short.shortPeriod,true);assert.equal(short.durationDays,30);assert.equal(short.twr.reason,'zero_opening_subperiod')
 assert.equal(short.xirr.status,'available')
})
test('XIRR rejects ambiguous roots and same-day-only cashflows',()=>{
 assert.equal(calculateXirr([{date:start,amount:-100},{date:end,amount:230},{date:'2027-01-01',amount:-132}]).reason,'ambiguous_cashflows')
 assert.equal(calculateXirr([{date:start,amount:-100},{date:'2025-01-01T23:00:00Z',amount:110}]).valuePct,null)
})
test('history permission is mandatory, names independent, deleted snapshots excluded, currencies not combined',()=>{
 const old={...grant,scopes:['portfolio:read','portfolio:amounts']}
 assert.throws(()=>result(position,simple,4,old),/FORBIDDEN/)
 const other={...position,id:'OTHER-PRIVATE',currency:'ARS',name:'Other name'}
 const out=performanceResult({positions:[position,other],rows:[...simple,{...simple[1],positionId:'DELETED-PRIVATE'}]},grant)
 assert.equal(out.positionCount,2);assert.equal(out.excludedSnapshotCount,1)
 assert.equal(out.xirrAvailableCount,1);assert.equal(out.positions.find(p=>p.currency==='ARS').periodGain,null)
 assert.ok(!('portfolioReturn' in out));assert.doesNotMatch(JSON.stringify(out),/PRIVATE|Other name/)
 assert.equal(result(position,simple,null,{...grant,scopes:[...grant.scopes,'portfolio:names']}).positions[0].name,'PRIVATE-NAME')
})
test('tool schema accepts only bounded numeric manual benchmarks, rejects storage selectors',()=>{
 for(const v of [null,undefined,'4',NaN,Infinity,-100.01,10001])assert.equal(validBenchmark(v),false)
 for(const v of [-100,0,4,10000])assert.equal(validBenchmark(v),true)
 for(const args of [{uid:'other'},{positionId:'id'},{currency:'USD'},{limit:1},{benchmarkAnnualPct:'4'},{benchmarkAnnualPct:null},{benchmarkAnnualPct:Infinity},{benchmarkAnnualPct:-101}])assert.throws(()=>parseTool('portfolio_performance',args))
 assert.equal(parseTool('portfolio_performance',{}).benchmarkAnnualPct,null)
 assert.equal(parseTool('portfolio_performance',{benchmarkAnnualPct:4}).benchmarkAnnualPct,4)
 assert.equal(TOOLS.find(t=>t.name==='portfolio_performance').annotations.readOnlyHint,true)
 assert.throws(()=>toolResult([],grant,parseTool('portfolio_performance',{})),/HISTORY_REQUIRES_SEPARATE_READ/)
 assert.throws(()=>result(position,simple,NaN),/INVALID_BENCHMARK/)
})
