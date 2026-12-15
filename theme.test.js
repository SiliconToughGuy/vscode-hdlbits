const fs=require('fs'),assert=require('node:assert/strict'),path=require('path')
const root=process.argv[2]||__dirname
const extension=fs.readFileSync(path.join(root,'extension.js'),'utf8')
const svg=extension.match(/<svg width="0"[\s\S]*?<\/svg>/)[0]
const questions=require(path.join(root,'data.json')).questions
const [img,gate,gif]=['cs450/timer','exams/m2014_q4e','lemmings1'].map(slug=>questions.find(q=>q.slug===slug).html.match(/<img [^>]*>/)[0])
;(async()=>{
const browser=await require('playwright-core').chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:528,height:300}})
 await page.setContent('<body>'+svg+'<article><button class="statement-wave">'+img+'</button>'+gate+gif+'</article><div class="trace">'+img+'</div></body>')
 await page.addStyleTag({path:path.join(root,'style.css')})
 await page.addStyleTag({content:'body:not(.graph){padding:0 14px} body{--vscode-foreground:#222;--vscode-editor-background:#f6f2e9} .vscode-dark{--vscode-foreground:#ddd;--vscode-editor-background:#20232a} .vscode-high-contrast{--vscode-editor-background:black;--vscode-foreground:white}'})
 await page.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())))
 for(const name of ['dark','light','high-contrast','high-contrast-light','dark']){
   await page.evaluate(n=>document.body.className='vscode-'+n,name)
   const filters=await page.evaluate(()=>Array.from(document.images,i=>getComputedStyle(i).filter))
   const dark=name==='dark'||name==='high-contrast'
   assert.deepEqual(filters.map(v=>v.includes('dark-diagram')),[dark,dark,false,dark])
   if(process.env.DIR)await page.locator('button').screenshot({path:process.env.DIR+'/timer-'+name+'.png'})
 }
 console.log('Theme changes, statement, circuit, GIF, result OK')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
