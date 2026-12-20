import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {readHostedFixtureConfig,withOAuthTokens,bounded,runSmoke} from './mcp-hosted-smoke.mjs'

const exec=promisify(execFile)
const CALLBACK_PORT=16275
const CALLBACK_PATH='/callback'
const PROTOCOL='2025-11-25'
const scopesA=['portfolio:read','portfolio:amounts']
const scopesB=['portfolio:read','portfolio:names']
const random=()=>randomBytes(32).toString('base64url')
class AcceptanceFailure extends Error {}
const check=(condition,stage)=>{if(!condition)throw new AcceptanceFailure(stage)}
const exactState=(actual,expected)=>typeof actual==='string'&&actual.length===expected.length&&Buffer.byteLength(actual)===Buffer.byteLength(expected)&&timingSafeEqual(Buffer.from(actual),Buffer.from(expected))

export function readOAuthConfig(env=process.env,mode='enabled'){
 check(['enabled','revoke'].includes(mode),'Unknown OAuth acceptance mode')
 const cfg=readHostedFixtureConfig(env,mode)
 // Restrict this runner to the root issuer and fixed Ory endpoints supported
 // by the existing consent bridge; do not trust arbitrary discovery URLs.
 const u=new URL(cfg.issuer)
 check(u.pathname==='/'&&u.origin!==cfg.lita&&u.origin!==cfg.ltc,'Expected a separate root staging issuer')
 check(env.LTC_SMOKE_BROWSER_OAUTH==='yes','Explicit browser OAuth fixture acknowledgement required')
 return cfg
}
async function requestJson(request,url,init={},stage){
 let response
 try{response=await request(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})}
 catch{throw new AcceptanceFailure(stage+' request failed')}
 return response
}
async function readJson(response,stage){
 if(!response.ok){await response.body?.cancel();throw new AcceptanceFailure(stage+' (HTTP '+response.status+')')}
 try{return await bounded(response)}catch{throw new AcceptanceFailure(stage+' invalid JSON')}
}
export async function discover(config,request=fetch){
 const response=await requestJson(request,config.resource,{method:'POST',headers:{Accept:'application/json, text/event-stream','Content-Type':'application/json','MCP-Protocol-Version':PROTOCOL},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})},'Resource challenge')
 const metadataUrl=config.lita+'/.well-known/oauth-protected-resource/api/ltc/mcp'
 const challenge=response.headers.get('www-authenticate')||''
 await response.body?.cancel()
 check(response.status===401&&challenge.startsWith('Bearer ')&&challenge.includes('resource_metadata="'+metadataUrl+'"'),'Unexpected resource challenge')
 const metadata=await readJson(await requestJson(request,metadataUrl,{},'Resource metadata'),'Resource metadata')
 check(metadata?.resource===config.resource&&Array.isArray(metadata.authorization_servers)&&metadata.authorization_servers.length===1&&metadata.authorization_servers[0]===config.issuer,'Unexpected resource or issuer')
 check([...scopesA,...scopesB].every(s=>Array.isArray(metadata.scopes_supported)&&metadata.scopes_supported.includes(s)),'Missing fixture scopes')
 const origin=new URL(config.issuer).origin
 let r=await requestJson(request,origin+'/.well-known/oauth-authorization-server',{},'OAuth discovery')
 if(r.status===404){
  await r.body?.cancel()
  r=await requestJson(request,origin+'/.well-known/openid-configuration',{},'OIDC discovery')
 }
 const d=await readJson(r,'Issuer metadata')
 check(d?.issuer===config.issuer&&d.authorization_endpoint===origin+'/oauth2/auth'&&d.token_endpoint===origin+'/oauth2/token','Unexpected issuer endpoints')
 check(Array.isArray(d.code_challenge_methods_supported)&&d.code_challenge_methods_supported.includes('S256'),'Issuer has not advertised PKCE S256')
 check(Array.isArray(d.response_types_supported)&&d.response_types_supported.includes('code'),'Issuer has not advertised authorization code')
 return {authorization:d.authorization_endpoint,token:d.token_endpoint}
}

export async function launchBrowser(url){
 // No shell interpolation, no logging of authorization URLs, no automated
 // sign-in. Only the local desktop user approves access to the fixture account.
 const cmd=process.platform==='darwin'?'open':process.platform==='linux'?'xdg-open':null
 check(cmd,'Use a local macOS or Linux desktop with a browser')
 try{await exec(cmd,[url],{timeout:15000,maxBuffer:4096})}
 catch{throw new AcceptanceFailure('Could not open local browser')}
}

export function parseCallback(url,host,state,issuer){
 check(host===url.host&&url.pathname===CALLBACK_PATH,'Unexpected callback destination')
 for(const key of ['state','code','error','iss'])check(url.searchParams.getAll(key).length<=1,'Duplicate callback parameter')
 check(exactState(url.searchParams.get('state'),state),'OAuth state mismatch')
 check(!url.searchParams.has('iss')||url.searchParams.get('iss')===issuer,'Callback issuer mismatch')
 check(!url.searchParams.has('error'),'Authorization declined or failed')
 const code=url.searchParams.get('code')
 check(typeof code==='string'&&code.length>0&&code.length<=4096&&!/[\x00-\x20\x7f]/.test(code),'Missing or invalid authorization code')
 return code
}

