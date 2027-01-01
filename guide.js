const api=acquireVsCodeApi()
const $=id=>document.getElementById(id)
const lock=value=>{
  for(const el of document.querySelectorAll('select,button,input'))if(el.id!=='cancelSync')el.disabled=value
  if(!value)updateCount()
}
const boxes=()=>Array.from($('onlineRows').querySelectorAll('input'))
function updateCount(){
  const count=boxes().filter(b=>b.checked).length
  $('importRows').disabled=!count
  $('importRows').textContent='同步所选（'+count+'）'
}
function renderRows({account,rows}){
  const passed=rows.filter(r=>r.kind==='success').length
  $('summary').textContent=account+' · 通过 '+passed+' 题 · 未通过记录 '+(rows.length-passed)+' 题 · 本地已有同类记录 '+rows.filter(r=>r.local).length+' 份'
  $('onlineRows').replaceChildren()
  for(const r of rows){
    const tr=$('onlineRows').insertRow()
    const check=document.createElement('input')
    check.type='checkbox'
    check.value=r.id
    check.dataset.kind=r.kind
    check.dataset.local=String(r.local)
    check.dataset.needsTime=String(r.needsTime)
    check.setAttribute('aria-label',r.title+(r.kind==='success'?' 通过':' 未通过'))
    tr.insertCell().append(check)
    tr.insertCell().textContent=r.title+' · '+r.slug
    const status=tr.insertCell()
    status.textContent=r.kind==='success'?'通过':'未通过'
    status.className=r.kind==='success'?'passed':'failed'
    tr.insertCell().textContent=r.attempts
    tr.insertCell().textContent=r.needsTime?'待补时间':r.local?'已有':'暂无'
    check.onchange=updateCount
  }
  $('syncList').hidden=false
  updateCount()
}
$('browser').onchange=e=>{
  lock(true)
  api.postMessage({action:'choose',choice:e.target.value})
}
document.onclick=e=>{
  const button=e.target.closest('button')
  if(!button||button.disabled)return
  const action=button.id
  if(['allRows','successRows','failedRows','missingRows','timeRows','noneRows'].includes(action)){
    for(const box of boxes())box.checked=action==='allRows'||action===box.dataset.kind+'Rows'||
      (action==='missingRows'&&box.dataset.local==='false')||(action==='timeRows'&&box.dataset.needsTime==='true')
    return updateCount()
  }
  if(action==='skip'){
    $('syncList').hidden=true
    $('syncMessage').textContent='已跳过，可随时重新预览。'
  }
  if(action==='importRows'){
    const ids=boxes().filter(b=>b.checked).map(b=>b.value)
    lock(true)
    return api.postMessage({action,ids})
  }
  api.postMessage({action})
}
window.onmessage=({data})=>{
  if(data.clearSync||data.choice||data.mode)$('syncList').hidden=true
  if(data.summary)renderRows(data.summary)
  if(data.syncMessage){
    $('syncMessage').textContent=data.syncMessage
    $('cancelSync').hidden=!data.syncing
    lock(data.syncing)
    if(data.complete)$('syncList').hidden=true
    if(data.summary||data.complete||data.syncMessage.startsWith('正在读取官网统计'))$('syncHeading').scrollIntoView()
  }
  if(data.system)$('browser').querySelector('option[value="default"]').textContent=data.system
  if(data.mode)$('mode').textContent=data.mode
  if(data.choice){
    $('browser').value=data.choice
    $('choiceStatus').textContent=data.message
    lock(false)
  }
  if(data.feedback){
    $('feedback').textContent=data.feedback
    lock(!!data.running)
  }
}
const refreshSystem=()=>api.postMessage({action:'system'})
window.addEventListener('focus',refreshSystem)
refreshSystem()
