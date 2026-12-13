import {createHash} from 'node:crypto'
import type {Position,Grant} from './ltcMcpResource.ts'
import {canScenarioTransferFrom,canScenarioTransferTo,canScenarioChangeRate,simulatePortfolioScenario} from './ltcMcpScenarioCore.mjs'
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const currencies=(v:unknown):v is string=>typeof v==='string'&&/^[A-Z]{3,5}$/.test(v)
const alias=(v:unknown):v is string=>typeof v==='string'&&/^asset-(?:00[1-9]|0[1-9][0-9]|1[0-9]{2}|200)$/.test(v)
const monetary=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12&&Math.abs(v-Math.round(v*100)/100)<1e-7
const rate=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[\x00-\x1f\x7f]/.test(v)
const liquidity=['Inmediata','24 hs','48 hs','72 hs','Restringida']
const modes=['list','transfer','new','rate']
export const canReadScenario=(g:Grant)=>g.scopes.includes('portfolio:read')&&g.scopes.includes('portfolio:amounts')
export type ScenarioArgs=Record<string,unknown>&{currency:string,mode:string}
export const scenarioProperties={
 currency:{type:'string',pattern:'^[A-Z]{3,5}$'},
 mode:{type:'string',enum:modes},
 revision:{type:'string',pattern:'^[a-f0-9]{64}$'},
 sourceId:{type:'string',pattern:'^asset-[0-9]{3}$'},
 destinationId:{type:'string',pattern:'^asset-[0-9]{3}$'},
 days:{type:'integer',enum:[30,90,180,365]},
 amount:{type:'number',minimum:0.01,maximum:1e12},
 oneTimeFee:{type:'number',minimum:0,maximum:1e12},
 monthlyFee:{type:'number',minimum:0,maximum:1e12},
 rate:{type:'number',minimum:0,maximum:10000},
 rateType:{type:'string',enum:['TNA','TEA','APY']},
 dayBasis:{type:'integer',enum:[360,365]},
 category:{type:'string',enum:['Cuenta remunerada','Plazo fijo']},
 name:{type:'string',maxLength:100},
 institution:{type:'string',maxLength:100},
 cap:{type:['number','null'],minimum:0,maximum:1e12},
 termDays:{type:'integer',minimum:1,maximum:3650},
 liquidity:{type:'string',enum:liquidity}
}
export function parseScenarioArgs(v:unknown):ScenarioArgs{
 if(!obj(v)||!currencies(v.currency)||typeof v.mode!=='string'||!modes.includes(v.mode))throw Error('INVALID_SCENARIO')
 const base=['currency','mode'],common=['revision','sourceId','days','oneTimeFee','monthlyFee']
 const rateKeys=['rate','rateType','dayBasis']
 const extra=v.mode==='list'?[]:v.mode==='transfer'?[...common,'destinationId','amount']:v.mode==='rate'?[...common,...rateKeys]:[...common,...rateKeys,'amount','category','name','institution','cap','termDays','liquidity']
 if(Object.keys(v).some(k=>![...base,...extra].includes(k)))throw Error('INVALID_SCENARIO_ARGUMENT')
 if(v.mode==='list')return {...v,currency:v.currency,mode:v.mode}
 if(typeof v.revision!=='string'||!/^[a-f0-9]{64}$/.test(v.revision)||!alias(v.sourceId)||typeof v.days!=='number'||![30,90,180,365].includes(v.days)||!monetary(v.oneTimeFee)||!monetary(v.monthlyFee))throw Error('INVALID_SCENARIO')
 if(v.mode!=='rate'&&(!monetary(v.amount)||v.amount<=0))throw Error('INVALID_AMOUNT')
 if(v.mode==='transfer'&&(!alias(v.destinationId)||v.sourceId===v.destinationId))throw Error('INVALID_DESTINATION')
 if(v.mode!=='transfer'){
  if(!rate(v.rate)||typeof v.rateType!=='string'||!['TNA','TEA','APY'].includes(v.rateType))throw Error('INVALID_RATE')
  if(v.rateType==='TNA'?![360,365].includes(Number(v.dayBasis))||typeof v.dayBasis!=='number':v.dayBasis!==undefined)throw Error('INVALID_DAY_BASIS')
 }
 if(v.mode==='new'){
  if(!label(v.name)||!label(v.institution))throw Error('INVALID_HYPOTHETICAL_LABELS')
  if(v.category==='Plazo fijo'){
   if(!integer(v.termDays,1,3650)||v.cap!==undefined||v.liquidity!==undefined)throw Error('INVALID_TERM')
  }else if(v.category==='Cuenta remunerada'){
   if(!Object.prototype.hasOwnProperty.call(v,'cap')||(v.cap!==null&&!monetary(v.cap))||typeof v.liquidity!=='string'||!liquidity.includes(v.liquidity)||v.termDays!==undefined)throw Error('INVALID_LIQUIDITY_OR_CAP')
  }else throw Error('INVALID_CATEGORY')
 }
 return {...v,currency:v.currency,mode:v.mode}
}
function scenarioAssets(positions:Position[],g:Grant,currency:string){
 const names=g.scopes.includes('portfolio:names')
 return positions.filter(p=>p.currency===currency).map((p,i)=>({
  id:'asset-'+String(i+1).padStart(3,'0'),currency:p.currency,category:p.category,trackingMode:p.trackingMode??null,
  balance:p.balance,principal:p.principal??null,annualRate:p.annualRatePct,rateType:p.rateType,
  interestCalculationBasis:p.interestCalculationBasis??null,maxInterestBearingBalance:p.maxInterestBearingBalance??null,
  maturityDate:p.maturityDate,liquidity:p.liquidity,lastVerifiedAt:p.lastVerifiedAt,rateVerifiedAt:p.rateVerifiedAt,
  name:names?p.name??null:null,institution:names?p.institution??null:null
 }))
}
export function scenarioResult(positions:Position[],g:Grant,input:ScenarioArgs,now=new Date()){
 if(!canReadScenario(g))throw Error('FORBIDDEN')
 const spec=parseScenarioArgs(input),names=g.scopes.includes('portfolio:names'),assets=scenarioAssets(positions,g,spec.currency)
 if(!assets.length||assets.length>200||!Number.isFinite(now.getTime()))throw Error('SCENARIO_UNAVAILABLE')
 // The digest is only a stale-selection check over already permitted values.
 // It is not a credential or a stable account identifier.
 const revision=createHash('sha256').update(JSON.stringify([now.toISOString().slice(0,10),names,assets])).digest('hex')
 const base={methodologyVersion:'ltc-scenario-1.0.0',currency:spec.currency,asOf:now.toISOString(),revision,privacy:{amounts:true,names},hypothetical:true,interpretation:'Recorded rates, not verified market quotes. No orders or writes. Same-currency scenario only; gross interest excludes taxes, existing fees, rate changes, FX and renewal. Explicit hypothetical fees are incremental. Null means unavailable; incomplete projections cannot establish net advantage.'}
 if(spec.mode==='list')return {...base,mode:'list',positions:assets.map(p=>({
  asset:p.id,category:p.category,balance:p.balance,annualRatePct:p.annualRate,rateType:p.rateType,liquidity:p.liquidity,
  maturityDate:p.maturityDate,maxInterestBearingBalance:p.maxInterestBearingBalance,rateVerifiedAt:p.rateVerifiedAt,lastVerifiedAt:p.lastVerifiedAt,
  ...(names?{name:p.name,institution:p.institution}:{}),
  canTransferFrom:canScenarioTransferFrom(p,now),canTransferTo:canScenarioTransferTo(p),canChangeRate:canScenarioChangeRate(p)
 })) }
 if(spec.revision!==revision)return {...base,ok:false,error:'PORTFOLIO_CHANGED',message:'Run list again and select current assets.'}
 const result=simulatePortfolioScenario(assets,spec,now)
 // The vendored JavaScript engine infers ok as boolean, not a literal discriminant.
 // Narrow by the actual error property before accessing success-only fields.
 if('error' in result)return {...base,ok:false,error:result.error}
 // Vendored calculator can return partial metrics. Never leak names or
 // name-derived concentration when the grant lacks names.
 const mask=(v:typeof result.before)=>v?{...v,concentrationPct:names?v.concentrationPct:null,hhi:names?v.hhi:null}:null
 const changes=result.changes?.map(c=>({asset:c.id,previousBalance:c.previousBalance,balance:c.balance,rate:c.rate,rateType:c.rateType,...(names?{name:c.name}: {})}))
 const safe={...base,ok:true,mode:spec.mode,days:spec.days,before:mask(result.before),after:mask(result.after),costs:result.costs,comparisonComplete:result.comparisonComplete,delta:result.delta?{...result.delta,concentrationPercentagePoints:names?result.delta.concentrationPercentagePoints:null}:null,changes}
 // Fail closed on arithmetic overflow instead of silently converting it to null.
 JSON.stringify(safe,(_k,v)=>{if(typeof v==='number'&&!Number.isFinite(v))throw Error('SCENARIO_OVERFLOW');return v})
 return safe
}
