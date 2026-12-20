// Remote MCP is deliberately staging-only until a separate reviewed production gate.
// Split projects are isolation boundaries, not a way to shard a workload for quota.
const PROD_PROJECT='lleva-tus-cuentas'
const PROD_ORIGINS=['https://holalita.vercel.app','https://llevatuscuentas.vercel.app','https://lleva-tus-cuentas.netlify.app']
const safeProject=(v:unknown):v is string=>typeof v==='string'&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v)&&v.includes('staging')&&v!==PROD_PROJECT
type Storage={project:string,consentProject?:string,rateProject?:string}
export function splitProjects(config:Storage){
 const {project,consentProject,rateProject}=config
 if(!safeProject(project)||!safeProject(consentProject)||!safeProject(rateProject)||new Set([project,consentProject,rateProject]).size!==3)throw Error('MCP_STAGING_PROJECT')
 return {project,consentProject,rateProject}
}
export function stagingProjects(env:NodeJS.ProcessEnv){
 if(env.LTC_MCP_STAGING_STORAGE!=='split-projects'||env.LTC_MCP_CONSENT_DATABASE!==undefined||env.LTC_MCP_RATE_DATABASE!==undefined)throw Error('MCP_STAGING_STORAGE')
 const projects=splitProjects({project:env.FIREBASE_PROJECT_ID||'',consentProject:env.LTC_MCP_STAGING_CONSENT_PROJECT,rateProject:env.LTC_MCP_STAGING_RATE_PROJECT})
 if(projects.project!==env.LTC_MCP_STAGING_FIREBASE_PROJECT)throw Error('MCP_STAGING_PROJECT')
 return projects
}
export function stagingFixtureUids(env:NodeJS.ProcessEnv){
 const uids=(env.LTC_MCP_STAGING_FIXTURE_UIDS||'').split(',').map(s=>s.trim())
 if(uids.length!==2||new Set(uids).size!==2||uids.some(uid=>!(/^[A-Za-z0-9_-]{1,128}$/).test(uid)))throw Error('MCP_STAGING_FIXTURES')
 return uids
}
export function isStagingFixture(uid:string,env:NodeJS.ProcessEnv=process.env){
 return stagingFixtureUids(env).includes(uid)
}
const CREDENTIAL_KEYS={
 portfolio:'LTC_MCP_READ_SERVICE_ACCOUNT_JSON',
 consentRead:'LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON',
 consentWrite:'LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON',
 rate:'LTC_MCP_RATE_SERVICE_ACCOUNT_JSON'
} as const
export type StorageRole=keyof typeof CREDENTIAL_KEYS
export function stagingCredential(config:Storage,role:StorageRole,env:NodeJS.ProcessEnv){
 const projects=splitProjects(config)
 const target=role==='portfolio'?projects.project:role==='rate'?projects.rateProject:projects.consentProject
 const raw=env[CREDENTIAL_KEYS[role]]
 let account:unknown
 try{account=JSON.parse(raw||'null')}catch{throw Error('MCP_STAGING_CREDENTIAL')}
 if(!account||typeof account!=='object'||Array.isArray(account))throw Error('MCP_STAGING_CREDENTIAL')
 const a=account as Record<string,unknown>
 if(a.type!=='service_account'||a.project_id!==target||typeof a.client_email!=='string'||!a.client_email.endsWith('@'+target+'.iam.gserviceaccount.com')||typeof a.private_key!=='string'||!a.private_key.startsWith('-----BEGIN PRIVATE KEY-----'))throw Error('MCP_STAGING_CREDENTIAL')
 return {project:target,raw:raw!,email:a.client_email}
}
export function stagingCredentials(config:Storage,env:NodeJS.ProcessEnv){
 const roles=Object.keys(CREDENTIAL_KEYS) as StorageRole[]
 const accounts=roles.map(role=>stagingCredential(config,role,env))
 if(new Set(accounts.map(a=>a.email)).size!==accounts.length)throw Error('MCP_STAGING_CREDENTIAL')
 // The notification credential must never share an MCP principal.
 if(env.LTC_PUSH_SERVICE_ACCOUNT_JSON){
  try{
   const push=JSON.parse(env.LTC_PUSH_SERVICE_ACCOUNT_JSON)
   if(accounts.some(a=>a.email===push.client_email))throw Error()
  }catch{throw Error('MCP_STAGING_CREDENTIAL')}
 }
 return accounts
}
function origin(value:string|undefined){
 if(!value)throw Error('MCP_STAGING_CONFIG')
 const u=new URL(value)
 if(u.protocol!=='https:'||u.origin!==value||u.username||u.password||PROD_ORIGINS.includes(u.origin))throw Error('MCP_STAGING_CONFIG')
 return u.origin
}
export function stagingGate(env:NodeJS.ProcessEnv=process.env){
 if(env.LTC_MCP_STAGING_ONLY!=='true'||env.VERCEL_ENV!=='preview'||env.VERCEL_TARGET_ENV==='production'||env.VERCEL_GIT_COMMIT_REF!=='mcp-staging')throw Error('MCP_STAGING_REQUIRED')
 const projects=stagingProjects(env)
 const lita=origin(env.LTC_MCP_STAGING_LITA_ORIGIN),ltc=origin(env.LTC_MCP_STAGING_LTC_ORIGIN)
 if(lita===ltc||env.LTC_MCP_RESOURCE!==lita+'/api/ltc/mcp'||env.LTC_MCP_CONSENT_ORIGINS!==ltc||env.LTC_MCP_ORY_LTC_ORIGIN!==ltc)throw Error('MCP_STAGING_ORIGINS')
 const fixtureUids=stagingFixtureUids(env)
 const clients=(env.LTC_MCP_ALLOWED_CLIENT_IDS||'').split(',').map(s=>s.trim())
 if(clients.length!==1||!clients[0]||clients[0].length>256||/[\x00-\x1f]/.test(clients[0]))throw Error('MCP_STAGING_CLIENT')
 if(!/^[a-f0-9]{64}$/.test(env.LTC_MCP_RATE_HMAC_KEY||''))throw Error('MCP_STAGING_CREDENTIAL')
 stagingCredentials(projects,env)
 return {...projects,lita,ltc,fixtureUids}
}
