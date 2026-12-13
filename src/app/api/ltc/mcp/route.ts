import {stagingGate} from '@/lib/ltcMcpStaging'
import {remoteConfig,introspect,boundedJson,readOnlyAccessToken,readPositions,TOOLS,parseTool,toolResult} from '@/lib/ltcMcpResource'
import {consentConfig,consentStore,consentAllows} from '@/lib/ltcMcpConsent'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=30
const versions=['2025-11-25','2025-06-18','2025-03-26']
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
const json=(status:number,data:object,extra:Record<string,string>={})=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json',...extra}})
const empty=(status:number,extra:Record<string,string>={})=>new Response(null,{status,headers:{...headers,...extra}})
const rpc=(id:string|number|null,result:object)=>json(200,{jsonrpc:'2.0',id,result})
const error=(id:string|number|null,code:number,message:string,status=200)=>json(status,{jsonrpc:'2.0',id,error:{code,message}})
export async function GET(){return empty(405,{Allow:'POST'})}
export async function DELETE(){return empty(405,{Allow:'POST'})}
export async function POST(req:Request){
 let config:ReturnType<typeof remoteConfig>
 try{config=remoteConfig()}catch{return empty(503)}
 if(!config)return empty(404)
 try{stagingGate()}catch{return empty(503)}
 try{if(!consentConfig())return empty(503)}catch{return empty(503)}
 const u=new URL(req.url),resource=new URL(config.resource)
 if(u.origin!==resource.origin||u.pathname!==resource.pathname||u.search)return empty(400)
 const origin=req.headers.get('origin')
 if(origin!==null&&!config.allowedOrigins.includes(origin))return empty(403)
 const challenge='Bearer resource_metadata="'+resource.origin+'/.well-known/oauth-protected-resource/api/ltc/mcp"'
 let grant:Awaited<ReturnType<typeof introspect>>
 try{grant=await introspect(req.headers.get('authorization'),config)}catch{return empty(503)}
 if(!grant)return empty(401,{'WWW-Authenticate':challenge+', error="invalid_token"'})
 if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return empty(415)
 let body:any
 try{body=await boundedJson(req,65536)}catch{return error(null,-32700,'Invalid or oversized JSON',400)}
 if(!body||typeof body!=='object'||Array.isArray(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string')return error(null,-32600,'Invalid request',400)
 const notification=!Object.prototype.hasOwnProperty.call(body,'id')
 const id=notification?null:body.id
 if(!notification&&typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'Invalid request ID',400)
 const params=body.params
 if(body.method==='initialize'&&!notification){
  if(!params||typeof params.protocolVersion!=='string')return error(id,-32602,'Invalid initialization')
  return rpc(id,{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'ltc-portfolio-remote-preview',version:'0.1.0'},instructions:'Read-only registered positions, not live market quotes. Respect the granted scopes; do not combine currencies.'})
 }
 // Stateless 2025-family Streamable HTTP preview: no server session or SSE.
 const version=req.headers.get('mcp-protocol-version')||'2025-03-26'
 if(!versions.includes(version))return error(id,-32600,'Unsupported protocol version',400)
 if(notification)return empty(202)
 if(body.method==='ping')return rpc(id,{})
 if(body.method==='tools/list'){
  if(params!==undefined&&(!params||typeof params!=='object'||Array.isArray(params)||Object.keys(params).some(k=>k!=='_meta')))return error(id,-32602,'Invalid list arguments')
  return rpc(id,{tools:TOOLS})
 }
 if(body.method!=='tools/call')return error(id,-32601,'Method not found')
 let parsed:ReturnType<typeof parseTool>
 try{
  if(!params||typeof params!=='object'||Array.isArray(params)||Object.keys(params).some(k=>!['name','arguments','_meta'].includes(k)))throw Error()
  parsed=parseTool(params.name,params.arguments===undefined?{}:params.arguments)
 }catch{return error(id,-32602,'Invalid tool or arguments')}
 // In production enforce a durable per-grant gateway limit before enabling.
 // Warm-instance limit is only a secondary protection, not distributed.
 if(!allowRead(grant.uid))return empty(429,{'Retry-After':'60'})
 try{
  const access=await readOnlyAccessToken(config)
  const store=consentStore(config,access)
  const before=await store.get(grant.uid,grant.clientId)
  if(!consentAllows(before?.consent??null,grant,config))return empty(403)
  const positions=await readPositions(config,grant,access)
  const after=await store.get(grant.uid,grant.clientId)
  if(!after||after.updateTime!==before?.updateTime||!consentAllows(after.consent,grant,config))return empty(403)
  const data=toolResult(positions,grant,parsed)
  return rpc(id,{content:[{type:'text',text:JSON.stringify(data)}],isError:false})
 }catch{return rpc(id,{content:[{type:'text',text:'Portfolio unavailable or exceeds the preview limits.'}],isError:true})}
}
const hits=new Map<string,{window:number,count:number}>()
function allowRead(uid:string){
 const window=Math.floor(Date.now()/60000)
 if(hits.size>=500)for(const [key,value] of Array.from(hits.entries()))if(value.window!==window)hits.delete(key)
 const existing=hits.get(uid)
 if(!existing&&hits.size>=500)return false
 const count=existing?.window===window?existing.count:0
 if(count>=10)return false
 hits.set(uid,{window,count:count+1});return true
}
