const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright-core')
const {sync}=require('./history')
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hdlbits-history-'))
const signal=new AbortController().signal
const requests=[]
let account='Example'
async function test(){
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    async function start(){
      const ctx=await browser.newContext()
      await ctx.route('**/*',async r=>{
        const req=r.request(),url=new URL(req.url())
        if(url.pathname==='/wiki/step_one')return r.fulfill({contentType:'text/html',body:'<div id="p-My_Profile"><a>Test&#39;s Profile</a></div><form id="codeform"><input name="tc" value="step_one"></form>'})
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
    assert.equal(fs.readdirSync(root).length,0)
    fs.mkdirSync(path.join(root,'drafts'))
    fs.writeFileSync(path.join(root,'drafts/step_one.v'),'original')
    const selection={...summary,rows:summary.rows.slice(0,2)}
    assert.equal((await sync({...options,selection})).counts.saved,2)
    assert.deepEqual(requests,[['step_one','0'],['step_one','1']])
    assert.equal((await sync({...options,selection})).counts.skipped,2)
    assert.equal(fs.readFileSync(path.join(root,'drafts/step_one.v'),'utf8'),'original')
    const dir=path.join(root,'submissions/step_one')
    assert.equal(fs.readdirSync(dir).length,2)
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
    let legacy
    const open=url=>{
      legacy=(async()=>{
        const endpoint='http://127.0.0.1:'+url.split('=')[1]
        const post=async data=>(await fetch(endpoint,{method:'POST',headers:{'x-hdlbits-version':'0.7.0'},body:JSON.stringify(data)})).json()
        assert.equal((await post({type:'preview'})).importing,true)
        const job=await post({type:'stats',account:'Example',rows:[{slug:'sim/circuit1',success:0,failed:2}]})
        assert.equal(job.kind,'failed')
        assert.ok((await post({type:'record',code:'module demo; endmodule'})).done)
      })()
      return true
    }
    assert.equal((await sync({...options,open,selection:{...summary,rows:summary.rows.slice(2)}})).counts.saved,1)
    await legacy
    console.log('History preview, selection, download, deduplication, account check, legacy OK')
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})

