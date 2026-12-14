const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const Module=require('node:module')
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'restore-hdl-'))
const commands={},docs=new Map()
let panel,confirm=false,warnings=0,edits=0
fs.mkdirSync(path.join(root,'drafts'))
const {saveRecord}=require('./history')
saveRecord(root,{slug:'step_one',kind:'failed'},{code:'module example; endmodule\n'})
const W={
  createTreeView:()=>({}),
  createWebviewPanel:()=>{
    const p={onDidDispose(fn){this.close=fn},dispose(){this.close()},webview:{
      asWebviewUri:x=>x,onDidReceiveMessage(fn){this.receive=fn},postMessage(data){if(data.entries)this.entries=data.entries}
    }}
    panel=p.webview
    return p
  },
  showWarningMessage:async()=>{warnings++;return confirm?'加载历史代码':undefined},
  showErrorMessage:m=>{throw Error(m)},
  showTextDocument:async(document,options)=>{
    assert.equal(options.viewColumn,2)
    return {edit(fn,opts){
      assert.ok(opts.undoStopAfter&&opts.undoStopBefore)
      fn({replace:(range,code)=>{assert.deepEqual([...range],[0,document.text.length]);document.text=code;edits++}})
      return true
    }}
  }
}
const v={window:W,ViewColumn:{One:1,Two:2},Uri:{file:fsPath=>({fsPath}),joinPath:()=>''},Range:class extends Array{},
  commands:{registerCommand:(n,fn)=>commands[n]=fn},EventEmitter:class{fire(){}},
  workspace:{openTextDocument:async uri=>{
    if(!docs.has(uri.fsPath))docs.set(uri.fsPath,{uri,text:fs.readFileSync(uri.fsPath,'utf8'),getText(){return this.text},positionAt:n=>n,version:1})
    return docs.get(uri.fsPath)
  }}}
const original=Module._load
Module._load=function(name,...args){return name==='vscode'?v:original.call(this,name,...args)}
require('./extension').activate({subscriptions:[],globalStorageUri:{fsPath:root},globalState:{get:(k,d)=>k==='project'?root:d}})
async function test(){
  await commands['hdlbits.open']('step_one')
  await panel.receive({action:'list'})
  const [entry]=panel.entries
  assert.equal(entry.source,'官网同步')
  const doc=docs.get(path.join(root,'drafts','step_one.v'))
  doc.text='work in progress'
  doc.isDirty=true
  const load={action:'load',id:entry.id}
  await panel.receive(load)
  assert.equal(warnings,1)
  assert.equal(doc.text,'work in progress')
  confirm=true
  await panel.receive(load)
  assert.equal(edits,1)
  assert.equal(doc.text,'module example; endmodule\n')
  const old=panel
  await panel.receive({action:'next'})
  assert.ok(docs.has(path.join(root,'drafts','zero.v')))
  assert.ok(panel.html.includes('id="zh" class="active"'))
  assert.ok(panel.html.includes('id="remote" hidden'))
  await old.receive(load)
  assert.equal(edits,1)
  console.log('Restore, cancel, next question, Chinese default, stale message OK')
}
test().catch(e=>{console.error(e);process.exitCode=1})
