const path=require('node:path')
const fs=require('node:fs')
const {spawn}=require('node:child_process')
const {detectBrowser}=require('./session')
const {profileRoot,identify,defaultHandler,launchArgs}=require('./platform')
const {setTimeout:delay}=require('node:timers/promises')
const {setupBrowser}=require('./bridge')
const chrome='dhdgffkkebhmkfjojejmpbldmpobfkfo'
const edge='iikmkjmpaadaobahmlepeloendndfphd'

function browserInfo(prog,base){
  const channel=identify(prog)
  if(!channel)return null
  const isEdge=channel==='msedge'
  const folder=base?profileRoot(channel,'win32',{LOCALAPPDATA:base}):profileRoot(channel)
  if(!folder)return null
  const ids=isEdge?[edge,chrome]:[chrome]
  return {
    name:isEdge?'Edge':'Chrome',
    store:isEdge?'https://microsoftedge.microsoft.com/addons/detail/'+edge:'https://chromewebstore.google.com/detail/tampermonkey/'+chrome,
    installed(){
      try{
        const profile=JSON.parse(fs.readFileSync(path.join(folder,'Local State'),'utf8')).profile.last_used||'Default'
        if(!/^[\w -]+$/.test(profile))return null
        const dir=path.join(folder,profile,'Extensions')
        if(!fs.existsSync(dir))return false
        return ids.some(id=>{
          const ext=path.join(dir,id)
          return fs.existsSync(ext)&&fs.readdirSync(ext).some(version=>fs.existsSync(path.join(ext,version,'manifest.json')))
        })
      }catch(e){return e.code==='ENOENT'?false:null}
    }
  }
}
async function detect(){
  return browserInfo(await defaultHandler())
}
function browserTarget(choice,openDefault,spawnProcess=spawn,find=detectBrowser){
  if(choice==='default')return {
    detectBrowser:detect,
    async launch(url){
      // Use the same browser for HTTPS problems and the local HTTP installer.
      const system=await detect()
      if(!system)return openDefault(url)
      let selected
      try{selected=browserTarget(system.name==='Edge'?'msedge':'chrome',openDefault,spawnProcess,find)}
      catch{return openDefault(url)}
      return selected.launch(url)
    }
  }
  if(!['msedge','chrome'].includes(choice))throw Error('请选择 Edge 或 Chrome。')
  const browser=find(undefined,undefined,undefined,choice)
  return {
    detectBrowser:()=>browserInfo(choice==='msedge'?'MSEdgeHTM':'ChromeHTML'),
    launch(url){
      const target=new URL(url)
      if(target.protocol!=='https:'&&!(target.protocol==='http:'&&target.hostname==='127.0.0.1'))
        throw Error('无效的浏览器地址。')
      return new Promise((resolve,reject)=>{
        const [exe,args]=launchArgs(browser,url)
        const child=spawnProcess(exe,args,{shell:false,detached:true,stdio:'ignore'})
        child.once('error',e=>reject(Error(browser.name+' 启动失败。'+e.message)))
        child.once('spawn',()=>{child.unref();resolve(true)})
      })
    }
  }
}
async function configure({launch,notify,signal,detectBrowser=detect,run=setupBrowser,wait=delay}){
  const open=url=>{signal.throwIfAborted();return launch(url)}
  notify('正在检测所选浏览器中的油猴扩展…')
  const browser=await detectBrowser()
  signal.throwIfAborted()
  const installed=browser?.installed()
  if(installed===false){
    notify('请在 '+browser.name+' 商店确认添加油猴。安装后会自动继续，请在扩展详情中允许用户脚本。')
    if(!await open(browser.store))throw Error('无法打开扩展商店。')
    let ready=false
    for(let i=0;i<150;i++){
      await wait(1200,undefined,{signal})
      if(browser.installed()){ready=true;break}
    }
    if(!ready)throw Error('未检测到油猴。请确认已在 '+browser.name+' 当前个人资料中安装并启用。')
    await wait(3000,undefined,{signal})
  }else{
    notify((installed?'检测到 '+browser.name+' 中的油猴。':'无法直接读取油猴安装状态。')+'正在验证已有脚本，检测不会提交答案。')
    try{
      return await run('check','',open,12000,signal)
    }catch(e){
      signal.throwIfAborted()
      if(!e.timeout)throw e
      if(!installed)throw Error('未检测到可用脚本。此浏览器无法自动识别油猴，请展开下方手动配置。')
    }
  }
  notify('请在油猴页面确认安装或更新脚本。插件会自动检测连接，请允许用户脚本和访问 127.0.0.1。')
  const source=fs.readFileSync(path.join(__dirname,'hdlbits.user.js'),'utf8')
  return run('auto',source,open,180000,signal)
}
module.exports={configure,browserInfo,detect,browserTarget}
