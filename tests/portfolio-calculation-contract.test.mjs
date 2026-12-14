import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import * as analytics from '../src/lib/ltcMcpAnalyticsCore.mjs'
import * as reconciliation from '../src/lib/ltcMcpReconciliationCore.mjs'
import * as performance from '../src/lib/ltcMcpPerformanceCore.mjs'
import * as scenario from '../src/lib/ltcMcpScenarioCore.mjs'
import {liveAnalytics} from '../src/lib/ltcMcpAnalytics.ts'
import {performanceResult} from '../src/lib/ltcMcpPerformance.ts'
import {scenarioResult} from '../src/lib/ltcMcpScenario.ts'
import {checkContract,generateCores} from '../scripts/portfolio-calculation-contract.mjs'
const upstream=process.env.LTC_CONTRACT_CHECKOUT
if(!upstream)throw Error('Set LTC_CONTRACT_CHECKOUT to the reviewed LTC checkout')
const dir=mkdtempSync(join(tmpdir(),'ltc-contract-'))
const names=['portfolioPublishedReturns','portfolioAnalytics','portfolioMovement','portfolioReconciliation','portfolioHistoricalReturns','portfolioScenario']
const source=Object.fromEntries(names.map(n=>[n,readFileSync(resolve(upstream,'src/utils',n+'.js'),'utf8')]))
// Node ESM needs explicit extensions; preserve every calculation statement.
for(const [n,s] of Object.entries(source)){
 writeFileSync(join(dir,n+'.mjs'),s.replace(/(from\s+['"]\.\/)(portfolio[A-Za-z]+)(['"])/g,'$1$2.mjs$3'))
}
const load=n=>import(pathToFileURL(join(dir,n+'.mjs')).href)
const [ua,ur,up,us]=await Promise.all(['portfolioAnalytics','portfolioReconciliation','portfolioHistoricalReturns','portfolioScenario'].map(load))
const now=new Date('2026-12-13T00:00:00Z')
const base={id:'asset-001',currency:'USD',category:'Cuenta remunerada',trackingMode:'DAILY_RATE',balance:1000,annualRate:5,rateType:'TNA',interestCalculationBasis:'365',maxInterestBearingBalance:'Sin tope',liquidity:'Inmediata',institution:'Bank A',name:'Account A',lastVerifiedAt:'2026-12-12',rateVerifiedAt:'2026-12-12'}
const cases=[base,{...base,interestCalculationBasis:'360',maxInterestBearingBalance:500},{...base,rateType:'TEA',annualRate:10},{...base,rateType:'APY',annualRate:7},{...base,category:'Plazo fijo',trackingMode:'MATURITY',principal:900,maturityDate:'2027-01-12',liquidity:'Al vencimiento'},{...base,category:'FCI',trackingMode:'NAV',annualRate:30},{...base,annualRate:null},{...base,balance:null},{...base,interestCalculationBasis:'360 o 365'},{...base,maxInterestBearingBalance:null},{...base,category:'Cash',annualRate:0},{...base,category:'Plazo fijo',principal:1000,maturityDate:'2025-01-01'}]
const g={uid:'fixture-a',clientId:'fixture-client',scopes:['portfolio:read','portfolio:amounts','portfolio:names','portfolio:history']}
const remote=p=>({...p,annualRatePct:p.annualRate,maturityDate:p.maturityDate??null,principal:p.principal??null})
const row=(n,date,balance,changeType='unclassified',observedEarning=0,extra={})=>({id:'row-'+n,positionId:base.id,currency:'USD',capturedAt:date,balance,changeType,observedEarning,confirmedEarning:null,cashFlow:null,nav:null,shares:null,...extra})
const start='2025-01-01T12:00:00Z',end='2026-01-01T12:00:00Z'
const records=[row(1,start,1000),row(2,'2025-07-01T12:00:00Z',1510,'mixed',510,{cashFlow:500,confirmedEarning:10}),row(3,end,1510,'earning',0,{confirmedEarning:0})]
const near=(a,b)=>{if(a===null||b===null)assert.equal(a,b);else assert.ok(Math.abs(a-b)<1e-7,'numeric parity mismatch')}
test('manifest and generated engines match exactly; generator rejects changed imports',()=>{
 assert.deepEqual(checkContract(process.cwd(),resolve(upstream)),{sourceCount:6,coreCount:4})
 assert.throws(()=>generateCores({...source,portfolioScenario:source.portfolioScenario.replace("from './portfolioAnalytics';","from './renamedAnalytics';")}),/anchor changed/)
})
test('rate normalization, day basis, caps, maturity, funds and missing values are identical',()=>{
 for(const p of cases){
  assert.deepEqual(analytics.normalizePortfolioRate(p),ua.normalizePortfolioRate(p))
  assert.deepEqual(analytics.classifyPortfolioLiquidity(p,now),ua.classifyPortfolioLiquidity(p,now))
  for(const days of [0,30,90,180,365,365/12])assert.deepEqual(analytics.projectPortfolioPosition(p,days,now),ua.projectPortfolioPosition(p,days,now))
 }
})
test('aggregate current analytics MCP wrapper matches the LTC currency metrics',()=>{
 const assets=cases.map((p,i)=>({...p,id:'asset-'+String(i+1).padStart(3,'0'),currency:i%3===0?'ARS':'USD',institution:i%2?'Bank B':'Bank A'}))
 const expected=ua.buildPortfolioAnalytics(assets,[],now).currencies
 const actual=liveAnalytics(assets.map(remote),g,now).currencies
 for(const a of actual){
  const b=expected.find(p=>p.currency===a.currency)
  for(const [x,y] of [['knownBalanceTotal','balance'],['projectionCoveragePct','projectedBalanceCoveragePct'],['annualGrossInterest','annualGrossInterest'],['monthlyGrossInterest','monthlyGrossInterest'],['immediateLiquidityPct','immediateLiquidityPct'],['largestInstitutionSharePct','largestInstitutionSharePct'],['hhi','hhi']])near(a[x],b[y])
  assert.equal(a.knownBalanceCount,b.knownBalanceCount)
 }
})
test('historical reconciliation, ambiguous flows, TWR/XIRR and benchmark match independent sources',()=>{
 const p={...base,balance:1510}
 const scenarios=[[p,records],[p,[records[0]]],[p,[records[0],{...records[1],changeType:'unclassified'}]],[{...p,balance:1100},[row(1,start,1000),row(2,end,1100,'earning',100,{confirmedEarning:100})]],[{...base,category:'FCI',trackingMode:'NAV',balance:900},[row(1,start,1000,'unclassified',0,{nav:10,shares:100}),row(2,end,900,'valuation',-100,{nav:9,shares:100})]]]
 for(const [position,rows] of scenarios){
  assert.deepEqual(reconciliation.reconcilePortfolioPeriod(position,rows),ur.reconcilePortfolioPeriod(position,rows))
  const expected=up.buildPositionHistoricalReturns(position,rows)
  assert.deepEqual(performance.buildPositionHistoricalReturns(position,rows),expected)
  assert.deepEqual(performance.compareHistoricalBenchmark(expected,4),up.compareHistoricalBenchmark(expected,4))
  const actual=performanceResult({positions:[position],rows},g,4).positions[0]
  for(const k of ['periodGain','durationDays','reconciliationStatus','xirr','twr','annualizedTwr','shortPeriod'])assert.deepEqual(actual[k],expected[k])
 }
})
test('scenario transfers, rates, term and cap match LTC core and remote wrapper',()=>{
 const p=[base,{...base,id:'asset-002',name:'Account B',institution:'Bank B',annualRate:7}]
 const common={currency:'USD',sourceId:'asset-001',days:365,oneTimeFee:10,monthlyFee:1}
 const specs=[{...common,mode:'transfer',destinationId:'asset-002',amount:500},{...common,mode:'rate',rate:4,rateType:'TEA'},{...common,mode:'new',category:'Plazo fijo',name:'New',institution:'Bank C',amount:500,rate:6,rateType:'TNA',dayBasis:360,termDays:180},{...common,mode:'new',category:'Cuenta remunerada',name:'New',institution:'Bank C',amount:500,rate:6,rateType:'TNA',dayBasis:365,cap:200,liquidity:'24 hs'},{...common,mode:'transfer',destinationId:'asset-002',amount:2000}]
 for(const spec of specs){
  const expected=us.simulatePortfolioScenario(p,spec,now)
  assert.deepEqual(scenario.simulatePortfolioScenario(p,spec,now),expected)
  const positions=p.map(remote),view=scenarioResult(positions,g,{mode:'list',currency:'USD'},now)
  const actual=scenarioResult(positions,g,{...spec,revision:view.revision},now)
  assert.equal(actual.ok,expected.ok)
  if(expected.ok)for(const k of ['before','after','costs','delta','comparisonComplete'])assert.deepEqual(actual[k],expected[k])
 }
})
test.after(()=>rmSync(dir,{recursive:true,force:true}))
