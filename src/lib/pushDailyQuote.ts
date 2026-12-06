import {fallbackQuote,cleanQuote,quoteContext,previousDays} from './dailyQuote.ts'
import {recommendedQuote,favoritesFromFields} from './quoteCatalog.ts'
type Fields=Record<string,any>
type Doc={fields?:Fields,updateTime?:string}
type QuoteStore={get:(path:string)=>Promise<Doc|null>,put:(path:string,fields:Fields,previous:Doc|null)=>Promise<boolean>}
const quoteFields=(text:string,state:'pending'|'ready')=>({text:{stringValue:text},source:{stringValue:'local'},state:{stringValue:state}})
export function safePushQuote(value:unknown){return cleanQuote(value)}
export async function getPushDailyQuote({store,uid,day,personalize,stillAllowed}:{
 store:QuoteStore,uid:string,day:string,personalize:boolean,stillAllowed:()=>Promise<boolean>
}){
 const fallback=fallbackQuote(uid,day)
 if(!personalize)return fallback
 const root='users/'+encodeURIComponent(uid)
 const path=root+'/plannerQuotes/'+day
 const read=(doc:Doc|null)=>safePushQuote(doc?.fields?.text?.stringValue)||fallback
 const existing=await store.get(path)
 if(existing)return read(existing)
 if(!await stillAllowed())return fallback
 let selected=fallback
 try{selected=recommendedQuote(day,uid,favoritesFromFields((await store.get(root+'/plannerQuotePreferences/favorites'))?.fields)).text}catch{/* editorial fallback */}
 if(!await stillAllowed())return fallback
 if(!await store.put(path,quoteFields(selected,'pending'),null))return read(await store.get(path))
 const reserved=await store.get(path)
 if(!reserved||reserved.fields?.state?.stringValue!=='pending')return read(reserved)
 if(await store.put(path,quoteFields(selected,'ready'),reserved))return selected
 return read(await store.get(path))
}
export {quoteContext,previousDays}
