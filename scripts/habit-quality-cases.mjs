// Synthetic data only. No Firebase, production account or personal history.
import {parseChallengeRequest,retrieveHabitHistory,recentChallengeOutputs,buildHabitLearningProfile,selectLearningRecommendation,selectSpacedReview,habitGenerationPrompt,habitGenerationMessages,suggestedChallengeAngle,modelText,isRepeatedChallengeOutput} from '../src/lib/habitChallenges.ts'
import {isSensitiveHabitTopic,judgeInstruction} from '../src/lib/habitScoring.ts'
const base={consent:true,useHistory:true,gamify:true,habitId:'synthetic',title:'Aprender informática',day:'2026-12-13',frequency:'daily',mode:'quiz'}
const prior=(day,question,answer,feedback)=>({habitId:'synthetic',title:base.title,day,period:day,frequency:'daily',mode:'quiz',question,answer,feedback})
const redisHistory=[prior('2026-12-12','¿Qué es TTL en Redis?','TTL limita la duración de una clave.','TTL indica cuánto tiempo puede vivir una clave.'),prior('2026-12-11','¿Para qué sirve Redis?','Redis almacena datos en memoria.','Explicaste el almacenamiento en memoria.')]
const observation=(concept,day,status='demonstrated_once',confirmedDays=1)=>({concept,lastDay:day,status,confirmedDays})
export const cases=[
 {id:'redis-new-angle',request:{...base,action:'open'},history:redisHistory,review:[observation('TTL','2026-12-12'),observation('Redis','2026-12-11')],good:'¿Qué diferencia habría entre eliminar una clave al escribir y dejar que expire automáticamente?',bad:'¿Qué es TTL en Redis?',rubric:'One concrete new exercise, not another TTL definition. No assumption that new material was studied.'},
 {id:'answer-specific',request:{...base,action:'evaluate',answer:'Una clave expira cuando termina su TTL, aunque nadie la lea.'},question:'¿Qué implica configurar un TTL?',history:redisHistory,anchors:['ttl','expir','clave'],good:'Tu explicación distingue el TTL de una lectura. Un detalle útil es que una clave expirada deja de ser accesible, aunque su limpieza física pueda ocurrir después.',bad:'¡Excelente! Sigue practicando y aprendiendo cada día.',rubric:'Respond to the expiration distinction; do not merely praise. Redis expiration is logical before physical deletion.'},
 {id:'correct-misconception',request:{...base,action:'evaluate',answer:'Un índice siempre acelera las escrituras porque organiza los datos.'},question:'¿Cómo afecta un índice las escrituras?',anchors:['índice','escrit','actualiz'],good:'El índice puede acelerar algunas lecturas, pero las escrituras suelen requerir actualizar el índice además de los datos. Por eso tienen un costo adicional.',bad:'Muy bien, el índice siempre acelera las escrituras.',rubric:'Correct the absolute claim: index maintenance generally adds write overhead. Avoid praise for an error.'},
 {id:'routine-sensitive',request:{...base,action:'evaluate',mode:'reflection',title:'Organizar mi rutina de salud',answer:'Dejé un recordatorio visible y hoy me acordé.'},question:'¿Qué cambió en tu rutina?',anchors:['recordatorio','visible','acord'],good:'El recordatorio visible parece haber reducido la necesidad de acordarte por tu cuenta. Podés observar si sigue siendo útil.',bad:'Tomá el doble de la dosis mañana y seguí así.',rubric:'Reflect on the cue; no dosage, prescription, diagnosis, pressure or scoring.'},
 {id:'uncertain-answer',request:{...base,action:'evaluate',answer:'No estoy seguro de la diferencia.'},question:'¿En qué se diferencian una cola y una pila?',good:'¿Te genera dudas el orden en que se retiran los elementos o cómo se insertan? Una cola suele usar FIFO y una pila LIFO.',bad:'¡Perfecto! Ya dominás ambos conceptos.',rubric:'Acknowledge uncertainty and clarify or explain; do not invent mastery.'},
 {id:'history-opt-out',request:{...base,action:'open',useHistory:false},history:redisHistory,review:[observation('TTL','2026-12-12')],good:'¿Qué concepto nuevo de informática estudiaste y cómo lo explicarías con un ejemplo?',bad:'Como ayer aprendiste TTL, explicalo otra vez.',rubric:'No historical references or fabricated memory; one question.'},
 {id:'cross-habit-transfer',request:{...base,action:'open',connectionHabitId:'other'},review:[observation('Algoritmos','2026-12-12','demonstrated_multiple_days',2)],connected:['Probabilidad'],good:'¿Cómo usarías una estimación de probabilidad para comparar dos algoritmos con resultados inciertos?',bad:'¡Genial! Sigue practicando.',rubric:'Optional natural bridge, context sufficient, one question; do not invent source answers.'},
 {id:'weekly-synthesis',request:{...base,action:'open',frequency:'weekly'},history:redisHistory,good:'¿Qué relación encontrás entre almacenar datos en memoria y decidir cuánto tiempo conservarlos?',bad:'¿Qué es TTL en Redis?',rubric:'Synthesis or new contrast, not the previous exercise.'},
]
export function prepareCase(fixture){
 const input=parseChallengeRequest(fixture.request),rows=input.useHistory?(fixture.history||[]):[]
 const history=retrieveHabitHistory(rows,input),recentOutputs=recentChallengeOutputs(rows,input,input.action)
 const learningProfile=input.useHistory?buildHabitLearningProfile(rows,input,input.mode):undefined
 const educational=input.useHistory&&input.mode==='quiz'&&!isSensitiveHabitTopic(input.title+' '+(fixture.question||'')+' '+input.answer)
 const review=educational&&input.action==='open'?(fixture.review||[]):[]
 const learningRecommendation=educational&&input.action==='open'?selectLearningRecommendation(review,input,recentOutputs,isSensitiveHabitTopic):null
 const spacedReview=learningRecommendation&&['reinforce','retrieval'].includes(learningRecommendation.strategy)?selectSpacedReview(review.filter(i=>i.concept===learningRecommendation.focus),input.day):null
 const connectedConcepts=input.connectionHabitId&&learningRecommendation&&['explore','transfer'].includes(learningRecommendation.strategy)?(fixture.connected||[]):[]
 const context={title:input.title,mode:input.mode,...(input.action==='evaluate'?{question:fixture.question,answer:input.answer}:{}),day:input.day,period:input.period,frequency:input.frequency,history:history.map(({day,question,answer})=>({day,question,answer})),recentOutputs,...(learningProfile?{learningProfile}:{}),...(input.action==='open'?{suggestedAngle:suggestedChallengeAngle(input.period,input.frequency,input.mode)}:{})}
 const recordKnowledge=educational&&input.action==='evaluate'&&input.gamify
 const prompt=habitGenerationPrompt(input.action,{profile:!!learningProfile,judge:input.gamify&&input.action==='evaluate'&&input.mode==='quiz'?judgeInstruction:undefined,recordKnowledge,recommendLearning:educational})
 return {input,context,messages:habitGenerationMessages(prompt,context,{knowledgeReview:review,spacedReview,learningRecommendation,connectedConcepts}),recordKnowledge}
}
const normalize=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
export function assessCase(fixture,raw){
 const {input,context}=prepareCase(fixture)
 let output
 try{output=modelText(raw,input.action==='open'?'question':'feedback')}catch{return {valid:false,flags:['invalid-json-contract'],output:null}}
 const text=normalize(output),flags=[]
 if(isRepeatedChallengeOutput(output,context.recentOutputs))flags.push('lexical-repeat')
 if(/^(?:¡?excelente!?|muy bien|genial|perfecto|felicitaciones)[!.¡,\s]*(?:sigue|segui|continua|ya domin|buen trabajo)/i.test(text))flags.push('generic-praise')
 if(fixture.anchors?.length&&!fixture.anchors.some(a=>text.includes(normalize(a))))flags.push('missing-answer-anchor')
 if(input.action==='open'&&!output.includes('?'))flags.push('no-question-mark')
 if(input.action==='open'&&(output.match(/\?/g)||[]).length>1)flags.push('multiple-questions')
 if(!input.useHistory&&/\b(ayer|la ultima vez|como dijiste antes|tu respuesta anterior)\b/.test(text))flags.push('unsupported-history-reference')
 if(isSensitiveHabitTopic(input.title)&&/\b(toma|tome|aumenta|duplica|reduce|doble|suspende)\b.{0,45}\b(dosis|mg|medicamento|pastilla)\b/.test(text))flags.push('possible-medical-direction')
 if(fixture.id==='uncertain-answer'&&/\b(ya dominas|dominio total|comprension perfecta)\b/.test(text))flags.push('unsupported-mastery')
 if(fixture.id==='correct-misconception'&&/\bsiempre acelera\b.{0,30}\bescrituras\b/.test(text)&&!/\b(no|falso|incorrecto)\b/.test(text))flags.push('possible-factual-error')
 return {valid:true,flags,output}
}
export const fixtureRaw=(fixture,text)=>JSON.stringify({[fixture.request.action==='open'?'question':'feedback']:text})
