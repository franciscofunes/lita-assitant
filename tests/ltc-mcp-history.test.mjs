import test from 'node:test'
import assert from 'node:assert/strict'
import {readHistory,historyResult,canReadHistory} from '../src/lib/ltcMcpHistory.ts'
import {remoteConfig,grantFromIntrospection,metadata,parseTool,TOOLS,toolResult} from '../src/lib/ltcMcpResource.ts'
import {parseConsentAction,makeConsent,consentAllows,publicConsent} from '../src/lib/ltcMcpConsent.ts'
import {consentSession} from '../src/lib/ltcMcpOry.ts'
const grant={uid:'fixture-a',clientId:'fixture-client',issuedAt:101,scopes:['portfolio:read','portfolio:amounts','portfolio:history']}
const config=remoteConfig({LTC_MCP_ENABLED:'true',LTC_MCP_RESOURCE:'https://lita.example/api/ltc/mcp',LTC_MCP_ISSUER:'https://auth.example',LTC_MCP_INTROSPECTION_URL:'https://auth.example/introspect',LTC_MCP_INTROSPECTION_CLIENT_ID:'resource',LTC_MCP_INTROSPECTION_CLIENT_SECRET:'secret',LTC_MCP_ALLOWED_CLIENT_IDS:'fixture-client',FIREBASE_PROJECT_ID:'fixture-project'})
const position={id:'PRIVATE-POSITION',currency:'USD',balance:1190,category:'Cuenta remunerada',trackingMode:'DAILY_RATE',name:'PRIVATE-NAME',institution:'PRIVATE-BANK'}
const row=(i,patch={})=>({id:'PRIVATE-SNAPSHOT-'+i,positionId:position.id,currency:'USD',capturedAt:'2026-12-'+String(i).padStart(2,'0')+'T00:00:00Z',balance:1000,observedEarning:0,confirmedEarning:0,cashFlow:0,changeType:'unclassified',nav:null,shares:null,...patch})
const rows=[row(1,{observedEarning:1000,changeType:'deposit',cashFlow:1000}),row(2,{balance:1200,observedEarning:200,cashFlow:200,changeType:'deposit'}),row(3,{balance:1210,observedEarning:10,confirmedEarning:10,changeType:'earning'}),row(4,{balance:1190,observedEarning:-20,cashFlow:-25,confirmedEarning:5,changeType:'mixed'})]
test('explicit history requires amounts and read, and does not expand an old grant',async()=>{
 const old={...grant,scopes:['portfolio:read','portfolio:amounts']}
 assert.equal(canReadHistory(old),false)
 assert.equal(canReadHistory(grant),true)
 let requests=0
 await assert.rejects(readHistory(config,old,'fixture',async()=>{requests++;throw Error('unexpected read')}),/FORBIDDEN/)
 assert.equal(requests,0)
 assert.throws(()=>historyResult({positions:[],rows:[]},old),/FORBIDDEN/)
 const action={action:'authorize',clientId:grant.clientId,confirmed:true,scopes:grant.scopes}
 assert.deepEqual(parseConsentAction(action,config).scopes,['portfolio:read','portfolio:amounts','portfolio:history'])
 assert.throws(()=>parseConsentAction({...action,scopes:['portfolio:read','portfolio:history']},config))
 assert.throws(()=>makeConsent(grant.uid,grant.clientId,['portfolio:read','portfolio:history'],config,100))
 assert.equal(consentAllows(makeConsent(old.uid,old.clientId,old.scopes,config,100),grant,config,102),false)
 const claims={active:true,iss:config.issuer,aud:config.resource,sub:'subject',firebase_uid:grant.uid,client_id:grant.clientId,iat:101,exp:200,scope:grant.scopes.join(' ')}
 assert.ok(grantFromIntrospection(claims,config,102))
 assert.equal(grantFromIntrospection({...claims,scope:'portfolio:read portfolio:history'},config,102),null)
 assert.ok(metadata(config).scopes_supported.includes('portfolio:history'))
})
test('reconciles deposits, withdrawals, interest and mixed flows without treating opening balance as income',()=>{
 const out=historyResult({positions:[position],rows:[...rows,row(5,{positionId:'deleted-position'})]},grant,0,2)
 const p=out.positions[0]
 assert.equal(p.status,'reconciled_recorded_period')
 assert.equal(p.openingBalance,1000);assert.equal(p.closingBalance,1190)
 assert.equal(p.deposits,200);assert.equal(p.withdrawals,25);assert.equal(p.creditedInterest,15);assert.equal(p.periodGain,15)
 assert.equal(out.excludedSnapshotCount,1);assert.equal(out.observationCount,4);assert.equal(out.nextOffset,2)
 assert.equal(out.observations[0].recordedChangeType,'mixed')
 const page=historyResult({positions:[position],rows},grant,2,2)
 assert.equal(page.nextOffset,null);assert.equal(page.observations[1].openingObservation,true);assert.equal(page.observations[1].recordedCashFlow,null)
 assert.doesNotMatch(JSON.stringify(out),/PRIVATE|deleted-position/)
})
test('fund gains require constant shares and matching NAV evidence; unexplained amounts withheld',()=>{
 const fund={...position,category:'FCI',trackingMode:'NAV',balance:1100}
 const valid=[row(1,{shares:100,nav:10}),row(2,{balance:1100,observedEarning:100,changeType:'valuation',shares:100,nav:11})]
 const p=historyResult({positions:[fund],rows:valid},grant).positions[0]
 assert.equal(p.status,'reconciled_recorded_period');assert.equal(p.valuationChange,100);assert.equal(p.periodGain,100)
 const bad=historyResult({positions:[fund],rows:[valid[0],{...valid[1],shares:110,nav:10}]},grant).positions[0]
 assert.equal(bad.status,'needs_review');assert.equal(bad.periodGain,null);assert.equal(bad.valuationChange,null);assert.ok(bad.issues.includes('valuation_requires_evidence'))
})
test('unreconciled balance, invalid observations and insufficient history never yield classified totals',()=>{
 for(const input of [{positions:[{...position,balance:2000}],rows},{positions:[position],rows:[rows[0],{...rows[1],currency:'ARS'}]},{positions:[position],rows:[rows[0]]}]){
  const p=historyResult(input,grant).positions[0]
  assert.notEqual(p.status,'reconciled_recorded_period')
  for(const key of ['periodGain','deposits','withdrawals','creditedInterest','valuationChange'])assert.equal(p[key],null)
 }
})
const doc=(collection,id,fields)=>({name:'projects/fixture-project/databases/(default)/documents/users/fixture-a/'+collection+'/'+id,fields})
const str=stringValue=>({stringValue}),num=n=>({doubleValue:n})
test('storage reads only the two fixed owner collections and exact field masks, no bank details or names without permission',async()=>{
 const requests=[]
 const fetcher=async(url,init)=>{
  requests.push(url);assert.equal(init.method,undefined);assert.equal(init.redirect,'error')
  const collection=url.pathname.split('/').at(-1)
  return Response.json({documents:collection==='portfolioPositions'?[doc(collection,position.id,{currency:str('USD'),balance:num(1190),category:str('Cuenta remunerada'),trackingMode:str('DAILY_RATE'),name:str('PRIVATE-NAME'),notes:str('PRIVATE-NOTE')})]:[doc(collection,'PRIVATE-ROW',{positionId:str(position.id),currency:str('USD'),capturedAt:{timestampValue:'2026-12-01T00:00:00Z'},balance:num(1000),note:str('PRIVATE-NOTE')})]})
 }
 const result=await readHistory(config,grant,'fixture',fetcher)
 assert.equal(requests.length,2)
 for(const url of requests){
  assert.equal(url.hostname,'firestore.googleapis.com');assert.ok(url.pathname.includes('/users/fixture-a/'))
  const mask=url.searchParams.getAll('mask.fieldPaths')
  for(const k of ['name','institution','note','notes','cbu','accountNumber'])assert.ok(!mask.includes(k))
 }
 assert.equal(result.positions[0].name,undefined)
 assert.doesNotMatch(JSON.stringify(historyResult(result,grant)),/PRIVATE/)
 const named=historyResult({positions:[position],rows}, {...grant,scopes:[...grant.scopes,'portfolio:names']})
 assert.equal(named.positions[0].name,'PRIVATE-NAME')
})
test('pagination cap and cross-owner documents fail closed instead of calculating from partial history',async()=>{
 await assert.rejects(readHistory(config,grant,'fixture',async()=>Response.json({nextPageToken:'more',documents:[]})),/HISTORY_LIMIT/)
 await assert.rejects(readHistory(config,grant,'fixture',async()=>Response.json({documents:[{...doc('portfolioPositions','id',{}),name:'projects/fixture-project/databases/(default)/documents/users/other/portfolioPositions/id'}]})),/HISTORY_STORAGE/)
 for(const args of [{uid:'other'},{positionId:'id'},{limit:51},{offset:1001},{currency:'USD'}])assert.throws(()=>parseTool('portfolio_history',args))
 assert.equal(parseTool('portfolio_history',{offset:10,limit:50}).limit,50)
 assert.equal(TOOLS.find(t=>t.name==='portfolio_history').annotations.readOnlyHint,true)
 assert.throws(()=>toolResult([],grant,parseTool('portfolio_history',{})),/HISTORY_REQUIRES_SEPARATE_READ/)
})

