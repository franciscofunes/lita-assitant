import {normalizePortfolioRate,projectPortfolioPosition,classifyPortfolioLiquidity} from './ltcMcpAnalyticsCore.mjs'
import type {Position,Grant} from './ltcMcpResource.ts'
const DAY=86400000
const dateAge=(value:string|null,now:Date)=>{
 if(!value)return null
 const n=Date.parse(value),d=Math.floor(now.getTime()/DAY)-Math.floor(n/DAY)
 return Number.isFinite(d)&&d>=0?d:null
}
const pct=(n:number,d:number)=>d>0&&Number.isFinite(n/d*100)?n/d*100:null
const sum=(values:number[])=>{const n=values.reduce((a,b)=>a+b,0);if(!Number.isFinite(n))throw Error('ANALYTICS_OVERFLOW');return n}
const key=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ')
const BUCKETS=['immediate','one_to_three_days','at_maturity','restricted','unknown'] as const
export function liveAnalytics(positions:Position[],grant:Grant,now=new Date()){
 const amounts=grant.scopes.includes('portfolio:amounts'),names=grant.scopes.includes('portfolio:names')
 const rows=positions.map(p=>{
  // Defense in depth: never derive monetary metrics from ungranted values.
  const balance=amounts?p.balance:null
  const input={category:p.category,trackingMode:p.trackingMode,annualRate:p.annualRatePct,rateType:p.rateType,liquidity:p.liquidity,maturityDate:p.maturityDate,interestCalculationBasis:p.interestCalculationBasis,balance,principal:amounts?p.principal:null,maxInterestBearingBalance:amounts?p.maxInterestBearingBalance:null}
  const rate=normalizePortfolioRate(input)
  const annual=amounts?projectPortfolioPosition(input,365,now):null
  const monthly=amounts?projectPortfolioPosition(input,365/12,now):null
  const liquidity=classifyPortfolioLiquidity(input,now)
  return {currency:p.currency,balance,institution:names?p.institution??null:null,rate,annual,monthly,liquidity,rateAge:dateAge(p.rateVerifiedAt,now),balanceAge:dateAge(p.lastVerifiedAt,now)}
 })
 const groups=new Map<string,typeof rows>()
 for(const row of rows){if(!row.currency)continue;const existing=groups.get(row.currency)||[];existing.push(row);groups.set(row.currency,existing)}
 const currencies=Array.from(groups.entries()).sort(([a],[b])=>a.localeCompare(b)).map(([currency,items])=>{
  const known=items.filter(p=>p.balance!==null),total=sum(known.map(p=>p.balance!))
  const projected=known.filter(p=>p.annual?.grossInterest!=null&&p.monthly?.grossInterest!=null)
  const covered=sum(projected.map(p=>p.balance!))
  const annual=projected.length?sum(projected.map(p=>p.annual!.grossInterest!)):null
  const monthly=projected.length?sum(projected.map(p=>p.monthly!.grossInterest!)):null
  const buckets=BUCKETS.map(bucket=>({bucket,positionCount:items.filter(p=>p.liquidity.bucket===bucket).length,balance:amounts&&known.length?sum(known.filter(p=>p.liquidity.bucket===bucket).map(p=>p.balance!)):null}))
  const institutions=new Map<string,{institution:string,balance:number}>()
  if(amounts&&names)for(const p of known){if(!p.institution||!key(p.institution))continue;const k=key(p.institution),entry=institutions.get(k)||{institution:p.institution,balance:0};entry.balance=sum([entry.balance,p.balance!]);institutions.set(k,entry)}
  const complete=amounts&&names&&known.length===items.length&&known.every(p=>p.institution&&key(p.institution))&&total>0
  const concentration=amounts&&names&&known.length?Array.from(institutions.values()).map(p=>({...p,sharePct:pct(p.balance,total)})).sort((a,b)=>b.balance-a.balance):null
  const warnings=new Set<string>()
  if(amounts)for(const p of items){for(const w of p.annual?.warnings??[])warnings.add(w);if(p.annual?.reason)warnings.add(p.annual.reason)}
  return {currency,positionCount:items.length,comparableRateCount:items.filter(p=>p.rate.status==='available').length,
   knownBalanceCount:amounts?known.length:null,knownBalanceTotal:amounts&&known.length?total:null,
   projectedPositionCount:amounts?projected.length:null,projectionCoveragePct:amounts?pct(covered,total):null,
   annualGrossInterest:annual,monthlyGrossInterest:monthly,coveredBalanceAnnualYieldPct:annual===null?null:pct(annual,covered),
   liquidity:buckets,immediateLiquidityPct:amounts?pct(buckets[0].balance??0,total):null,
   largestInstitutionSharePct:complete?concentration?.[0]?.sharePct??null:null,
   hhi:complete?sum((concentration??[]).map(p=>(p.sharePct??0)**2)):null,concentration,
   maturitySchedule:items.filter(p=>p.liquidity.bucket==='at_maturity'&&p.liquidity.daysToMaturity!==null).map(p=>({daysToMaturity:p.liquidity.daysToMaturity,balance:p.balance})).sort((a,b)=>(a.daysToMaturity??0)-(b.daysToMaturity??0)),
   quality:{rateVerificationUnknown:items.filter(p=>p.rateAge===null&&p.rate.method!=='non_yielding_cash').length,rateVerificationStale:items.filter(p=>p.rateAge!==null&&p.rateAge>30).length,balanceVerificationUnknown:items.filter(p=>p.balanceAge===null).length,balanceVerificationStale:items.filter(p=>p.balanceAge!==null&&p.balanceAge>30).length,projectionWarnings:Array.from(warnings).sort()}}
 })
 return {methodologyVersion:'ltc-current-1.0.0',asOf:now.toISOString(),privacy:{amounts,names},currencies,unallocatedCurrencyCount:rows.filter(p=>!p.currency).length,interpretation:'Recorded current data only. Projections are gross illustrative 365-day and average-month scenarios, not promised returns; no fees, taxes, FX, cash flows or renewal. Unknown caps are assumed uncapped when indicated. Coverage uses known balances; null means unavailable or withheld. No historical returns or reconciliation evaluated.'}
}
