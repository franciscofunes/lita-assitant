import {validScopeSet,SCOPES,boundedJson,type Config,type Scope} from './ltcMcpResource.ts'
import {consentConfig,type Consent} from './ltcMcpConsent.ts'
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
type Phase='login'|'consent'
type Action='inspect'|'accept'|'reject'
export type OryConfig={config:Config,adminOrigin:string,adminToken:string,ltcOrigin:string}
export function oryConfig(env:NodeJS.ProcessEnv=process.env):OryConfig|null{
 if(env.LTC_MCP_ORY_ENABLED!=='true')return null
 const config=consentConfig(env)
 if(!config||config.provider!=='ory')throw Error('CONFIG')
 const admin=new URL(env.LTC_MCP_ORY_ADMIN_ORIGIN||''),ltc=new URL(env.LTC_MCP_ORY_LTC_ORIGIN||'')
 if(admin.protocol!=='https:'||admin.href!==admin.origin+'/'||ltc.protocol!=='https:'||ltc.href!==ltc.origin+'/'||admin.username||admin.password||ltc.username||ltc.password||!env.LTC_MCP_ORY_ADMIN_TOKEN)throw Error('CONFIG')
 return {config,adminOrigin:admin.origin,adminToken:env.LTC_MCP_ORY_ADMIN_TOKEN,ltcOrigin:ltc.origin}
}
export function parseOryAction(v:unknown){
 if(!obj(v)||!['login','consent'].includes(String(v.phase))||!['inspect','accept','reject'].includes(String(v.action))||
 typeof v.challenge!=='string'||!(/^[A-Za-z0-9._~-]{16,4096}$/).test(v.challenge)||
 Object.keys(v).some(k=>!['phase','action','challenge','confirmed'].includes(k))||
 (v.action==='accept'?v.confirmed!==true:'confirmed'in v))throw Error('INVALID_ACTION')
 return {phase:v.phase as Phase,action:v.action as Action,challenge:v.challenge}
}
export function inspectChallenge(raw:unknown,phase:Phase,uid:string,config:Config){
 if(!obj(raw)||!obj(raw.client)||typeof raw.client.client_id!=='string'||!config.allowedClientIds.includes(raw.client.client_id)||
 !Array.isArray(raw.requested_scope)||typeof raw.request_url!=='string'||!(/^[A-Za-z0-9_-]{1,128}$/).test(uid))throw Error('INVALID_CHALLENGE')
 const scopes=SCOPES.filter(s=>(raw.requested_scope as unknown[]).includes(s))
 if(!validScopeSet(scopes)||scopes.length!==raw.requested_scope.length)throw Error('INVALID_SCOPE')
 const url=new URL(raw.request_url),issuer=new URL(config.issuer)
 if(url.origin!==issuer.origin||url.pathname!=='/oauth2/auth'||url.username||url.password||url.hash)throw Error('INVALID_REQUEST')
 const q=url.searchParams
 for(const key of ['client_id','response_type','code_challenge_method','code_challenge','redirect_uri','state'])if(q.getAll(key).length!==1)throw Error('INVALID_REQUEST')
 if(q.get('client_id')!==raw.client.client_id||q.get('response_type')!=='code'||q.get('code_challenge_method')!=='S256'||!(/^[A-Za-z0-9_-]{43}$/).test(q.get('code_challenge')||'')||!q.get('state'))throw Error('INVALID_REQUEST')
 const audiences=Array.from(new Set([...(Array.isArray(raw.requested_access_token_audience)?raw.requested_access_token_audience:[]),...(Array.isArray(raw.requested_resources)?raw.requested_resources:[])]))
 if(audiences.length!==1||audiences[0]!==config.resource)throw Error('INVALID_AUDIENCE')
 // Hydra validates registered redirect URIs; additionally require exact match
 // with a URI supplied by the trusted admin client response, not the browser.
 if(!Array.isArray(raw.client.redirect_uris)||!raw.client.redirect_uris.includes(q.get('redirect_uri')))throw Error('INVALID_REDIRECT')
 if((phase==='consent'||raw.skip===true)&&raw.subject!==uid)throw Error('OWNER_MISMATCH')
 return {clientId:raw.client.client_id,scopes}
}
export function consentSession(c:Consent|null,uid:string,clientId:string,scopes:Scope[],config:Config,now=Math.floor(Date.now()/1000)){
 if(!c||!validScopeSet(c.scopes)||!validScopeSet(scopes)||c.revoked||c.uid!==uid||c.clientId!==clientId||c.issuer!==config.issuer||c.resource!==config.resource||c.expiresAt<=now||c.grantedAt>now||!c.generation||!scopes.every(s=>c.scopes.includes(s)))throw Error('OWNER_CONSENT_REQUIRED')
 return {grant_scope:scopes,grant_access_token_audience:[config.resource],remember:false,session:{access_token:{firebase_uid:uid,ltc_consent_generation:c.generation}}}
}
export function issuerRedirect(raw:unknown,config:Config){
 if(!obj(raw)||typeof raw.redirect_to!=='string')throw Error('INVALID_REDIRECT')
 const url=new URL(raw.redirect_to)
 if(url.origin!==new URL(config.issuer).origin||url.pathname!=='/oauth2/auth'||url.username||url.password||url.hash)throw Error('INVALID_REDIRECT')
 return url.href
}
export async function oryRequest(cfg:OryConfig,phase:Phase,challenge:string,decision?:'accept'|'reject',body?:object,request:typeof fetch=fetch){
 const url=new URL('/admin/oauth2/auth/requests/'+phase+(decision?'/'+decision:''),cfg.adminOrigin)
 url.searchParams.set(phase+'_challenge',challenge)
 const r=await request(url,{method:decision?'PUT':'GET',headers:{Authorization:'Bearer '+cfg.adminToken,'Content-Type':'application/json',Accept:'application/json'},...(decision?{body:JSON.stringify(body)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)})
 if(!r.ok)throw Error('ORY_UNAVAILABLE')
 return boundedJson(r,65536)
}