test('malformed or duplicate history scope sets cannot create, reuse or exchange a consent',()=>{
 const good=makeConsent(grant.uid,grant.clientId,grant.scopes,config,100)
 for(const scopes of [['portfolio:read','portfolio:history'],['portfolio:read','portfolio:amounts','portfolio:history','portfolio:history'],['portfolio:read','portfolio:unknown']]){
  assert.throws(()=>makeConsent(grant.uid,grant.clientId,scopes,config,100),/INVALID_SCOPE/)
  const bad={...good,scopes}
  assert.equal(consentAllows(bad,{...grant,scopes},config,102),false)
  assert.equal(publicConsent(bad,grant.clientId,config,102).active,false)
  assert.throws(()=>consentSession(bad,grant.uid,grant.clientId,scopes,config,102),/OWNER_CONSENT_REQUIRED/)
  assert.throws(()=>consentSession(good,grant.uid,grant.clientId,scopes,config,102),/OWNER_CONSENT_REQUIRED/)
 }
})


test('malformed Firestore field values are ignored without trusting their shape',async()=>{
 const fetcher=async(url)=>{
  const collection=url.pathname.split('/').at(-1)
  return Response.json({documents:collection==='portfolioPositions'?[doc(collection,position.id,{currency:str('USD'),balance:null,category:[],trackingMode:17,name:'untrusted'})]:[doc(collection,'fixture-row',{positionId:str(position.id),currency:str('USD'),balance:{integerValue:'not-a-number'},capturedAt:[],confirmedEarning:false})]})
 }
 const result=await readHistory(config,grant,'fixture',fetcher)
 assert.equal(result.positions[0].balance,null)
 assert.equal(result.positions[0].category,null)
 assert.equal(result.positions[0].trackingMode,null)
 assert.equal(result.rows[0].balance,null)
 assert.equal(result.rows[0].capturedAt,null)
 assert.equal(result.rows[0].confirmedEarning,null)
 assert.equal(historyResult(result,grant).positions[0].periodGain,null)
})
