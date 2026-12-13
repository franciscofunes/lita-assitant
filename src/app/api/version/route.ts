import {NextResponse} from 'next/server'
import {releaseIdentity} from '@/lib/releaseIdentity'
export const dynamic='force-dynamic'
export const runtime='nodejs'
export function GET(){
 return NextResponse.json(releaseIdentity(process.env),{headers:{'Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff'}})
}
