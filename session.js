const fs=require('node:fs')
const path=require('node:path')
const captureWaves=require('./hdlbits.user.js')
const {unixCandidates,executable}=require('./platform')
const origin='https://hdlbits.01xz.net'
const loginUrl=origin+'/wiki/Special:VlgLogin'

function registered(exe){
  const reg=path.join(process.env.SystemRoot||'C:/Windows','System32/reg.exe')
  for(const hive of ['HKCU','HKLM']){
    try{
      const key=hive+'\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\'+exe
      const out=require('node:child_process').execFileSync(reg,['query',key,'/ve'],{encoding:'utf8',windowsHide:true,timeout:1500,stdio:['ignore','pipe','ignore']})
      const file=out.match(/REG_SZ\s+"?([^"\r\n]+\.exe)/i)?.[1]
      if(file&&path.isAbsolute(file)&&path.basename(file).toLowerCase()===exe&&fs.existsSync(file))return file
    }catch{}
  }
}
function detectBrowser(env=process.env,exists=executable,lookup=registered,preferred,platform=process.platform){
  const roots=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA,env.ProgramW6432].filter(Boolean)
  for(const [name,channel,dir,exe] of [
    ['Microsoft Edge','msedge','Microsoft/Edge/Application','msedge.exe'],
    ['Google Chrome','chrome','Google/Chrome/Application','chrome.exe']
  ]){
    if(preferred&&preferred!==channel)continue
    const executablePath=platform==='win32'
      ?roots.map(base=>path.join(base,dir,exe)).find(p=>exists(p))||lookup(exe)
      :unixCandidates(channel,platform,env).find(p=>exists(p))
    if(executablePath)return {name,channel,executablePath}
    if(preferred)throw Error('未检测到 '+name+'，请先安装或选择其他油猴浏览器。')
  }
  throw Error('未检测到 Microsoft Edge 或 Google Chrome。请安装其中一个浏览器，然后重新点击「一键配置」。')
}
async function launch(profile,headless,browser=detectBrowser()){
  const {chromium}=require('playwright-core')
  if(browser.channel==='chrome')profile+='-chrome'
  fs.mkdirSync(profile,{recursive:true})
  return chromium.launchPersistentContext(profile,{
    channel:browser.channel,executablePath:browser.executablePath,headless,acceptDownloads:false,timeout:25000,
    viewport:headless?{width:1280,height:900}:null
  }).catch(e=>{throw Error(browser.name+' 启动失败，请确认专用窗口已关闭。'+e.message.split('\n')[0])})
}

