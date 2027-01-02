const http = require('node:http')
const {scriptVersion}=require('./hdlbits.user.js')
const { randomBytes } = require('node:crypto')

// A single, short-lived job. Only the paired tab can collect its source.
function startJob(slug, code, launch, timeout = 120000, update = () => {}, save) {
  return new Promise((resolve, reject) => {
    const token = '/' + randomBytes(32).toString('hex')
    let taken = false,finished=false
    const server = http.createServer(async (req, res) => {
      const end = (n, body = '') => {
        res.writeHead(n, {'Cache-Control':'no-store','Content-Type':'application/json'})
        res.end(body)
      }
      if (req.url !== token || req.method !== 'POST' || req.headers['x-hdlbits'] !== '1') return end(403)
      try {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          if (body.length > 13000000) return end(413)
        }
        const data = JSON.parse(body)
        if(finished)return end(409)
        if (data.slug !== slug) return end(400)
        if (!taken && data.type === 'take') {
          taken = true
          update('waiting')
          return end(200, JSON.stringify({code}))
        }
        if (taken && data.type === 'progress' && typeof data.text === 'string') {
          update('waiting',data.text)
          return end(200,'{}')
        }
        if (!taken || data.type !== 'result' || typeof data.text !== 'string') return end(409)
        if (typeof data.heading!=='string') return end(400)
        // Acknowledge only after the synchronous write and final rename.
        try {
          const saved=save?.(data)===true
          end(200,JSON.stringify({saved}))
        } catch(error) {
          end(500,'{}')
          finish(Object.assign(error,{saveFailed:true}),null,true)
          return
        }
        finish(null, data)
      } catch { end(400) }
    })
    const timer = setTimeout(() => finish(new Error(taken ? '未收到结果，请查看官网后再决定是否重试。' : '油猴脚本没有连接，请检查所选浏览器、脚本和本机访问权限。')), timeout)
    function finish(error, data, replying=false) {
      if(finished)return
      finished=true
      clearTimeout(timer)
      server.close()
      if (error&&!replying) server.closeAllConnections()
      error ? reject(error) : resolve(data)
    }
    server.on('error', finish)
    server.listen(0,'127.0.0.1', async () => {
      try {
        if (!await launch('https://hdlbits.01xz.net/wiki/'+slug+'#hdlbits-vscode='+server.address().port+token))
          finish(new Error('无法启动所选浏览器'))
      } catch (error) { finish(error) }
    })
  })
}

function verdict(heading) {
  const value = /^Status\s*:\s*(.*)$/i.exec(heading?.trim() || '')?.[1] || ''
  if (/^Success\b/i.test(value)) return 'success'
  if (/^Compile/i.test(value)) return 'compile_error'
  if (/^Simulation/i.test(value)) return 'simulation_error'
  if (/^(Incorrect|Mismatch)/i.test(value)) return 'incorrect'
  return 'unknown'
}
// Setup never shares the submission endpoint or any user files.
function setupBrowser(mode, source, launch, timeout = 120000, signal, worker) {
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted()
    const auto=mode==='auto'
    const check=mode==='check'
    const key=randomBytes(32).toString('hex')
    const route='/'+key+(check?'':'/hdlbits.user.js')
    // Old scripts must ignore the waiting page until the update is installed.
    const waiting='/hdlbits-v8/'+key
    const expires=Date.now()+timeout
    let served=false,closed=false
    const server=http.createServer((req,res)=>{
      res.setHeader('Cache-Control','no-store')
      if(auto&&req.url===waiting&&req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer'})
        const refresh=expires-Date.now()>3500?'<meta http-equiv="refresh" content="3">':''
        res.end('<!doctype html><meta charset="utf-8">'+refresh+'<title>HDLBits 配置</title><main style="max-width:640px;margin:12vh auto;font:18px/1.8 system-ui"><h2>HDLBits · 等待脚本启用</h2>请在油猴安装页确认安装，并在浏览器扩展详情中允许用户脚本。此页会自动转到 HDLBits 检测连接，无需提交答案。<p>若三分钟内未跳转，请回 VS Code 查看提示。</p></main>')
        return
      }
      if((auto||check)&&req.url==='/'+key&&req.method==='POST'&&req.headers['x-hdlbits']==='1'){
        if(worker&&req.headers['x-hdlbits-version']!==scriptVersion){
          res.writeHead(409).end()
          if(check)finish(Object.assign(new Error('需要更新油猴脚本'),{timeout:true}))
          return
        }
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({verified:true}))
        finish()
      }else if(!check && req.url===route && ['HEAD','GET'].includes(req.method)){
        res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8'}).end(source)
        if(!auto&&req.method==='GET'&&!served){
          served=true
          resolve('已提供脚本。请在油猴页面确认安装或更新，再运行一键配置验证。')
        }
      }else res.writeHead(403).end()
    })
    const cancel=()=>finish(new Error('已取消配置'))
    signal?.addEventListener('abort',cancel,{once:true})
    function finish(error){
      if(closed)return
      closed=true
      signal?.removeEventListener('abort',cancel)
      clearTimeout(timer)
      server.close()
      if(error)reject(error)
      else resolve('脚本已连接。请确认官网账号已登录。')
    }
    const timer=setTimeout(()=>finish(Object.assign(new Error('未收到脚本回传，请检查油猴是否启用、允许用户脚本和本机访问权限。'),{timeout:true})),timeout)
    server.on('error',finish)
    server.listen(0,'127.0.0.1',async()=>{
      const port=server.address().port
      const url=check?'https://hdlbits.01xz.net/wiki/step_one#hdlbits-check='+port+route:'http://127.0.0.1:'+port+route
      try{
        if(auto&&!await launch('http://127.0.0.1:'+port+waiting))throw Error('无法打开检测页')
        if(!closed&&!await launch(url))finish(new Error('无法启动所选浏览器'))
      }
      catch(e){finish(e)}
    })
  })
}
module.exports = { startJob, verdict, setupBrowser }
