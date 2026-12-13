/** Public build identity only. Never return environment contents or credentials. */
export function releaseIdentity(env:Record<string,string|undefined>){
 const commit=env.VERCEL_GIT_COMMIT_SHA
 const environment=env.VERCEL_ENV
 return {commit:typeof commit==='string'&&/^[a-f0-9]{40}$/.test(commit)?commit:null,environment:environment==='production'||environment==='preview'||environment==='development'?environment:null}
}
