const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {randomBytes,createHash}=require('node:crypto')
const {setTimeout:wait}=require('node:timers/promises')
const {launch,openQuestion}=require('./session')
const {onlineHistory,scriptVersion}=require('./hdlbits.user.js')
const {questions}=require('./data.json')
const bySlug=new Map(questions.map(q=>[q.slug,q]))
const judged=new Set(['success','failed','incorrect','compile_error','simulation_error'])
const hash=code=>createHash('sha256').update(code.replace(/\r\n?/g,'\n').trim()).digest('hex')
function files(root,q){
  const dir=path.join(root,'submissions',q.key)
  const paths=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>n.endsWith('.md')).map(n=>path.join(dir,n)):[]
  const old=path.join(root,'笔记',q.key+'.md')
  if(fs.existsSync(old))paths.push(old)
  return paths
}
function metadata(raw){
  const meta=raw.split('---',2)[1]||''
  const status=/^status:\s*["']?([\w-]+)/m.exec(meta)?.[1]||'unknown'
  const submitted=Date.parse(/^submitted_at:[ \t]*["']?([^"'\r\n]+)/m.exec(meta)?.[1])||0
  const synced=Date.parse(/^synced_at:[ \t]*["']?([^"'\r\n]+)/m.exec(meta)?.[1])||0
  return {status,submitted,synced,missingTime:!/^submitted_at:/m.test(meta)}
}
async function practiceDays(root){
  const days={}
  // The generated front matter is short. Never load code blocks or judge logs in full.
  const buffer=Buffer.alloc(1024)
  for(const q of questions){
    const totals=new Map()
    for(const file of files(root,q)){
      let handle
      try{
        handle=await fs.promises.open(file,'r')
        const {bytesRead}=await handle.read(buffer)
        const {status,submitted}=metadata(buffer.toString('utf8',0,bytesRead))
        if(!submitted||!judged.has(status))continue
        const date=new Date(submitted)
        const day=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
        if(!totals.has(day))totals.set(day,{key:q.key,title:q.title,slug:q.slug,count:0,passed:false})
        const item=totals.get(day)
        item.count++
        if(status==='success')item.passed=true
      }catch(e){
        if(e.code!=='ENOENT')throw e // A pending submission may have just been renamed.
      }finally{await handle?.close()}
    }
    for(const [day,item] of totals)(days[day]??=[]).push(item)
  }
  return days
}
function submissions(root,q){
  const entries=[]
  for(const file of files(root,q)){
    let raw
    try{raw=fs.readFileSync(file,'utf8')}catch{continue}
    const {status,submitted,synced,missingTime}=metadata(raw)
    const code=/^(`{3,})(?:verilog|systemverilog|sv|v)[ \t]*\r?\n([\s\S]*?)^\1[ \t]*\r?$/mi.exec(raw)?.[2]?.replace(/\r?\n$/,'')
    if(code===undefined)continue
    const source=synced?'官网同步':path.dirname(file)===path.join(root,'笔记')?'笔记':'本地提交'
    entries.push({id:hash(file+'\n'+raw),file,status,code,time:submitted||synced,submitted,synced,missingTime,source})
  }
  return entries.sort((a,b)=>b.time-a.time)
}
function onlineFile(root,q,kind,digest){
  return path.join(root,'submissions',q.key,'online-'+digest.slice(0,24)+'-'+kind+'.md')
}
function localRecords(root,q){
  const records=[]
  for(const {id,file,code,status,synced,missingTime} of submissions(root,q)){
    if(!judged.has(status)||!code)continue
    const kind=status==='success'?'success':'failed'
    const digest=hash(code)
    const imported=!!synced&&file===onlineFile(root,q,kind,digest)
    records.push({id,kind,digest,imported,synced,missingTime})
  }
  return records
}
function latestImport(records){
  // Each online slot exposes just one snapshot, even if older imports are still on disk.
  return records.filter(r=>r.imported).sort((a,b)=>b.synced-a.synced)[0]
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
      const matches=local.filter(record=>record.kind===kind)
      rows.push({id:q.key+'-'+kind,slug:q.slug,kind,title:q.title,attempts:row[kind],local:matches.length>0,
        needsTime:!!latestImport(matches)?.missingTime})
    }
  }
  return {account:stats.account,rows}
}
function saveRecord(root,job,result){
  const q=bySlug.get(job.slug)
  const code=result.code
  if(!q||typeof code!=='string'||!code.trim()||code.length>1000000)throw Error('无可用代码')
  const digest=hash(code)
  const dir=path.join(root,'submissions',q.key)
  const file=onlineFile(root,q,job.kind,digest)
  const seconds=result.times?.[job.kind]
  const submitted=Number.isSafeInteger(seconds)&&seconds>=1000000000&&seconds*1000<=Date.now()?seconds*1000:0
  const stamp=submitted?'submitted_at: '+new Date(submitted).toISOString():''
  const matches=localRecords(root,q).filter(record=>record.kind===job.kind)
  if(matches.some(record=>record.digest===digest)){
    // Local attempts may have identical code. Only update the matching online file.
    const existing=latestImport(matches)
    if(!submitted||!existing?.missingTime||existing.digest!==digest||submitted>existing.synced)return 'skipped'
    const raw=fs.readFileSync(file,'utf8')
    if(hash(file+'\n'+raw)!==existing.id)return 'skipped'
    const updated=raw.replace(/^synced_at:/m,stamp+(raw.includes('\r\n')?'\r\n':'\n')+'synced_at:')
    const temp=file+'.'+randomBytes(6).toString('hex')+'.tmp'
    fs.writeFileSync(temp,updated,{flag:'wx'})
    try{fs.renameSync(temp,file)}
    catch(e){fs.rmSync(temp,{force:true});throw e}
    return 'updated'
  }
  fs.mkdirSync(dir,{recursive:true})
  const fence='`'.repeat(Math.max(2,...(code.match(/`+/g)||[]).map(x=>x.length))+1)
  const md=['---','problem: '+q.slug,'status: '+job.kind,'source: https://hdlbits.01xz.net/wiki/'+q.slug,
    ...(stamp?[stamp]:[]),'synced_at: '+new Date().toISOString(),'---','','# '+q.title,'',
    job.kind==='success'?'官网最近一次通过的提交。':'官网最近一次未通过的提交，具体错误类型未知。',
    '','## 代码','',fence+'verilog',code,fence,''].join('\n')
  try{fs.writeFileSync(file,md,{flag:'wx'})}catch(e){if(e.code==='EEXIST')return 'skipped';throw e}
  return 'saved'
}
function legacyTransport(open,signal,exchange,importing){
  return new Promise((resolve,reject)=>{
    const token='/'+randomBytes(32).toString('hex')
    let timer,ended=false,handling=false
    const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>stop(Error('油猴连接超时，请在新手引导中更新油猴脚本。')),60000)}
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
      if(handling||req.url!==token||req.method!=='POST')return res.writeHead(403).end()
      if(req.headers['x-hdlbits-version']!==scriptVersion){
        res.writeHead(409).end()
        return stop(Error('请在新手引导中更新油猴脚本，再同步官网提交时间。'))
      }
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
  const counts={saved:0,updated:0,skipped:0,errors:[]}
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
    const {slug,kind}=jobs[index]
    // Success and non-success for a question share the same timestamp menu.
    return {slug,kind,times:jobs[index-1]?.slug===slug?input.times:undefined}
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
module.exports={sync,preview,saveRecord,submissions,practiceDays}
