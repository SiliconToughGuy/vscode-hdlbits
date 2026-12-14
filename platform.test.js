const assert=require('node:assert/strict')
const {defaultHandler,handlerName,identify,launchArgs,profileRoot}=require('./platform')
const {detectBrowser}=require('./session')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
async function test(){
  const env={HOME:'/Users/test',PATH:'/var/browser/bin:/usr/bin'}
  for(const [osName,response,exe,channel] of [
    ['darwin','com.microsoft.edgemac','/usr/bin/osascript','msedge'],
    ['darwin','com.google.Chrome','/usr/bin/osascript','chrome'],
    ['win32','ProgId REG_SZ MSEdgeHTM','reg.exe','msedge'],
    ['linux','microsoft-edge.desktop','xdg-mime','msedge'],
    ['linux','google-chrome.desktop','xdg-mime','chrome']
  ]){
    const raw=await defaultHandler(osName,env,async file=>{
      assert.ok(file.endsWith(exe))
      return {stdout:response+'\n'}
    })
    assert.equal(identify(raw),channel)
  }
  assert.equal(handlerName('com.apple.Safari'),'Safari')
  assert.equal(handlerName('firefox.desktop'),'Firefox')
  const fallback=await defaultHandler('linux',env,async exe=>{
    if(exe==='xdg-mime')throw Error('missing')
    return {stdout:'google-chrome.desktop'}
  })
  assert.equal(identify(fallback),'chrome')
  assert.equal(profileRoot('chrome','darwin',env),'/Users/test/Library/Application Support/Google/Chrome')
  assert.equal(profileRoot('msedge','darwin',env),'/Users/test/Library/Application Support/Microsoft Edge')
  assert.equal(profileRoot('chrome','linux',env),'/Users/test/.config/google-chrome')
  assert.equal(profileRoot('msedge','linux',{...env,XDG_CONFIG_HOME:'/settings'}),'/settings/microsoft-edge')
  const cases=[
    ['darwin','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/Users/test/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    ['linux','/opt/microsoft/msedge/msedge','/var/browser/bin/google-chrome-stable']
  ]
  for(const [platform,edge,chrome] of cases){
    const select=(files,choice)=>detectBrowser(env,p=>files.includes(p),()=>assert.fail(),choice,platform)
    assert.equal(select([edge,chrome]).executablePath,edge)
    assert.equal(select([chrome]).executablePath,chrome)
    const chosen=select([edge,chrome],'chrome')
    assert.equal(chosen.executablePath,chrome)
    assert.throws(()=>select([]),/未检测到/)
    const url='https://hdlbits.01xz.net/wiki/step_one#hdlbits-check=3456/test'
    assert.deepEqual(launchArgs(chosen,url,platform),platform==='darwin'
      ?['/usr/bin/open',['-a','/Users/test/Applications/Google Chrome.app',url]]
      :[chrome,[url]])
  }
  if(process.platform==='linux'){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hdlbits-detect-'))
    const file=path.join(dir,'google-chrome')
    try{
      fs.writeFileSync(file,'#!/bin/sh\nexit 0\n',{mode:0o755})
      assert.equal(detectBrowser({PATH:dir},undefined,undefined,'chrome').channel,'chrome')
      console.log('Linux runtime',process.version,'desktop default',handlerName(await defaultHandler())||'not available')
    }finally{fs.unlinkSync(file);fs.rmdirSync(dir)}
  }
  console.log('Platform tests OK')
}
test().catch(e=>{console.error(e);process.exitCode=1})
