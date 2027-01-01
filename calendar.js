const api=acquireVsCodeApi()
const $=id=>document.getElementById(id)
const period=$('period'),weeks=$('weeks')
const oneDay=86400000
const recentDays=30
let days={},selected,hint

// Use UTC arithmetic on local calendar dates so DST never skips or repeats a square.
const keyOf=date=>date.toISOString().slice(0,10)
const label=date=>(date.getUTCMonth()+1)+'月'+date.getUTCDate()+'日 周'+'日一二三四五六'[date.getUTCDay()]
const total=items=>items.reduce((sum,item)=>sum+item.count,0)
function element(tag,text){
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  return el
}
function select(cell){
  selected?.setAttribute('aria-pressed','false')
  selected=cell
  cell.setAttribute('aria-pressed','true')
  const key=cell.dataset.date,items=days[key]||[]
  $('date').textContent=key.slice(0,4)+'年'+label(new Date(key))
  $('dayTotal').textContent=items.length+' 题 · '+total(items)+' 次提交'
  const list=$('daily')
  list.replaceChildren()
  if(!items.length)list.append(element('small','当天没有提交记录。'))
  for(const item of items){
    const row=element('button')
    row.title='打开题目 · '+item.title
    row.onclick=()=>api.postMessage({action:'open',key:item.key})
    const name=element('span',item.title)
    name.append(element('small',item.slug))
    const status=element('span',item.passed?'已通过':'未通过')
    status.className=item.passed?'passed':'failed'
    row.append(name,element('small',item.count+' 次提交'),status)
    list.append(row)
  }
}
function render(){
  const now=new Date()
  const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())
  const recent=period.value==='recent'
  const start=recent?today-(recentDays-1)*oneDay:Date.UTC(+period.value,0,1)
  const end=recent?today:Date.UTC(+period.value,11,31)
  const sunday=start-new Date(start).getUTCDay()*oneDay
  const cells=[],solved=new Set()
  let attempts=0,active=0,last,previous,week
  $('activity').classList.toggle('recent',recent)
  weeks.replaceChildren()
  for(let t=sunday;t<=end;t+=oneDay){
    const date=new Date(t)
    if(date.getUTCDay()===0){
      week=element('div')
      week.className='week'
      if(!recent){
        const month=element('span')
        if(date.getUTCDate()<=7&&end-t>=2*oneDay)month.textContent=(date.getUTCMonth()+1)+'月'
        week.append(month)
      }
      weeks.append(week)
    }
    if(t<start||t>today){week.append(element('i'));continue}
    const key=keyOf(date),items=days[key]||[],count=total(items)
    attempts+=count
    for(const item of items)if(item.passed)solved.add(item.key)
    const cell=element('button')
    if(recent){
      const day=date.getUTCDate()
      cell.textContent=t===start||day===1?(date.getUTCMonth()+1)+'/'+day:day
    }
    cell.dataset.date=key
    cell.dataset.level=count===0?0:count===1?1:count<=3?2:count<=6?3:4
    cell.title=label(date)+' · '+count+' 次提交'
    cell.setAttribute('aria-label',key.slice(0,4)+'年'+cell.title)
    cell.setAttribute('aria-pressed','false')
    if(t===today)cell.setAttribute('aria-current','date')
    cell.tabIndex=-1
    cell.onclick=()=>select(cell)
    if(count){active++;last=cell}
    if(selected?.dataset.date===key)previous=cell
    cells.push(cell)
    week.append(cell)
  }
  $('attempts').textContent=attempts
  $('activeDays').textContent=active
  $('solved').textContent=solved.size
  hint=active?'点击方格查看当天的题目':'这段时间还没有提交记录。'
  resetHint()
  const initial=previous||last||cells.at(-1)
  initial.tabIndex=0
  weeks.onkeydown=e=>{
    const x=recent?1:7,y=recent?7:1
    const step={ArrowLeft:-x,ArrowRight:x,ArrowUp:-y,ArrowDown:y}[e.key]
    if(!step)return
    e.preventDefault()
    cells[cells.indexOf(e.target)+step]?.focus()
  }
  select(initial)
  initial.scrollIntoView({block:'nearest',inline:'center'})
}
function showHint(e){$('dayHint').textContent=e.target.title||hint}
function resetHint(){$('dayHint').textContent=hint}
weeks.addEventListener('mouseover',showHint)
weeks.addEventListener('mouseleave',resetHint)
weeks.addEventListener('focusout',resetHint)
weeks.addEventListener('focusin',e=>{
  weeks.querySelector('[tabindex="0"]').tabIndex=-1
  e.target.tabIndex=0
  showHint(e)
})
period.onchange=()=>{selected=undefined;render()}
window.onmessage=({data})=>{
  $('calendarStatus').hidden=!data.error
  $('activity').hidden=!!data.error
  if(data.error){$('calendarStatus').textContent=data.error;return}
  days=data.days
  const years=new Set([String(new Date().getFullYear()),...Object.keys(days).map(key=>key.slice(0,4))])
  const chosen=period.value
  period.replaceChildren(period.options[0])
  for(const year of [...years].sort().reverse()){
    if(+year<=new Date().getFullYear())period.add(new Option(year+' 年',year))
  }
  period.value=years.has(chosen)?chosen:'recent'
  render()
}
api.postMessage({action:'ready'})
