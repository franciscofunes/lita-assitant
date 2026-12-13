import test from 'node:test'
import assert from 'node:assert/strict'
import {scenarioResult,parseScenarioArgs,canReadScenario} from '../src/lib/ltcMcpScenario.ts'
import {TOOLS,parseTool,toolResult,publicPosition,readPositions} from '../src/lib/ltcMcpResource.ts'
const now=new Date('2026-12-13T00:00:00Z')
const g={uid:'fixture-a',clientId:'fixture-client',issuedAt:100,scopes:['portfolio:read','portfolio:amounts']}
const full={...g,scopes:[...g.scopes,'portfolio:names']}
const base={currency:'USD',category:'Cuenta remunerada',trackingMode:'DAILY_RATE',balance:1000,principal:null,annualRatePct:2,rateType:'TNA',interestCalculationBasis:'365',maxInterestBearingBalance:'Sin tope',liquidity:'Inmediata',maturityDate:null,lastVerifiedAt:null,rateVerifiedAt:null,name:'Private source',institution:'Private institution A'}
const dest={...base,balance:1000,annualRatePct:6,name:'Private destination',institution:'Private institution B'}
const assets=[base,dest]
const list=(p=assets,grant=g,date=now)=>scenarioResult(p,grant,{currency:'USD',mode:'list'},date)
const common=(p=assets,grant=g)=>({currency:'USD',revision:list(p,grant).revision,sourceId:'asset-001',days:365,oneTimeFee:0,monthlyFee:0})
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7)
test('selection is scoped, explicit and does not expose names or raw identifiers',()=>{
 const view=list()
 assert.equal(view.positions.length,2);assert.equal(view.positions[0].asset,'asset-001')
 assert.equal(view.positions[0].canTransferFrom,true);assert.equal(view.positions[1].canTransferTo,true)
 assert.match(view.revision,/^[a-f0-9]{64}$/);assert.doesNotMatch(JSON.stringify(view),/Private/)
 assert.equal(list(assets,full).positions[0].name,base.name)
 assert.equal(canReadScenario(g),true)
 assert.equal(canReadScenario({...g,scopes:['portfolio:read']}),false)
 assert.throws(()=>list(assets,{...g,scopes:['portfolio:read']}),/FORBIDDEN/)
})
test('same-currency transfer calculates income improvement with no mutations',()=>{
 const frozen=Object.freeze(assets.map(p=>Object.freeze({...p})))
 const out=scenarioResult(frozen,g,{...common(),mode:'transfer',destinationId:'asset-002',amount:500},now)
 assert.equal(out.ok,true);assert.equal(out.comparisonComplete,true)
 near(out.before.grossInterest,80);near(out.after.grossInterest,100)
 near(out.delta.netEndingBalance,20);near(out.after.netProjectedBalance,2100)
 assert.equal(out.after.concentrationPct,null);assert.equal(out.delta.concentrationPercentagePoints,null)
 assert.deepEqual(frozen.map(p=>p.balance),[1000,1000]);assert.doesNotMatch(JSON.stringify(out),/Private/)
 const named=scenarioResult(assets,full,{...common(assets,full),mode:'transfer',destinationId:'asset-002',amount:500},now)
 near(named.before.concentrationPct,50);near(named.after.concentrationPct,75);near(named.delta.concentrationPercentagePoints,25)
})
test('new fixed term stops at maturity; initial fee is not double counted',()=>{
 const spec={...common(),mode:'new',amount:500,oneTimeFee:10,monthlyFee:1,category:'Plazo fijo',name:'Hypothetical fixed',institution:'Hypothetical bank',rate:6,rateType:'TNA',dayBasis:365,termDays:180}
 const out=scenarioResult(assets,g,spec,now)
 assert.equal(out.ok,true);near(out.costs.totalCost,22)
 near(out.after.grossInterest,10+60+490*.06*180/365)
 near(out.after.netProjectedBalance,1990+out.after.grossInterest-12)
 near(out.after.netGain,out.after.grossInterest-22)
 assert.ok(out.after.warnings.includes('stops_at_maturity_no_renewal'))
 assert.doesNotMatch(JSON.stringify(out),/Hypothetical bank|Private/)
})
test('rate change and new capped account reuse LTC projection rules',()=>{
 const r=scenarioResult(assets,g,{...common(),mode:'rate',rate:4,rateType:'TEA'},now)
 assert.equal(r.ok,true);near(r.after.grossInterest,100)
 const out=scenarioResult(assets,g,{...common(),mode:'new',amount:500,category:'Cuenta remunerada',name:'Hypothetical',institution:'Hypothetical bank',rate:10,rateType:'TNA',dayBasis:360,cap:200,liquidity:'24 hs'},now)
 assert.equal(out.ok,true);near(out.after.grossInterest,70+200*.1*365/360)
 assert.ok(out.after.warnings.includes('cap_limits_eligible_balance'))
})
test('stale revisions reject changed values, reorder, changed permissions or UTC day',()=>{
 const spec={...common(),mode:'transfer',destinationId:'asset-002',amount:500}
 for(const changed of [[{...base,balance:999},dest],[dest,base],[{...base,annualRatePct:5},dest]]){
  assert.equal(scenarioResult(changed,g,spec,now).error,'PORTFOLIO_CHANGED')
 }
 assert.equal(scenarioResult(assets,full,spec,now).error,'PORTFOLIO_CHANGED')
 assert.equal(scenarioResult(assets,g,spec,new Date('2026-12-14T00:00:00Z')).error,'PORTFOLIO_CHANGED')
})
test('restricted cash, overspending, cross-currency assets and incomplete coverage cannot produce a misleading result',()=>{
 const locked=[{...base,liquidity:'Restringida'},dest]
 assert.equal(scenarioResult(locked,g,{...common(locked),mode:'transfer',destinationId:'asset-002',amount:500},now).ok,false)
 assert.equal(scenarioResult(assets,g,{...common(),mode:'transfer',destinationId:'asset-002',amount:1001},now).ok,false)
 const mixed=[base,{...dest,currency:'ARS'}]
 assert.equal(scenarioResult(mixed,g,{...common(mixed),mode:'transfer',destinationId:'asset-002',amount:500},now).ok,false)
 const incomplete=[...assets,{...base,category:'FCI',trackingMode:'NAV'}]
 const out=scenarioResult(incomplete,g,{...common(incomplete),mode:'transfer',destinationId:'asset-002',amount:500},now)
 assert.equal(out.ok,true);assert.equal(out.comparisonComplete,false);assert.equal(out.delta.netEndingBalance,null);assert.equal(out.after.netGain,null)
})
test('strict tool inputs require explicit fees and reject arbitrary paths, execution and malformed rates',()=>{
 const good={...common(),mode:'transfer',destinationId:'asset-002',amount:500}
 for(const patch of [{uid:'other'},{path:'users'},{execute:true},{amount:0},{amount:'500'},{amount:1.005},{oneTimeFee:undefined},{monthlyFee:-1},{days:31},{sourceId:'private-id'},{destinationId:'asset-001'},{revision:'stale'},{rate:3}]){
  assert.throws(()=>parseScenarioArgs({...good,...patch}))
 }
 const rateSpec={...common(),mode:'rate',rate:4,rateType:'TNA',dayBasis:365}
 for(const patch of [{dayBasis:undefined},{dayBasis:'365'},{rate:Infinity},{rateType:'TIR'},{rateType:'TEA'}])assert.throws(()=>parseScenarioArgs({...rateSpec,...patch}))
 assert.equal(TOOLS.find(t=>t.name==='portfolio_scenario').annotations.readOnlyHint,true)
 assert.equal(toolResult(assets,g,parseTool('portfolio_scenario',{currency:'USD',mode:'list'})).mode,'list')
 assert.throws(()=>parseTool('portfolio_summary',{mode:'list'}))
})
test('storage uses existing fixed owner path and masked analytics fields for scenario calculations',async()=>{
 const fields={currency:{stringValue:'USD'},category:{stringValue:'Cuenta remunerada'},balance:{integerValue:'1000'},annualRate:{integerValue:'2'},rateType:{stringValue:'TNA'},liquidity:{stringValue:'Inmediata'},maxInterestBearingBalance:{integerValue:'500'},name:{stringValue:'Private source'},notes:{stringValue:'PRIVATE-NOTE'}}
 const rows=await readPositions({project:'fixture-project'},g,'fixture',async(url,init)=>{
  assert.equal(init.method,undefined);assert.equal(init.redirect,'error')
  assert.ok(url.pathname.endsWith('/users/fixture-a/portfolioPositions'))
  assert.ok(url.searchParams.getAll('mask.fieldPaths').includes('maxInterestBearingBalance'))
  for(const key of ['notes','name','institution'])assert.ok(!url.searchParams.getAll('mask.fieldPaths').includes(key))
  return Response.json({documents:[{name:'PRIVATE-RAW-ID',fields}]})
 },true)
 assert.equal(list(rows).positions[0].maxInterestBearingBalance,500)
 assert.doesNotMatch(JSON.stringify(list(rows)),/PRIVATE|Private/)
 assert.equal(publicPosition(fields,g).maxInterestBearingBalance,undefined)
})
