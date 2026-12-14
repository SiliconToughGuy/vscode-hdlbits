const {buildGraph}=require('./lib/model')
const {deriveStates}=require('./lib/events')
const {GraphRenderer}=require('./lib/renderer')
const api=acquireVsCodeApi()
const $=id=>document.getElementById(id)
let graph, renderer, ids, states
const labels={ready:'已掌握',pass:'已通过',partial:'部分完成',weak:'需要加强',fail:'未通过',unstarted:'尚未开始',uncovered:'尚无验证'}
function item(tag,parent,text,action){
  const e=document.createElement(tag)
  e.textContent=text
  if(action)e.onclick=action
  parent.append(e)
  return e
}
function detail(node){
  const side=$('side')
  side.replaceChildren()
  if(!node){
    item('h2',side,'知识验证图')
    item('p',side,'选择知识点查看验证目标、前置知识和关联题目。点击题名开始练习。')
    item('p',side,'绿色表示已掌握或已通过，黄色表示部分完成，灰色表示尚未开始。')
    return
  }
  item('h2',side,node.label)
  item('strong',side,labels[states.get(node.id)?.status]||'尚无记录')
  item('h3',side,'可验证目标')
  item('p',side,node.objective)
  const open=id=>api.postMessage({action:'open',key:ids[id]})
  if(ids[node.id]) item('button',side,'打开题目',()=>open(node.id))
  const links=graph.adjacency.get(node.id)
  for(const role of ['core','evidence']){
    const rows=links.filter(r=>r.node.role===role)
    if(!rows.length)continue
    item('h3',side,(role==='core'?'关联知识':'题目 / 实验')+' · '+rows.length)
    for(const {node:n,edge} of rows){
      const ready=['ready','pass'].includes(states.get(n.id).status)
      const prefix=role==='evidence'?'':edge.type==='requires'?(edge.source===node.id?'前置 · ':'后续 · '):edge.type==='checks'?'验证 · ':'相关 · '
      const b=item('button',side,prefix+n.label,()=>ids[n.id]?open(n.id):renderer.selectNode(n))
      b.className='row'+(ready?' done':'')
    }
  }
  side.scrollTop=0
}
window.addEventListener('message',({data})=>{
  if(data.records){
    graph=buildGraph(data.records)
    ids=data.ids
    renderer=new GraphRenderer($('plot'),{onSelect:detail})
    $('search').oninput=e=>renderer.setSearch(e.target.value)
    $('fit').onclick=()=>renderer.fit()
    renderer.setMode('sunburst')
  }
  const events=Object.entries(ids).filter(([,key])=>data.passed.includes(key)||data.failed.includes(key))
    .map(([node_id,key])=>({id:node_id,node_id,result:data.passed.includes(key)?'pass':'fail'}))
  states=deriveStates(graph,events)
  renderer.setGraph(graph,states)
  detail(graph.nodeById.get(renderer.selectedId))
  const c=graph.counts
  $('counts').textContent='知识点 '+c.core+'   ·   验证 '+c.evidence+'   ·   关系 '+c.edges
  $('total').textContent='已通过 '+data.passed.length+' / 182 题'
})
api.postMessage({action:'ready'})

