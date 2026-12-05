export const QUOTE_ZONE = 'America/Argentina/Buenos_Aires'
export function quoteDay(now=new Date()) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:QUOTE_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now)
 const get=(type:string)=>parts.find(p=>p.type===type)?.value
 return [get('year'),get('month'),get('day')].join('-')
}
export function previousDays(day:string,count=7) {
 const base=Date.parse(day+'T12:00:00Z')
 return Array.from({length:count},(_,i)=>new Date(base-i*86400000).toISOString().slice(0,10))
}
const originals=[
 'Un paso pequeño y posible vale más que un plan perfecto.',
 'Hoy podés elegir una prioridad y darle tu atención.',
 'La constancia se construye con decisiones pequeñas.',
 'Descansar también forma parte de avanzar.',
 'Dale espacio a lo importante, sin exigirle todo al día.',
 'Cada intento te ayuda a encontrar tu propio ritmo.',
 'Ordenar una cosa a la vez también es avanzar.',
 'Tu progreso no necesita parecerse al de nadie más.',
 'Empezá por lo que está a tu alcance.',
 'Hay lugar para cambiar de rumbo sin abandonar tus metas.',
 'Un día difícil no borra el camino recorrido.',
 'Elegí un próximo paso que puedas sostener.'
]
export function fallbackQuote(uid:string,day:string) {
 let hash=0;for(const c of uid)hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0
 return originals[(hash+Math.floor(Date.parse(day+'T00:00:00Z')/86400000))%originals.length]
}
export function cleanQuote(raw:unknown):string|null {
 if(typeof raw!=='string')return null
 const value=raw.trim().replace(/^["“]|["”]$/g,'').trim()
 if(value.length<20||value.length>180||/[\r\n<>{}\x00-\x1f]/.test(value)||/https?:|www\.|[\d@]|^\s*[-*#]/i.test(value))return null
 return value
}
type Fields=Record<string,any>
const listCount=(value:any,limit:number)=>Array.isArray(value?.arrayValue?.values)?Math.min(limit,new Set(value.arrayValue.values.filter((v:any)=>typeof v?.stringValue==='string').map((v:any)=>v.stringValue)).size):0
export function quoteContext(items:Fields[],days:Fields[]) {
 // Never pass titles, IDs, diary, balances, transaction values or user text.
 const count=(kind:string)=>items.filter(f=>f?.type?.stringValue===kind).length
 return {habits:count('habit'),tasks:count('task')+count('recurringTask'),goals:count('goal'),
   recentHabitChecks:days.reduce((n,f)=>n+listCount(f?.habitIds,100),0),
   recentRecurringChecks:days.reduce((n,f)=>n+listCount(f?.recurringTaskIds,300),0),
   completedSingleTasks:items.filter(f=>f?.type?.stringValue==='task'&&f?.done?.booleanValue===true).length}
}
