// Verify the public domain, not the Preview URL or build status alone.
import {pathToFileURL} from 'node:url'
export const productionVersionUrl='https://holalita.vercel.app/api/version'
export function matchesRelease(body,expected){
 return typeof expected==='string'&&/^[a-f0-9]{40}$/.test(expected)&&body?.commit===expected&&body?.environment==='production'
}
export async function verifyProductionRelease(expected,{fetcher=fetch,clock=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),timeoutMs=600000,intervalMs=15000,onAttempt=()=>{}}={}){
 if(typeof expected!=='string'||!/^[a-f0-9]{40}$/.test(expected))throw Error('Expected a full Git commit SHA')
 const deadline=clock()+timeoutMs
 do{
  let outcome='unavailable'
  try{
   const response=await fetcher(productionVersionUrl,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(10000,deadline-clock())))})
   if(response.ok){
    const body=await response.json()
    if(matchesRelease(body,expected))return true
    outcome=body?.environment==='production'?'different_or_missing_commit':'not_production'
   }else outcome='http_'+response.status
  }catch{/* Retry bounded transient failures without logging upstream payloads. */}
  onAttempt(outcome)
  const remaining=deadline-clock()
  if(remaining<=0)break
  await sleep(Math.min(intervalMs,remaining))
 }while(clock()<deadline)
 return false
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const expected=process.argv[2]
 const ok=await verifyProductionRelease(expected,{onAttempt:outcome=>console.log('Production verification: '+outcome)})
 if(ok)console.log('Verified production commit '+expected)
 else {console.error('Production did not serve the expected commit. Check Vercel Production branch tracking, automatic domain assignment and deployment status.');process.exitCode=1}
}