async function browserCode(config,endpoints,scopes,{launch=launchBrowser,port=CALLBACK_PORT,timeoutMs=300000}={}){
 const state=random(),verifier=random()
 const challenge=createHash('sha256').update(verifier).digest('base64url')
 let server,timeout,settled=false,finish,fail
 const received=new Promise((resolve,reject)=>{finish=resolve;fail=reject})
 // Ensure early rejection while the browser opener is pending is handled.
 received.catch(()=>{})
 try{
  server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:10000},(req,res)=>{
   const host='127.0.0.1:'+server.address().port
   const respond=(status,message)=>{
    res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Connection':'close'})
    res.end(message)
   }
   if(req.method!=='GET'||req.headers.host!==host||!req.url?.startsWith(CALLBACK_PATH+'?')){respond(404,'Not found');return}
   if(settled){respond(409,'Callback already received');return}
   try{
    const url=new URL(req.url,'http://'+host)
    const code=parseCallback(url,host,state,config.issuer)
    settled=true;respond(200,'Authorization received. Return to your terminal.');finish(code)
   }catch(e){settled=true;respond(400,'Authorization rejected. Return to your terminal.');fail(e instanceof AcceptanceFailure?e:new AcceptanceFailure('Invalid callback'))}
  })
  await new Promise((resolve,reject)=>{
   server.once('error',reject)
   server.listen(port,'127.0.0.1',resolve)
  }).catch(()=>{throw new AcceptanceFailure('Could not bind loopback callback port')})
  const redirectUri='http://127.0.0.1:'+server.address().port+CALLBACK_PATH
  const url=new URL(endpoints.authorization)
  for(const [k,v] of Object.entries({client_id:config.client,response_type:'code',redirect_uri:redirectUri,scope:scopes.join(' '),resource:config.resource,state,code_challenge:challenge,code_challenge_method:'S256',prompt:'login'}))url.searchParams.set(k,v)
  timeout=setTimeout(()=>fail(new AcceptanceFailure('Browser authorization timed out')),timeoutMs)
  const [code]=await Promise.all([received,launch(url.href)])
  return {code,verifier,redirectUri}
 }finally{
  clearTimeout(timeout)
  if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})
 }
}
export async function authorize(config,endpoints,scopes,{request=fetch,launch=launchBrowser,port=CALLBACK_PORT,timeoutMs=300000}={}){
 const origin=new URL(config.issuer).origin
 check(endpoints.authorization===origin+'/oauth2/auth'&&endpoints.token===origin+'/oauth2/token','Unexpected issuer endpoints')
 check([scopesA,scopesB].some(s=>s.length===scopes.length&&s.every((v,i)=>v===scopes[i])),'Unexpected fixture scopes')
 const {code,verifier,redirectUri}=await browserCode(config,endpoints,scopes,{launch,port,timeoutMs})
 // RFC 8707 resource is sent at BOTH endpoints. Never fall back to audience
 // or forward Firebase tokens/client secrets to the issuer.
 const body=new URLSearchParams({grant_type:'authorization_code',client_id:config.client,code,redirect_uri:redirectUri,code_verifier:verifier,resource:config.resource})
 const token=await readJson(await requestJson(request,endpoints.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body},'Token exchange'),'Token exchange')
 check(typeof token?.access_token==='string'&&/^[A-Za-z0-9._~+\/=-]{20,4096}$/.test(token.access_token)&&typeof token.token_type==='string'&&token.token_type.toLowerCase()==='bearer','Invalid access token response')
 check(!Object.hasOwn(token,'refresh_token'),'Unexpected refresh token')
 if(Object.hasOwn(token,'scope'))check(typeof token.scope==='string'&&token.scope.split(' ').length===scopes.length&&scopes.every(s=>token.scope.split(' ').includes(s)),'Unexpected access token scopes')
 return token.access_token
}

export async function runBrowserAcceptance(config,{request=fetch,launch=launchBrowser,port=CALLBACK_PORT,timeoutMs=300000,report=()=>{}}={}){
 const endpoints=await discover(config,request)
 report('Resource and issuer discovery; PKCE S256 advertised')
 report('Sign in as synthetic fixture A and approve read + amounts in your browser')
 const a=await authorize(config,endpoints,scopesA,{request,launch,port,timeoutMs})
 report('Fixture A authorization code exchanged')
 report('Switch to synthetic fixture B in LTC and approve read + names in your browser')
 const b=await authorize(config,endpoints,scopesB,{request,launch,port,timeoutMs})
 report('Fixture B authorization code exchanged')
 await runSmoke(withOAuthTokens(config,a,b),{request,report})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  check(process.argv.length<=3,'Use enabled or revoke mode only')
  await runBrowserAcceptance(readOAuthConfig(process.env,process.argv[2]||'enabled'),{report:stage=>console.log(stage)})
  console.log('Hosted browser OAuth acceptance passed.')
 }catch(e){
  // Never emit token responses, callback URLs, raw exceptions or credentials.
  console.error('Hosted browser OAuth acceptance failed. '+(e instanceof AcceptanceFailure?e.message:'Check fixture configuration and hosted smoke prerequisites.'))
  process.exitCode=1
 }
}
