const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const Module=require('node:module')
const {chromium}=require('playwright-core')
const entry=process.argv[2]||__dirname
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hdlbits-practice-'))
const other=path.join(root,'other')
fs.mkdirSync(path.join(root,'drafts'))
fs.mkdirSync(other)
const commands={},views={},state=new Map([['project',root]])
let tree
const vscode={
  window:{
    onDidChangeActiveTextEditor:()=>({}),
    createTreeView:(id,opts)=>{tree=opts.treeDataProvider},
    createWebviewPanel:type=>{
      const webview=views[type]={
        cspSource:'https://extension.test',asWebviewUri:x=>x,
        onDidReceiveMessage(fn){this.receive=fn},
        postMessage(data){this.data=data}
      }
      const panel={webview,visible:true,onDidDispose(fn){this.close=fn},dispose(){this.close()},
        onDidChangeViewState(fn){this.changed=fn}}
      webview.visibility=visible=>{panel.visible=visible;return panel.changed({webviewPanel:panel})}
      return panel
    },
    showTextDocument:()=>{},showErrorMessage:m=>assert.fail(m),
    showOpenDialog:async()=>[{fsPath:other}]
  },
  workspace:{openTextDocument:async uri=>({uri})},
  commands:{registerCommand:(id,fn)=>{commands[id]=fn}},
  ViewColumn:{One:1,Two:2},TreeItemCollapsibleState:{Collapsed:1},
  Uri:{file:fsPath=>({fsPath}),joinPath:(_,file)=>'https://extension.test/'+file},
  EventEmitter:class{fire(){}},TreeItem:class{constructor(label){this.label=label}},
  ThemeIcon:class{constructor(id){this.id=id}},ThemeColor:class{}
}
const original=Module._load
Module._load=function(name,...args){return name==='vscode'?vscode:original.call(this,name,...args)}
const {activate}=require(path.join(entry,'extension.js'))
Module._load=original
const start=()=>activate({subscriptions:[],globalStorageUri:{fsPath:root},
  globalState:{get:(k,d)=>state.get(k)??d,update:async(k,value)=>state.set(k,value)}})
