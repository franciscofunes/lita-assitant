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

import {normalizeSuggestionNumber} from '../src/lib/transactionSuggestions.ts'
test('decimal expansion respects field precision and rejects unsafe exchange rates',()=>{
 assert.equal(normalizeSuggestionNumber('1e-7','currencyQuantity'),'0.0000001')
 assert.equal(normalizeSuggestionNumber('1e-7','currencyExchangeRate'),'')
 assert.equal(normalizeSuggestionNumber('0.0000001','currencyExchangeRate'),'')
 assert.equal(normalizeSuggestionNumber('1.47861e3','currencyExchangeRate'),'1478.61')
 assert.equal(normalizeSuggestionNumber('1e27','amount'),'')
 assert.equal(normalizeSuggestionNumber('1e-9','currencyQuantity'),'')
 assert.equal(normalizeSuggestionNumber('1.234','amount'),'')
 assert.equal(normalizeSuggestionNumber('1234.50','amount'),'1234.5')
 assert.equal(normalizeSuggestionNumber('0.00000001','currencyQuantity'),'0.00000001')
 assert.equal(normalizeSuggestionNumber(Infinity,'amount'),'')
})
test('historical candidates aggregate canonical decimal values and exclude corrupt rates',()=>{
 const make=(q,r)=>({document:{fields:{category:{stringValue:'Venta divisas'},transactionCurrency:{stringValue:'ARS'},currencyQuantity:{stringValue:q},currencyExchangeRate:{stringValue:r}}}})
 const candidates=buildCandidates([make('1e-7','1e-7'),make('0.0000001','1478.61'),make('1e27','1e27'),make('10','1.47861e3')],'Venta divisas','ARS',['currencyQuantity','currencyExchangeRate'])
 assert.deepEqual(candidates.currencyQuantity,[{value:'0.0000001',count:2},{value:'10',count:1}])
 assert.deepEqual(candidates.currencyExchangeRate,[{value:'1478.61',count:2}])
})
