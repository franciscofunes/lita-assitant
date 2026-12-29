import type { NextRequest } from 'next/server'
import { verifyLtcFirebaseToken } from '@/lib/statementAuth'
import { isAllowedLtcAdviceOrigin } from '@/lib/ltcAdvice'
import { getProviderAttemptOrder, resolveProviderAuthToken } from '@/lib/aiProviders'
import { habitProviderOptions } from '@/lib/habitChallenges'
import { NUBY_MAX_BODY_BYTES, parseNubyInput, parseNubyProgress, parseNubyReply,
  nubyMessages, readNubyBody, parseNubyMemories, type NubyInput, type NubyProgressContext } from '@/lib/nubyReflection'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const hits = new Map<string, number[]>()
const pending = new Set<string>()
const headers = (origin: string) => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'private, no-store', Vary: 'Origin',
  'X-Content-Type-Options': 'nosniff'
})
const json = (origin: string, status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers(origin), 'Content-Type': 'application/json' } })

export async function OPTIONS(req: NextRequest) {
  const origin = req.headers.get('origin') || ''
  return isAllowedLtcAdviceOrigin(origin) ? new Response(null, { status: 204, headers: headers(origin) }) : new Response(null, { status: 403 })
}

async function readProgress(uid: string, authorization: string): Promise<NubyProgressContext> {
  try {
    const project = (process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '').trim()
      .replace(/^[\"']([a-z0-9-]{5,100})[\"']$/, '$1')
    if (!/^[a-z0-9-]{5,100}$/.test(project)) throw Error()
    // Owner token only; no IAM fallback, collection query, challenge history or write.
    const url = 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/users/' +
      encodeURIComponent(uid) + '/plannerHabitProgress/summary?mask.fieldPaths=xp&mask.fieldPaths=completed'
    const response = await fetch(url, {
      method: 'GET', headers: { Authorization: authorization }, cache: 'no-store', signal: AbortSignal.timeout(3500)
    })
    if (response.status === 404) return { status: 'unavailable' }
    if (!response.ok) throw Error()
    const progress = parseNubyProgress(JSON.parse(await readNubyBody(response.body, 8192)))
    if (progress) return { status: 'verified', progress }
  } catch { /* Missing permissions/storage must not turn client claims into verified data. */ }
  return { status: 'unavailable' }
}

// Compatible with this project's TypeScript DOM library (which lacks
// AbortSignal.any). Abort on either deadline or client cancellation; dispose
// listeners after the entire response body is consumed.
function boundedAbort(parent: AbortSignal, milliseconds: number) {
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(milliseconds)
  const abort = () => controller.abort()
  if (parent.aborted) abort()
  else parent.addEventListener('abort', abort, { once: true })
  timeout.addEventListener('abort', abort, { once: true })
  return { signal: controller.signal, release() {
    parent.removeEventListener('abort', abort)
    timeout.removeEventListener('abort', abort)
  } }
}

async function readMemories(uid: string, authorization: string, selection: NonNullable<NubyInput['memorySelection']>, signal: AbortSignal) {
  const project = (process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '').trim()
    .replace(/^[\"']([a-z0-9-]{5,100})[\"']$/, '$1')
  if (!/^[a-z0-9-]{5,100}$/.test(project)) throw Error('MEMORY_UNAVAILABLE')
  const url = new URL('https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/users/' +
    encodeURIComponent(uid) + '/nubyMemory/notebook')
  for (const ref of selection.records) url.searchParams.append('mask.fieldPaths', 'records.' + ref.slot)
  const bounded = boundedAbort(signal, 3500)
  try {
    if (bounded.signal.aborted) throw Error('MEMORY_UNAVAILABLE')
    const response = await fetch(url.toString(), { method: 'GET', headers: { Authorization: authorization },
      cache: 'no-store', signal: bounded.signal })
    if (!response.ok) { void response.body?.cancel().catch(() => {}); throw Error('MEMORY_UNAVAILABLE') }
    return parseNubyMemories(JSON.parse(await readNubyBody(response.body, 12000, bounded.signal)), selection)
  } finally { bounded.release() }
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('TIMEOUT')), ms) })])
  } finally { if (timer !== undefined) clearTimeout(timer) }
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin') || ''
  if (!isAllowedLtcAdviceOrigin(origin)) return new Response(null, { status: 403 })
  const authorization = req.headers.get('authorization')
  let uid: string
  try {
    uid = await verifyLtcFirebaseToken(authorization)
    if (!uid || uid.includes('/') || uid === '.' || uid === '..') throw Error()
  } catch { return json(origin, 401, { error: 'Sesión inválida.' }) }

  let input: ReturnType<typeof parseNubyInput>
  try {
    if (Number(req.headers.get('content-length') || 0) > NUBY_MAX_BODY_BYTES) throw Error()
    input = parseNubyInput(JSON.parse(await readNubyBody(req.body, NUBY_MAX_BODY_BYTES, AbortSignal.timeout(3000))))
  } catch { return json(origin, 400, { error: 'Solicitud inválida o sin consentimiento explícito.' }) }

  // Rollout gate: absent or false until integrated rules, retention and QA are verified.
  if (input.memorySelection && process.env.NUBY_CONTEXTUAL_MEMORY_ENABLED !== 'true')
    return json(origin, 403, { code: 'NUBY_MEMORY_DISABLED', error: 'Los recuerdos compartidos todavía no están disponibles.' })

  const now = Date.now()
  if (pending.has(uid)) return json(origin, 409, { error: 'Nuby ya está pensando.' })
  if (hits.size >= 500) for (const [key, times] of Array.from(hits.entries())) {
    if (!pending.has(key) && !times.some(time => now - time < 60000)) hits.delete(key)
  }
  const recent = (hits.get(uid) || []).filter(time => now - time < 60000)
  if (recent.length >= 6 || (hits.size >= 500 && !hits.has(uid))) {
    return json(origin, 429, { error: 'Demasiadas consultas. Volvé a intentarlo en un momento.' })
  }
  hits.set(uid, [...recent, now])
  pending.add(uid)
  const deadline = now + 18000
  let attempts = 0
  let outcome = 'unavailable'
  try {
    let memories: Awaited<ReturnType<typeof readMemories>> | undefined
    if (input.memorySelection) {
      try { memories = await readMemories(uid, authorization!, input.memorySelection, req.signal) }
      catch { return json(origin, 409, { code: 'NUBY_MEMORY_UNAVAILABLE', error: 'No se pudieron verificar los recuerdos seleccionados.' }) }
    }
    const context: NubyProgressContext = input.shareProgress ? await readProgress(uid, authorization!) : { status: 'not_shared' }
    const messages = nubyMessages(input, context, memories)
    for (const provider of getProviderAttemptOrder().slice(0, 2)) {
      if (req.signal.aborted || deadline - Date.now() < 1500) break
      attempts++
      try {
        const token = await within(resolveProviderAuthToken(provider), Math.min(2000, deadline - Date.now()))
        const remaining = Math.min(8000, deadline - Date.now())
        if (!token || remaining < 1000 || req.signal.aborted) continue
        const bounded = boundedAbort(req.signal, remaining)
        try {
          const response = await fetch(provider.baseUrl + '/chat/completions', {
            method: 'POST',
            headers: { ...provider.headers, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            cache: 'no-store', signal: bounded.signal,
            body: JSON.stringify({ model: provider.model, ...habitProviderOptions(provider), messages, max_tokens: 650, temperature: 0.7 })
          })
          if (!response.ok) { void response.body?.cancel().catch(() => {}); continue }
          const data = JSON.parse(await readNubyBody(response.body, 32768, bounded.signal))
          const reply = parseNubyReply(data?.choices?.[0]?.message?.content)
          if (!reply || req.signal.aborted) continue
          outcome = 'generated'
          return json(origin, 200, { source: 'ai', ...reply, context, ...(memories ? { memoryContext: 'shared' } : {}) })
        } finally { bounded.release() }
      } catch { /* Never log input, output, token, upstream body or error details. */ }
    }
    return json(origin, 503, { code: 'NUBY_UNAVAILABLE', source: 'unavailable', error: 'Nuby no pudo responder ahora. Podés reintentar o seguir con una reflexión sin IA.' })
  } catch {
    return json(origin, 503, { code: 'NUBY_UNAVAILABLE', source: 'unavailable', error: 'Nuby no pudo responder ahora. Podés reintentar o seguir con una reflexión sin IA.' })
  } finally {
    pending.delete(uid)
    // Anonymous request outcome only, kept separate from challenge metrics and XP.
    try { console.info('[nuby-reflection-metric]', JSON.stringify({ version: 1, outcome, attempts, durationMs: Date.now() - now })) } catch { /* Logging is best effort. */ }
  }
}
