import test from 'node:test'
import assert from 'node:assert/strict'
import {localSchedule,dueCandidates,unclaimed,schedulerAuthorized,scheduledMessage,reminderQueryOptions} from '../src/lib/pushSchedule.ts'
const day='2026-12-05',prefs={tasks:true,habits:true,finance:true}
test('Argentina local day and scheduled hours; completed habits and paid invoices excluded',()=>{
 assert.deepEqual(localSchedule(new Date('2026-12-06T02:59:00Z')),{day,clock:'23:59'})
 const rows=[{id:'h',type:'habit',date:day,weekdays:[6],time:'10:30',remind:true},{id:'t',type:'task',date:day,time:'11:00',remind:true},{id:'r',type:'recurringTask',date:day,weekdays:[6],remind:true},{id:'n',type:'event',date:'2026-12-06',remind:true}]
 const records={[day]:{recurringTaskIds:['r']}}
 const finance=[{id:'paid',dueDate:day,status:'paid'},{id:'open',dueDate:'2026-12-06',status:'active',leadDays:2}]
 assert.deepEqual(dueCandidates(rows,records,finance,day,'08:59',prefs),[])
 const result=dueCandidates(rows,records,finance,day,'10:30',prefs)
 assert.deepEqual(result.map(x=>x.kind),['habits','tasks','finance'])
 assert.deepEqual(unclaimed(result,result.map(x=>x.key)),[])
 assert.deepEqual(dueCandidates(rows,{[day]:{habitIds:['h'],recurringTaskIds:['r']}},finance,day,'10:30',{tasks:false,habits:true,finance:false}),[])
})
test('authorization, bounded reservation and privacy-safe payload',()=>{
 const secret='a'.repeat(40)
 assert.equal(schedulerAuthorized('Bearer '+secret,secret),true)
 assert.equal(schedulerAuthorized('Bearer '+secret,'short'),false)
 assert.equal(schedulerAuthorized(null,secret),false)
 assert.equal(unclaimed([{kind:'tasks',key:'a'},{kind:'habits',key:'b'}],[],1).length,1)
 assert.deepEqual(scheduledMessage('token','finance').message.data,{kind:'finance'})
})

test('daily quote is opt-in, after 09 local, once per device day',()=>{
 const prefs={quote:true};assert.deepEqual(dueCandidates([],{},[],day,'08:59',prefs),[])
 const due=dueCandidates([],{},[],day,'09:00',prefs);assert.equal(due.length,1);assert.equal(due[0].kind,'quote')
 assert.deepEqual(unclaimed(due,[due[0].key]),[]);assert.deepEqual(dueCandidates([],{},[],day,'09:00',{}),[])
 assert.deepEqual(scheduledMessage('token','quote','Un pequeño paso también es progreso.').message.data,{kind:'quote',text:'Un pequeño paso también es progreso.'})
})

test('Spark reminder queries filter opt-in items and bound financial dates',()=>{
 assert.equal(reminderQueryOptions('plannerItems',day).where.fieldFilter.value.booleanValue,true)
 const finance=reminderQueryOptions('notifications',day)
 assert.equal(finance.where.compositeFilter.filters[0].fieldFilter.value.stringValue,day)
 assert.equal(finance.where.compositeFilter.filters[1].fieldFilter.value.stringValue,'2027-01-04')
 assert.equal(finance.orderBy[0].field.fieldPath,'dueDate')
})
