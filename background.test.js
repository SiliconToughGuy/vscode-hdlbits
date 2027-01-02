const {setupBrowser,startJob,verdict}=require('./bridge')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const script=fs.readFileSync('hdlbits.user.js','utf8')
const events=[]
let heading
function runTab(url){
  let frame
  const document={
    readyState:'complete',querySelector:()=>({value:'wire'}),
    body:{append(){},prepend(){}},
    createElement(tag){
      if(tag==='iframe'){
        frame={style:{},contentDocument:{URL:'https://hdlbits.01xz.net/runsim.php',
          body:{innerText:heading},querySelectorAll:()=>[{textContent:heading}]}}
        return frame
      }
      if(tag==='form')return {append(){},remove(){},submit(){frame.onload()}}
      return {style:{}}
    }
  }
  const location=new URL(url)
  return vm.runInNewContext(script,{
    document,location,history:{replaceState(){}},window:{close(){events.push('close')}},
    setInterval,clearInterval,setTimeout:(fn,t)=>setTimeout(fn,t).unref(),
    GM_xmlhttpRequest:async o=>{
      try{
        const response=await fetch(o.url,{method:o.method,headers:o.headers,body:o.data})
        o.onload({status:response.status,responseText:await response.text()})
      }catch{ o.onerror() }
    },

  })
}
async function run(){
  for(const state of ['Success!','Incorrect','Unrecognized','saveError']){
    heading=state==='saveError'?'Status: Success!':'Status: '+state
    events.length=0
    const job=startJob('wire','example',url=>{runTab(url);return true},5000,()=>{},data=>{
      if(state==='saveError')throw Error('write failed')
      events.push('saved')
      return verdict(data.heading)!=='unknown'
    })
    if(state==='saveError')await assert.rejects(job,/write failed/)
    else await job
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.deepEqual(events,state==='saveError'?[]:state==='Unrecognized'?['saved']:['saved','close'])
  }
  assert.match(script,/@version\s+0\.7\.1\b/)
  await setupBrowser('check','',url=>{runTab(url);return true},3000,undefined,'v5')
  await assert.rejects(setupBrowser('check','',async url=>{
    await fetch('http://127.0.0.1:'+url.split('=')[1],{method:'POST',headers:{'X-HDLBits':'1','X-HDLBits-Version':'0.7.0'}})
    return true
  },2000,undefined,'v5'),/需要更新/)
  await assert.rejects(setupBrowser('check','',async url=>{
    await fetch('http://127.0.0.1:'+url.split('=')[1],{method:'POST',headers:{'X-HDLBits':'1'}})
    return true
  },2000,undefined,'v5'),/需要更新/)
  console.log('Legacy tab close and version detection OK')
}
run().catch(e=>{console.error(e);process.exitCode=1})
