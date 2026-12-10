import {createHash,createSign} from 'node:crypto'

export const hashPushKey=(value:string)=>createHash('sha256').update(value).digest('hex')
export const validDeviceId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
export const validPushToken=(value:unknown):value is string=>typeof value==='string'&&value.length>=20&&value.length<=4096&&/^[A-Za-z0-9:_-]+$/.test(value)
export const defaultPushPreferences={tasks:true,habits:true,finance:true,quote:false,quotePersonalize:false}
export function parsePushPreferences(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('INVALID_PREFERENCES')
 const data=value as Record<string,unknown>
 if(Object.keys(data).some(k=>!Object.prototype.hasOwnProperty.call(defaultPushPreferences,k))||['tasks','habits','finance','quote'].some(k=>typeof data[k]!=='boolean')||('quotePersonalize' in data&&typeof data.quotePersonalize!=='boolean'))throw Error('INVALID_PREFERENCES')
 return {tasks:data.tasks as boolean,habits:data.habits as boolean,finance:data.finance as boolean,quote:data.quote as boolean,quotePersonalize:data.quote===true&&data.quotePersonalize===true}
}
export function testMessage(token:string){
 return {message:{token,data:{kind:'test'},webpush:{headers:{TTL:'120',Urgency:'normal'}}}}
}
type ServiceAccount={project_id:string,client_email:string,private_key:string}
export function pushConfiguration(){
 const project=(process.env.FIREBASE_PROJECT_ID||process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID||'').trim().replace(/^["']([a-z0-9-]{5,100})["']$/,'$1')
 const raw=process.env.LTC_PUSH_SERVICE_ACCOUNT_JSON
 if(!raw||!/^[a-z0-9-]{5,100}$/.test(project))throw Error('PUSH_NOT_CONFIGURED')
 const account=JSON.parse(raw) as ServiceAccount
 if(account.project_id!==project||typeof account.client_email!=='string'||!account.client_email.endsWith('.gserviceaccount.com')||typeof account.private_key!=='string')throw Error('PUSH_NOT_CONFIGURED')
 return {project,account}
}
let cached:{token:string,expires:number,project:string,email:string}|undefined
export async function pushAccessToken(config:ReturnType<typeof pushConfiguration>){
 if(cached&&cached.project===config.project&&cached.email===config.account.client_email&&cached.expires>Date.now())return cached.token
 const now=Math.floor(Date.now()/1000)
 const b64=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url')
 const assertion=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:config.account.client_email,scope:'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600})
 const signer=createSign('RSA-SHA256');signer.update(assertion)
 const jwt=assertion+'.'+signer.sign(config.account.private_key,'base64url')
 const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:jwt}),cache:'no-store',signal:AbortSignal.timeout(5000)})
 if(!response.ok)throw Error('PUSH_AUTH_UNAVAILABLE')
 const result=await response.json()
 if(typeof result.access_token!=='string')throw Error('PUSH_AUTH_UNAVAILABLE')
 cached={token:result.access_token,expires:Date.now()+Math.max(0,Math.min(3500,Number(result.expires_in)||0)-60)*1000,project:config.project,email:config.account.client_email}
 return cached.token
}
type Value={stringValue?:string,integerValue?:string,booleanValue?:boolean,arrayValue?:{values:Value[]},mapValue?:{fields:Record<string,Value>}}
type Document={fields?:Record<string,Value>,updateTime?:string}
const sv=(v:string):Value=>({stringValue:v})
const iv=(v:number):Value=>({integerValue:String(v)})
const bv=(v:boolean):Value=>({booleanValue:v})
export function firestorePushClient(project:string,access:string){
 const root='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/'
 const call=(path:string,init:RequestInit={})=>fetch(root+path,{...init,headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(5000)})
 return {
  async get(path:string):Promise<Document|null>{const r=await call(path);if(r.status===404)return null;if(!r.ok)throw Error('PUSH_STORAGE');return r.json()},
  async put(path:string,fields:Record<string,Value>,previous:Document|null){
   const precondition=previous?'currentDocument.updateTime='+encodeURIComponent(previous.updateTime||''):'currentDocument.exists=false'
   const r=await call(path+'?'+precondition,{method:'PATCH',body:JSON.stringify({fields})})
   if(r.ok)return true
   if([400,409,412].includes(r.status)){const error=await r.json().catch(()=>null);if(['ALREADY_EXISTS','FAILED_PRECONDITION','ABORTED'].includes(error?.error?.status))return false}
   throw Error('PUSH_STORAGE')
  },
  async remove(path:string,previous:Document){
   const r=await call(path+'?currentDocument.updateTime='+encodeURIComponent(previous.updateTime||''),{method:'DELETE'})
   return r.ok||r.status===404
  }
 }
}
type Store=ReturnType<typeof firestorePushClient>
export async function consumePushRate(store:Store,uid:string,isTest:boolean,now=Date.now()){
 const path='ltcPushRate/'+hashPushKey(uid),hour=Math.floor(now/3600000)
 for(let i=0;i<3;i++){
   const existing=await store.get(path),f=existing?.fields||{}
   const same=Number(f.hour?.integerValue)===hour
   const total=same?Number(f.total?.integerValue||0):0,tests=same?Number(f.tests?.integerValue||0):0
   if(total>=20||(isTest&&tests>=3))return false
   if(await store.put(path,{hour:iv(hour),total:iv(total+1),tests:iv(tests+(isTest?1:0))},existing))return true
 }
 return false
}
export function deviceFields(uid:string,token:string,prefs:ReturnType<typeof parsePushPreferences>,now=Date.now()){
 return {uid:sv(uid),token:sv(token),updatedAtMs:iv(now),preferences:{mapValue:{fields:Object.fromEntries(Object.entries(prefs).map(([k,v])=>[k,bv(v)]))}}}
}
export function updateDevicePreferences(doc:Document,prefs:ReturnType<typeof parsePushPreferences>,now=Date.now()){
 return {...doc.fields,updatedAtMs:iv(now),preferences:{mapValue:{fields:Object.fromEntries(Object.entries(prefs).map(([k,v])=>[k,bv(v)]))}}}
}
export function publicDevice(doc:Document){
 const f=doc.fields||{},prefs=f.preferences?.mapValue?.fields||{}
 return {enabled:true,preferences:Object.fromEntries(Object.keys(defaultPushPreferences).map(k=>[k,prefs[k]?.booleanValue===true]))}
}
// Classify only known status codes; never log raw FCM bodies or tokens.
export function classifyPushFailure(status:number,body:unknown){
 const details=(body as {error?:{details?:{errorCode?:string,reason?:string}[]}}|null)?.error?.details
 const codes=Array.isArray(details)?details.map(d=>d?.errorCode||d?.reason):[]
 if(codes.includes('UNREGISTERED'))return 'expired'
 if(codes.includes('SERVICE_DISABLED'))return 'PUSH_API_DISABLED'
 if(codes.includes('THIRD_PARTY_AUTH_ERROR'))return 'PUSH_WEB_AUTH'
 if(codes.includes('SENDER_ID_MISMATCH'))return 'PUSH_SENDER_MISMATCH'
 if(status===403)return 'PUSH_IAM_DENIED'
 if(status===429)return 'PUSH_RATE_LIMIT'
 return 'PUSH_SEND_FAILED'
}
export async function sendPushTest(project:string,access:string,token:string){
 const r=await fetch('https://fcm.googleapis.com/v1/projects/'+project+'/messages:send',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(testMessage(token)),cache:'no-store',signal:AbortSignal.timeout(6000)})
 if(r.ok)return 'accepted'
 const body=await r.json().catch(()=>null)
 const reason=classifyPushFailure(r.status,body)
 if(reason==='expired')return 'expired'
 throw Error(reason)
}
