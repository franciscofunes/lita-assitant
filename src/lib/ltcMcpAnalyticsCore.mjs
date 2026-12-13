import {reconcilePortfolioPeriod} from './ltcMcpReconciliationCore.mjs';
// Vendored pure calculation functions from LTC commit 84af39bb3d313f60e1f1c8c75d104163151d7b8e.
// Source: src/utils/portfolioAnalytics.js and portfolioPublishedReturns.js.
// Keep formulas aligned with LTC. No history/reconciliation or UI code here.
export const parsePublishedReturn = (raw) => {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return null;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const numeric = parsePublishedReturn;
const validBalance = value => { const n=numeric(value); return n!==null&&n>=0?n:null; };
const token = value => typeof value==='string'?value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' '):'';
const DAY=86400000;
const dateMs = value => {
  if(value==null||value==='')return null;
  try{
    const d=value?.toDate?value.toDate():typeof value?.seconds==='number'?new Date(value.seconds*1000):new Date(value);
    return Number.isFinite(d.getTime())?d.getTime():null;
  }catch{return null;}
};
const calendarDay=value=>{
  const ms=dateMs(value);
  if(ms===null)return null;
  const date=new Date(ms);
  return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
};
const isFund=p=>p.category==='FCI'||p.trackingMode==='NAV';
const isFixed=p=>p.category==='Plazo fijo'||p.trackingMode==='MATURITY';

export function normalizePortfolioRate(position={}) {
  const rate=numeric(position.annualRate),type=String(position.rateType||'').toUpperCase();
  if(isFund(position))return {status:'unsupported',method:null,annualEquivalentPct:null,dayBasis:null,reason:'fund_return_not_contractual_rate'};
  if(position.category==='Cash'&&rate===0)return {status:'available',method:'non_yielding_cash',annualEquivalentPct:0,dayBasis:365,reason:null};
  if(rate===null||rate<0)return {status:'unsupported',method:null,annualEquivalentPct:null,dayBasis:null,reason:'missing_or_invalid_rate'};
  if(!['Cuenta remunerada','Plazo fijo','Crypto / staking'].includes(position.category)&&!['DAILY_RATE','MATURITY'].includes(position.trackingMode))
    return {status:'unsupported',method:null,annualEquivalentPct:null,dayBasis:null,reason:'unsupported_asset'};
  if(type==='TNA') {
    const basisText=token(position.interestCalculationBasis);
    const has360=/\b360\b/.test(basisText),has365=/\b365\b/.test(basisText);
    if(has360&&has365)return {status:'unsupported',method:null,annualEquivalentPct:null,dayBasis:null,reason:'ambiguous_day_basis'};
    const dayBasis=has360?360:365;
    const annualEquivalentPct=rate*365/dayBasis;
    return {status:'available',method:'simple_no_reinvestment',annualEquivalentPct,dayBasis,reason:null,assumedDayBasis:!has360&&!has365};
  }
  if(type==='TEA'||type==='APY')return {status:'available',method:'effective_annual',annualEquivalentPct:rate,dayBasis:365,reason:null};
  return {status:'unsupported',method:null,annualEquivalentPct:null,dayBasis:null,reason:'non_comparable_rate_type'};
}