function record(key,id,status,when,field='submitted_at'){
  const dir=path.join(root,'submissions',key)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,id+'-'+status+'.md'),
    ['---',field+': "'+when+'"','status: '+status,'---','private draft'].join('\r\n'))
}
async function test(){
  const leap=new Date(2024,1,29,0,1).toISOString()
  record('wire',1,'success',leap)
  record('wire',2,'incorrect',leap)
  record('zero',3,'compile_error',leap)
  record('wire',4,'success',new Date(2024,11,31,23,59).toISOString())
  record('wire',5,'success',leap,'synced_at')
  record('wire',6,'pending',leap)
  record('wire',7,'unknown',leap)
  record('wire',8,'success','invalid')
  start()
  const top=tree.getChildren()
  assert(top.includes('calendar'))
  assert.equal(top[top.indexOf('history')+1],'starred')
  assert.equal(top[top.indexOf('starred')+1].label,'入门')
  const wire=tree.getChildren().find(n=>n.label==='Verilog 语言').children[0].children[0]
  assert.equal(tree.getTreeItem(wire).contextValue,'problem')
  await commands['hdlbits.star'](wire)
  start()
  const [marked]=tree.getChildren('starred')
  assert.equal(tree.getTreeItem('starred').description,'1 题')
  assert.equal(tree.getTreeItem(marked).contextValue,'starredProblem')
  assert.equal(tree.getTreeItem(marked).iconPath.id,'pass-filled')
  assert.notEqual(tree.getTreeItem(wire).id,tree.getTreeItem(marked).id)
  assert.deepEqual(tree.getTreeItem(wire).command,tree.getTreeItem(marked).command)
  assert.match(tree.getTreeItem(wire).label,/★/)
  await commands['hdlbits.guide']()
  await views['hdlbits.guide'].receive({action:'calendar'})
  const calendar=views['hdlbits.calendar']
  await calendar.receive({action:'ready'})
  const {days}=calendar.data
  assert.deepEqual(Object.keys(days).sort(),['2024-02-29','2024-12-31'])
  assert.deepEqual(days['2024-02-29'].map(i=>[i.key,i.count,i.passed]),[['zero',1,false],['wire',2,true]])
  assert(!JSON.stringify(days).includes('private draft'))
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await browser.newPage({viewport:{width:420,height:700}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e))
    await page.clock.setFixedTime(new Date(2025,0,5,12))
    await page.addInitScript(()=>{window.acquireVsCodeApi=()=>({postMessage:m=>{window.msg=m}})})
    await page.route('**/*',route=>{
      const file=path.basename(route.request().url())
      if(['calendar.js','problem.js','style.css'].includes(file))return route.fulfill({path:path.join(entry,file)})
      const view=views['hdlbits.'+file]
      return view?route.fulfill({contentType:'text/html',body:view.html}):route.abort()
    })
    const send=data=>page.evaluate(data=>window.dispatchEvent(new MessageEvent('message',{data})),data)
    await page.goto('https://extension.test/calendar')
    await send({days:{}})
    assert.equal(await page.textContent('#attempts'),'0')
    const dates=page.locator('#weeks button')
    assert.equal(await page.textContent('#period option:checked'),'最近 30 天')
    assert.equal(await dates.count(),30)
    assert.equal(await dates.first().getAttribute('data-date'),'2024-12-07')
    assert.equal(await dates.last().getAttribute('data-date'),'2025-01-05')
    await send({days:{...days,'2024-12-06':days['2024-02-29'],'2024-12-07':days['2024-12-31'],'2025-01-05':days['2024-02-29']}})
    assert.deepEqual(await page.locator('.metrics b').allTextContents(),['5','3','1'])
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
    await page.click('[data-date="2024-12-31"]')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    assert.equal(await page.getAttribute('[aria-pressed="true"]','data-date'),'2025-01-01')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    assert.equal(await page.getAttribute('[aria-pressed="true"]','data-date'),'2024-12-25')
    await send(calendar.data)
    assert.deepEqual(await page.locator('.metrics b').allTextContents(),['1','1','1'])
    await page.selectOption('#period','2024')
    assert.equal(await dates.count(),366)
    assert.deepEqual(await page.locator('.metrics b').allTextContents(),['4','2','1'])
    const cell=page.locator('[data-date="2024-02-29"]')
    assert.equal(await cell.getAttribute('data-level'),'2')
    await cell.click()
    assert.equal(await page.textContent('#dayTotal'),'2 题 · 3 次提交')
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await page.getAttribute('[aria-pressed="true"]','data-date'),'2024-03-01')
    await cell.click()
    await page.locator('#daily button').last().click()
    await calendar.receive(await page.evaluate(()=>window.msg))
    const problem=views['hdlbits.problem']
    await page.goto('https://extension.test/problem')
    assert.equal(await page.locator('header button').evaluateAll(buttons=>new Set(buttons.map(b=>b.offsetTop)).size),1)
    assert.equal(await page.getAttribute('#star','aria-pressed'),'true')
    await commands['hdlbits.unstar'](marked)
    await send(problem.data)
    assert.equal(await page.getAttribute('#star','aria-pressed'),'false')
    assert.equal(tree.getTreeItem('starred').description,'0 题')
    assert.equal(tree.getTreeItem(wire).label,wire.title)
    assert.equal(tree.getTreeItem(wire).iconPath.id,'pass-filled')
    await page.click('#star')
    await problem.receive(await page.evaluate(()=>window.msg))
    assert.equal(problem.data.starred,true)
    await calendar.visibility(false)
    record('zero',9,'success',leap)
    await commands['hdlbits.refresh']()
    assert.equal(calendar.data.days['2024-02-29'][0].count,1)
    await calendar.visibility(true)
    assert.equal(calendar.data.days['2024-02-29'][0].count,2)
    await commands['hdlbits.setup']()
    assert.equal(tree.getTreeItem('starred').description,'0 题')
    await problem.receive({action:'star'})
    assert.equal(tree.getTreeItem('starred').description,'0 题')
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
  console.log('Private stars, project switch, rolling 30 days, leap year, calendar navigation OK')
}
test().catch(e=>{console.error(e);process.exitCode=1})
