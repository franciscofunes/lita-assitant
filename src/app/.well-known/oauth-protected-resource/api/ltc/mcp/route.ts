import {stagingGate} from '@/lib/ltcMcpStaging'
import {remoteConfig,metadata} from '@/lib/ltcMcpResource'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(){
 try{
  const config=remoteConfig()
  if(!config)return new Response(null,{status:404})
  stagingGate()
  return new Response(JSON.stringify(metadata(config)),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}})
 }catch{return new Response(null,{status:503})}
}
