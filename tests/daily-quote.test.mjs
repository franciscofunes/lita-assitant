import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {quoteDay,previousDays,fallbackQuote,cleanQuote,quoteContext} from '../src/lib/dailyQuote.ts'
test('Argentina midnight and deterministic fallback',()=>{
 assert.equal(quoteDay(new Date('2026-12-06T02:59:59Z')),'2026-12-05')
 assert.equal(quoteDay(new Date('2026-12-06T03:00:00Z')),'2026-12-06')
 assert.equal(previousDays('2027-01-01',2)[1],'2026-12-31')
 assert.equal(fallbackQuote('u','2026-12-05'),fallbackQuote('u','2026-12-05'))
 assert.notEqual(fallbackQuote('u','2026-12-05'),fallbackQuote('u','2026-12-06'))
})
test('bounded quote and aggregate context excludes private user data',()=>{
 assert.equal(cleanQuote('https://example.com texto largo'),null)
 assert.equal(cleanQuote('El avance también se construye con paciencia.'),'El avance también se construye con paciencia.')
 const context=quoteContext([{type:{stringValue:'habit'},title:{stringValue:'SECRET'}},{type:{stringValue:'goal'},targetCents:{integerValue:100}}],[{habitIds:{arrayValue:{values:[{stringValue:'secret-id'},{stringValue:'secret-id'}]}},journal:{stringValue:'private'}}])
 assert.equal(context.recentHabitChecks,1);assert.equal(context.goals,1)
 assert.ok(!/SECRET|secret-id|private|targetCents/.test(JSON.stringify(context)))
})
test('route reserves before model call and uses verified UID only',()=>{
 const route=readFileSync(new URL('../src/app/api/ltc/daily-quote/route.ts',import.meta.url),'utf8')
 assert.ok(route.indexOf('currentDocument.exists=false')<route.indexOf("provider.baseUrl+'/chat/completions'"))
 assert.ok(route.includes('verifyLtcFirebaseToken(authorization)'))
 assert.ok(route.includes('currentDocument.updateTime='))
 assert.ok(route.includes('mask.fieldPaths=habitIds&mask.fieldPaths=recurringTaskIds'))
 assert.ok(route.includes("Cache-Control':'private, no-store'"))
})
