import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCandidates, rankCandidates, supportedSuggestionFields } from '../src/lib/transactionSuggestions.ts'
test('exact category/currency, excludes unique identifiers and rejects invented values',()=>{
 const make=(category,currency,name)=>({document:{fields:{category:{stringValue:category},transactionCurrency:{stringValue:currency},expenseName:{stringValue:name},amount:{integerValue:'100'},customDetails:{mapValue:{fields:{receiptNumber:{stringValue:'123'},paymentMethod:{stringValue:'debito'}}}}}}})
 const candidates=buildCandidates([make('Comida','ARS','Mercado'),make('Comida','USD','Other'),make('Otro','ARS','Wrong')],'Comida','ARS',['name','amount','receiptNumber','paymentMethod'])
 assert.deepEqual(candidates.name,[{value:'Mercado',count:1}])
 assert.equal(candidates.receiptNumber,undefined)
 assert.deepEqual(rankCandidates(candidates,{name:[99,'fake']}).name,candidates.name)
 assert.deepEqual(supportedSuggestionFields(['name','reference','name']),['name'])
})