async function loggedIn(page){
  return page.evaluate(site=>{
    if(location.origin!==site)return false
    if(/^\/wiki\/Special:VlgLogin\/?$/i.test(decodeURIComponent(location.pathname))){
      const text=document.body?.innerText||''
      return /\bLogged\s+in\s+as\s+\S/i.test(text)&&/\bLog\s*out\b/i.test(text+' '+document.title)
    }
    return [...document.querySelectorAll('#p-My_Profile > a, nav a[href="#"], li.has-dropdown > a')].some(a=>
      /['’]s\s+Profile$/i.test(a.textContent.trim()))
  },origin)
}

async function verifySession(page){
  if(await loggedIn(page))return true
  // A collapsed menu or a different account-specific ID can hide the profile label.
  const probe=await page.context().newPage()
  try{
    await probe.goto(loginUrl,{waitUntil:'domcontentloaded',timeout:20000})
    return await loggedIn(probe)
  }finally{await probe.close().catch(()=>{})}
}

async function openQuestion(page,slug){
  if(!/^[a-z0-9_/]+$/.test(slug))throw Error('题号无效')
  await page.goto(origin+'/wiki/'+slug,{waitUntil:'domcontentloaded',timeout:30000})
  if(new URL(page.url()).origin!==origin||!await verifySession(page))throw Error('未确认 HDLBits 登录状态。请在「新手引导」点击「一键配置」，登录专用窗口后再提交。')
  const tc=page.locator('#codeform input[name=tc]')
  if(!await tc.count()||await tc.inputValue()!==slug)throw Error('官网题号不匹配，已停止提交。')
}

async function configureProfile(profile,signal,notify,start=launch){
  let context
  const close=()=>context?.close().catch(()=>{})
  signal.addEventListener('abort',close,{once:true})
  try{
    notify('正在检查'+(start===launch?detectBrowser().name:'专用浏览器')+' 的登录状态…')
    context=await start(profile,true)
    signal.throwIfAborted()
    const probe=context.pages()[0]||await context.newPage()
    await probe.goto(origin+'/wiki/step_one',{waitUntil:'domcontentloaded',timeout:30000})
    if(await verifySession(probe))return '登录有效。提交时会自动启动和关闭浏览器。'
    await close()
    signal.throwIfAborted()
    notify('请在打开的专用窗口登录 HDLBits。登录成功后插件会自动验证并关闭窗口。')
    context=await start(profile,false)
    signal.throwIfAborted()
    const page=context.pages()[0]||await context.newPage()
    await page.goto(loginUrl,{waitUntil:'domcontentloaded',timeout:30000})
    const until=Date.now()+300000
    let hint=false
    while(Date.now()<until){
      signal.throwIfAborted()
      const closed=!context.pages().length
      const states=await Promise.all(context.pages().map(p=>loggedIn(p).catch(()=>false)))
      if(closed||states.some(Boolean)){
        notify(closed?'登录窗口已关闭，正在重新检查登录状态…':'已检测到官网登录成功。正在关闭登录窗口并验证后台会话…')
        await close()
        signal.throwIfAborted()
        context=await start(profile,true)
        notify('正在后台核对登录状态和题目表单，不会提交答案。')
        await openQuestion(context.pages()[0]||await context.newPage(),'step_one')
        return '登录已验证。提交时会自动启动和关闭浏览器。'
      }
      if(!hint&&until-Date.now()<285000){
        hint=true
        notify('等待官网登录。若页面已显示 Logged in as，可关闭登录窗口，插件会重新验证保存的登录状态。')
      }
      await new Promise(r=>setTimeout(r,900))
    }
    throw Error('登录等待超时，请重新配置。')
  }finally{
    signal.removeEventListener('abort',close)
    await close()
  }
}

// The persistent profile belongs only to this extension. Each job owns its browser.
async function submitOnce({profile,slug,code,publish,save,start=launch,timeout=120000,signal}){
  let context,submitted=false
  const close=()=>context?.close().catch(()=>{})
  signal?.addEventListener('abort',close,{once:true})
  try{
    context=await start(profile,true)
    signal?.throwIfAborted()
    const page=context.pages()[0]||await context.newPage()
    await openQuestion(page,slug)
    signal?.throwIfAborted()
    const action=origin+'/runsim.php'
    await page.evaluate(({slug,code,action})=>{
      const frame=document.createElement('iframe')
      frame.name='hdlbitsJudge'
      frame.style.cssText='width:1200px;height:800px;border:0'
      document.body.prepend(frame)
      const form=document.createElement('form')
      form.method='POST'
      form.action=action
      form.enctype='multipart/form-data'
      form.target=frame.name
      for(const [name,value] of Object.entries({tc:slug,vlgcode_box:code})){
        const field=document.createElement('textarea')
        field.name=name
        field.value=value
        form.append(field)
      }
      form.hidden=true
      document.body.append(form)
      form.submit()
      form.remove()
    },{slug,code,action})
    submitted=true
    publish('waiting')
    const until=Date.now()+timeout
    let last=''
    while(Date.now()<until){
      signal?.throwIfAborted()
      const snapshot=await page.evaluate(()=>{
        const doc=document.querySelector('iframe[name=hdlbitsJudge]')?.contentDocument
        if(!doc?.body||doc.URL==='about:blank')return null
        const heading=Array.from(doc.querySelectorAll('h2')).map(h=>h.textContent.trim()).find(s=>/^Status\s*:/i.test(s))||''
        return {heading,text:doc.body.innerText.slice(0,60000),done:doc.readyState==='complete'}
      })
      if(snapshot?.text&&snapshot.text!==last){
        last=snapshot.text
        publish('waiting',last)
      }
      if(snapshot?.done&&snapshot.heading){
        const frame=page.frame({name:'hdlbitsJudge'})
        try{
          snapshot.waves=await frame.evaluate(captureWaves)
        }catch{snapshot.waves=[]}
        try{await save(snapshot)}catch(e){throw Object.assign(e,{saveFailed:true})}
        return snapshot
      }
      if(snapshot?.done&&!snapshot.heading&&snapshot.text)throw Error('官网未返回可识别的判题状态。')
      await new Promise(r=>setTimeout(r,400))
    }
    throw Error('等待官网结果超时。')
  }catch(e){
    if(submitted&&!e.saveFailed)e.message+=' 请先核对官网记录，避免重复提交。'
    throw e
  }finally{
    signal?.removeEventListener('abort',close)
    await close()
  }
}
module.exports={launch,submitOnce,configureProfile,openQuestion,detectBrowser}
