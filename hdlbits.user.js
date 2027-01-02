// ==UserScript==
// @name         HDLBits · VS Code 提交助手
// @namespace    local-hdlbits
// @version      0.7.1
// @downloadURL  none
// @updateURL    none
// @match        https://hdlbits.01xz.net/wiki/*
// @match        http://127.0.0.1/hdlbits-v8/*
// @grant        GM_xmlhttpRequest
// @grant        window.close
// @connect      127.0.0.1
// @run-at       document-start
// @noframes
// ==/UserScript==

const scriptVersion='0.7.1'

// Shared by the result iframe and the isolated browser. Only PNG data leaves the page.
async function captureWaves(doc=document){
  const roots=()=>Array.from(doc.querySelectorAll('svg,canvas,img')).filter(el=>{
    if(el.parentElement?.closest('svg'))return false
    const box=el.getBoundingClientRect()
    return box.width>=90&&box.height>=22&&
      (el.closest('[id*="WaveDrom" i]')||/wave|timing/i.test(el.id+' '+el.getAttribute('src'))||
       /Mismatch|Yours|\bRef\b/i.test(el.textContent)||/Timing diagrams/i.test(doc.body.innerText))
  })
  let elements=roots()
  if(!elements.length&&/Timing diagrams/i.test(doc.body.innerText)){
    for(let i=0;i<10&&!elements.length;i++){
      await new Promise(r=>setTimeout(r,150))
      elements=roots()
    }
  }
  const result=[]
  let remaining=12000000
  for(const el of elements.slice(0,24)){
    try{
      const box=el.getBoundingClientRect()
      const view=el.viewBox?.baseVal
      const width=Math.ceil(view?.width||el.naturalWidth||el.width?.baseVal?.value||box.width)
      const height=Math.ceil(view?.height||el.naturalHeight||el.height?.baseVal?.value||box.height)
      const scale=Math.min(2,12000/width,5000/height,Math.sqrt(16000000/(width*height)))
      const canvas=doc.createElement('canvas')
      canvas.width=Math.ceil(width*scale)
      canvas.height=Math.ceil(height*scale)
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      let source=el
      if(el.localName==='svg'){
        const clone=el.cloneNode(true)
        // WaveDrom may define its symbols and styles only in the first diagram.
        const defs=doc.createElementNS('http://www.w3.org/2000/svg','defs')
        const known=new Set(Array.from(clone.querySelectorAll('[id]'),node=>node.id))
        for(const group of doc.querySelectorAll('svg defs')){
          if(el.contains(group))continue
          for(const item of group.children)if(!item.id||!known.has(item.id)){
            defs.append(item.cloneNode(true))
            known.add(item.id)
          }
        }
        if(!clone.querySelector('style')){
          for(const style of doc.querySelectorAll('svg style'))defs.append(style.cloneNode(true))
        }
        clone.prepend(defs)
        clone.setAttribute('width',String(width))
        clone.setAttribute('height',String(height))
        if(!view?.width)clone.setAttribute('viewBox','0 0 '+width+' '+height)
        clone.style.cssText='max-width:none;width:'+width+'px;height:'+height+'px'
        source=doc.createElement('img')
        source.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone))
        await source.decode()
      }
      ctx.drawImage(source,0,0,canvas.width,canvas.height)
      const png=canvas.toDataURL('image/png').split(',')[1]
      if(png&&png.length<=remaining){result.push(png);remaining-=png.length}
    }catch{ /* A missing image must not discard the verdict. */ }
  }
  return result
}

