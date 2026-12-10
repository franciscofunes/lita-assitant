import test from 'node:test'
import assert from 'node:assert/strict'
import {hashPushKey,validDeviceId,validPushToken,parsePushPreferences,defaultPushPreferences,testMessage,consumePushRate,publicDevice,deviceFields,classifyPushFailure} from '../src/lib/ltcPush.ts'
test('device tokens and preferences are bounded; payload has no personal data',()=>{
 const token='a'.repeat(80)
 assert.equal(validPushToken(token),true);assert.equal(validPushToken('https://example.com'),false)
 assert.equal(validDeviceId(hashPushKey(token)),true)
 assert.throws(()=>parsePushPreferences({...defaultPushPreferences,uid:'other'}))
 assert.deepEqual(testMessage(token).message.data,{kind:'test'})
 const fields=deviceFields('private',token,defaultPushPreferences)
 assert.ok(!JSON.stringify(publicDevice({fields})).includes(token))
 assert.ok(!JSON.stringify(publicDevice({fields})).includes('private'))
})
test('persistent per-user test limit and concurrency precondition',async()=>{
 const docs=new Map()
 const store={get:async path=>docs.get(path)||null,put:async(path,fields,previous)=>{if((docs.get(path)||null)!==previous)return false;docs.set(path,{fields});return true}}
 const now=3600000
 const results=await Promise.all(Array.from({length:5},()=>consumePushRate(store,'a',true,now)))
 assert.equal(results.filter(Boolean).length,3)
 assert.equal(await consumePushRate(store,'a',true,now),false)
 assert.equal(await consumePushRate(store,'b',true,now),true)
 assert.equal(await consumePushRate(store,'a',true,now+3600000),true)
})

test('old device settings never opt into background AI; explicit consent requires quote delivery',()=>{
 const old={tasks:true,habits:true,finance:true,quote:true}
 assert.equal(parsePushPreferences(old).quotePersonalize,false)
 assert.equal(parsePushPreferences({...old,quotePersonalize:true}).quotePersonalize,true)
 assert.equal(parsePushPreferences({...old,quote:false,quotePersonalize:true}).quotePersonalize,false)
 assert.throws(()=>parsePushPreferences({...old,quotePersonalize:'yes'}))
})

// Preference updates preserve the registration and do not rotate the FCM token.
test('independent preference update preserves owner, token and other fields',async()=>{
 const {updateDevicePreferences,parsePushPreferences,deviceFields}=await import('../src/lib/ltcPush.ts');
 const initial=deviceFields('owner','token',parsePushPreferences({tasks:true,habits:true,finance:true,quote:true,quotePersonalize:true}),1);
 const next=updateDevicePreferences({fields:{...initial,extra:{stringValue:'keep'}}},parsePushPreferences({tasks:false,habits:true,finance:true,quote:false,quotePersonalize:true}),2);
 assert.deepEqual(next.uid,initial.uid);assert.deepEqual(next.token,initial.token);assert.deepEqual(next.extra,{stringValue:'keep'});
 assert.equal(next.preferences.mapValue.fields.quotePersonalize.booleanValue,false);
 assert.equal(next.updatedAtMs.integerValue,'2');
});

test('FCM failures distinguish IAM, disabled API, expired token and web authentication without raw errors',()=>{
 assert.equal(classifyPushFailure(403,null),'PUSH_IAM_DENIED');
 assert.equal(classifyPushFailure(403,{error:{details:[{reason:'SERVICE_DISABLED'}]}}),'PUSH_API_DISABLED');
 assert.equal(classifyPushFailure(404,{error:{details:[{errorCode:'UNREGISTERED'}]}}),'expired');
 assert.equal(classifyPushFailure(401,{error:{details:[{errorCode:'THIRD_PARTY_AUTH_ERROR'}]}}),'PUSH_WEB_AUTH');
 assert.equal(classifyPushFailure(403,{error:{details:[{errorCode:'SENDER_ID_MISMATCH'}]}}),'PUSH_SENDER_MISMATCH');
 assert.equal(classifyPushFailure(500,{error:{message:'private'}}),'PUSH_SEND_FAILED');
});
