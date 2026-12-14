import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const names=['portfolioPublishedReturns','portfolioAnalytics','portfolioMovement','portfolioReconciliation','portfolioHistoricalReturns','portfolioScenario']
const hash=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
const change=(s,a,b)=>{
 if(s.split(a).length!==2)throw Error('Source import or extraction anchor changed; review sync script: '+a)
 return s.replace(a,()=>b)
}
export function generateCores(src){
 const parserStart=src.portfolioPublishedReturns.indexOf('export const parsePublishedReturn =')
 const parserEnd=src.portfolioPublishedReturns.indexOf('export const monthlyPublishedReturnEntries')
 if(parserStart<0||parserEnd<=parserStart)throw Error('Published return parser anchors changed')
 const parser=src.portfolioPublishedReturns.slice(parserStart,parserEnd).trim()
 const analytics=change(change(src.portfolioAnalytics,"import { parsePublishedReturn } from './portfolioPublishedReturns';",parser),"import { reconcilePortfolioPeriod } from './portfolioReconciliation';","import {reconcilePortfolioPeriod} from './ltcMcpReconciliationCore.mjs';")
 const reconciliation=src.portfolioMovement.trimEnd()+'\n\n'+change(src.portfolioReconciliation,"import { readMixedMovement } from './portfolioMovement';\n",'')
 const performance=change(change(src.portfolioHistoricalReturns,"import {reconcilePortfolioPeriod} from './portfolioReconciliation';\nimport {readMixedMovement} from './portfolioMovement';","import {reconcilePortfolioPeriod,readMixedMovement} from './ltcMcpReconciliationCore.mjs';"),"from './portfolioPublishedReturns';","from './ltcMcpAnalyticsCore.mjs';")
 const scenario=change(change(src.portfolioScenario,"from './portfolioAnalytics';","from './ltcMcpAnalyticsCore.mjs';"),"from './portfolioPublishedReturns';","from './ltcMcpAnalyticsCore.mjs';")
 const output={'ltcMcpAnalyticsCore.mjs':analytics,'ltcMcpReconciliationCore.mjs':reconciliation,'ltcMcpPerformanceCore.mjs':performance,'ltcMcpScenarioCore.mjs':scenario}
 return Object.fromEntries(Object.entries(output).map(([name,s])=>[name,'// Generated from LTC sources; see portfolio-calculation-contract.json. Do not edit by hand.\n'+s.trimEnd()+'\n']))
}
export function checkContract(root,upstream,{write=false,revision}={}){
 const manifestPath=join(root,'portfolio-calculation-contract.json')
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'))
 if(manifest.version!==1||manifest.repository!=='franciscofunes/lleva-tus-cuentas'||!/^[a-f0-9]{40}$/.test(manifest.revision))throw Error('Invalid manifest')
 const files={},src={}
 for(const name of names){
  const p='src/utils/'+name+'.js',bytes=readFileSync(join(upstream,p))
  files[p]=hash(bytes);src[name]=bytes.toString('utf8')
 }
 const cores=generateCores(src)
 if(write){
  if(!/^[a-f0-9]{40}$/.test(revision??''))throw Error('Explicit LTC source commit required for --write')
  for(const [name,s] of Object.entries(cores))writeFileSync(join(root,'src/lib',name),s)
  writeFileSync(manifestPath,JSON.stringify({version:1,repository:manifest.repository,revision,files},null,2)+'\n')
 }else{
  for(const p of Object.keys(files))if(manifest.files?.[p]!==files[p])throw Error('LTC source drift: '+p)
  if(Object.keys(manifest.files).length!==names.length)throw Error('Unexpected manifest entries')
  for(const [name,s] of Object.entries(cores))if(readFileSync(join(root,'src/lib',name),'utf8')!==s)throw Error('Vendored core drift: '+name)
 }
 return {sourceCount:names.length,coreCount:Object.keys(cores).length}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [upstream,flag,revision,...rest]=process.argv.slice(2)
  if(!upstream||rest.length||(flag!==undefined&&flag!=='--write')||(flag!=='--write'&&revision!==undefined))throw Error('Usage: node scripts/portfolio-calculation-contract.mjs <LTC checkout> [--write <commit>]')
  if(flag==='--write'){
   const {execFileSync}=await import('node:child_process')
   const actual=execFileSync('git',['-C',resolve(upstream),'rev-parse','HEAD'],{encoding:'utf8'}).trim()
   if(actual!==revision)throw Error('Checkout revision differs from supplied commit')
   const dirty=execFileSync('git',['-C',resolve(upstream),'status','--porcelain','--','src/utils'],{encoding:'utf8'}).trim()
   if(dirty)throw Error('LTC source checkout is dirty')
  }
  const r=checkContract(process.cwd(),resolve(upstream),{write:flag==='--write',revision})
  console.log('Calculation contract verified: '+r.sourceCount+' LTC sources, '+r.coreCount+' Lita cores.')
 }catch(e){console.error(e.message);process.exitCode=1}
}
