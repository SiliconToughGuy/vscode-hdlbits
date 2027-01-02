const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright-core')
const {sync,practiceDays,submissions,saveRecord,preview}=require('./history')
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hdlbits-history-'))
const signal=new AbortController().signal
const requests=[]
const success=new Date(2024,1,29,0,5).getTime(),failed=new Date(2024,1,28,23,55).getTime()
let account='Example',includeFailedTime=false,menuReads=0
async function test(){
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    async function start(){
      const ctx=await browser.newContext()
      await ctx.route('**/*',async r=>{
        const req=r.request(),url=new URL(req.url())
        if(url.pathname==='/wiki/step_one'){
          if(req.resourceType()==='fetch')menuReads++
          const second=includeFailedTime?'["1","Last non-success","'+failed/1000+'"]':"[null,'Last non-success']"
          const menu=`<select id="uiload_select"></select><script>
            var d = [ [0,'Last success',${success/1000}], ${second} ];
            var s = document.getElementById("uiload_select");
          </script>`
          return r.fulfill({contentType:'text/html',body:'<div id="p-My_Profile"><a>Test&#39;s Profile</a></div><form id="codeform"><input name="tc" value="step_one"></form>'+menu})
        }
        if(url.pathname==='/wiki/Special:VlgStats/Me'){
          const row=(slug,s,i)=>'<tr><td class="tcname"><a href="/wiki/'+slug+'">'+slug+'</a></td><td>'+s+'</td><td>'+i+'</td><td>0</td><td>0</td></tr>'
          return r.fulfill({contentType:'text/html',body:'<li class="has-dropdown"><a>'+account+'&#39;s Profile</a></li><table>'+row('step_one',10,3)+row('sim/circuit1',0,2)+'</table>'})
        }
        if(url.pathname==='/load.php'){
          const body=new URLSearchParams(req.postData())
          const slug=body.get('tc'),slot=body.get('name')
          requests.push([slug,slot])
          return r.fulfill({json:{status:2,data:'module demo; // '+slot+'\nendmodule'}})
        }
        throw Error('unexpected endpoint')
      })
      return ctx
    }
    const options={root,signal,start,notify:()=>{}}
    const {summary}=await sync(options)
    assert.equal(summary.rows.length,3)
    assert.equal(requests.length,0)
    assert.equal(menuReads,0)
    assert.equal(fs.readdirSync(root).length,0)
    fs.mkdirSync(path.join(root,'drafts'))
    fs.writeFileSync(path.join(root,'drafts/step_one.v'),'original')
    const selection={...summary,rows:summary.rows.slice(0,2)}
    assert.equal((await sync({...options,selection})).counts.saved,2)
    assert.deepEqual(requests,[['step_one','0'],['step_one','1']])
    assert.equal(menuReads,1)
    const q={key:'step_one'}
    const records=submissions(root,q)
    const first=records.find(r=>r.status==='success'),missing=records.find(r=>r.status==='failed')
    assert.equal(first.source,'官网同步')
    assert.equal(first.time,success)
    assert.ok(first.synced>first.time)
    assert.equal(missing.submitted,0)
    assert.deepEqual(Object.keys(await practiceDays(root)),['2024-02-29'])
    // An older local copy of the same code must not hide the imported file.
    const local=path.join(root,'submissions/step_one/older-incorrect.md')
    const localText=['---','status: incorrect','submitted_at: 2023-01-01T00:00:00Z','---','```verilog',missing.code,'```'].join('\r\n')
    fs.writeFileSync(local,localText)
    const pending=(await sync(options)).summary
    assert.deepEqual(pending.rows.filter(r=>r.needsTime).map(r=>r.id),['step_one-failed'])
    fs.appendFileSync(missing.file,'\n手写备注\n')
    const before=fs.readFileSync(missing.file,'utf8')
    includeFailedTime=true
    const {counts}=await sync({...options,selection})
    assert.equal(counts.updated,1)
    assert.equal(counts.skipped,1)
    const updated=submissions(root,q).find(r=>r.status==='failed')
    assert.equal(updated.time,failed)
    assert.equal(updated.synced,missing.synced)
    assert.equal(updated.source,'官网同步')
    assert.equal(fs.readFileSync(missing.file,'utf8').replace(/^submitted_at: .*\n/m,''),before)
    assert.equal(fs.readFileSync(local,'utf8'),localText)
    assert.deepEqual(Object.keys(await practiceDays(root)).sort(),['2023-01-01','2024-02-28','2024-02-29'])
    assert.equal((await sync({...options,selection})).counts.skipped,2)
    assert.equal((await sync(options)).summary.rows.some(r=>r.needsTime),false)
    assert.equal(fs.readFileSync(path.join(root,'drafts/step_one.v'),'utf8'),'original')
    const dir=path.join(root,'submissions/step_one')
    assert.equal(fs.readdirSync(dir).length,3)
    account='Changed'
    await assert.rejects(sync({...options,selection}),/账号已切换/)
    const page=await browser.newPage()
    const markup=fs.readFileSync('extension.js','utf8').split('render(p,`<h1>')[1].split("`,'guide.js'")[0]
    await page.setContent('<h1>'+markup)
    await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage:m=>window.msg=m})})
    await page.addScriptTag({path:'guide.js'})
    await page.evaluate(summary=>window.dispatchEvent(new MessageEvent('message',{data:{summary,syncMessage:'preview',syncing:false}})),summary)
    assert.equal(await page.isDisabled('#importRows'),true)
    await page.click('#missingRows')
    assert.equal(await page.locator('input:checked').count(),3)
    await page.click('#failedRows')
    await page.click('#importRows')
    assert.deepEqual(await page.evaluate(()=>window.msg.ids),['step_one-failed','sim_circuit1-failed'])
    await page.evaluate(summary=>window.dispatchEvent(new MessageEvent('message',{data:{summary,syncMessage:'preview',syncing:false}})),pending)
    await page.click('#timeRows')
    await page.click('#importRows')
    assert.deepEqual(await page.evaluate(()=>window.msg.ids),['step_one-failed'])
    const legacyOptions={...options,selection:{...summary,rows:summary.rows.slice(2)}}
    await assert.rejects(sync({...legacyOptions,open:async url=>{
      const endpoint='http://127.0.0.1:'+url.split('=')[1]
      await fetch(endpoint,{method:'POST',headers:{'x-hdlbits-version':'0.7.0'},body:'{"type":"preview"}'})
      return true
    }}),/更新油猴脚本/)
    let legacy
    const open=url=>{
      legacy=(async()=>{
        const endpoint='http://127.0.0.1:'+url.split('=')[1]
        const post=async data=>(await fetch(endpoint,{method:'POST',headers:{'x-hdlbits-version':'0.7.1'},body:JSON.stringify(data)})).json()
        assert.equal((await post({type:'preview'})).importing,true)
        const job=await post({type:'stats',account:'Example',rows:[{slug:'sim/circuit1',success:0,failed:2}]})
        assert.equal(job.kind,'failed')
        assert.ok((await post({type:'record',code:'module demo; endmodule',times:{failed:failed/1000}})).done)
      })()
      return true
    }
    assert.equal((await sync({...legacyOptions,open})).counts.saved,1)
    await legacy
    assert.equal(submissions(root,{key:'sim_circuit1'})[0].time,failed)
    const job={slug:'zero',kind:'success'},code='module old; endmodule'
    assert.equal(saveRecord(root,job,{code,times:{success:Date.now()}}),'saved')
    assert.equal(submissions(root,{key:'zero'})[0].submitted,0)
    const needsTime=()=>preview(root,{account,rows:[{slug:'zero',success:2}]}).rows[0].needsTime
    assert.equal(needsTime(),true)
    const original=submissions(root,{key:'zero'})[0]
    const oldText=fs.readFileSync(original.file,'utf8').replace(/^synced_at: .*/m,'synced_at: 2024-01-01T00:00:00Z')
    fs.writeFileSync(original.file,oldText)
    assert.equal(saveRecord(root,job,{code,times:{success:success/1000}}),'skipped')
    assert.equal(fs.readFileSync(original.file,'utf8'),oldText)
    assert.equal(saveRecord(root,job,{code:'module changed; endmodule',times:{success:success/1000}}),'saved')
    assert.equal(needsTime(),false,'only the latest online snapshot can supply a timestamp')
    assert.equal(submissions(root,{key:'zero'}).find(r=>r.code===code).submitted,0)
    console.log('History preview, selection, submission timestamps, backfill, deduplication, account check, legacy OK')
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})

