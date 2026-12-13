import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const asset=new URL('../src/app/fonts/inter-latin-wght-normal.woff2',import.meta.url)
test('root layout uses a pinned local variable Inter font with its license',()=>{
 const layout=readFileSync(new URL('../src/app/layout.tsx',import.meta.url),'utf8')
 assert.match(layout,/from ['"]next\/font\/local['"]/)
 assert.doesNotMatch(layout,/next\/font\/google|fonts\.(?:googleapis|gstatic)\.com/)
 assert.match(layout,/src: '\.\/fonts\/inter-latin-wght-normal\.woff2'/)
 assert.match(layout,/weight: '100 900'/)
 assert.match(layout,/className=\{inter\.className\}/)
 const bytes=readFileSync(asset)
 assert.equal(bytes.subarray(0,4).toString('ascii'),'wOF2')
 const gitHash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
 assert.equal(gitHash,'808ce167a5ad86f09a4989773cdab7a40d3bb590')
 assert.match(readFileSync(new URL('../src/app/fonts/OFL.txt',import.meta.url),'utf8'),/SIL OPEN FONT LICENSE/)
})
