const fs=require('node:fs')
const assert=require('node:assert/strict')
const path=require('node:path')
const Module=require('node:module')
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hdlbits-tree-'))
let tree,refresh
const original=Module._load
const vscode={Uri:{file:fsPath=>({fsPath})},TreeItemCollapsibleState:{Collapsed:1},
  window:{onDidChangeActiveTextEditor:()=>({}),createTreeView:(id,opts)=>{tree=opts.treeDataProvider}},
  commands:{registerCommand:(id,fn)=>{if(id==='hdlbits.refresh')refresh=fn}},
  EventEmitter:class{fire(){}},
  TreeItem:class{constructor(label,state){this.label=label;this.collapsibleState=state}},
  ThemeIcon:class{constructor(id,color){this.id=id;this.color=color}},
  ThemeColor:class{constructor(id){this.id=id}}
}
Module._load=function(name,...args){return name==='vscode'?vscode:original.call(this,name,...args)}
const entry=process.argv[2]||__dirname
require(path.join(entry,'extension.js')).activate({subscriptions:[],globalStorageUri:{fsPath:root},globalState:{get:(k,d)=>k==='project'?root:d}})
Module._load=original
function pass(q){
  const dir=path.join(root,'submissions',q.key)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'test-success.md'),'')
}
async function test(){
  const top=tree.getChildren().filter(n=>n.children)
  const intro=top.find(n=>n.label==='入门')
  const lang=top.find(n=>n.label==='Verilog 语言')
  const basic=lang.children.find(n=>n.label==='基础')
  const checked=n=>tree.getTreeItem(n).iconPath?.id==='pass-filled'
  assert.equal(tree.getTreeItem(basic).collapsibleState,1)
  assert(!checked(basic))
  const empty=tree.getTreeItem(basic)
  assert.equal(empty.description,'0%')
  assert.doesNotMatch(fs.readFileSync(empty.iconPath.light.fsPath,'utf8'),/stroke-dasharray/)
  basic.children.slice(1).forEach(pass)
  pass(intro.children[0])
  await refresh()
  assert(!checked(intro)&&!checked(basic))
  const partial=tree.getTreeItem(basic)
  assert.equal(tree.getTreeItem(intro).description,'50%')
  assert.equal(partial.description,'88%')
  assert.match(partial.tooltip,/7 \/ 8/)
  for(const uri of Object.values(partial.iconPath)){
    assert.match(fs.readFileSync(uri.fsPath,'utf8'),/stroke-dasharray="88 100"/)
  }
  const size=require(path.join(entry,'data.json')).questions.filter(q=>q.parts[0]===lang.label).length
  assert.equal(tree.getTreeItem(lang).description,Math.round(700/size)+'%')
  fs.mkdirSync(path.join(root,'笔记'))
  fs.writeFileSync(path.join(root,'笔记',basic.children[0].key+'.md'),'---\nstatus: success\n---')
  pass(intro.children[1])
  await refresh()
  assert(checked(intro)&&checked(basic)&&!checked(lang))
  assert.deepEqual(tree.getTreeItem(basic).iconPath,tree.getTreeItem(basic.children[0]).iconPath)
  require(path.join(entry,'data.json')).questions.forEach(pass)
  await refresh()
  assert(top.every(checked))
  assert(top.every(n=>tree.getTreeItem(n).description===undefined))
  console.log('Section checks OK: partial, complete, nested, old notes, refresh, all 182')
}
test().catch(e=>{console.error(e);process.exitCode=1})
