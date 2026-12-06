import {fallbackQuote,cleanQuote,quoteContext,previousDays} from './dailyQuote.ts'

type Fields=Record<string,any>
type Doc={fields?:Fields,updateTime?:string}
type QuoteStore={get:(path:string)=>Promise<Doc|null>,put:(path:string,fields:Fields,previous:Doc|null)=>Promise<boolean>}
const quoteFields=(text:string,source:'local'|'ai',state:'pending'|'ready')=>({text:{stringValue:text},source:{stringValue:source},state:{stringValue:state}})
export function safePushQuote(value:unknown){
 // No account identifiers, numbers, links, or multiline content. The
 // provider is given counts only; no raw user content enters its prompt.
 return cleanQuote(value)
}
export async function getPushDailyQuote({store,uid,day,personalize,context,generate,stillAllowed}:{
 store:QuoteStore,uid:string,day:string,personalize:boolean,
 context:()=>Promise<ReturnType<typeof quoteContext>>,
 generate:(activity:ReturnType<typeof quoteContext>)=>Promise<unknown>,
 stillAllowed:()=>Promise<boolean>
}){
 const fallback=fallbackQuote(uid,day)
 if(!personalize)return fallback
 const path='users/'+encodeURIComponent(uid)+'/plannerQuotes/'+day
 const read=(doc:Doc|null)=>safePushQuote(doc?.fields?.text?.stringValue)||fallback
 const existing=await store.get(path)
 if(existing)return read(existing)
 // Same reservation/document as the authenticated daily-quote endpoint.
 // Only the winner may invoke the provider, including across devices.
 if(!await stillAllowed())return fallback
 if(!await store.put(path,quoteFields(fallback,'local','pending'),null))return read(await store.get(path))
 const reserved=await store.get(path)
 if(!reserved||reserved.fields?.state?.stringValue!=='pending')return read(reserved)
 let text=fallback,source:'local'|'ai'='local'
 try{
  if(await stillAllowed()){
   const activity=await context()
   if(await stillAllowed()){
    const generated=safePushQuote(await generate(activity))
    if(generated){text=generated;source='ai'}
   }
  }
 }catch{/* usable local fallback */}
 if(!await stillAllowed()){text=fallback;source='local'}
 if(await store.put(path,quoteFields(text,source,'ready'),reserved))return text
 return read(await store.get(path))
}
export {quoteContext,previousDays}
