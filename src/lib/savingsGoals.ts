// Local deterministic response: no goal amounts go to the model.
export const requestedSavingsGoals = (question: string): boolean =>
 /\b(?:meta|metas|objetivo|objetivos)\b/i.test(question) &&
 /ahorr|financ|mensual|aporte|progreso|cumpl|falt|alcanz|\bmi(?:s)?\b/i.test(question)

const money = (cents: number,currency: string) =>
 new Intl.NumberFormat('es-AR',{style:'currency',currency}).format(cents/100)
const safeTitle=(value: unknown)=>String(value||'Meta').slice(0,120).replace(/[\r\n]/g,' ').replace(/[^\p{L}\p{N} .,:;()\-]/gu,'').trim()||'Meta'

export function formatSavingsGoals(result: Record<string,unknown>|null): string {
 if(!result || result.scope!=='savings-goals'||!Array.isArray(result.goals))return 'No pude consultar tus metas. Verificá que LTC esté actualizado y abrí Lita desde Transacciones con los importes visibles.'
 if(!result.goals.length)return 'Todavía no tenés metas de ahorro. Creá una desde Mi organización → Metas.'
 const lines=['**Tus metas de ahorro**', '']
 for(const g of result.goals.slice(0,20)){
   if(!g||!['ARS','USD'].includes(g.currency)||!Number.isSafeInteger(g.targetCents)||g.targetCents<=0)continue
   const title=safeTitle(g.title),mode=g.automatic?'Mensual · desde Transacciones':'Aportes manuales'
   if(g.expired){lines.push('- **'+title+'** — Meta finalizada.');continue}
   const target=money(g.targetCents,g.currency)
   if(!Number.isSafeInteger(g.currentCents)){lines.push('- **'+title+'** — '+mode+': objetivo '+target+'. Progreso no disponible.');continue}
   const percent=Math.max(0,Math.round(g.currentCents/g.targetCents*100))
   const remaining=Math.max(0,g.targetCents-g.currentCents)
   lines.push('- **'+title+'** — '+mode+': '+money(g.currentCents,g.currency)+' de '+target+' ('+percent+'%). '+(remaining?'Faltan '+money(remaining,g.currency)+'.':'Meta alcanzada.'))
 }
 if(result.goals.length>20)lines.push('', 'Hay más metas en Mi organización.')
 lines.push('', 'Las metas mensuales usan los movimientos registrados del mes hasta hoy, sin sumar pesos con dólares. Incluyen conversiones y entradas de divisas registradas: no son un saldo bancario ni prueban un ahorro patrimonial. Las metas manuales son independientes.')
 return lines.join('\n')
}