// Gross interest, no deposits/withdrawals, taxes, fees, FX or rate changes.
// Fixed term stops at known maturity, never assumes a renewal. For capped
// accounts the cap applies to initial eligible notional; effective rates are
// an illustrative equivalent on that notional, not a contractual accrual model.
export function projectPortfolioPosition(position={},days=365,now=new Date()) {
  const rate=normalizePortfolioRate(position);
  const balance=validBalance(position.balance);
  const warnings=[];
  const base={grossInterest:null,projectedBalance:null,eligibleBalance:null,daysApplied:null,rate,warnings};
  if(balance===null||!Number.isFinite(days)||days<0||rate.status!=='available')return {...base,reason:balance===null?'missing_or_invalid_balance':rate.reason||'invalid_horizon'};
  let eligible=balance, applied=days;
  if(isFixed(position)){
    const maturity=calendarDay(position.maturityDate),today=calendarDay(now);
    const principal=validBalance(position.principal);
    if(maturity===null||today===null||principal===null||principal<=0)return {...base,reason:'missing_maturity_or_principal'};
    if(maturity<today)return {...base,reason:'maturity_passed'};
    if(principal>balance+0.01)return {...base,reason:'principal_exceeds_balance'};
    eligible=principal;
    applied=Math.min(days,(maturity-today)/DAY);
    if(applied<days)warnings.push('stops_at_maturity_no_renewal');
  } else if(position.category==='Cuenta remunerada'||position.trackingMode==='DAILY_RATE') {
    const cap=position.maxInterestBearingBalance;
    if(token(cap)!=='sin tope'){
      const n=validBalance(cap);
      if(n===null)warnings.push('unknown_cap_assumed_uncapped');
      else {eligible=Math.min(eligible,n); if(n<balance)warnings.push('cap_limits_eligible_balance'); if(rate.method==='effective_annual')warnings.push('effective_rate_on_initial_eligible_notional');}
    }
  }
  if(rate.assumedDayBasis)warnings.push('assumed_365_day_basis');
  const annual=rate.annualEquivalentPct/100;
  const factor=rate.method==='effective_annual'?Math.expm1(Math.log1p(annual)*applied/365):annual*applied/365;
  const grossInterest=eligible*factor;
  if(!Number.isFinite(grossInterest)||!Number.isFinite(balance+grossInterest))return {...base,reason:'projection_overflow'};
  return {...base,grossInterest,projectedBalance:balance+grossInterest,eligibleBalance:eligible,daysApplied:applied,reason:null};
}

export function classifyPortfolioLiquidity(position={},now=new Date()){
  const raw=token(position.liquidity);
  if(isFixed(position)){
    const maturity=calendarDay(position.maturityDate),today=calendarDay(now);
    return {bucket:maturity!==null&&today!==null&&maturity>=today?'at_maturity':'unknown',daysToMaturity:maturity!==null&&today!==null?(maturity-today)/DAY:null};
  }
  if(/^(inmediata|inmediato|t\+0|mismo dia|a la vista)$/.test(raw))return {bucket:'immediate',daysToMaturity:null};
  if(/^(diaria|diario|t\+1|t\+2|t\+3|24\s*h(?:s|oras)?|48\s*h(?:s|oras)?|72\s*h(?:s|oras)?|[123]\s*dias?)$/.test(raw))return {bucket:'one_to_three_days',daysToMaturity:null};
  if(/^(restringida|bloqueada|al vencimiento|vencimiento)$/.test(raw))return {bucket:'restricted',daysToMaturity:null};
  return {bucket:'unknown',daysToMaturity:null};
}

// Aggregate helpers vendored from LTC 9e77119b7fd90c178e85ba6f7c023d9d8ceef1e5.
const scenarioNotes=new Set(['unsupported_asset','non_comparable_rate_type','fund_return_not_contractual_rate','cap_limits_eligible_balance','effective_rate_on_initial_eligible_notional','stops_at_maturity_no_renewal','assumed_365_day_basis']);
export const isPortfolioReviewIssue=code=>!scenarioNotes.has(code);
const safeCurrency=value=>typeof value==='string'&&/^[A-Z]{3,5}$/.test(value)?value:null;
const pct=(n,d)=>d>0?n/d*100:null;

const age=(value,now)=>{
  const a=calendarDay(value),b=calendarDay(now);
  return a===null||b===null||a>b?null:(b-a)/DAY;
};

