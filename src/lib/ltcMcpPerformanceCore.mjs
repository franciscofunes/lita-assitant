// Vendored LTC historical return formulas, source commit 9fc58026722e62a9f17a1dc71d4d31c433689f50.
import {reconcilePortfolioPeriod,readMixedMovement} from './ltcMcpReconciliationCore.mjs';
import {parsePublishedReturn} from './ltcMcpAnalyticsCore.mjs';

const DAY=86400000;
const number=parsePublishedReturn;
const time=value=>{
  if(value==null||value==='')return NaN;
  try{
    return value?.toDate?value.toDate().getTime():typeof value?.seconds==='number'
      ?value.seconds*1000+(value.nanoseconds||0)/1e6:new Date(value).getTime();
  }catch{return NaN;}
};
const day=value=>Math.floor(time(value)/DAY);
const unavailable=reason=>({status:'unavailable',valuePct:null,reason});
const available=valuePct=>({status:'available',valuePct,reason:null});

// XIRR uses UTC date buckets and ACT/365. Aggregate same-day flows before
// counting sign changes. Reject ambiguous schedules instead of choosing one
// root arbitrarily. Solve in log(1+r) space for numerical stability.
export function calculateXirr(cashflows=[]){
  const grouped=new Map();
  for(const f of cashflows){
    const d=day(f.date),amount=number(f.amount);
    if(!Number.isFinite(d)||amount===null)return unavailable('invalid_cashflow');
    grouped.set(d,(grouped.get(d)||0)+amount);
  }
  const rows=[...grouped].filter(([,amount])=>amount!==0).sort((a,b)=>a[0]-b[0]);
  if(rows.length<2||!rows.some(([,v])=>v>0)||!rows.some(([,v])=>v<0))return unavailable('cashflow_signs_or_duration');
  if(rows.some(([,v])=>!Number.isFinite(v)))return unavailable('invalid_cashflow');
  let changes=0;
  for(let i=1;i<rows.length;i++)if(Math.sign(rows[i][1])!==Math.sign(rows[i-1][1]))changes++;
  if(changes!==1)return unavailable('ambiguous_cashflows');
  const first=rows[0][0],last=rows[rows.length-1][0],scale=Math.max(...rows.map(([,v])=>Math.abs(v)));
  const npv=x=>rows.reduce((sum,[d,v])=>sum+(v/scale)*Math.exp(x>=0?-x*(d-first)/365:x*(last-d)/365),0);
  // Bound annual rates to a representable range. Out-of-range is unavailable.
  let lo=-30,hi=30,fl=npv(lo),fh=npv(hi);
  if(!Number.isFinite(fl)||!Number.isFinite(fh)||fl===0||fh===0||Math.sign(fl)===Math.sign(fh))return unavailable('root_out_of_range');
  for(let i=0;i<180;i++){
    const mid=(lo+hi)/2,f=npv(mid);
    if(f===0||hi-lo<1e-13){const r=Math.expm1(mid)*100;return Number.isFinite(r)?available(r):unavailable('root_out_of_range');}
    if(Math.sign(f)===Math.sign(fl)){lo=mid;fl=f;}else{hi=mid;}
  }
  return unavailable('root_out_of_range');
}

export function buildPositionHistoricalReturns(position={},snapshots=[]){
  const reconciliation=reconcilePortfolioPeriod(position,snapshots);
  const result={methodologyVersion:'1.0.0',currency:position.currency||null,
    periodStart:reconciliation.periodStart,periodEnd:reconciliation.periodEnd,
    durationDays:null,observationCount:reconciliation.observationCount,periodGain:reconciliation.periodGain,
    reconciliationStatus:reconciliation.status,capitalFlowCount:0,mixedFlowCount:0,
    xirr:unavailable('reconciliation_required'),twr:unavailable('reconciliation_required'),annualizedTwr:unavailable('reconciliation_required'),
    shortPeriod:false};
  if(reconciliation.status!=='reconciled_recorded_period')return result;
  const rows=snapshots.filter(s=>position.id!=null&&s?.positionId===position.id).slice().sort((a,b)=>time(a.capturedAt)-time(b.capturedAt));
  const first=rows[0],last=rows[rows.length-1],duration=day(last.capturedAt)-day(first.capturedAt);
  result.durationDays=duration;result.shortPeriod=duration<90;
  const opening=number(first.balance),closing=number(last.balance);
  const flows=[{date:first.capturedAt,amount:-opening}];
  let factor=1,twrReason=null;
  for(let i=1;i<rows.length;i++){
    const row=rows[i],prior=number(rows[i-1].balance),end=number(row.balance);
    const flow=row.changeType==='deposit'||row.changeType==='withdrawal'?number(row.observedEarning)
      :row.changeType==='mixed'?readMixedMovement(row)?.cashFlow:0;
    if(flow==null||!Number.isFinite(flow)){twrReason='invalid_cashflow';continue;}
    if(flow!==0){result.capitalFlowCount++;flows.push({date:row.capturedAt,amount:-flow});}
    if(row.changeType==='mixed'){
      result.mixedFlowCount++;
      // We know net capital and interest, but not when each occurred.
      // No true subperiod valuation at the flow: withhold TWR, not invent it.
      twrReason='mixed_flow_timing_unknown';
    }
    if(prior<=0){
      // A fresh funding after zero has no invested denominator. Do not bridge
      // a liquidation/re-entry or manufacture a return from a zero opening.
      twrReason=twrReason||'zero_opening_subperiod';
      continue;
    }
    const adjusted=end-flow;
    if(adjusted<0){twrReason=twrReason||'invalid_subperiod';continue;}
    factor*=adjusted/prior;
    if(!Number.isFinite(factor))twrReason=twrReason||'invalid_subperiod';
  }
  flows.push({date:last.capturedAt,amount:closing});
  result.xirr=duration>0?calculateXirr(flows):unavailable('cashflow_signs_or_duration');
  result.twr=twrReason?unavailable(twrReason):available((factor-1)*100);
  if(!twrReason&&duration>0){
    const annualized=(Math.pow(factor,365/duration)-1)*100;
    result.annualizedTwr=Number.isFinite(annualized)?available(annualized):unavailable('root_out_of_range');
  }else result.annualizedTwr=unavailable(twrReason||'cashflow_signs_or_duration');
  return result;
}

// A user-entered effective annual reference is not a downloaded market
// benchmark. Convert it to the exact observed date span and compare TWR only.
export function compareHistoricalBenchmark(performance,annualEffectivePct){
  const rate=number(annualEffectivePct),days=performance?.durationDays;
  if(rate===null||rate<-100||!Number.isFinite(days)||days<=0||performance?.twr?.valuePct==null)return null;
  const reference=(Math.pow(1+rate/100,days/365)-1)*100;
  if(!Number.isFinite(reference))return null;
  return {annualEffectivePct:rate,periodReturnPct:reference,positionReturnPct:performance.twr.valuePct,
    differencePercentagePoints:performance.twr.valuePct-reference,currency:performance.currency,durationDays:days};
}
