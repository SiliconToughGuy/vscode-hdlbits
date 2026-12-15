const fs=require('node:fs'),assert=require('node:assert/strict')
const path=require('node:path')
const base=process.argv[2]||__dirname
const {questions}=require(path.join(base,'data.json'))
const read=f=>fs.readFileSync(path.join(base,f),'utf8')
async function test(){
 const b=await require('playwright-core').chromium.launch({channel:'chrome'})
 try{
  const p=await b.newPage({viewport:{width:480,height:740}})
  await p.route('**/*',r=>r.abort())
  const errors=[]
  p.on('pageerror',e=>errors.push(e))
  const markup=read('extension.js').split('render(p,`<header><button id="zh"')[1].split("`,'problem.js'")[0]
  const timer=questions.find(q=>q.slug==='cs450/timer')
  assert.match(timer.html,/3 个周期的例子：<\/p>\s*<button[^>]*statement-wave/)
  const list=questions.filter(q=>q.html.includes('statement-wave'))
  let total=0
  for(const q of list){
   await p.goto('about:blank')
   await p.setContent('<body style="--vscode-editor-background:#202020;--vscode-foreground:#ddd"><header><button id="zh"'+markup.replace('${q.html}',q.html).replace('${esc(q.title)}',q.title).replace('${q.slug}',q.slug).replace("${q.parts.join(' / ')}",q.parts.join(' / ')))
   await p.addStyleTag({content:read('style.css')})
   await p.evaluate(()=>window.acquireVsCodeApi=()=>({postMessage(){}}))
   await p.addScriptTag({content:read('problem.js')})
   const imgs=p.locator('#local .statement-wave img')
   const n=await imgs.count()
   assert(n)
   total+=n
   await imgs.evaluateAll(nodes=>Promise.all(nodes.map(i=>i.decode())))
   assert(await imgs.evaluateAll(nodes=>nodes.every(i=>i.width<=innerWidth&&i.naturalWidth>0)))
   if(q===timer){
    assert.equal(n,1)
    if(process.env.PREVIEW)await p.screenshot({path:process.env.PREVIEW,fullPage:true})
    await imgs.first().click()
    assert(await p.locator('#local .large').evaluate(el=>el.scrollWidth>el.clientWidth))
    await imgs.first().click()
   }
   await p.evaluate(n=>window.dispatchEvent(new MessageEvent('message',{data:{html:'<div id="mw-content-text"><div class="mw-parser-output">'+('<p><script type="WaveDrom">{signal:[]}</script></p>').repeat(n)+'<pre id="portlistbox">module</pre></div></div>'}})),n)
   assert.deepEqual(await p.locator('#remote .statement-wave img').evaluateAll(a=>a.map(i=>i.src)),await imgs.evaluateAll(a=>a.map(i=>i.src)))
  }
  assert.deepEqual(errors,[])
  console.log(list.length,'questions,',total,'offline timing diagrams OK')
 }finally{await b.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
