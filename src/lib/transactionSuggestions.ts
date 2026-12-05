// Historical values are untrusted data, not instructions. Only observed values
// may be returned, never identifiers, old dates or arbitrary model output.
export type Candidate = { value: string; count: number }
export type Suggestions = Record<string, Candidate[]>
const allowed = new Set(['name','amount','currencyQuantity','currencyExchangeRate','counterparty','paymentMethod'])
const methods = new Set(['transferencia','debito','credito','efectivo','otro'])
type FireValue = { stringValue?: string; integerValue?: string; doubleValue?: number; mapValue?: {fields?: Record<string, FireValue>} }
type Row = { document?: { fields?: Record<string, FireValue> } }
const str = (v?: FireValue) => typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''
const numeric = (v?: FireValue) => {
  const raw = v?.doubleValue ?? v?.integerValue ?? v?.stringValue
  if (raw === undefined || !/^\d+(\.\d+)?$/.test(String(raw))) return ''
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? String(value) : ''
}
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
        : numeric(f[field])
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
