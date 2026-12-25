// Test-only module resolution. The real handler, scoring, storage and AI guards
// execute unchanged. External auth/configuration seams are synthetic.
import {registerHooks} from 'node:module'
const lib=new URL('../../src/lib/',import.meta.url)
const stubs={
 statementAuth:"export async function verifyLtcFirebaseToken(value){if(!value?.startsWith('Bearer synthetic-'))throw Error('AUTH');return value.slice(7)}",
 aiProviders:"export function getProviderAttemptOrder(){return [{id:'groq',model:'test-a',baseUrl:'https://synthetic-ai-a.invalid'},{id:'openrouter',model:'test-b',baseUrl:'https://synthetic-ai-b.invalid'}]} export async function resolveProviderAuthToken(){return 'synthetic-provider-token'}",
 ltcPush:"export function pushConfiguration(){return {project:'synthetic-project'}} export async function pushAccessToken(){return 'synthetic-server-token'}"
}
const hook=registerHooks({resolve(specifier,context,next){
 let name
 if(specifier.startsWith('@/lib/'))name=specifier.slice(6)
 else if(context.parentURL?.startsWith(lib.href)&&/^\.\/[a-zA-Z0-9_-]+$/.test(specifier))name=specifier.slice(2)
 if(name&&Object.hasOwn(stubs,name))return {url:'data:text/javascript,'+encodeURIComponent(stubs[name]),shortCircuit:true}
 if(name&&/^[a-zA-Z0-9_-]+$/.test(name))return next(new URL(name+'.ts',lib).href,context)
 return next(specifier,context)
}})
export async function loadHabitHandler(){
 try{
  const handler=await import('../../src/app/api/ltc/habit-challenges/route.ts')
  const {habitProgressStore}=await import('../../src/lib/habitProgress.ts')
  return {...handler,habitProgressStore}
 }
 finally{hook.deregister()}
}
