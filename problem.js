const api=acquireVsCodeApi()
const $=id=>document.getElementById(id)
let timer,lastStart
const labels={success:'通过',compile_error:'编译错误',simulation_error:'仿真错误',incorrect:'答案错误',unknown:'请核对官网输出'}
function showReport(r,restored=false){
  const box=$('result')
  const first=lastStart!==r.started
  lastStart=r.started
  box.hidden=false
  box.dataset.state=r.status||r.stage
  const pending=!r.ended
  $('submit').disabled=pending
  $('submit').textContent=pending?'提交中…':'提交'
  $('verdict').textContent=({connecting:r.mode==='legacy'?'等待油猴脚本连接':'正在启动后台浏览器',waiting:'等待官网判题',error:'提交未确认',done:labels[r.status]})[r.stage]
  const index=r.stage==='connecting'?1:r.stage==='waiting'?2:r.stage==='done'?4:-1
  Array.from($('steps').children).forEach((li,i)=>li.className=i<index?'complete':i===index?'running':'')
  $('steps').hidden=!!r.error
  $('notice').textContent=r.error||r.waveNotice||''
  const gallery=$('waves')
  gallery.replaceChildren()
  gallery.hidden=!r.waves?.length
  if(!gallery.hidden){
    const title=document.createElement('h3')
    title.textContent='官网波形 · '+r.waves.length+' 组'
    gallery.append(title)
    for(const [i,png] of r.waves.entries()){
      const view=document.createElement('div'),img=new Image(),toggle=document.createElement('button')
      img.alt='测试波形 '+(i+1)
      img.src='data:image/png;base64,'+png
      view.className='trace'
      view.append(img)
      toggle.textContent='放大查看'
      img.onclick=toggle.onclick=()=>{
        const large=view.classList.toggle('large')
        toggle.textContent=large?'适应宽度':'放大查看'
      }
      gallery.append(view,toggle)
    }
  }
  $('record').hidden=!r.file
  const log=$('output')
  const follow=first||log.scrollHeight-log.scrollTop-log.clientHeight<24
  log.textContent=r.text||(pending?'等待官网返回信息…':'未收到官网文本。')
  if(follow)log.scrollTop=log.scrollHeight
  clearInterval(timer)
  function tick(){
    const seconds=Math.floor(((r.ended||Date.now())-r.started)/1000)
    $('elapsed').textContent=(pending?'已等待 ':'耗时 ')+seconds+' 秒'
    if(r.stage==='connecting'&&seconds>=8)$('notice').textContent=r.mode==='legacy'?'请检查油猴脚本版本及本机访问权限。':'正在加载官网题页并核对登录状态。'
  }
  tick()
  if(pending)timer=setInterval(tick,1000)
  if(first&&!restored)box.scrollIntoView({block:'start'})
}
function showHistory(entries){
  const host=$('entries')
  const expanded=new Set(Array.from(host.querySelectorAll('details[open]'),el=>el.dataset.id))
  host.replaceChildren()
  $('historyCount').textContent='· '+entries.length+' 次'
  if(!entries.length)host.textContent='暂无记录。提交代码或从新手引导同步后，可在这里查看。'
  for(const entry of entries){
    const row=document.createElement('details')
    row.dataset.id=entry.id
    row.open=expanded.has(entry.id)
    const summary=document.createElement('summary')
    const badge=document.createElement('b')
    badge.className=entry.status==='success'?'passed':['unknown','pending'].includes(entry.status)?'':'failed'
    badge.textContent=labels[entry.status]||({failed:'未通过',pending:'等待结果'})[entry.status]||'未知'
    const stamp=entry.time?new Date(entry.time).toLocaleString('zh-CN',{hour12:false}):'时间未知'
    const when=entry.synced&&!entry.submitted?'提交时间未知 · 官网同步于 '+stamp:stamp+' · '+entry.source
    summary.append(badge,' · '+when)
    const controls=document.createElement('div')
    for(const [action,text] of [['load','加载到右侧编辑器'],['markdown','查看完整记录']]){
      const b=document.createElement('button')
      b.textContent=text
      if(action==='load')b.className='primary'
      b.onclick=()=>api.postMessage({action,id:entry.id})
      controls.append(b)
    }
    const code=document.createElement('pre')
    code.textContent=entry.code
    row.append(summary,controls,code)
    host.append(row)
  }
}
$('historyBox').ontoggle=()=>{if($('historyBox').open)api.postMessage({action:'list'})}
$('past').onclick=()=>{
  $('historyBox').open=true
  $('historyBox').scrollIntoView({block:'start'})
}
function choose(online){
  $('local').hidden=online
  $('remote').hidden=!online
  $('zh').classList.toggle('active',!online)
  $('en').classList.toggle('active',online)
}
$('zh').onclick=()=>choose(false)
$('en').onclick=()=>choose(true)
for(const action of ['submit','site','history','record','next','star'])$(action).onclick=()=>api.postMessage({action})
// Reuse the packaged diagrams in the original order without running page scripts.
const localWaves=new WeakMap()
function configureDiagrams(root){
  const diagrams=$('local').querySelectorAll('.statement-wave')
  const scripts=Array.from(root.querySelectorAll('script[type="WaveDrom" i]'))
  if(scripts.length===diagrams.length){
    scripts.forEach((script,index)=>localWaves.set(script,diagrams[index]))
  }
}
for(const article of [$('local'),$('remote')]){
  article.addEventListener('click',e=>{
    const button=e.target.closest('button.statement-wave')
    if(!button)return
    const large=button.classList.toggle('large')
    button.setAttribute('aria-pressed',String(large))
    button.title=large?'点击缩小':'点击放大'
    if(!large)button.scrollLeft=0
  })
}
function wave(raw){
  const pre=document.createElement('pre')
  try{
    const lines=[]
    function row(s){
      if(Array.isArray(s)){s.forEach(row);return}
      if(typeof s==='string'){lines.push(s);return}
      if(!s.wave)return
      let prev='x'
      const cells=Array.from(s.wave,c=>{
        if(c!=='.')prev=c
        return ({0:'__',1:'‾‾',p:'‾_',n:'_‾',P:'‾_',N:'_‾'})[prev]||prev+' '
      })
      lines.push(s.name.padEnd(12)+cells.join('│')+' '+(s.data||''))
    }
    JSON.parse(raw).signal.forEach(row)
    pre.textContent=lines.join('\n')
  }catch{pre.textContent='请点「官网」查看完整波形。'}
  return pre
}
function clean(n){
  if(n.nodeType===3)return document.createTextNode(n.textContent)
  if(n.nodeType!==1)return ''
  if(localWaves.has(n))return localWaves.get(n).cloneNode(true)
  const tag=n.localName
  if(tag==='script' && n.type.toLowerCase()==='wavedrom')return wave(n.textContent)
  if(['script','iframe','style','form','button','input','textarea'].includes(tag)||n.style.display==='none')return ''
  if(tag==='img'){
    const url=new URL(n.getAttribute('src'),'https://hdlbits.01xz.net')
    if(url.origin!=='https://hdlbits.01xz.net')return ''
    const img=new Image()
    img.src=url.href
    return img
  }
  const el=document.createElement('p div span code pre ul ol li table tbody tr th td h2 h3 h4 sub sup strong b i em br blockquote'.split(' ').includes(tag)?tag:'span')
  for(const child of n.childNodes)el.append(clean(child))
  return el
}
window.addEventListener('message',({data})=>{
  if(typeof data.starred==='boolean')return $('star').setAttribute('aria-pressed',String(data.starred))
  if(data.entries)return showHistory(data.entries)
  if(data.report)return showReport(data.report,data.restored)
  try{
    const template=document.createElement('template')
    template.innerHTML=data.html
    const root=template.content.querySelector('#mw-content-text .mw-parser-output')
    const port=root.querySelector('#portlistbox')
    if(!port)throw Error()
    configureDiagrams(root)
    const nav=root.querySelector('.fa-arrow-left,.fa-arrow-right')
    const article=$('remote')
    article.replaceChildren()
    for(const n of root.children){
      if(n.contains(port))break
      if(n.id==='hintbox'||(nav&&n.contains(nav)))continue
      $('remote').append(clean(n))
    }
    article.append(clean(port))
    // The site hides each hint behind a button. Copy only its sanitized body.
    for(const hint of root.querySelectorAll('[id="hintbox"]')){
      const content=hint.querySelector(':scope > div')
      if(!content?.textContent.trim())continue
      const heading=document.createElement('h3')
      heading.textContent='Hint'
      const quote=document.createElement('blockquote')
      for(const child of content.childNodes)quote.append(clean(child))
      article.append(heading,quote)
    }
    $('en').disabled=false
    $('en').textContent='官网原题'
  }catch{$('en').textContent='官网加载失败'}
})
api.postMessage({action:'ready'})
