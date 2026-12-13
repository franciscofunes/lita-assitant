import test from 'node:test'
import assert from 'node:assert/strict'
import {publicPosition,readPositions,parseTool,toolResult,TOOLS} from '../src/lib/ltcMcpResource.ts'
import {liveAnalytics} from '../src/lib/ltcMcpAnalytics.ts'
const now=new Date('2026-12-13T00:00:00Z')
const grant=(...scopes)=>({uid:'fixture-a',clientId:'fixture-client',issuedAt:0,scopes:['portfolio:read',...scopes]})
const all=grant('portfolio:amounts','portfolio:names')
const base={currency:'USD',category:'Cuenta remunerada',balance:1000,annualRatePct:5,rateType:'TNA',liquidity:'Inmediata',maturityDate:null,lastVerifiedAt:'2026-12-01',rateVerifiedAt:'2026-10-01',institution:'Example Bank',maxInterestBearingBalance:'Sin tope',interestCalculationBasis:'365'}
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8)
test('current projections respect day basis, caps, effective annual rates and maturity',()=>{
 const rows=[{...base,maxInterestBearingBalance:500,interestCalculationBasis:'360'},
 {...base,currency:'ARS',balance:2000,rateType:'TEA',annualRatePct:10},
 {...base,category:'Plazo fijo',balance:1000,principal:900,annualRatePct:4,maturityDate:'2027-01-12',liquidity:'Al vencimiento'}]
 const out=liveAnalytics(rows,all,now)
 const usd=out.currencies.find(c=>c.currency==='USD'),ars=out.currencies.find(c=>c.currency==='ARS')
 close(usd.annualGrossInterest,500*.05*365/360+900*.04*30/365)
 close(usd.monthlyGrossInterest,500*.05*(365/12)/360+900*.04*30/365)
 close(ars.annualGrossInterest,200)
 close(ars.monthlyGrossInterest,2000*Math.expm1(Math.log1p(.1)/12))
 assert.equal(usd.maturitySchedule[0].daysToMaturity,30)
 assert.equal(usd.immediateLiquidityPct,50)
 assert.ok(usd.quality.projectionWarnings.includes('cap_limits_eligible_balance'))
 assert.ok(usd.quality.projectionWarnings.includes('stops_at_maturity_no_renewal'))
})
test('fund returns, missing rates and invalid maturity are not projected; coverage is explicit',()=>{
 const out=liveAnalytics([base,{...base,category:'FCI',trackingMode:'NAV',annualRatePct:25},{...base,annualRatePct:null},{...base,category:'Plazo fijo',principal:1000,maturityDate:'2025-01-01'}],all,now).currencies[0]
 assert.equal(out.knownBalanceTotal,4000)
 assert.equal(out.projectedPositionCount,1)
 assert.equal(out.projectionCoveragePct,25)
 close(out.annualGrossInterest,50)
 assert.ok(out.quality.projectionWarnings.includes('fund_return_not_contractual_rate'))
 assert.ok(out.quality.projectionWarnings.includes('maturity_passed'))
 assert.ok(out.quality.projectionWarnings.includes('missing_or_invalid_rate'))
 assert.equal(out.quality.rateVerificationStale,4)
})
test('scope combinations independently mask amounts, names and derived concentration',()=>{
 const rows=[base,{...base,balance:3000,institution:'Other bank'}]
 const full=liveAnalytics(rows,all,now).currencies[0]
 assert.equal(full.largestInstitutionSharePct,75)
 assert.equal(full.hhi,6250)
 const noNames=liveAnalytics(rows,grant('portfolio:amounts'),now).currencies[0]
 assert.equal(noNames.concentration,null)
 assert.equal(noNames.hhi,null)
 assert.equal(noNames.annualGrossInterest,200)
 assert.doesNotMatch(JSON.stringify(noNames),/Example Bank|Other bank/)
 const hidden=liveAnalytics(rows,grant('portfolio:names'),now).currencies[0]
 for(const k of ['knownBalanceTotal','knownBalanceCount','projectedPositionCount','annualGrossInterest','monthlyGrossInterest','projectionCoveragePct','coveredBalanceAnnualYieldPct','immediateLiquidityPct','concentration','largestInstitutionSharePct','hhi'])assert.equal(hidden[k],null)
 assert.ok(hidden.liquidity.every(x=>x.balance===null))
 assert.equal(hidden.comparableRateCount,2)
 assert.deepEqual(hidden.quality.projectionWarnings,[])
 assert.doesNotMatch(JSON.stringify(hidden),/Example Bank|Other bank/)
})
test('incomplete institution or balance data never claims complete concentration',()=>{
 const out=liveAnalytics([base,{...base,institution:null},{...base,balance:null}],all,now).currencies[0]
 assert.equal(out.knownBalanceCount,2)
 assert.equal(out.hhi,null)
 assert.equal(out.largestInstitutionSharePct,null)
 assert.equal(out.knownBalanceTotal,2000)
})
const fields={currency:{stringValue:'USD'},category:{stringValue:'Cuenta remunerada'},balance:{integerValue:'1000'},annualRate:{integerValue:'5'},rateType:{stringValue:'TNA'},trackingMode:{stringValue:'DAILY_RATE'},principal:{integerValue:'900'},maxInterestBearingBalance:{integerValue:'500'},interestCalculationBasis:{stringValue:'360'},institution:{stringValue:'Private bank'},notes:{stringValue:'SECRET-NOTE'}}
test('analytics reads only fixed owner path and granted extra fields; original position output unchanged',async()=>{
 const requests=[]
 const fetcher=async(url,init)=>{requests.push(url);assert.equal(init.method,undefined);return Response.json({documents:[{name:'SECRET-ID',fields}]})}
 const config={project:'fixture-project'}
 const hidden=await readPositions(config,grant(), 'fixture-token',fetcher,true)
 const masked=requests[0].searchParams.getAll('mask.fieldPaths')
 assert.ok(masked.includes('trackingMode'))
 for(const field of ['balance','principal','maxInterestBearingBalance','name','institution','notes'])assert.ok(!masked.includes(field))
 assert.equal(hidden[0].balance,null)
 assert.equal(hidden[0].principal,undefined)
 assert.equal(hidden[0].maxInterestBearingBalance,undefined)
 const full=await readPositions(config,all,'fixture-token',fetcher,true)
 assert.equal(full[0].maxInterestBearingBalance,500)
 assert.equal(full[0].principal,900)
 assert.equal(full[0].interestCalculationBasis,'360')
 assert.ok(requests.every(u=>u.pathname.endsWith('/users/fixture-a/portfolioPositions')))
 assert.doesNotMatch(JSON.stringify(full),/SECRET/)
 assert.equal(publicPosition(fields,all).principal,undefined)
})
test('tool has no user-selected IDs, dates, currency or write arguments',()=>{
 assert.equal(TOOLS.find(t=>t.name==='portfolio_analytics').annotations.readOnlyHint,true)
 for(const args of [{uid:'other'},{currency:'USD'},{days:90},{path:'users'},{limit:1}])assert.throws(()=>parseTool('portfolio_analytics',args))
 const result=toolResult([base],all,parseTool('portfolio_analytics',{}))
 assert.equal(result.methodologyVersion,'ltc-current-1.0.0')
 assert.equal(result.currencies.length,1)
})
