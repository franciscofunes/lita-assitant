import {pathToFileURL} from 'node:url'
import {randomBytes} from 'node:crypto'

// Run locally with synthetic staging credentials only. Never print response
// bodies, tokens, challenge URLs, JWT claims or financial values.
const prod=['https://holalita.vercel.app','https://llevatuscuentas.vercel.app','https://lleva-tus-cuentas.netlify.app']
class SmokeFailure extends Error {}
const fail=stage=>{throw new SmokeFailure(stage)}
const check=(value,stage)=>{if(!value)fail(stage)}
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const protocol='2025-11-25'
const fixtureA={currency:'USD',balance:101.25}
const fixtureB={currency:'ARS',name:'MCP synthetic B',institution:'Fixture institution'}
const scopeA=['portfolio:read','portfolio:amounts'],scopeB=['portfolio:read','portfolio:names']
function exactOrigin(value,{staging=false}={}){
 try{
  const u=new URL(value)
  check(u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password&&!prod.includes(value),'origin')
  if(staging)check(/(?:^|[.-])staging(?:[.-]|$)/.test(u.hostname),'origin')
  return u.origin
 }catch{fail('Invalid staging origin')}
}
function bearer(v){
 check(typeof v==='string'&&/^[A-Za-z0-9._~+\/=-]{20,4096}$/.test(v),'Missing or invalid fixture token')
 return v
}
function fixtureIdentity(token,project){
 // Claims are only a local safety check. The hosted backend must validate
 // signatures and identity; decoding here is NOT authentication.
 try{
  const parts=token.split('.');check(parts.length===3,'JWT')
  const p=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'))
  const now=Math.floor(Date.now()/1000)
  check(p.aud===project&&p.iss==='https://securetoken.google.com/'+project&&/^[A-Za-z0-9_-]{1,128}$/.test(p.sub)&&Number.isSafeInteger(p.exp)&&p.exp>now+60,'JWT')
  return p.sub
 }catch{fail('Firebase fixture token does not match isolated project or is expiring')}
}
export function readHostedFixtureConfig(env=process.env,mode='disabled'){
 check(['disabled','enabled','revoke'].includes(mode),'Unknown smoke mode')
 const lita=exactOrigin(env.LTC_SMOKE_LITA_ORIGIN,{staging:true}),ltc=exactOrigin(env.LTC_SMOKE_LTC_ORIGIN,{staging:true})
 check(lita!==ltc,'Staging origins must differ')
 const project=env.LTC_SMOKE_FIREBASE_PROJECT||''
 check(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)&&project.includes('staging')&&project!=='lleva-tus-cuentas','Invalid isolated Firebase project')
 const config={lita,ltc,project,mode,resource:lita+'/api/ltc/mcp'}
 if(mode==='disabled')return config
 check(env.LTC_SMOKE_SYNTHETIC_ONLY==='yes','Synthetic-only acknowledgement required')
 let issuer
 try{const u=new URL(env.LTC_SMOKE_ISSUER);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&!prod.includes(u.origin),'issuer');issuer=env.LTC_SMOKE_ISSUER}catch{fail('Invalid staging issuer')}
 const client=env.LTC_SMOKE_CLIENT_ID||''
 check(/^[A-Za-z0-9._~-]{1,128}$/.test(client),'Missing registered fixture client')
 const fa=bearer(env.LTC_SMOKE_FIREBASE_A),fb=bearer(env.LTC_SMOKE_FIREBASE_B)
 check(fixtureIdentity(fa,project)!==fixtureIdentity(fb,project),'Fixture identities must differ')
 if(mode==='revoke')check(env.LTC_SMOKE_ALLOW_REVOKE==='yes','Explicit fixture consent revocation acknowledgement required')
 return {...config,issuer,client,fa,fb}
}
export function withOAuthTokens(config,tokenA,tokenB){
 const a=bearer(tokenA),b=bearer(tokenB)
 check(a!==b&&a!==config.fa&&b!==config.fb&&a!==config.fb&&b!==config.fa,'Fixture identities must differ')
 return {...config,a,b}
}
export function readSmokeConfig(env=process.env,mode='disabled'){
 const config=readHostedFixtureConfig(env,mode)
 return mode==='disabled'?config:withOAuthTokens(config,env.LTC_SMOKE_OAUTH_A,env.LTC_SMOKE_OAUTH_B)
}
export async function bounded(response){
 const reader=response.body?.getReader();check(reader,'Missing response body')
 let size=0;const chunks=[]
 try{
  while(true){
   const {value,done}=await reader.read();if(done)break
   size+=value.byteLength
   if(size>128*1024){await reader.cancel();fail('Oversized response')}
   chunks.push(value)
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{fail('Invalid JSON response')}
 }finally{reader.releaseLock()}
}
export async function runSmoke(config,{request=fetch,report=()=>{}}={}){
 let id=0
 const call=async(path,{body,token,origin}={})=>{
  // Never follow redirects with credentials or allow caller-selected paths.
  check(['/api/ltc/mcp','/api/ltc/mcp-consent','/.well-known/oauth-protected-resource/api/ltc/mcp'].includes(path),'Unexpected endpoint')
  const headers={Accept:'application/json, text/event-stream',...(body!==undefined?{'Content-Type':'application/json','MCP-Protocol-Version':protocol}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{})}
  try{return await request(config.lita+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(35000)})}catch{fail('HTTPS request failed')}
 }
 const status=async(response,expected,stage)=>{
  if(response.status!==expected){await response.body?.cancel();fail(stage+' (HTTP '+response.status+', expected '+expected+')')}
  await response.body?.cancel()
  report(stage)
 }
 const rpc=async(method,params,token,origin)=>call('/api/ltc/mcp',{token,origin,body:{jsonrpc:'2.0',id:++id,method,...(params===undefined?{}:{params})}})
 const jsonRpc=async(response,stage)=>{
  check(response.status===200,stage+' (HTTP '+response.status+')')
  const body=await bounded(response)
  check(obj(body)&&body.jsonrpc==='2.0'&&body.id===id,stage+' JSON-RPC envelope')
  return body
 }
 const metadata=await call('/.well-known/oauth-protected-resource/api/ltc/mcp')
 if(config.mode==='disabled'){
  await status(metadata,404,'Disabled metadata')
  await status(await rpc('ping'),404,'Disabled MCP')
  await status(await call('/api/ltc/mcp-consent',{origin:config.ltc,body:{action:'list'}}),404,'Disabled consent')
  return
 }
 check(metadata.status===200,'Resource metadata unavailable (HTTP '+metadata.status+')')
 const m=await bounded(metadata)
 check(m.resource===config.resource&&Array.isArray(m.authorization_servers)&&m.authorization_servers.length===1&&m.authorization_servers[0]===config.issuer&&m.scopes_supported?.includes('portfolio:read'),'Resource metadata mismatch')
 report('Exact resource and issuer metadata')
 const unauth=await rpc('ping')
 check(unauth.headers.get('www-authenticate')?.includes(config.lita+'/.well-known/oauth-protected-resource/api/ltc/mcp'),'OAuth discovery challenge missing')
 await status(unauth,401,'Missing token rejected')
 await status(await rpc('ping',undefined,'invalid-'+randomBytes(24).toString('hex')),401,'Invalid token rejected')
 await status(await rpc('ping',undefined,undefined,'https://wrong-origin.invalid'),403,'Untrusted origin rejected')
 const consent=async(token,body)=>call('/api/ltc/mcp-consent',{origin:config.ltc,token,body})
 const readConsent=async(token,scopes)=>{
  const r=await consent(token,{action:'list'})
  check(r.status===200,'Fixture Firebase authorization unavailable (HTTP '+r.status+')')
  check(r.headers.get('access-control-allow-origin')===config.ltc,'Consent origin mismatch')
  const d=await bounded(r),row=d.connections?.find(c=>c.clientId===config.client)
  check(d.remoteEnabled===true&&row?.active===true&&Array.isArray(row.scopes)&&row.scopes.length===scopes.length&&scopes.every(s=>row.scopes.includes(s)),'Fixture consent scopes mismatch')
 }
 await readConsent(config.fa,scopeA);await readConsent(config.fb,scopeB);report('Two independent Firebase consents')
 const init=await jsonRpc(await rpc('initialize',{protocolVersion:protocol,capabilities:{},clientInfo:{name:'ltc-staging-smoke',version:'1'}},config.a),'Initialize')
 check(init.result?.protocolVersion===protocol,'Unexpected protocol negotiation')
 const tools=await jsonRpc(await rpc('tools/list',{},config.a),'Tool listing')
 check(tools.result?.tools?.length===4&&['portfolio_summary','portfolio_positions','portfolio_analytics','portfolio_scenario'].every(name=>tools.result.tools.some(t=>t.name===name&&t.annotations?.readOnlyHint===true)),'Unexpected exposed tools')
 const limitedTools=await jsonRpc(await rpc('tools/list',{},config.b),'Limited tool listing')
 check(limitedTools.result?.tools?.length===3&&limitedTools.result.tools.every(t=>['portfolio_summary','portfolio_positions','portfolio_analytics'].includes(t.name)),'Ungrantable tool exposed')
 report('Read-only tool discovery')
 const tool=async(token,name,args={})=>{
  const body=await jsonRpc(await rpc('tools/call',{name,arguments:args},token),'Tool call')
  check(body.result?.isError===false&&body.result.content?.length===1&&body.result.content[0].type==='text','Financial tool rejected')
  try{return JSON.parse(body.result.content[0].text)}catch{fail('Invalid tool data')}
 }
 const a=await tool(config.a,'portfolio_positions'),b=await tool(config.b,'portfolio_positions')
 const pa=a.items?.[0],pb=b.items?.[0]
 check(a.total===1&&a.items?.length===1&&a.privacy?.amounts===true&&a.privacy?.names===false&&pa?.currency===fixtureA.currency&&pa?.balance===fixtureA.balance&&!('name'in pa)&&!('institution'in pa),'Fixture A isolation/masking failed')
 check(b.total===1&&b.items?.length===1&&b.privacy?.amounts===false&&b.privacy?.names===true&&pb?.currency===fixtureB.currency&&pb?.balance===null&&pb?.name===fixtureB.name&&pb?.institution===fixtureB.institution,'Fixture B isolation/masking failed')
 const allowed=['currency','category','balance','annualRatePct','rateType','liquidity','maturityDate','lastVerifiedAt','rateVerifiedAt','name','institution']
 check([pa,pb].every(p=>Object.keys(p).every(k=>allowed.includes(k))),'Unexpected exposed field')
 report('Owner isolation and scope masking')
 const sa=await tool(config.a,'portfolio_summary'),sb=await tool(config.b,'portfolio_summary')
 check(sa.positionCount===1&&sa.currencyTotals?.length===1&&sa.currencyTotals[0].currency==='USD'&&sa.currencyTotals[0].knownBalanceTotal===fixtureA.balance,'Fixture A summary mismatch')
 check(sb.positionCount===1&&sb.currencyTotals?.length===1&&sb.currencyTotals[0].currency==='ARS'&&sb.currencyTotals[0].knownBalanceTotal===null&&sb.currencyTotals[0].knownBalanceCount===0,'Fixture B summary leaked balance')
 report('Native currency summaries')
 const aa=await tool(config.a,'portfolio_analytics'),ab=await tool(config.b,'portfolio_analytics')
 check(aa.currencies?.length===1&&aa.currencies[0].currency==='USD'&&aa.currencies[0].knownBalanceTotal===fixtureA.balance&&aa.currencies[0].concentration===null,'Fixture A analytics mismatch')
 check(ab.currencies?.length===1&&ab.currencies[0].currency==='ARS'&&ab.currencies[0].knownBalanceTotal===null&&ab.currencies[0].annualGrossInterest===null&&ab.currencies[0].concentration===null,'Fixture B analytics leaked amount')
 report('Scoped current analytics')
 const scenario=await tool(config.a,'portfolio_scenario',{mode:'list',currency:'USD'})
 check(scenario.mode==='list'&&scenario.positions?.length===1&&scenario.positions[0].balance===fixtureA.balance&&!('name'in scenario.positions[0])&&/^[a-f0-9]{64}$/.test(scenario.revision),'Scenario selection mismatch')
 await status(await rpc('tools/call',{name:'portfolio_scenario',arguments:{mode:'list',currency:'ARS'}},config.b),403,'Scenario without amounts denied')
 report('Scoped scenario selection')
 const invalid=await jsonRpc(await rpc('tools/call',{name:'portfolio_positions',arguments:{uid:'fixture-other'}},config.a),'Forbidden argument')
 check(invalid.error?.code===-32602&&!invalid.result,'Caller-supplied owner accepted')
 report('Arbitrary owner rejected')
 if(config.mode==='revoke'){
  const r=await consent(config.fa,{action:'revoke',clientId:config.client})
  check(r.status===200,'Fixture revocation failed (HTTP '+r.status+')')
  const d=await bounded(r)
  check(d.connection?.clientId===config.client&&d.connection.active===false,'Fixture revoke result mismatch')
  report('Fixture A consent revoked')
  await status(await rpc('tools/call',{name:'portfolio_summary',arguments:{}},config.a),403,'Revoked token denied')
  const still=await tool(config.b,'portfolio_summary')
  check(still.positionCount===1&&still.currencyTotals?.[0]?.currency==='ARS','Unrelated fixture affected by revocation')
  report('Fixture B remains authorized')
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const mode=process.argv[2]||'disabled'
  check(process.argv.length<=3,'Use disabled, enabled or revoke mode only')
  const config=readSmokeConfig(process.env,mode)
  await runSmoke(config,{report:stage=>console.log('PASS '+stage)})
  console.log('Hosted staging smoke checks passed ('+mode+').')
 }catch(e){
  // Errors from trusted checks carry only static text/status. Never dump
  // arbitrary exceptions or remote response bodies.
  console.error('Hosted staging checks failed. '+(e instanceof SmokeFailure?e.message.replace(/[\r\n]/g,' ').slice(0,180):'Unknown failure'))
  process.exitCode=1
 }
}
