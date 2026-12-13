// Operator-approved, short-lived task policy. Never selects an unconfigured model.
type Task='open'|'evaluate'
type Provider={id:string,model:string,fallbackModels?:string[]}
type Preference={provider:string,model:string}
type Mode='off'|'shadow'|'active'
const identity=(p:Provider)=>p.id+'\u0000'+p.model
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(v)
export function routeHabitProviders<T extends Provider>(providers:T[],action:Task,mode:unknown,raw:unknown,now=Date.now(),allow=true){
 const unchanged=(reason:string)=>({providers,mode:'off' as Mode,reason,preferred:null as Preference|null})
 if(mode!=='shadow'&&mode!=='active')return unchanged('disabled')
 if(!allow)return unchanged('default_context')
 if(typeof raw!=='string'||raw.length>8192)return unchanged('missing_policy')
 try{
  const policy=JSON.parse(raw)
  if(policy?.version!==1||typeof policy.generatedAt!=='string'||typeof policy.expiresAt!=='string')return unchanged('invalid_policy')
  const generated=Date.parse(policy.generatedAt),expires=Date.parse(policy.expiresAt)
  if(!Number.isFinite(generated)||!Number.isFinite(expires)||generated>now||expires<=now||expires-generated>7*86400000)return unchanged('expired_or_invalid_policy')
  const target=policy.tasks?.[action]
  if(!target||!validId(target.provider)||!validId(target.model))return unchanged('no_task_preference')
  const matches=providers.filter(p=>p.id===target.provider&&p.model===target.model&&!p.fallbackModels?.length)
  if(matches.length!==1)return unchanged('model_unavailable_or_ambiguous')
  const preferred={provider:matches[0].id,model:matches[0].model}
  const ordered=[matches[0],...providers.filter(p=>identity(p)!==identity(matches[0]))]
  return {providers:mode==='active'?ordered:providers,mode:mode as Mode,reason:'approved_policy',preferred}
 }catch{return unchanged('invalid_policy')}
}
