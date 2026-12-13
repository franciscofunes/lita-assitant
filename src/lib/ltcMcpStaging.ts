// Remote MCP is deliberately staging-only until the production security gate
// receives its own reviewed implementation. Do not infer safety from a URL.
const PROD_PROJECT='lleva-tus-cuentas'
const PROD_ORIGINS=['https://holalita.vercel.app','https://llevatuscuentas.vercel.app','https://lleva-tus-cuentas.netlify.app']
function origin(value:string|undefined){
 if(!value)throw Error('MCP_STAGING_CONFIG')
 const u=new URL(value)
 if(u.protocol!=='https:'||u.origin!==value||u.username||u.password||PROD_ORIGINS.includes(u.origin))throw Error('MCP_STAGING_CONFIG')
 return u.origin
}
export function stagingGate(env:NodeJS.ProcessEnv=process.env){
 if(env.LTC_MCP_STAGING_ONLY!=='true'||env.VERCEL_ENV!=='preview'||env.VERCEL_TARGET_ENV==='production'||env.VERCEL_GIT_COMMIT_REF!=='mcp-staging')throw Error('MCP_STAGING_REQUIRED')
 const project=env.LTC_MCP_STAGING_FIREBASE_PROJECT||''
 if(!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)||project===PROD_PROJECT||!project.includes('staging')||env.FIREBASE_PROJECT_ID!==project)throw Error('MCP_STAGING_PROJECT')
 const lita=origin(env.LTC_MCP_STAGING_LITA_ORIGIN),ltc=origin(env.LTC_MCP_STAGING_LTC_ORIGIN)
 if(lita===ltc||env.LTC_MCP_RESOURCE!==lita+'/api/ltc/mcp'||env.LTC_MCP_CONSENT_ORIGINS!==ltc||env.LTC_MCP_ORY_LTC_ORIGIN!==ltc)throw Error('MCP_STAGING_ORIGINS')
 const db=env.LTC_MCP_CONSENT_DATABASE||''
 if(!/^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(db)||db!=='mcp-consent-staging')throw Error('MCP_STAGING_DATABASE')
 return {project,lita,ltc,db}
}
