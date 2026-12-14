const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {launch,submitOnce,configureProfile,detectBrowser}=require(path.join(process.argv[2]||__dirname,'session.js'))
const fake={ProgramFiles:'C:/Programs'}
assert.equal(detectBrowser(fake,()=>true,()=>null).channel,'msedge')
assert.equal(detectBrowser(fake,p=>p.endsWith('chrome.exe'),()=>null).channel,'chrome')
assert.throws(()=>detectBrowser(fake,()=>false,()=>null),/请安装/)
const chrome=detectBrowser(process.env,p=>p.endsWith('chrome.exe')&&fs.existsSync(p),()=>null)
console.log('browser selection OK',detectBrowser().name,chrome.name)
const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hdlbits-isolated-'))
let state,events,posts=0
async function start(dir,headless){
  assert.equal(headless,!(state==='login'&&events.length===2))
  if(!headless)state='logged-in'
  const context=await launch(dir,true,state==='Compile Error'?chrome:detectBrowser())
  events.push('start')
  context.on('close',()=>events.push('close'))
  await context.route('**/*',async route=>{
    const req=route.request()
    if(req.url()==='https://hdlbits.01xz.net/wiki/step_one'){
      const label=['login','logged-in','guest'].includes(state)?'My Profile':"Tester’s Profile"
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<div id="p-My_Profile"><a>'+label+'</a></div><form id="codeform"><input name="tc" value="step_one"></form>'})
    }
    if(req.url()==='https://hdlbits.01xz.net/wiki/Special:VlgLogin'){
      const body=state==='logged-in'?'<title>Logout - HDLBits</title><h1>Logout</h1><p>Logged in as Tester.</p><button>Logout</button>':'<title>Login</title><div>Log in/out</div>'
      return route.fulfill({contentType:'text/html',body})
    }
    if(req.url()==='https://hdlbits.01xz.net/runsim.php'){
      posts++
      assert.equal(req.method(),'POST')
      assert.match(req.postData(),/demo-source/)
      const diagram='<svg width="380" height="90"><text y="20">Yours Ref Mismatch</text><path d="M10 70H80V40H320" fill="none" stroke="blue"/></svg>'
      await route.fulfill({contentType:'text/html',body:'<h2>Status: '+state+'</h2><p>Simulated result</p>'+(state==='Success!'?diagram+diagram:'')})
      return
    }
    return route.abort()
  })
  return context
}
async function test(){
  events=[]
  await configureProfile(profile,new AbortController().signal,()=>{},start)
  assert.deepEqual(events,['start','close'])
  state='login'
  events=[]
  // Use an invisible test browser even for the simulated interactive login.
  const done=await configureProfile(profile,new AbortController().signal,console.log,start)
  assert.match(done,/登录已验证/)
  assert.deepEqual(events,['start','close','start','close','start','close'])
  assert.equal(posts,0)
  for(state of ['Success!','Compile Error','guest','saveError']){
    events=[]
    const job=submitOnce({profile,slug:'step_one',code:'demo-source',start,publish:()=>{},timeout:5000,
      save(data){
        if(state==='saveError')throw Error('disk full')
        assert.equal(data.heading,'Status: '+state)
        assert.equal(data.waves.length,state==='Success!'?2:0)
        for(const img of data.waves)assert.match(img,/^iVBORw0KGgo/)
        fs.writeFileSync(path.join(profile,state+'.md'),data.text)
        events.push('save')
      }})
    if(state==='guest')await assert.rejects(job,/登录状态/)
    else if(state==='saveError')await assert.rejects(job,/disk full/)
    else await job
    assert.deepEqual(events,['guest','saveError'].includes(state)?['start','close']:['start','save','close'])
    console.log(state,events)
  }
  assert.equal(posts,3)
}
test().catch(e=>{console.error(e);process.exitCode=1})
