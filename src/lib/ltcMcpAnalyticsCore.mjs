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
