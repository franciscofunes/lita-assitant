// Vendored from LTC 9e77119b7fd90c178e85ba6f7c023d9d8ceef1e5; no storage or mutation of input.
import {buildPortfolioAnalytics, classifyPortfolioLiquidity, projectPortfolioPosition} from './ltcMcpAnalyticsCore.mjs';
import {parsePublishedReturn} from './ltcMcpAnalyticsCore.mjs';

export const SCENARIO_HORIZONS=[30,90,180,365];
const number=parsePublishedReturn;
const validBalance=value=>{const n=number(value);return n!==null&&n>=0?n:null;};
const currencyOk=v=>typeof v==='string'&&/^[A-Z]{3,5}$/.test(v);
const editable=p=>p?.category==='Cuenta remunerada'&&p.trackingMode!=='NAV'&&p.trackingMode!=='MATURITY';
const cash=p=>p?.category==='Cash'&&p.trackingMode!=='NAV'&&p.trackingMode!=='MATURITY'&&number(p.annualRate)===0;
export const canScenarioTransferFrom=(p,now=new Date())=>(editable(p)||cash(p))&&validBalance(p.balance)>0&&classifyPortfolioLiquidity(p,now).bucket==='immediate';
export const canScenarioTransferTo=p=>(editable(p)||cash(p))&&validBalance(p.balance)!==null;
export const canScenarioChangeRate=p=>editable(p)&&validBalance(p.balance)!==null;
const sum=(items,fn)=>items.reduce((n,p)=>n+fn(p),0);
const round=n=>Math.round(n*100)/100;
const error=message=>({ok:false,error:message});
const monetary=value=>{const n=validBalance(value);return n!==null&&n<=1e12&&Math.abs(n-round(n))<1e-7?n:null;};
const validRate=value=>{const n=number(value);return n!==null&&n>=0&&n<=10000?n:null;};
const rateTypes=['TNA','TEA','APY'];
const liquidity=['Inmediata','24 hs','48 hs','72 hs','Restringida'];
const datePlusDays=(now,days)=>{const d=new Date(now);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const compareMetric=(a,b)=>a===null||b===null?null:b-a;

// No mutation, writes, FX, fund redemptions, fixed-deposit withdrawals or
// real-world execution. All selected positions remain in their native currency.
export function simulatePortfolioScenario(positions=[],spec={},now=new Date()){
  const {currency,mode,days}=spec;
  if(!currencyOk(currency)||!SCENARIO_HORIZONS.includes(days)||!Number.isFinite(new Date(now).getTime()))return error('Elegí una moneda y un horizonte válidos.');
  if(!['transfer','new','rate'].includes(mode))return error('Elegí una operación hipotética.');
  const initial=(Array.isArray(positions)?positions:[]).filter(p=>p?.currency===currency);
  if(!initial.length)return error('No hay posiciones en la moneda elegida.');
  const ids=initial.map(p=>p.id);
  if(ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)return error('Hay identificadores de posición faltantes o repetidos.');
  const scenario=initial.map(p=>({...p}));
  const src=scenario.find(p=>p.id===spec.sourceId);
  const oneTime=monetary(spec.oneTimeFee),monthlyFee=monetary(spec.monthlyFee);
  if(oneTime===null||monthlyFee===null)return error('Ingresá costos explícitos no negativos, con hasta dos decimales.');
  let newId=null;
  if(mode==='rate'){
    if(!canScenarioChangeRate(src))return error('Elegí una cuenta remunerada con saldo válido.');
    const rate=validRate(spec.rate);
    if(rate===null||!rateTypes.includes(spec.rateType))return error('Ingresá una tasa TNA, TEA o APY válida.');
    if(oneTime>src.balance)return error('El costo inicial supera el saldo disponible.');
    src.balance=Number(src.balance)-oneTime;
    src.annualRate=rate;src.rateType=spec.rateType;
    if(spec.rateType==='TNA'&&[360,365].includes(spec.dayBasis))src.interestCalculationBasis=String(spec.dayBasis);
  }else{
    if(!canScenarioTransferFrom(src,now))return error('El origen debe ser una cuenta o efectivo con liquidez inmediata registrada y saldo positivo.');
    const amount=monetary(spec.amount);
    if(amount===null||amount<=0||amount>Number(src.balance))return error('El importe debe ser positivo y no superar el saldo de origen.');
    if(oneTime>=amount)return error('El costo inicial debe ser menor al importe transferido.');
    const credited=round(amount-oneTime);
    if(mode==='transfer'){
      const dest=scenario.find(p=>p.id===spec.destinationId);
      if(!canScenarioTransferTo(dest)||dest.id===src.id)return error('Elegí otra cuenta o efectivo con saldo válido en la misma moneda.');
      dest.balance=Number(dest.balance)+credited;
    }else{
      const rate=validRate(spec.rate);
      if(rate===null||!rateTypes.includes(spec.rateType)||!['Cuenta remunerada','Plazo fijo'].includes(spec.category))return error('Ingresá el tipo de producto y una tasa válida.');
      const name=typeof spec.name==='string'?spec.name.trim().slice(0,100):'';
      const institution=typeof spec.institution==='string'?spec.institution.trim().slice(0,100):'';
      if(!name||!institution)return error('Ingresá nombre e institución hipotéticos.');
      let cap='Sin tope';
      if(spec.category==='Cuenta remunerada'&&spec.cap!==''&&spec.cap!=null){
        cap=monetary(spec.cap);
        if(cap===null)return error('El tope debe ser un importe no negativo.');
      }
      let maturityDate='';
      if(spec.category==='Plazo fijo'){
        const term=number(spec.termDays);
        if(!Number.isInteger(term)||term<1||term>3650)return error('Ingresá un plazo entero entre 1 y 3650 días.');
        maturityDate=datePlusDays(now,term);
      }else if(!liquidity.includes(spec.liquidity))return error('Elegí una liquidez para la nueva cuenta.');
      newId='scenario-new';
      while(ids.includes(newId))newId+='-new';
      scenario.push({id:newId,name,institution,currency,balance:credited,principal:credited,category:spec.category,
        trackingMode:spec.category==='Plazo fijo'?'MATURITY':'DAILY_RATE',annualRate:rate,rateType:spec.rateType,
        interestCalculationBasis:spec.dayBasis===360?'360':'365',maxInterestBearingBalance:cap,
        maturityDate,liquidity:spec.category==='Plazo fijo'?'Al vencimiento':spec.liquidity});
    }
    src.balance=Number(src.balance)-amount;
  }
  const summarize=assets=>{
    const analytics=buildPortfolioAnalytics(assets,[],now).currencies[0];
    const projected=assets.map(p=>({id:p.id,balance:validBalance(p.balance),projection:projectPortfolioPosition(p,days,now)}));
    const covered=projected.filter(p=>p.projection.grossInterest!==null);
    const gross=covered.length?sum(covered,p=>p.projection.grossInterest):null;
    const missing=projected.filter(p=>p.balance===null||p.projection.grossInterest===null).map(p=>p.id);
    const known=analytics?.balance??null;
    const eligible=covered.length?sum(covered,p=>p.balance):null;
    return {balance:known,knownBalanceCount:analytics?.knownBalanceCount??0,positionCount:assets.length,
      grossInterest:gross,coveragePct:known>0&&eligible!==null?eligible/known*100:null,
      complete:missing.length===0,excludedIds:missing,
      immediateLiquidityPct:analytics?.immediateLiquidityPct??null,
      concentrationPct:analytics?.largestInstitutionSharePct??null,
      hhi:analytics?.hhi??null,
      warnings:[...new Set(projected.flatMap(p=>p.projection.warnings))],
      projectedBalance:missing.length===0&&gross!==null?known+gross:null};
  };
  const before=summarize(initial),after=summarize(scenario);
  // Recurring fee is incremental to the hypothetical scenario, prorated using
  // the same mean month (365/12 days); it is not assumed on existing assets.
  const recurringCost=monthlyFee*days*12/365;
  const totalCost=oneTime+recurringCost;
  const comparisonComplete=before.complete&&after.complete;
  if(after.projectedBalance!==null&&recurringCost>after.projectedBalance)return error('Los costos mensuales superan el saldo final proyectado. Reducí el costo o el horizonte.');
  const netProjectedBalance=after.projectedBalance===null?null:after.projectedBalance-recurringCost;
  // The initial fee is already removed from scenario principal; never subtract
  // it again from ending balance. Net gain is relative to the original capital.
  const netGain=after.grossInterest===null||!after.complete?null:after.grossInterest-totalCost;
  return {ok:true,currency,days,mode,before,after:{...after,netProjectedBalance,netGain},costs:{oneTime,monthlyFee,recurringCost,totalCost},
    comparisonComplete,delta:{grossInterest:comparisonComplete?after.grossInterest-before.grossInterest:null,
      netEndingBalance:comparisonComplete?netProjectedBalance-before.projectedBalance:null,
      liquidityPercentagePoints:compareMetric(before.immediateLiquidityPct,after.immediateLiquidityPct),
      concentrationPercentagePoints:compareMetric(before.concentrationPct,after.concentrationPct)},
    changes:scenario.filter(p=>p.id===newId||validBalance(p.balance)!==validBalance(initial.find(q=>q.id===p.id)?.balance)||p.annualRate!==initial.find(q=>q.id===p.id)?.annualRate||p.rateType!==initial.find(q=>q.id===p.id)?.rateType)
      .map(p=>({id:p.id,name:p.name,previousBalance:validBalance(initial.find(q=>q.id===p.id)?.balance),balance:validBalance(p.balance),rate:p.annualRate,rateType:p.rateType})),
  };
}
