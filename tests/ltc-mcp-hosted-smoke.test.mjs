import test from 'node:test'
import assert from 'node:assert/strict'
import {readSmokeConfig,runSmoke} from '../scripts/mcp-hosted-smoke.mjs'
const project='ltc-staging-fixture',lita='https://lita-mcp-staging.example',ltc='https://ltc-mcp-staging.example',issuer='https://issuer.example/'
const jwt=uid=>'header.'+Buffer.from(JSON.stringify({aud:project,iss:'https://securetoken.google.com/'+project,sub:uid,exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.fake-signature'
const env={LTC_SMOKE_LITA_ORIGIN:lita,LTC_SMOKE_LTC_ORIGIN:ltc,LTC_SMOKE_FIREBASE_PROJECT:project,LTC_SMOKE_SYNTHETIC_ONLY:'yes',LTC_SMOKE_ISSUER:issuer,LTC_SMOKE_CLIENT_ID:'fixture-client',LTC_SMOKE_FIREBASE_A:jwt('fixture-a'),LTC_SMOKE_FIREBASE_B:jwt('fixture-b'),LTC_SMOKE_OAUTH_A:'oauth-fixture-a-xxxxxxxxxxxxxxxx',LTC_SMOKE_OAUTH_B:'oauth-fixture-b-xxxxxxxxxxxxxxxx'}
test('staging config rejects production, ambiguous origins, nonfixture project and tokens',()=>{
 assert.equal(readSmokeConfig(env).resource,lita+'/api/ltc/mcp')
 for(const patch of [{LTC_SMOKE_LITA_ORIGIN:'https://holalita.vercel.app'},{LTC_SMOKE_LTC_ORIGIN:lita},{LTC_SMOKE_LITA_ORIGIN:lita+'/path'},{LTC_SMOKE_FIREBASE_PROJECT:'lleva-tus-cuentas'},{LTC_SMOKE_FIREBASE_PROJECT:'ltc-other-staging'},{LTC_SMOKE_FIREBASE_B:env.LTC_SMOKE_FIREBASE_A},{LTC_SMOKE_OAUTH_B:env.LTC_SMOKE_OAUTH_A},{LTC_SMOKE_SYNTHETIC_ONLY:'no'}])assert.throws(()=>readSmokeConfig({...env,...patch},'enabled'))
 assert.throws(()=>readSmokeConfig(env,'revoke'),/acknowledgement/)
 assert.equal(readSmokeConfig({...env,LTC_SMOKE_ALLOW_REVOKE:'yes'},'revoke').mode,'revoke')
})
test('disabled checks are credential-free and fail if metadata becomes available',async()=>{
 const config=readSmokeConfig(env)
 const paths=[],reports=[]
 await runSmoke(config,{request:async(url,init)=>{paths.push(url);assert.equal(init.headers.Authorization,undefined);assert.equal(init.redirect,'error');return new Response(null,{status:404})},report:s=>reports.push(s)})
 assert.equal(paths.length,3);assert.equal(reports.length,3)
 await assert.rejects(runSmoke(config,{request:async()=>Response.json({})}),/Disabled metadata/)
})
function transport({leak=false,wrongOwner=false,revocationBroken=false}={}){
 const requests=[];let revoked=false
 const request=async(url,init)=>{
  assert.equal(new URL(url).origin,lita);assert.equal(init.redirect,'error')
  const path=new URL(url).pathname,token=init.headers.Authorization?.slice(7),body=init.body?JSON.parse(init.body):null
  requests.push({path,body,token})
  if(path.includes('.well-known'))return Response.json({resource:lita+'/api/ltc/mcp',authorization_servers:[issuer],scopes_supported:['portfolio:read']})
  if(path.endsWith('mcp-consent')){
   assert.equal(init.headers.Origin,ltc)
   const a=token===env.LTC_SMOKE_FIREBASE_A
   assert.ok(a||token===env.LTC_SMOKE_FIREBASE_B)
   if(body.action==='revoke'){assert.ok(a);revoked=true;return Response.json({connection:{clientId:env.LTC_SMOKE_CLIENT_ID,active:false}})}
   return Response.json({remoteEnabled:true,connections:[{clientId:env.LTC_SMOKE_CLIENT_ID,active:true,scopes:['portfolio:read',a?'portfolio:amounts':'portfolio:names']}]},{headers:{'Access-Control-Allow-Origin':ltc}})
  }
  if(init.headers.Origin)return new Response(null,{status:403})
  if(![env.LTC_SMOKE_OAUTH_A,env.LTC_SMOKE_OAUTH_B].includes(token))return new Response(null,{status:401,headers:{'WWW-Authenticate':'Bearer resource_metadata="'+lita+'/.well-known/oauth-protected-resource/api/ltc/mcp"'}})
  const a=token===env.LTC_SMOKE_OAUTH_A,reply=result=>Response.json({jsonrpc:'2.0',id:body.id,result})
  if(body.method==='initialize')return reply({protocolVersion:'2025-11-25'})
  if(body.method==='tools/list')return reply({tools:['portfolio_summary','portfolio_positions','portfolio_analytics',...(a?['portfolio_scenario']:[])].map(name=>({name,annotations:{readOnlyHint:true}}))})
  if(body.params.arguments.uid)return Response.json({jsonrpc:'2.0',id:body.id,error:{code:-32602}})
  if(a&&revoked&&!revocationBroken)return new Response(null,{status:403})
  const isA=a&&!wrongOwner
  if(body.params.name==='portfolio_scenario'){
   if(!a)return new Response(null,{status:403})
   return reply({isError:false,content:[{type:'text',text:JSON.stringify({mode:'list',revision:'a'.repeat(64),positions:[{asset:'asset-001',balance:isA?101.25:null}]})}]})
  }
  if(body.params.name==='portfolio_analytics')return reply({isError:false,content:[{type:'text',text:JSON.stringify({currencies:[{currency:isA?'USD':'ARS',knownBalanceTotal:isA?101.25:null,annualGrossInterest:null,concentration:null}]})}]})
  const data=body.params.name==='portfolio_positions'?{total:1,privacy:{amounts:a,names:!a},items:[isA?{currency:'USD',balance:101.25,...(leak?{notes:'unexpected'}:{})}:{currency:'ARS',balance:null,name:'MCP synthetic B',institution:'Fixture institution'}]}:{positionCount:1,currencyTotals:[{currency:isA?'USD':'ARS',knownBalanceTotal:isA?101.25:null,knownBalanceCount:isA?1:0}]}
  return reply({isError:false,content:[{type:'text',text:JSON.stringify(data)}]})
 }
 return {requests,request}
}
test('enabled and explicit revoke paths check real contract with two fixtures',async()=>{
 for(const mode of ['enabled','revoke']){
  const {requests,request}=transport()
  const reports=[]
  await runSmoke(readSmokeConfig({...env,LTC_SMOKE_ALLOW_REVOKE:'yes'},mode),{request,report:s=>reports.push(s)})
  assert.equal(requests.filter(r=>r.body?.action==='revoke').length,mode==='revoke'?1:0)
  assert.ok(reports.includes('Owner isolation and scope masking'))
  assert.ok(reports.every(s=>!s.includes('oauth-fixture')))
 }
})
test('unexpected fields, cross-owner responses and ineffective revocation fail the check',async()=>{
 for(const opts of [{leak:true},{wrongOwner:true},{revocationBroken:true}]){
  await assert.rejects(runSmoke(readSmokeConfig({...env,LTC_SMOKE_ALLOW_REVOKE:'yes'},'revoke'),{request:transport(opts).request}))
 }
})
