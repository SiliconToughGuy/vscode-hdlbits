const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs')
const {execFile}=require('node:child_process')
const execute=require('node:util').promisify(execFile)
const names={msedge:'Microsoft Edge',chrome:'Google Chrome'}

function profileRoot(channel,platform=process.platform,env=process.env){
  const edge=channel==='msedge'
  if(platform==='win32'){
    if(!env.LOCALAPPDATA)return null
    return path.join(env.LOCALAPPDATA,edge?'Microsoft/Edge':'Google/Chrome','User Data')
  }
  const home=env.HOME||os.homedir()
  if(platform==='darwin')return path.posix.join(home,'Library/Application Support',edge?'Microsoft Edge':'Google/Chrome')
  if(platform==='linux'){
    const config=(!edge&&env.CHROME_CONFIG_HOME)||env.XDG_CONFIG_HOME||path.posix.join(home,'.config')
    return path.posix.join(config,edge?'microsoft-edge':'google-chrome')
  }
  return null
}

function unixCandidates(channel,platform,env){
  const app=names[channel]
  if(platform==='darwin'){
    return ['/Applications',path.posix.join(env.HOME||os.homedir(),'Applications')]
      .map(base=>path.posix.join(base,app+'.app','Contents/MacOS',app))
  }
  if(platform!=='linux')return []
  const edge=channel==='msedge'
  const binaries=edge?['microsoft-edge','microsoft-edge-stable']:['google-chrome','google-chrome-stable']
  const dirs=new Set(['/usr/bin','/usr/local/bin',...(env.PATH||'').split(':').filter(d=>d.startsWith('/'))])
  return [...dirs].flatMap(dir=>binaries.map(bin=>path.posix.join(dir,bin)))
    .concat(edge?'/opt/microsoft/msedge/msedge':'/opt/google/chrome/chrome')
}
function executable(file){
  try{
    fs.accessSync(file,fs.constants.X_OK)
    return fs.statSync(file).isFile()
  }catch{return false}
}

function identify(value){
  const raw=value.trim().toLowerCase()
  if(/\bmsedgehtm\b/.test(raw)||['com.microsoft.edgemac','microsoft-edge.desktop','microsoft-edge-stable.desktop','com.microsoft.edge.desktop'].includes(raw))return 'msedge'
  if(/\bchromehtml\b/.test(raw)||['com.google.chrome','google-chrome.desktop','google-chrome-stable.desktop','com.google.chrome.desktop'].includes(raw))return 'chrome'
  return null
}

async function defaultHandler(platform=process.platform,env=process.env,run=execute){
  const queries=[]
  if(platform==='win32'){
    queries.push([path.win32.join(env.SystemRoot||'C:/Windows','System32','reg.exe'),
      ['query','HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice','/v','ProgId']])
  }else if(platform==='linux'){
    queries.push(['xdg-mime',['query','default','x-scheme-handler/https']],
      ['xdg-settings',['get','default-web-browser']])
  }else if(platform==='darwin'){
    const script="ObjC.import('AppKit'); const url=$.NSURL.URLWithString('https://hdlbits.01xz.net/'); const app=$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url); ObjC.unwrap($.NSBundle.bundleWithURL(app).bundleIdentifier)"
    queries.push(['/usr/bin/osascript',['-l','JavaScript','-e',script]])
  }
  for(const [exe,args] of queries){
    try{
      const {stdout}=await run(exe,args,{windowsHide:true,timeout:3000})
      if(stdout.trim())return stdout.trim()
    }catch{}
  }
  return ''
}
function launchArgs(browser,url,platform=process.platform){
  if(platform==='darwin'){
    const app=path.posix.dirname(path.posix.dirname(path.posix.dirname(browser.executablePath)))
    return ['/usr/bin/open',['-a',app,url]]
  }
  return [browser.executablePath,[url]]
}
function handlerName(raw){
  const channel=identify(raw)
  if(channel)return names[channel]
  if(/^com\.apple\.Safari$/i.test(raw))return 'Safari'
  if(/^(org\.mozilla\.firefox|firefox(?:_firefox)?\.desktop|org\.mozilla\.firefox\.desktop)$/i.test(raw))return 'Firefox'
  return ''
}
module.exports={profileRoot,unixCandidates,executable,identify,defaultHandler,handlerName,launchArgs}
