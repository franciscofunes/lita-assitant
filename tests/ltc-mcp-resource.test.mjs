import test from 'node:test'
import assert from 'node:assert/strict'
import {remoteConfig,metadata,grantFromIntrospection,introspect,publicPosition,readPositions,parseTool,toolResult,boundedJson} from '../src/lib/ltcMcpResource.ts'
const env={LTC_MCP_ENABLED:'true',LTC_MCP_RESOURCE:'https://lita.example/api/ltc/mcp',LTC_MCP_ISSUER:'https://auth.example',LTC_MCP_INTROSPECTION_URL:'https://auth.example/introspect',LTC_MCP_INTROSPECTION_CLIENT_ID:'resource',LTC_MCP_INTROSPECTION_CLIENT_SECRET:'secret',LTC_MCP_ALLOWED_CLIENT_IDS:'client',FIREBASE_PROJECT_ID:'test-project'}
const config=remoteConfig(env),now=10000
const claims={active:true,iss:config.issuer,aud:config.resource,sub:'subject',firebase_uid:'owner-a',client_id:'client',iat:now-10,exp:now+300,scope:'portfolio:read portfolio:amounts'}
test('disabled by default and configuration fails closed',()=>{
 assert.equal(remoteConfig({}),null)
 assert.throws(()=>remoteConfig({...env,LTC_MCP_INTROSPECTION_URL:'https://other.example/introspect'}))
 assert.throws(()=>remoteConfig({...env,LTC_MCP_ALLOWED_CLIENT_IDS:''}))
 assert.deepEqual(metadata(config).authorization_servers,['https://auth.example'])
 assert.equal(metadata(config).resource,config.resource)
})
test('requires trusted issuer, exact audience, account mapping, allowed client, active short-lived consent and read scope',()=>{
 assert.deepEqual(grantFromIntrospection(claims,config,now),{uid:'owner-a',scopes:['portfolio:read','portfolio:amounts'],clientId:'client',issuedAt:now-10})
 for(const patch of [{active:false},{iss:'https://other.example'},{aud:'https://other.example'},{aud:[config.resource,'another']},{exp:now},{exp:now+901},{nbf:now+1},{firebase_uid:'../other'},{firebase_uid:undefined},{client_id:'other'},{scope:'portfolio:amounts'},{scope:'portfolio:write'}]){
  assert.equal(grantFromIntrospection({...claims,...patch},config,now),null)
 }
})
test('introspection runs on every call and rejects revocation without reusing cached grants',async()=>{
 let calls=0
 const fetcher=async(url,init)=>{calls++;assert.equal(url,config.introspection);assert.equal(init.redirect,'error');assert.ok(init.headers.Authorization.startsWith('Basic '));return Response.json({...claims,active:calls===1,iat:Math.floor(Date.now()/1000)-10,exp:Math.floor(Date.now()/1000)+300})}
 const bearer='Bearer '+ 'x'.repeat(32)
 assert.equal((await introspect(bearer,config,fetcher)).uid,'owner-a')
 assert.equal(await introspect(bearer,config,fetcher),null)
 assert.equal(calls,2)
 assert.equal(await introspect(null,config,fetcher),null)
 assert.equal(calls,2)
})
const fields={currency:{stringValue:'USD'},balance:{doubleValue:1000},annualRate:{integerValue:'4'},name:{stringValue:'Example account'},institution:{stringValue:'Example bank'},cbu:{stringValue:'SECRET-CBU'},accountNumber:{stringValue:'SECRET-ACCOUNT'},notes:{stringValue:'SECRET-NOTE'}}
test('field projection and output scopes hide balances, names and identifiers independently',()=>{
 const base={uid:'owner-a',scopes:['portfolio:read']}
 assert.equal(publicPosition(fields,base).balance,null)
 assert.equal(publicPosition(fields,base).name,undefined)
 assert.equal(publicPosition(fields,base).annualRatePct,4)
 const p=publicPosition(fields,{uid:'owner-a',scopes:['portfolio:read','portfolio:names']})
 assert.equal(p.name,'Example account');assert.equal(p.balance,null)
 assert.doesNotMatch(JSON.stringify(p),/SECRET/)
})
test('two owners are read through separate fixed paths, field masks and read-only GET',async()=>{
 const observed=[]
 const fetcher=async(url,init)=>{observed.push(String(url));assert.equal(init.method,undefined);assert.equal(init.redirect,'error');assert.equal(url.hostname,'firestore.googleapis.com');assert.ok(!url.searchParams.getAll('mask.fieldPaths').includes('balance'));assert.ok(!url.searchParams.getAll('mask.fieldPaths').includes('name'));return Response.json({documents:[{name:'private-document-id',fields}]})}
 for(const uid of ['owner-a','owner-b']){
  const result=await readPositions(config,{uid,scopes:['portfolio:read']},'server-token',fetcher)
  assert.equal(result[0].balance,null);assert.doesNotMatch(JSON.stringify(result),/private-document-id|SECRET/)
 }
 assert.match(observed[0],/users\/owner-a\/portfolioPositions/)
 assert.match(observed[1],/users\/owner-b\/portfolioPositions/)
 await assert.rejects(readPositions(config,{uid:'../other',scopes:['portfolio:read']},'server-token',fetcher))
 assert.equal(observed.length,2)
})
test('rejects arbitrary UID, query, write and page arguments and partial Firestore responses',async()=>{
 for(const [name,args] of [['portfolio_positions',{uid:'owner-b'}],['portfolio_positions',{path:'users'}],['portfolio_positions',{limit:21}],['portfolio_summary',{currency:'USD'}],['portfolio_delete',{}]])assert.throws(()=>parseTool(name,args))
 await assert.rejects(readPositions(config,{uid:'owner-a',scopes:['portfolio:read']},'token',async()=>Response.json({nextPageToken:'next',documents:[]})),/POSITION_LIMIT/)
 await assert.rejects(boundedJson(new Response('x'.repeat(100)),20),/SIZE/)
})
test('totals do not aggregate currencies or reveal masked balances',()=>{
 const grant={uid:'owner-a',scopes:['portfolio:read','portfolio:amounts']}
 const a=publicPosition(fields,grant),b=publicPosition({...fields,currency:{stringValue:'ARS'},balance:{integerValue:'2000'}},grant)
 const result=toolResult([a,b],grant,parseTool('portfolio_summary',{}))
 assert.deepEqual(result.currencyTotals.map(x=>[x.currency,x.knownBalanceTotal]),[['USD',1000],['ARS',2000]])
 const hidden={uid:'owner-a',scopes:['portfolio:read']}
 assert.equal(toolResult([publicPosition(fields,hidden)],hidden,parseTool('portfolio_summary',{})).currencyTotals[0].knownBalanceTotal,null)
})
