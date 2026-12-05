import {NextRequest,NextResponse} from 'next/server'
import {schedulerAuthorized} from '@/lib/pushSchedule'
import {dispatchPush} from '@/lib/pushDispatcher'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=60
export async function POST(req:NextRequest){
 if(!schedulerAuthorized(req.headers.get('authorization'),process.env.LTC_PUSH_CRON_SECRET))return NextResponse.json({error:'Unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}})
 try{
  const result=await dispatchPush()
  return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}})
 }catch{return NextResponse.json({error:'Dispatch unavailable'},{status:503,headers:{'Cache-Control':'no-store'}})}
}
