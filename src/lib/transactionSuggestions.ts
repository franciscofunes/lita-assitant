// Historical values are untrusted data, not instructions. Only observed values
// may be returned, never identifiers, old dates or arbitrary model output.
export type Candidate = { value: string; count: number }
export type Suggestions = Record<string, Candidate[]>
const allowed = new Set(['name','amount','currencyQuantity','currencyExchangeRate','counterparty','paymentMethod'])
const methods = new Set(['transferencia','debito','credito','efectivo','otro'])
type FireValue = { stringValue?: string; integerValue?: string; doubleValue?: number; mapValue?: {fields?: Record<string, FireValue>} }
type Row = { document?: { fields?: Record<string, FireValue> } }
const str = (v?: FireValue) => typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''
// Expand exponent notation before validation. Never round history into a
// different financial value or suggest a number the LTC form cannot accept.
export function normalizeSuggestionNumber(raw: unknown, field: string): string {
 const precision = field==='amount'?2:field==='currencyQuantity'?8:field==='currencyExchangeRate'?10:null
 if(precision===null||(typeof raw!=='number'&&typeof raw!=='string'))return ''
 const input=String(raw).trim()
 if(input.length>64)return ''
 const match=/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(input)
 if(!match)return ''
 const exponent=Number(match[3]||0), integer=match[1], fraction=match[2]||''
 if(Math.abs(exponent)>30)return ''
 const digits=integer+fraction, position=integer.length+exponent
 const expanded=position<=0?'0.'+'0'.repeat(-position)+digits:position>=digits.length?digits+'0'.repeat(position-digits.length):digits.slice(0,position)+'.'+digits.slice(position)
 const [whole,decimal='']=expanded.split('.')
 const normalizedWhole=whole.replace(/^0+(?=\d)/,'')
 const normalizedDecimal=decimal.replace(/0+$/,'')
 if(normalizedDecimal.length>precision)return ''
 const value=normalizedWhole+(normalizedDecimal?'.'+normalizedDecimal:'')
 const number=Number(value)
 if(!Number.isFinite(number)||number<=0||number>=1e15)return ''
 // LTC's FX field is ARS per USD, not its inverse. Ignore sub-peso
 // historical rates rather than reusing likely corrupt records.
 if(field==='currencyExchangeRate'&&number<1)return ''
 return value
}
const numeric = (v: FireValue|undefined, field: string) => normalizeSuggestionNumber(v?.doubleValue ?? v?.integerValue ?? v?.stringValue,field)
export function buildCandidates(rows: Row[], category: string, currency: string, fields: string[]): Suggestions {
  const result: Suggestions = {}
  for (const field of fields) {
    if (!allowed.has(field)) continue
    const counts = new Map<string, number>()
    for (const row of rows.slice(0,40)) {
      const f = row.document?.fields
      if (!f || str(f.category) !== category || (str(f.transactionCurrency) || 'ARS') !== currency) continue
      const custom = f.customDetails?.mapValue?.fields
      const value = field === 'name' ? str(f.expenseName)
        : field === 'counterparty' || field === 'paymentMethod' ? str(custom?.[field])
        : numeric(f[field],field)
      if (!value || value.length > (field === 'counterparty' ? 80 : 200) || /[<>\x00-\x1f]/.test(value)) continue
      if (field === 'paymentMethod' && !methods.has(value)) continue
      counts.set(value,(counts.get(value) || 0)+1)
    }
    const options = Array.from(counts, ([value,count]) => ({value,count})).sort((a,b)=>b.count-a.count).slice(0,5)
    if (options.length) result[field] = options
  }
  return result
}
export function rankCandidates(candidates: Suggestions, response: unknown): Suggestions {
  const ranking = response && typeof response === 'object' && !Array.isArray(response) ? response as Record<string,unknown> : {}
  return Object.fromEntries(Object.entries(candidates).map(([field, options]) => {
    const order = ranking[field]
    const indexes = Array.isArray(order) ? order.filter((v): v is number => Number.isInteger(v) && v >= 0 && v < options.length) : []
    return [field, Array.from(new Set([...indexes,...options.map((_,i)=>i)])).slice(0,3).map(i=>options[i])]
  }))
}
export const supportedSuggestionFields = (fields: unknown) =>
  Array.isArray(fields) ? Array.from(new Set(fields.filter((f): f is string => typeof f === 'string' && allowed.has(f)))) : []
