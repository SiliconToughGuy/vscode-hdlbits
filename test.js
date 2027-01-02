const assert=require('node:assert/strict')
const {startJob,verdict,setupBrowser}=require('./bridge')
const {chromium}=require('playwright-core')
const {records,questions,ids}=require('./data.json')
async function run(){
  const script=require('fs').readFileSync('hdlbits.user.js','utf8')
  let delivered
  await setupBrowser('install',script,async url=>{
    assert.ok(url.endsWith('/hdlbits.user.js'))
    delivered=fetch(url).then(r=>r.text())
    return true
  },1500)
  assert.equal(await delivered,script)
  const check=await setupBrowser('check','',async url=>{
    const endpoint='http://127.0.0.1:'+url.split('=')[1]
    assert.match(url,/#hdlbits-check=/)
    assert.equal((await fetch(endpoint)).status,403)
    await fetch(endpoint,{method:'POST',headers:{'X-HDLBits':'1'}})
    return true
  },2000)
  assert.match(check,/已连接/)
  console.log('setup OK')
  const {configure,browserTarget,browserInfo}=require('./configure')
  assert.equal(browserInfo('MSEdgeHTM','C:/test').name,'Edge')
  assert.equal(browserInfo('ChromeHTML','C:/test').name,'Chrome')
  assert.equal(browserInfo('unknown','C:/test'),null)
  for(const [choice,name] of [['msedge','Edge'],['chrome','Chrome']]){
    const urls=['https://hdlbits.01xz.net/wiki/step_one#hdlbits-check=1/test','http://127.0.0.1:1234/test.user.js']
    const called=[]
    const browser=browserTarget(choice,()=>assert.fail('unexpected default browser'),(exe,args,opts)=>{
      assert.equal(opts.shell,false)
      assert.equal(exe,choice+'.exe')
      called.push(...args)
      const child=new (require('node:events').EventEmitter)()
      child.unref=()=>{}
      queueMicrotask(()=>child.emit('spawn'))
      return child
    },(_,__,___,channel)=>({executablePath:channel+'.exe'}))
    assert.equal(browser.detectBrowser().name,name)
    for(const url of urls)await browser.launch(url)
    assert.deepEqual(called,urls)
  }
  for(const state of ['ready','missing-script','missing-extension']){
    let installed=state!=='missing-extension'
    const calls=[]
    const result=await configure({
      detectBrowser:async()=>({name:'Edge',installed:()=>installed,store:'store'}),
      notify:()=>{},wait:async()=>{},signal:new AbortController().signal,
      launch:async url=>{assert.equal(url,'store');calls.push('store');installed=true;return true},
      run:async mode=>{
        calls.push(mode)
        if(mode==='check'&&state==='missing-script')throw Object.assign(Error(),{timeout:true})
        return 'connected'
      }
    })
    assert.equal(result,'connected')
    assert.deepEqual(calls,state==='ready'?['check']:state==='missing-script'?['check','auto']:['store','auto'])
  }
  let landing
  const verified=await setupBrowser('auto',script,async url=>{
    if(!landing){
      landing=new URL(url)
      assert(!landing.pathname.startsWith('/hdlbits-v7/'),'the old userscript must ignore the upgrade page')
      assert(script.includes('http://127.0.0.1/'+landing.pathname.split('/')[1]+'/*'))
      assert.match(await (await fetch(url)).text(),/等待脚本启用/)
    }else{
      assert.equal(await (await fetch(url)).text(),script)
      let target
      require('node:vm').runInNewContext(script,{location:{hostname:landing.hostname,port:landing.port,pathname:landing.pathname,replace:u=>{target=u}}})
      assert.match(target,/wiki\/step_one#hdlbits-check=/)
      const endpoint='http://127.0.0.1:'+target.split('=')[1]
      await fetch(endpoint,{method:'POST',headers:{'X-HDLBits':'1'}})
    }
    return true
  },3000)
  assert.match(verified,/已连接/)
  await assert.rejects(setupBrowser('auto',script,async()=>true,60),/未收到/)
  console.log('one click OK')
  const updates=[]
  const job=await startJob('sim/circuit1','demo',async url=>{
    const endpoint='http://127.0.0.1:'+url.split('=')[1]
    const send=(type,slug='sim/circuit1')=>fetch(endpoint,{method:'POST',headers:{'X-HDLBits':'1'},body:JSON.stringify({type,slug,heading:'Status: Success!',text:'demo'})})
    assert.equal((await send('take','other')).status,400)
    assert.equal((await (await send('take')).json()).code,'demo')
    assert.equal((await send('take')).status,409)
    assert.equal((await send('progress')).status,200)
    await send('result')
    return true
  },3000,(...info)=>updates.push(info))
  assert.deepEqual(updates,[['waiting'],['waiting','demo']])
  await assert.rejects(startJob('wire','demo',async()=>true,50),/没有连接/)
  assert.equal(verdict(job.heading),'success')
  assert.equal(verdict('Status: Incorrect'),'incorrect')
  assert.equal(verdict(''),'unknown')
  console.log('bridge OK')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage()
    const errors=[]
    page.on('pageerror',e=>{errors.push(e);console.error(e)})
    const extension=require('fs').readFileSync('extension.js','utf8')
    await page.setContent('<body class="graph">'+extension.split('render(p,`<header><b>')[1].split("`,'chart.js'")[0].replace('知识验证图</b>','<header><b>知识验证图</b>'))
    await page.addStyleTag({path:'style.css'})
    await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage:()=>{}})})
    await page.addScriptTag({path:'chart.js'})
    await page.evaluate(data=>window.postMessage(data,'*'),{records,ids,passed:['wire'],failed:[]})
    await page.waitForSelector('canvas',{timeout:3000})
    assert.deepEqual(await page.locator('header button').allTextContents(),['适应窗口'])
    assert.match(await page.getAttribute('canvas','aria-label'),/点击扇区/)
    await page.fill('#search','寄存器')
    await page.click('#fit')
    await page.evaluate(()=>window.postMessage({passed:['wire','zero'],failed:[]},'*'))
    await page.waitForFunction(()=>document.querySelector('#total').textContent.includes('2 / 182'),null,{timeout:3000})
    assert.match(await page.getAttribute('canvas','aria-label'),/点击扇区/)
    console.log(await page.innerText('#counts'),await page.innerText('#total'))
    const markup=extension.split('render(p,`<header><button id="zh"')[1].split("`,'problem.js'")[0]
    await page.setContent('<body><header><button id="zh"'+markup)
    await page.addStyleTag({path:'style.css'})
    await page.addScriptTag({path:'problem.js'})
    await page.evaluate(()=>window.postMessage({html:'<div id="mw-content-text"><div class="mw-parser-output"><div><span class="fa-arrow-right"></span>Next</div><p>Example</p><div><pre id="portlistbox">module</pre></div><form>submit</form></div></div>'},'*'))
    await page.waitForTimeout(100)
    assert.equal(await page.textContent('#remote'),'Examplemodule')
    assert.equal(await page.isVisible('#local'),true)
    assert.equal(await page.isVisible('#remote'),false)
    await page.click('#en')
    assert.equal(await page.isVisible('#remote'),true)
    const hintPage='<div id="mw-content-text"><div class="mw-parser-output"><div><pre id="portlistbox">module</pre></div><div id="hintbox"><button>Hint...</button><div style="display:none">Use an <code>instance array</code> or generate statement.<script>bad()</script></div></div><div id="submitbox">submit</div></div></div>'
    await page.evaluate(html=>window.dispatchEvent(new MessageEvent('message',{data:{html}})),hintPage)
    assert.equal(await page.textContent('#remote'),'moduleHintUse an instance array or generate statement.')
    assert.equal(await page.locator('#remote button,#remote script').count(),0)
    await page.click('#zh')
    await page.evaluate(()=>{
      window.dispatchEvent(new MessageEvent('message',{data:{entries:[{id:'one',status:'incorrect',code:'module demo; <img> endmodule',source:'本地提交'}]}}))
    })
    await page.click('#past')
    await page.click('#entries summary')
    assert.equal(await page.textContent('#entries pre'),'module demo; <img> endmodule')
    assert.equal(await page.locator('#entries img').count(),0)
    assert.equal(await page.isVisible('#entries button.primary'),true)
    assert.equal(await page.isVisible('#local'),true)
    const started=Date.now()
    async function display(r){
      await page.evaluate(report=>window.dispatchEvent(new MessageEvent('message',{data:{report}})),{started,...r})
    }
    await display({stage:'connecting'})
    assert.equal(await page.isDisabled('#submit'),true)
    await display({stage:'waiting',text:'Compiling…'})
    assert.equal(await page.textContent('#output'),'Compiling…')
    for(const [status,label] of Object.entries({success:'通过',incorrect:'答案错误',compile_error:'编译错误',simulation_error:'仿真错误'})){
      await display({stage:'done',ended:started+5000,status,file:'test.md',text:'<img src=x>'})
      assert.equal(await page.textContent('#verdict'),label)
      assert.equal(await page.textContent('#elapsed'),'耗时 5 秒')
      assert.equal(await page.locator('#output img').count(),0)
      assert.equal(await page.isVisible('#record'),true)
    }
    await display({stage:'error',ended:started+120000,error:'超时'})
    await display({stage:'done',ended:started+2000,status:'incorrect',waves:['a','b']})
    assert.equal(await page.locator('#waves img').count(),2)
    await page.locator('#waves button').first().click()
    assert.equal(await page.locator('.trace.large').count(),1)
    await display({stage:'error',ended:started+120000,error:'超时'})
    assert.equal(await page.isVisible('#waves'),false)
    assert.equal(await page.textContent('#notice'),'超时')
    assert.equal(await page.isDisabled('#submit'),false)
    assert.equal(errors.length,0)
    console.log('webviews OK',questions.length)
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})