// No totals across currencies. Coverage denominators are known nonnegative
// balances only; incomplete data is explicitly surfaced.
export function buildPortfolioAnalytics(positions=[],snapshots=[],now=new Date(),{staleAfterDays=30}={}){
  const assets=(Array.isArray(positions)?positions:[]).filter(p=>p&&typeof p==='object');
  const rows=(Array.isArray(snapshots)?snapshots:[]).filter(s=>s&&typeof s==='object');
  const byId=new Map();
  for(const s of rows){if(s.positionId==null)continue;if(!byId.has(s.positionId))byId.set(s.positionId,[]);byId.get(s.positionId).push(s);}
  const perPosition=assets.map((p,index)=>{
    const balance=validBalance(p.balance),currency=safeCurrency(p.currency);
    const annual=projectPortfolioPosition(p,365,now),monthly=projectPortfolioPosition(p,365/12,now);
    const liquidity=classifyPortfolioLiquidity(p,now);
    const rateAgeDays=age(p.rateVerifiedAt,now),balanceAgeDays=age(p.lastVerifiedAt,now);
    const reconciliation=reconcilePortfolioPeriod(p,byId.get(p.id)||[]);
    const issues=[];
    if(balance===null)issues.push('missing_or_invalid_balance');
    if(!currency)issues.push('missing_or_invalid_currency');
    if(!token(p.institution))issues.push('missing_institution');
    if(annual.reason)issues.push(annual.reason);
    issues.push(...annual.warnings);
    if(liquidity.bucket==='unknown')issues.push('unknown_liquidity');
    if(rateAgeDays===null&&annual.rate.method!=='non_yielding_cash')issues.push('rate_verification_unknown');
    else if(rateAgeDays>staleAfterDays)issues.push('rate_verification_stale');
    if(balanceAgeDays===null)issues.push('balance_verification_unknown');
    else if(balanceAgeDays>staleAfterDays)issues.push('balance_verification_stale');
    if(reconciliation.status!=='reconciled_recorded_period')issues.push(reconciliation.status);
    const feeAmount=numeric(p.fees);
    if(feeAmount===null||feeAmount<0)issues.push('fees_unknown');
    else if(feeAmount>0)issues.push('fee_period_unknown');
    return {index,id:p.id??null,currency,balance,institution:typeof p.institution==='string'?p.institution.trim():'',category:p.category||null,
      rate:annual.rate,annual,monthly,liquidity,rateAgeDays,balanceAgeDays,
      feesReported:feeAmount!==null&&feeAmount>=0?feeAmount:null,
      periodGain:reconciliation.periodGain,reconciliationStatus:reconciliation.status,
      issues:[...new Set(issues)]};
  });
  const groups=new Map();
  perPosition.forEach(p=>{if(p.currency){if(!groups.has(p.currency))groups.set(p.currency,[]);groups.get(p.currency).push(p);}});
  const currencies=[...groups.entries()].map(([currency,items])=>{
    const known=items.filter(p=>p.balance!==null),balance=known.reduce((n,p)=>n+p.balance,0);
    const rated=known.filter(p=>p.annual.grossInterest!==null);
    const coveredBalance=rated.reduce((n,p)=>n+p.balance,0);
    const annual=rated.length?rated.reduce((n,p)=>n+p.annual.grossInterest,0):null;
    const monthly=rated.length?rated.reduce((n,p)=>n+p.monthly.grossInterest,0):null;
    const institutions=new Map();
    const buckets={immediate:0,one_to_three_days:0,at_maturity:0,restricted:0,unknown:0};
    let unknownInstitutionBalance=0,unknownInstitutionCount=0;
    known.forEach(p=>{
      buckets[p.liquidity.bucket]+=p.balance;
      const key=token(p.institution);
      if(!key){unknownInstitutionBalance+=p.balance;unknownInstitutionCount++;return;}
      if(!institutions.has(key))institutions.set(key,{institution:p.institution,balance:0});
      institutions.get(key).balance+=p.balance;
    });
    const concentration=[...institutions.values()].map(i=>({...i,sharePct:pct(i.balance,balance)})).sort((a,b)=>b.balance-a.balance);
    const complete=known.length===items.length&&unknownInstitutionCount===0;
    return {currency,balance:known.length?balance:null,positionCount:items.length,knownBalanceCount:known.length,
      projectedPositionCount:rated.length,projectedBalanceCoveragePct:pct(coveredBalance,balance),
      projectionCoveredBalance:coveredBalance,annualGrossInterest:annual,monthlyGrossInterest:monthly,
      coveredBalanceAnnualYieldPct:annual===null?null:pct(annual,coveredBalance),
      concentration,unknownInstitutionBalance,
      largestInstitutionSharePct:complete&&concentration.length?concentration[0].sharePct:null,
      hhi:complete&&balance>0?concentration.reduce((sum,i)=>sum+i.sharePct*i.sharePct,0):null,
      liquidityBalances:buckets,immediateLiquidityPct:pct(buckets.immediate,balance),
      maturitySchedule:known.filter(p=>p.liquidity.daysToMaturity!==null).map(p=>({index:p.index,daysToMaturity:p.liquidity.daysToMaturity,balance:p.balance})).sort((a,b)=>a.daysToMaturity-b.daysToMaturity),
      positionsNeedingReview:items.filter(p=>p.issues.some(isPortfolioReviewIssue)).length};
  });
  return {methodologyVersion:'1.0.0',asOf:new Date(dateMs(now)??0).toISOString(),staleAfterDays,
    currencies,positions:perPosition,unallocatedCurrencyCount:perPosition.filter(p=>!p.currency).length};
}