// Both browser modes use the same read-only endpoints and never run site scripts from fetched HTML.
async function onlineHistory(job){
  const read=async (url,options={})=>{
    const response=await fetch(url,{...options,cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(20000)})
    if(!response.ok)throw Error('官网请求失败 HTTP '+response.status)
    return response
  }
  if(job.kind==='stats'){
    const html=await (await read('/wiki/Special:VlgStats/Me')).text()
    const d=new DOMParser().parseFromString(html,'text/html')
    const account=Array.from(d.querySelectorAll('li.has-dropdown > a')).map(a=>a.textContent.trim())
      .find(t=>/['’]s\s+Profile$/i.test(t))?.replace(/['’]s\s+Profile$/i,'')
    if(!account)throw Error('未识别到已登录账号，请先完成 HDLBits 登录。')
    const rows=[]
    for(const cell of d.querySelectorAll('td.tcname')){
      const slug=cell.querySelector('a')?.getAttribute('href')?.replace(/^\/wiki\//,'')
      const numbers=Array.from(cell.parentElement.cells).slice(1,5).map(c=>Number(c.textContent.trim()||0))
      if(!slug||numbers.length!==4||!numbers.every(Number.isSafeInteger))continue
      rows.push({slug:slug.toLowerCase(),success:numbers[0],failed:numbers[1]+numbers[2]+numbers[3]})
    }
    if(!rows.length&&!/Problems attempted:\s*0\b/i.test(d.body.textContent))throw Error('无法读取官网统计表，请稍后重试。')
    return {account,rows}
  }
  const {slug,kind}=job
  if(!/^[a-z0-9_/]+$/.test(slug)||!['success','failed'].includes(kind))throw Error('历史记录请求无效')
  // The site's previous-submission menu uses [slot, label, Unix seconds].
  // Read the two known slots as data without executing fetched page scripts.
  const times=job.times||{}
  if(!job.times){
    try{
      const html=await (await read('/wiki/'+slug)).text()
      const page=new DOMParser().parseFromString(html,'text/html')
      if(page.querySelector('#codeform input[name="tc"]')?.value===slug){
        const script=Array.from(page.scripts).find(s=>s.textContent.includes('uiload_select'))
        const rows=/\[\s*['"]?([01])['"]?\s*,\s*['"]Last (non-)?success['"]\s*,\s*['"]?(\d{10})['"]?\s*\]/gi
        for(const [,id,nonSuccess,seconds] of (script?.textContent||'').matchAll(rows)){
          if(id===(nonSuccess?'1':'0'))times[nonSuccess?'failed':'success']=Number(seconds)
        }
      }
    }catch(e){
      if(/HTTP (401|403|429)/.test(e.message))throw e
      // A missing date must not prevent importing the code.
    }
  }
  const slot=kind==='success'?'0':'1'
  const obj=await (await read('/load.php',{method:'POST',body:new URLSearchParams({tc:slug,name:slot})})).json()
  if(obj.status!==2||typeof obj.data!=='string'||!obj.data.trim())throw Error('官网没有返回这份代码')
  return {code:obj.data,times}
}

if(typeof window==='undefined'&&typeof module!=='undefined'){
  module.exports=captureWaves
  module.exports.onlineHistory=onlineHistory
  module.exports.scriptVersion=scriptVersion
}
else (async function () {
  if(location.hostname==='127.0.0.1'){
    const key=/^\/hdlbits-v8\/([a-f0-9]{64})$/.exec(location.pathname)?.[1]
    if(key&&location.port)location.replace('https://hdlbits.01xz.net/wiki/step_one#hdlbits-check='+location.port+'/'+key)
    return
  }
  const match = /^#hdlbits-(vscode|check|history)=(\d{1,5}\/[a-f0-9]{64})$/.exec(location.hash.replace(/%3D/ig,'=').replace(/%2F/ig,'/'))
  if (!match) return
  history.replaceState(null,'',location.pathname+location.search)
  let endpoint = 'http://127.0.0.1:'+match[2]
  function send(data) {
    return new Promise((resolve,reject) => GM_xmlhttpRequest({
      url:endpoint,method:'POST',headers:{'Content-Type':'application/json','X-HDLBits':'1','X-HDLBits-Version':scriptVersion},
      data:JSON.stringify(data),anonymous:true,timeout:10000,
      onload:r=>r.status===200 ? resolve(JSON.parse(r.responseText)) : reject(Error('连接已过期或题号不匹配')),
      onerror:()=>reject(Error('无法连接 VS Code')),ontimeout:()=>reject(Error('连接超时'))
    }))
  }
  if (document.readyState === 'loading') await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}))
  const slug = document.querySelector('#codeform input[name=tc]')?.value
  const banner = document.createElement('div')
  banner.style.cssText='position:fixed;bottom:12px;left:12px;z-index:99999;background:#154050;color:white;padding:14px;max-width:80vw'
  document.body.append(banner)
  banner.textContent = '正在接收 VS Code 答案…'
  try {
    if(match[1]==='history'){
      const request=await send({type:'preview'})
      if(!window.confirm(request.importing?'允许把选中的 HDLBits 历史代码发给本机 VS Code 吗？请仅在刚才主动点击同步时允许。':'允许本机 VS Code 查看 HDLBits 账号和提交统计吗？')){
        await send({type:'error',error:'已取消'})
        return
      }
      const stats=await onlineHistory({kind:'stats'})
      let next=await send({type:'stats',...stats})
      while(next.slug){
        banner.textContent='同步历史记录 · '+next.slug
        let result
        try{result=await onlineHistory(next)}catch(e){
          if(/HTTP (401|403|429)/.test(e.message))throw e
          result={error:e.message}
        }
        next=await send({type:'record',...result})
      }
      if(next.done)window.close()
      return
    }
    if(match[1]==='check'){
      const ack=await send({type:'check'})
      banner.textContent='已连接 VS Code'
      if(ack.verified)window.close()
      return
    }
    if (!slug) throw Error('未找到题号，请检查官网页面')
    const {code} = await send({type:'take',slug})
    banner.textContent = '正在提交 '+slug
    const frame = document.createElement('iframe')
    frame.name = 'hdlbitsResult'+Date.now()
    frame.style.cssText='width:100%;height:70vh;border:0'
    document.body.prepend(frame)
    const form = document.createElement('form')
    form.method='post'
    form.enctype='multipart/form-data'
    form.target=frame.name
    form.action='https://hdlbits.01xz.net/runsim.php'
    for (const [name,value] of Object.entries({tc:slug,vlgcode_box:code})) {
      const input=document.createElement('textarea')
      input.name=name
      input.value=value
      form.append(input)
    }
    form.hidden=true
    document.body.append(form)
    let last='',sending=false
    const poll=setInterval(async()=>{
      if(sending)return
      try {
        const doc=frame.contentDocument
        if(!doc?.body || doc.URL==='about:blank')return
        const text=doc.body.innerText.trim().slice(0,60000)
        if(!text || text===last)return
        sending=true
        await send({type:'progress',slug,text})
        last=text
      } catch { clearInterval(poll) }
      finally {sending=false}
    },600)
    setTimeout(()=>clearInterval(poll),120000)
    frame.onload=async()=>{
      try {
        const doc=frame.contentDocument
        if (!doc || doc.URL==='about:blank') return
        clearInterval(poll)
        const heading=Array.from(doc.querySelectorAll('h2')).map(h=>h.textContent.trim()).find(s=>/^Status\s*:/i.test(s)) || ''
        const text=doc.body.innerText.slice(0,60000)
        const waves=await captureWaves(doc).catch(()=>[])
        const ack=await send({type:'result',slug,heading,text,waves})
        banner.textContent=(heading || '请核对官网结果')+' · 已回传 VS Code'
        if(ack.saved===true&&heading)window.close()
      } catch(e) {banner.textContent='未确认 VS Code 已保存，请保留此页并查看提交记录。'}
    }
    form.submit()
    form.remove()
  } catch(e) {
    banner.textContent=e.message
    if(match[1]==='history')await send({type:'error',error:e.message}).catch(()=>{})
  }
})()
