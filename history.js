const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {randomBytes,createHash}=require('node:crypto')
const {setTimeout:wait}=require('node:timers/promises')
const {launch,openQuestion}=require('./session')
const {onlineHistory}=require('./hdlbits.user.js')
const {questions}=require('./data.json')
const bySlug=new Map(questions.map(q=>[q.slug,q]))
const hash=code=>createHash('sha256').update(code.replace(/\r\n?/g,'\n').trim()).digest('hex')
function files(root,q){
  const dir=path.join(root,'submissions',q.key)
  const paths=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>n.endsWith('.md')).map(n=>path.join(dir,n)):[]
  const old=path.join(root,'笔记',q.key+'.md')
  if(fs.existsSync(old))paths.push(old)
  return paths
}
function submissions(root,q){
  const entries=[]
  for(const file of files(root,q)){
    let raw
    try{raw=fs.readFileSync(file,'utf8')}catch{continue}
    const meta=raw.split('---')[1]||''
    const status=/^status:\s*["']?([\w-]+)/m.exec(meta)?.[1]||'unknown'
    const code=/^(`{3,})(?:verilog|systemverilog|sv|v)[ \t]*\r?\n([\s\S]*?)^\1[ \t]*\r?$/mi.exec(raw)?.[2]?.replace(/\r?\n$/,'')
    if(code===undefined)continue
    const date=/^(submitted_at|synced_at):[ \t]*["']?([^"'\r\n]+)/m.exec(meta)
    const time=Date.parse(date?.[2])||0
    const source=date?.[1]==='synced_at'?'官网同步':path.dirname(file)===path.join(root,'笔记')?'笔记':'本地提交'
    entries.push({id:hash(file+'\n'+raw),file,status,code,time,source})
  }
  return entries.sort((a,b)=>b.time-a.time)
}
function localRecords(root,q){
  const keys=new Set()
  for(const {code,status} of submissions(root,q)){
    if(['success','failed','incorrect','compile_error','simulation_error'].includes(status)&&code)
      keys.add((status==='success'?'success':'failed')+'-'+hash(code))
  }
  return keys
}
function preview(root,stats){
  if(typeof stats.account!=='string'||!stats.account||!Array.isArray(stats.rows))throw Error('官网账号或统计表无效。')
  const rows=[]
  for(const row of stats.rows){
    const q=bySlug.get(row.slug)
    if(!q)continue
    const local=localRecords(root,q)
    for(const kind of ['success','failed']){
      if(!Number.isSafeInteger(row[kind])||row[kind]<1)continue
      rows.push({id:q.key+'-'+kind,slug:q.slug,kind,title:q.title,attempts:row[kind],local:[...local].some(k=>k.startsWith(kind+'-'))})
    }
  }
  return {account:stats.account,rows}
}
function saveRecord(root,job,result){
  const q=bySlug.get(job.slug)
  const code=result.code
  if(!q||typeof code!=='string'||!code.trim()||code.length>1000000)throw Error('无可用代码')
  const digest=hash(code)
  if(localRecords(root,q).has(job.kind+'-'+digest))return 'skipped'
  const dir=path.join(root,'submissions',q.key)
  fs.mkdirSync(dir,{recursive:true})
  const file=path.join(dir,'online-'+digest.slice(0,24)+'-'+job.kind+'.md')
  const fence='`'.repeat(Math.max(2,...(code.match(/`+/g)||[]).map(x=>x.length))+1)
  const md=['---','problem: '+q.slug,'status: '+job.kind,'source: https://hdlbits.01xz.net/wiki/'+q.slug,
    'synced_at: '+new Date().toISOString(),'---','','# '+q.title,'',
    job.kind==='success'?'官网最近一次通过的提交。':'官网最近一次未通过的提交，具体错误类型未知。',
    '','## 代码','',fence+'verilog',code,fence,''].join('\n')
  try{fs.writeFileSync(file,md,{flag:'wx'})}catch(e){if(e.code==='EEXIST')return 'skipped';throw e}
  return 'saved'
}
function legacyTransport(open,signal,exchange,importing){
  return new Promise((resolve,reject)=>{
    const token='/'+randomBytes(32).toString('hex')
    let timer,ended=false,handling=false
    const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>stop(Error('油猴连接超时，请确认脚本已更新至 0.7.0 或更高版本。')),60000)}
    const cancel=()=>stop(Error('已停止同步'))
    function stop(err){
      if(ended)return
      ended=true
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      server.close()
      err?reject(err):resolve()
    }
    const server=http.createServer(async(req,res)=>{
      if(handling||req.url!==token||req.method!=='POST'||req.headers['x-hdlbits-version']!=='0.7.0')return res.writeHead(403).end()
      handling=true
      try{
        let raw=''
        req.setEncoding('utf8')
        for await(const chunk of req){raw+=chunk;if(raw.length>2000000)throw Error('记录过大')}
        const input=JSON.parse(raw)
        if(input.type==='error')throw Error(input.error||'浏览器已取消')
        const out=input.type==='preview'?{importing}:await exchange(input)
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(out))
        if(out.done)stop()
        else reset()
      }catch(e){res.writeHead(400).end();stop(e)}
      finally{handling=false}
    })
    signal.addEventListener('abort',cancel,{once:true})
    reset()
    server.on('error',stop)
    server.listen(0,'127.0.0.1',async()=>{
      try{
        if(!await open('https://hdlbits.01xz.net/wiki/step_one#hdlbits-history='+server.address().port+token))stop(Error('打开浏览器失败'))
      }catch(e){stop(e)}
    })
  })
}
async function sync({root,profile,signal,selection,notify,open,start=launch}){
  const jobs=selection?.rows||[]
  const counts={saved:0,skipped:0,errors:[]}
  let index=0,summary
  async function exchange(input){
    signal.throwIfAborted()
    if(!summary&&input.type==='stats'){
      summary=preview(root,input)
      if(selection&&selection.account!==summary.account)throw Error('账号已切换，请重新预览。')
      if(selection&&jobs.some(j=>!summary.rows.some(r=>r.id===j.id&&r.attempts===j.attempts)))throw Error('官网记录有变化，请重新预览后选择。')
    }else if(summary&&input.type==='record'&&jobs[index]){
      const job=jobs[index++]
      try{counts[saveRecord(root,job,input)]++}catch{counts.errors.push(job.slug+(job.kind==='success'?'（通过）':'（未通过）'))}
    }else throw Error('历史记录返回顺序异常')
    if(index===jobs.length)return {done:true}
    if(index)await wait(300,undefined,{signal})
    notify('正在读取 '+(index+1)+' / '+jobs.length+' · '+jobs[index].slug)
    return {slug:jobs[index].slug,kind:jobs[index].kind}
  }
  signal.throwIfAborted()
  if(open)await legacyTransport(open,signal,exchange,!!selection)
  else{
    const context=await start(profile,true)
    const close=()=>context.close().catch(()=>{})
    signal.addEventListener('abort',close,{once:true})
    try{
      signal.throwIfAborted()
      const page=context.pages()[0]||await context.newPage()
      await openQuestion(page,'step_one')
      const stats=await page.evaluate(onlineHistory,{kind:'stats'})
      let next=await exchange({type:'stats',...stats})
      while(!next.done){
        let result
        try{result=await page.evaluate(onlineHistory,next)}
        catch(e){if(page.isClosed()||/HTTP (401|403|429)/.test(e.message))throw e;result={error:true}}
        next=await exchange({type:'record',...result})
      }
    }finally{signal.removeEventListener('abort',close);await close()}
  }
  return {summary,counts}
}
module.exports={sync,preview,saveRecord,submissions}
