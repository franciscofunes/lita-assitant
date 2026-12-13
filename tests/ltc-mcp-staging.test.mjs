import test from 'node:test'
import assert from 'node:assert/strict'
import {stagingGate} from '../src/lib/ltcMcpStaging.ts'
import {consentStore} from '../src/lib/ltcMcpConsent.ts'
import {readPositions} from '../src/lib/ltcMcpResource.ts'
const env={LTC_MCP_STAGING_ONLY:'true',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'mcp-staging',FIREBASE_PROJECT_ID:'ltc-staging-fixture',LTC_MCP_STAGING_FIREBASE_PROJECT:'ltc-staging-fixture',LTC_MCP_STAGING_LITA_ORIGIN:'https://lita-staging.example',LTC_MCP_STAGING_LTC_ORIGIN:'https://ltc-staging.example',LTC_MCP_RESOURCE:'https://lita-staging.example/api/ltc/mcp',LTC_MCP_CONSENT_ORIGINS:'https://ltc-staging.example',LTC_MCP_ORY_LTC_ORIGIN:'https://ltc-staging.example',LTC_MCP_CONSENT_DATABASE:'mcp-consent-staging'}
test('remote activation only on explicit staging branch and isolated project',()=>{
 assert.equal(stagingGate(env).db,'mcp-consent-staging')
 for(const patch of [{LTC_MCP_STAGING_ONLY:'false'},{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{FIREBASE_PROJECT_ID:'lleva-tus-cuentas',LTC_MCP_STAGING_FIREBASE_PROJECT:'lleva-tus-cuentas'},{FIREBASE_PROJECT_ID:'other-project'},{LTC_MCP_CONSENT_DATABASE:'(default)'},{LTC_MCP_STAGING_LTC_ORIGIN:'https://llevatuscuentas.vercel.app'},{LTC_MCP_RESOURCE:'https://holalita.vercel.app/api/ltc/mcp'},{LTC_MCP_CONSENT_ORIGINS:'https://ltc-staging.example,https://evil.example'}])assert.throws(()=>stagingGate({...env,...patch}))
 assert.throws(()=>stagingGate({}))
})
test('consent store routes to named authorization database; portfolio stays default',async()=>{
 const config={project:env.FIREBASE_PROJECT_ID,consentDatabase:env.LTC_MCP_CONSENT_DATABASE}
 const paths=[]
 const transport=async(url,init)=>{paths.push(String(url));assert.equal(init.method,undefined);return paths.length===1?new Response(null,{status:404}):Response.json({documents:[]})}
 assert.equal(await consentStore(config,'fake',transport).get('fixture-a','fixture-client'),null)
 await readPositions(config,{uid:'fixture-a',scopes:['portfolio:read']},'fake',transport)
 assert.match(paths[0],/databases\/mcp-consent-staging\/documents\/ltcMcpConsents\//)
 assert.match(paths[1],/databases\/\(default\)\/documents\/users\/fixture-a\/portfolioPositions/)
 assert.ok(paths.every(p=>p.includes('/projects/ltc-staging-fixture/')))
})
