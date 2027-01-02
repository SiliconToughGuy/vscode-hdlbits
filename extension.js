const v=require('vscode')
const fs=require('node:fs')
const path=require('node:path')
const {randomBytes}=require('node:crypto')
const {startJob,verdict,setupBrowser}=require('./bridge')
const {configure,browserTarget}=require('./configure')
const {defaultHandler,handlerName}=require('./platform')
const {configureProfile,submitOnce}=require('./session')
const {sync,submissions,practiceDays}=require('./history')
const {questions,records,ids}=require('./data.json')
const byKey=new Map(questions.map(q=>[q.key,q]))
const W=v.window, C=v.ViewColumn, U=v.Uri
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const safe=fn=>async(...args)=>{try{return await fn(...args)}catch(e){W.showErrorMessage('HDLBits · '+e.message)}}
const tree={children:[]}
for(const q of questions){
  let parent=tree
  for(const label of q.parts){
    let group=parent.children.find(g=>g.label===label)
    if(!group){group={label,children:[]};parent.children.push(group)}
    parent=group
  }
  parent.children.push(q)
}
function activate(ctx){
  const profile=path.join(ctx.globalStorageUri.fsPath,'judge-browser')
  const shutdown=new AbortController()
  ctx.subscriptions.push({dispose:()=>shutdown.abort()})
  const mode=()=>ctx.globalState.get('submissionMode','headless')
  const choices={default:'跟随系统',msedge:'Microsoft Edge',chrome:'Google Chrome'}
  const selected=()=>ctx.globalState.get('userscriptBrowser','default')
  const target=(key=selected())=>browserTarget(key,url=>v.env.openExternal(U.parse(url)))
  const modeLabel=()=>mode()==='headless'?'按需启动（无窗口）':'油猴 · '+choices[selected()]
  const connect=(action,source,launch,timeout,signal)=>setupBrowser(action,source,launch,timeout,signal,'v5')
  let root=ctx.globalState.get('project'),page,guide,chart,calendar,current,busy
  if(root&&!fs.existsSync(root))root=undefined
  const changed=new v.EventEmitter()
  const reports=new Map()
  // Keep private review marks out of the user's drafts and submission files.
  const starKey=()=>'starred.'+(process.platform==='win32'?root.toLowerCase():root)
  const stars=()=>ctx.globalState.get(starKey(),[])
  async function setStar(key,enabled){
    if(!root||!byKey.has(key))return
    const project=root
    const keys=new Set(stars())
    if(enabled)keys.add(key)
    else keys.delete(key)
    await ctx.globalState.update(starKey(),[...keys])
    if(root!==project)return
    changed.fire()
    if(current?.key===key)page?.webview.postMessage({starred:stars().includes(key)})
  }
  function sendHistory(q){
    if(page&&current===q)page.webview.postMessage({entries:submissions(root,q).map(({file,missingTime,...entry})=>entry)})
  }
  const passed=new Set(),failed=new Set()
  const progress=()=>({passed:[...passed],failed:[...failed]})
  const draft=q=>path.join(root,'drafts',q.key+'.v')
  const history=q=>path.join(root,'submissions',q?.key||'')
  function refresh(){
    passed.clear();failed.clear()
    if(root)for(const q of questions){
      const old=path.join(root,'笔记',q.key+'.md')
      if(fs.existsSync(old)&&/^status:\s*success\s*$/m.test(fs.readFileSync(old,'utf8').split('---')[1]||''))passed.add(q.key)
      if(fs.existsSync(history(q)))for(const name of fs.readdirSync(history(q))){
        if(name.endsWith('-success.md'))passed.add(q.key)
        else if(/-(failed|incorrect|compile_error|simulation_error)\.md$/.test(name))failed.add(q.key)
      }
    }
    changed.fire()
    chart?.webview.postMessage(progress())
    if(calendar?.visible)return sendCalendar()
  }
  function panel(type,title,preserveFocus=false){
    const p=W.createWebviewPanel('hdlbits.'+type,title,preserveFocus?{viewColumn:C.One,preserveFocus:true}:C.One,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[ctx.extensionUri]})
    ctx.subscriptions.push(p)
    return p
  }
  function render(p,body,script,action,cls=''){
    const w=p.webview
    const asset=f=>w.asWebviewUri(U.joinPath(ctx.extensionUri,f))
    const nonce=randomBytes(16).toString('hex')
    w.onDidReceiveMessage(safe(action))
    w.html=`<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https://hdlbits.01xz.net; style-src ${w.cspSource}; script-src 'nonce-${nonce}'"><link rel="stylesheet" href="${asset('style.css')}"></head><body class="${cls}">${body}<script nonce="${nonce}" src="${asset(script)}"></script></body></html>`
  }
  let configuration
  function welcome(){
    guide?.dispose()
    const p=guide=panel('guide','HDLBits · 新手引导')
    let snapshot
    async function historySync(ids){
      if(configuration||busy)return p.webview.postMessage({syncMessage:'请等待当前操作完成。',syncing:false})
      if(!root)return p.webview.postMessage({syncMessage:'请先选择工程目录。',syncing:false})
      const controller=configuration=new AbortController()
      const signal=controller.signal
      const send=data=>{if(guide===p)p.webview.postMessage(data)}
      const notify=syncMessage=>send({syncMessage,syncing:true})
      try{
        let selection
        if(ids){
          if(!snapshot||snapshot.root!==root||snapshot.mode!==mode()||snapshot.browser!==selected())throw Error('请先重新预览。')
          const chosen=new Set(ids)
          selection={account:snapshot.account,rows:snapshot.rows.filter(r=>chosen.has(r.id))}
          if(!selection.rows.length)throw Error('请选择需要导入的记录。')
        }else{snapshot=null;send({clearSync:true})}
        notify(ids?'正在核对账号…':'正在读取官网统计，不下载代码…')
        const {summary,counts}=await sync({root,profile,signal,selection,notify,open:mode()==='legacy'?target().launch:null})
        if(ids){
          const detail=counts.errors.length?'。未导入 '+counts.errors.join('、'):''
          send({syncing:false,syncMessage:'新增 '+counts.saved+' 份，补齐提交时间 '+counts.updated+' 份，跳过相同代码 '+counts.skipped+' 份，失败 '+counts.errors.length+' 份'+detail,complete:true})
        }else{
          snapshot={...summary,root,mode:mode(),browser:selected()}
          send({syncing:false,summary,syncMessage:'预览完成，仅在点击「同步所选」后下载代码。'})
        }
      }catch(e){
        send({syncing:false,syncMessage:signal.aborted?'已停止。已导入的记录会保留。':e.message})
      }finally{
        configuration=undefined
        if(ids){
          refresh()
          if(page&&current)sendHistory(current)
        }
      }
    }
    p.onDidDispose(()=>{if(guide===p){guide=undefined;configuration?.abort()}})
    render(p,`<h1>第一次使用 HDLBits</h1>
      <p>从左侧目录选题，在左边看题，在右边写 Verilog。默认在后台启动专用浏览器，保存判题记录后自动退出，无需保留助手标签页。</p>
      <h2>1　选择工程目录</h2>
      <p>在选择框中新建文件夹，或选择已有的 HDLBits 工程根目录。已有工程会读取「笔记」中的通过状态，保留原笔记。</p>
      <button id="setup" class="primary">创建或选择工程目录</button>
      <p>${esc(root||'尚未选择目录')}</p>
      <h2>2　配置浏览器</h2>
      <p>当前方式 · <b id="mode">${modeLabel()}</b></p>
      <p>优先使用 Edge，未安装时使用 Chrome。首次使用或切换浏览器时，请在专用窗口登录一次 HDLBits。插件会验证登录状态并关闭窗口。</p>
      <button class="primary" id="auto">一键配置</button>
      <blockquote id="feedback" role="status">仅在提交时启动专用浏览器，配置过程不会提交答案。</blockquote>
      <details ${mode()==='legacy'?'open':''}><summary>油猴兼容模式与旧脚本更新</summary>
        <p><label for="browser">油猴浏览器</label> <select id="browser">${Object.entries(choices).map(([key,name])=>'<option value="'+key+'" '+(key===selected()?'selected':'')+'>'+name+'</option>').join('')}</select></p>
        <small id="choiceStatus" role="status">跟随系统会读取 Windows、Linux 或 macOS 的默认浏览器。自动检测油猴支持 Edge 和 Chrome。选择后自动保存，仅影响油猴模式。</small>
        <p>选择油猴模式可沿用日常浏览器中的登录。提交时可能切到前台，识别结果并保存后会关闭判题页。两种模式均无需后台助手。</p>
        <button id="legacy">配置并使用油猴</button> <button id="upgrade">更新或覆盖旧脚本</button>
        <p>更新时请确认脚本名称为 HDLBits · VS Code 提交助手，按油猴提示确认更新。单独更新脚本不会切换提交方式。旧版常驻助手页可直接关闭。</p>
        <p>如安装页只显示源码，可复制脚本，在油猴里打开旧脚本，全选替换并按 Ctrl+S 保存。请勿重复新建同一脚本。</p>
        <button id="tamper">油猴官网</button> <button id="copy">复制脚本</button> <button id="check">检测连接</button> <button id="login">官网登录</button>
      </details>
      <h2 id="syncHeading">3　同步官网历史（可选）</h2>
      <p>每题最多导入最近一次通过和最近一次未通过的代码及官网提交时间。重新勾选已导入的记录，可为相同代码补齐缺失时间。草稿和已有代码保持不变。</p>
      <button id="preview">预览线上记录</button> <button id="skip">跳过同步</button> <button id="cancelSync" hidden>停止</button>
      <p id="syncMessage" role="status"></p>
      <section id="syncList" hidden>
        <b id="summary"></b>
        <p><button id="allRows">全选</button> <button id="successRows">只选通过</button> <button id="failedRows">只选未通过</button> <button id="missingRows">只选本地缺少</button> <button id="timeRows">只选待补时间</button> <button id="noneRows">清空</button></p>
        <small>补时间前请核对上方账号，旧记录未保存账号信息。每类结果只能补最近一次同步的相同代码。官网代码有变化时会另存，只有同步时间的记录不计入日历。</small>
        <div class="scrollRows"><table><thead><tr><th>选择</th><th>题目</th><th>结果</th><th>官网次数</th><th>本地同类</th></tr></thead><tbody id="onlineRows"></tbody></table></div>
        <p><button class="primary" id="importRows">同步所选</button></p>
      </section>
      <h2>4　查看草稿和记录</h2>
      <p>以 wire 为例。每次提交单独保存一份 Markdown，包含提交时间、代码和判题结果。未收到结果时标记为 unknown。</p>
      <pre>${esc(path.join(root||'工程目录','drafts','wire.v'))}</pre>
      <pre>${esc(path.join(root||'工程目录','submissions','wire','时间-编号-结果.md'))}</pre>
      <p>点击题目旁的 ☆ 可将它加入「重点题目」。在「练习日历」中点击日期，可以回看当天练过的题目。</p>
      <button id="start" class="primary">开始选题</button> <button id="calendar">练习日历</button> <button id="history">打开记录目录</button>`,'guide.js',async({action,choice,ids})=>{
        if(guide!==p)return
        if(action==='preview')return historySync()
        if(action==='importRows'&&Array.isArray(ids))return historySync(ids)
        if(action==='cancelSync')return configuration?.abort()
        if(configuration&&action!=='system')return
        if(action==='skip'){snapshot=null;return}
        if(action==='system'){
          const name=handlerName(await defaultHandler())
          choices.default=name?'跟随系统（'+name+'）':'跟随系统'
          if(guide===p)p.webview.postMessage({system:choices.default,mode:modeLabel()})
          return
        }
        if(action==='choose'){
          let message
          try{
            if(configuration||busy)throw Error('请等待当前配置或提交完成。')
            target(choice)
            await ctx.globalState.update('userscriptBrowser',choice)
            message='已保存为'+choices[choice]+'。首次使用该浏览器请点击「配置并使用油猴」。'
          }catch(e){message=e.message}
          if(guide===p)p.webview.postMessage({choice:selected(),message,mode:modeLabel()})
          return
        }
        if(action==='tamper')return target().launch('https://www.tampermonkey.net/')
        if(['auto','legacy','upgrade','check'].includes(action)){
          if(configuration||busy)return
          const controller=configuration=new AbortController()
          const notify=(feedback,running=true)=>{if(guide===p)p.webview.postMessage({feedback,running})}
          try{
            const browser=action==='auto'?null:target()
            const signal=controller.signal
            let done
            if(action==='auto')done=await configureProfile(profile,signal,notify)
            if(action==='legacy')done=await configure({...browser,signal,notify,run:connect})
            if(action==='check'){
              notify('正在检测 '+choices[selected()]+' 中的油猴脚本…')
              done=await connect('check','',browser.launch,45000,signal)
            }
            if(action==='upgrade'){
              notify('请在油猴页面确认更新，随后会自动验证新版脚本。')
              done=await connect('auto',fs.readFileSync(path.join(__dirname,'hdlbits.user.js'),'utf8'),browser.launch,180000,signal)
            }
            if(action==='legacy'||action==='auto')await ctx.globalState.update('submissionMode',action==='legacy'?'legacy':'headless')
            if(guide===p)p.webview.postMessage({mode:modeLabel()})
            notify((action==='upgrade'?'脚本已更新。':'配置完成。')+done,false)
            if(root&&guide===p&&['auto','legacy'].includes(action)){
              configuration=undefined
              await historySync()
            }
          }catch(e){notify(e.message,false)}
          finally{configuration=undefined}
          return
        }
        if(action==='login')return target().launch('https://hdlbits.01xz.net/wiki/Special:VlgLogin')
        if(action==='start'&&root){p.dispose();return v.commands.executeCommand('hdlbits.tree.focus')}
        if(action==='calendar')return root?showCalendar():setup()
        if(action==='start'||action==='setup'||(action==='history'&&!root))return setup()
        if(['copy','history'].includes(action))return v.commands.executeCommand('hdlbits.'+action)
      })
  }
  async function setup(){
    if(busy)throw Error('请等待当前提交结束。')
    const picked=await W.showOpenDialog({canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'选择 HDLBits 工程目录'})
    if(!picked)return
    const next=picked[0].fsPath
    for(const name of ['drafts','submissions'])fs.mkdirSync(path.join(next,name),{recursive:true})
    root=next
    await ctx.globalState.update('project',root)
    reports.clear()
    current=undefined;page?.dispose();calendar?.dispose();refresh();welcome()
  }
  function expand(){
    if(!root)return welcome()
    if(chart)return chart.reveal(C.One)
    const p=chart=panel('chart','HDLBits · 知识验证图')
    p.onDidDispose(()=>{if(chart===p)chart=undefined})
    render(p,`<header><b>知识验证图</b><input id="search" placeholder="搜索节点"><small id="counts"></small><button id="fit">适应窗口</button></header><main><div id="plot"><b id="total"></b></div><aside id="side"></aside></main>`,'chart.js',m=>{
      if(m.action==='ready')return p.webview.postMessage({records,ids,...progress()})
      if(m.action==='open')return open(byKey.get(m.key))
    },'graph')
  }
  let calendarRequest=0
  async function sendCalendar(){
    const p=calendar,request=++calendarRequest
    try{
      const days=await practiceDays(root)
      if(calendar===p&&request===calendarRequest)await p.webview.postMessage({days})
    }catch{
      if(calendar===p&&request===calendarRequest)await p.webview.postMessage({error:'无法读取练习记录，请检查工程目录后刷新进度。'})
    }
  }
  function showCalendar(){
    if(!root)return welcome()
    if(calendar){
      if(calendar.visible)return sendCalendar()
      return calendar.reveal(C.One)
    }
    const p=calendar=panel('calendar','HDLBits · 练习日历')
    p.onDidDispose(()=>{if(calendar===p)calendar=undefined})
    p.onDidChangeViewState(()=>{
      if(calendar===p&&p.visible)return sendCalendar()
    })
    render(p,`<div class="line">
        <h1>练习日历</h1>
        <select id="period" aria-label="统计时间范围"><option value="recent">最近 30 天</option></select>
      </div>
      <p id="calendarStatus" role="status">正在读取练习记录…</p>
      <section id="activity" hidden>
        <div class="metrics">
          <span>提交 <b id="attempts"></b> 次</span>
          <span>练习 <b id="activeDays"></b> 天</span>
          <span>通过 <b id="solved"></b> 题</span>
        </div>
        <div class="heatmap">
          <div class="calendar-scroll">
            <div class="weekday" aria-hidden="true"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
            <div id="weeks" role="group" aria-label="每日提交次数，使用方向键切换日期，回车查看题目"></div>
          </div>
          <div class="line calendar-key">
            <small id="dayHint"></small>
            <small class="scale" aria-label="颜色由浅到深分别为零次、一次、两至三次、四至六次、七次及以上">少<i data-level="0"></i><i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i>多</small>
          </div>
        </div>
        <div>
          <div class="line daily-heading" aria-live="polite"><h2 id="date"></h2><small id="dayTotal"></small></div>
          <div id="daily"></div>
        </div>
      </section>
      <p><small>按本机日期统计有明确判题结果的提交，同一题可多次计入。仅有同步时间的官网记录不计入日历。</small></p>`,'calendar.js',m=>{
      if(calendar!==p)return
      if(m.action==='ready')return sendCalendar()
      if(m.action==='open')return open(byKey.get(m.key))
    },'calendar')
  }
  let selection=0
  function matchingDraft(uri){
    if(!root||uri?.scheme!=='file')return
    const q=byKey.get(path.basename(uri.fsPath,'.v'))
    if(q&&path.relative(draft(q),uri.fsPath)==='')return q
  }
  function followEditor(editor){
    if(!editor||editor.viewColumn!==C.Two)return
    const q=matchingDraft(editor.document.uri)
    if(!q)return
    selection++
    if(page&&current===q){
      if(!page.visible)page.reveal(C.One,true)
      return
    }
    showProblem(q,true)
  }
  async function open(q){
    if(!root)return welcome()
    if(!q)return
    const request=++selection
    const f=draft(q)
    try{fs.writeFileSync(f,q.code,{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}
    const doc=await v.workspace.openTextDocument(U.file(f))
    if(request!==selection||!root||f!==draft(q))return
    showProblem(q,false)
    await W.showTextDocument(doc,{viewColumn:C.Two,preview:false})
  }
  function showProblem(q,preserveFocus){
    const f=draft(q)
    const old=page
    const p=page=panel('problem',q.title,preserveFocus)
    old?.dispose()
    guide?.dispose()
    current=q
    p.onDidDispose(()=>{if(page===p)page=undefined})
    const url='https://hdlbits.01xz.net/wiki/'+q.slug
    const next=questions[questions.indexOf(q)+1]
    render(p,`<header><button id="zh" class="active">中文</button><button id="en" disabled>加载原题…</button><button id="site">官网</button><button id="past">历史</button><button id="star" aria-pressed="${stars().includes(q.key)}" title="标记或取消重点">重点</button><button id="next" ${next?'':'disabled'}>下一题</button><button id="submit" class="primary">提交</button></header>
      <h1>${esc(q.title)}</h1><small>${q.parts.join(' / ')} · ${q.slug}</small>
      <svg width="0" height="0" aria-hidden="true" class="diagram-filters">
        <defs>
          <filter id="dark-diagram" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
            <feColorMatrix type="matrix" values="0 -.5 -.5 0 1  -.5 0 -.5 0 1  -.5 -.5 0 0 1  0 0 0 1 0"/>
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude=".91" exponent=".85" offset="0"/>
              <feFuncG type="gamma" amplitude=".93" exponent=".85" offset="0"/>
              <feFuncB type="gamma" amplitude=".97" exponent=".85" offset="0"/>
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>
      <article id="local">${q.html}</article><article id="remote" hidden></article>
      <details id="historyBox">
        <summary>历史提交记录 <small id="historyCount"></small></summary>
        <div class="line"><small>按提交或同步时间倒序排列</small><button id="history">打开记录目录</button></div>
        <div id="entries"></div>
      </details>
      <section id="result" hidden>
        <div class="line"><b id="verdict" role="status"></b><small id="elapsed"></small></div>
        <ol id="steps"><li>草稿已保存</li><li>连接浏览器</li><li>等待判题</li><li>接收结果</li></ol>
        <p id="notice"></p>
        <div class="line"><b>官网输出</b><button id="record" hidden>查看本次记录</button></div>
        <div id="waves" hidden></div>
        <pre id="output"></pre>
      </section>`,'problem.js',async m=>{
      if(page!==p)return
      if(m.action==='next'&&next)return open(next)
      if(m.action==='star')return setStar(q.key,!stars().includes(q.key))
      if(m.action==='list')return sendHistory(q)
      if(m.action==='load'||m.action==='markdown'){
        const entry=submissions(root,q).find(item=>item.id===m.id)
        if(!entry){sendHistory(q);throw Error('记录已变化，请重新选择。')}
        if(m.action==='markdown')return W.showTextDocument(U.file(entry.file),{viewColumn:C.One,preview:true})
        if(busy)throw Error('请等待提交完成后再加载代码。')
        const document=await v.workspace.openTextDocument(U.file(f))
        const version=document.version
        const before=document.getText()
        const normalized=s=>s.replace(/\r\n/g,'\n')
        const same=normalized(before)===normalized(entry.code)
        if(!same&&(document.isDirty||normalized(before)!==normalized(q.code))){
          const ok=await W.showWarningMessage('将替换「'+q.title+'」右侧的当前草稿。加载后可在编辑器中撤销。',{modal:true},'加载历史代码')
          if(ok!=='加载历史代码')return
        }
        if(page!==p||current!==q)return
        const editor=await W.showTextDocument(document,{viewColumn:C.Two,preview:false})
        if(page!==p||current!==q||busy||document.version!==version)throw Error('题目或草稿已变化，请重新加载。')
        if(!same){
          const range=new v.Range(document.positionAt(0),document.positionAt(before.length))
          if(!await editor.edit(edit=>edit.replace(range,entry.code),{undoStopBefore:true,undoStopAfter:true}))throw Error('无法加载历史代码，请重试。')
        }
        return
      }
      if(m.action==='site')return mode()==='legacy'?target().launch(url):v.env.openExternal(U.parse(url))
      if(m.action==='history')return showHistory(q)
      if(m.action==='submit')return submit(q)
      if(m.action==='record'&&reports.get(q)?.file)return W.showTextDocument(U.file(reports.get(q).file))
      if(m.action==='ready'){
        sendHistory(q)
        if(reports.has(q))await p.webview.postMessage({report:reports.get(q),restored:true})
        let html=''
        try{const r=await fetch(url,{signal:AbortSignal.timeout(15000)});if(r.ok)html=await r.text()}catch{}
        if(page===p)await p.webview.postMessage({html})
      }
    })
  }
  function showHistory(q){
    if(!root)return welcome()
    fs.mkdirSync(history(q),{recursive:true})
    return v.env.openExternal(U.file(history(q)))
  }
  async function submit(q){
    if(!root)return welcome()
    if(configuration)throw Error('请先完成浏览器配置。')
    if(busy)throw Error('已有提交正在等待官网结果。')
    const editor=W.visibleTextEditors.find(e=>e.viewColumn===C.Two)
    if(!q||!editor||editor.document.uri.fsPath!==draft(q))throw Error('请从目录重新选择要提交的题目，确保右侧显示对应草稿。')
    const doc=editor.document,code=doc.getText()
    busy=true
    const now=new Date().toISOString()
    const base=path.join(history(q),now.replace(/[:.]/g,'-')+'-'+randomBytes(4).toString('hex'))
    const pending=base+'-pending.md'
    const started=Date.now()
    let latest=''
    function publish(stage,text=latest,extra={}){
      latest=text
      const report={started,stage,text,mode:mode(),...extra}
      reports.set(q,report)
      if(current===q)page?.webview.postMessage({report})
    }
    const record=(status,text)=>['---','problem: '+q.slug,'submitted_at: '+now,'status: '+status,'source: https://hdlbits.01xz.net/wiki/'+q.slug,'---','','# '+q.title,'','## 代码','',...block(code,'verilog'),'','## 官网结果','',...block(text,'text'),''].join('\n')
    function block(s,lang){
      const fence='`'.repeat(1+Math.max(2,...(s.match(/`+/g)||[]).map(x=>x.length)))
      return [fence+lang,s,fence]
    }
    try{
      if(doc.isDirty&&!await doc.save())throw Error('保存草稿失败')
      fs.mkdirSync(history(q),{recursive:true})
      fs.writeFileSync(pending,record('pending','等待官网结果'),{flag:'wx'})
      publish('connecting')
      let data,status,output,result,waves=[],waveNotice=''
      function save(response){
        status=verdict(response.heading)
        output=[response.heading&&!response.text.includes(response.heading)?response.heading:'',response.text].filter(Boolean).join('\n')
        let appendix=''
        const images=Array.isArray(response.waves)?response.waves.slice(0,24):[]
        for(const raw of images){
          if(typeof raw!=='string'||!raw.startsWith('iVBORw0KGgo')||raw.length>12000000)continue
          const png=Buffer.from(raw,'base64')
          if(png.length<33||png.readUInt32BE(16)>12001||png.readUInt32BE(20)>5001)continue
          const n=waves.length+1
          const dest=base+'-wave-'+n+'.png'
          waves.push(png.toString('base64'))
          try{
            fs.writeFileSync(dest,png,{flag:'wx'})
            appendix+='\n![官网波形 '+n+'](./'+path.basename(dest)+')\n'
          }catch{waveNotice='波形图片未能写入记录目录，请检查磁盘空间。'}
        }
        if(!waves.length&&/Timing diagrams for selected test cases/i.test(output))
          waveNotice='未能提取官网波形。'+(mode()==='legacy'?'请更新油猴脚本。':'已保留官网文本。')
        if(appendix)appendix='\n## 官网波形\n'+appendix
        fs.writeFileSync(pending,record(status,[response.error,output].filter(Boolean).join('\n'))+appendix)
        result=base+'-'+status+'.md'
        fs.renameSync(pending,result)
        return status!=='unknown'&&!waveNotice
      }
      try{
        data=mode()==='legacy'
          ?await startJob(q.slug,code,target().launch,120000,publish,save)
          :await submitOnce({profile,slug:q.slug,code,publish,save,signal:shutdown.signal})
      }catch(e){
        if(e.saveFailed){latest=output;throw e}
        data={text:latest,error:e.message}
        save(data)
      }
      publish(data.error?'error':'done',output,{file:result,ended:Date.now(),status,error:data.error,waves,waveNotice})
      sendHistory(q)
      refresh()
      if(current!==q||!page?.visible)W.showInformationMessage(q.slug+' · '+(data.heading||data.error||'请查看官网结果'),'查看记录').then(x=>{if(x)W.showTextDocument(U.file(result))})
    }catch(e){
      publish('error',latest,{ended:Date.now(),error:e.message})
      throw e
    }finally{busy=false}
  }
  function locate(uri){
    const q=matchingDraft(uri||W.activeTextEditor?.document.uri)
    if(!q)throw Error('请打开当前 HDLBits 工程 drafts 目录中的题目草稿。')
    const editor=W.activeTextEditor
    if(editor?.viewColumn===C.Two&&matchingDraft(editor.document.uri)===q)return followEditor(editor)
    return open(q)
  }
  const actions={
    guide:welcome,setup,expand,calendar:showCalendar,locate,refresh,
    open:key=>open(byKey.get(key)),history:()=>showHistory(),
    star:item=>setStar(item?.key,true),unstar:item=>setStar(item?.key,false),
    submit:uri=>{
      const target=uri?.fsPath||W.activeTextEditor?.document.uri.fsPath
      if(!current||target!==draft(current))throw Error('请先从 HDLBits 目录选题。')
      return submit(current)
    },
    copy:async()=>{
      await v.env.clipboard.writeText(fs.readFileSync(path.join(__dirname,'hdlbits.user.js'),'utf8'))
      W.showInformationMessage('已复制，请粘贴到油猴的新脚本并保存。')
    }
  }
  for(const [name,fn] of Object.entries(actions))ctx.subscriptions.push(v.commands.registerCommand('hdlbits.'+name,safe(fn)))
  refresh()
  const passedIcon=()=>new v.ThemeIcon('pass-filled',new v.ThemeColor('testing.iconPassed'))
  function sectionProgress(node,counts={done:0,total:0}){
    if(node.children){
      for(const child of node.children)sectionProgress(child,counts)
    }else{
      counts.total++
      if(passed.has(node.key))counts.done++
    }
    return counts
  }
  const rings=new Map()
  function ring(percent){
    if(rings.has(percent))return rings.get(percent)
    const dir=path.join(ctx.globalStorageUri.fsPath,'section-icons')
    const icons={}
    try{
      fs.mkdirSync(dir,{recursive:true})
      for(const [theme,track,arc] of [['light','#c6cbd0','#16814b'],['dark','#676d73','#67cf91']]){
        const file=path.join(dir,theme+'-'+percent+'.svg')
        const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">'+
          '<g fill="none" stroke-width="2.35" transform="rotate(-90 8 8)">'+
          '<circle cx="8" cy="8" r="6" stroke="'+track+'"/>'+
          (percent?'<circle cx="8" cy="8" r="6" pathLength="100" stroke="'+arc+'" stroke-dasharray="'+percent+' 100"/>':'')+
          '</g></svg>'
        if(!fs.existsSync(file))fs.writeFileSync(file,svg)
        icons[theme]=U.file(file)
      }
    }catch{
      return new v.ThemeIcon('circle-outline')
    }
    rings.set(percent,icons)
    return icons
  }
  const view=W.createTreeView('hdlbits.tree',{treeDataProvider:{
    onDidChangeTreeData:changed.event,
    getChildren(n){
      if(!n)return ['guide',...(root?['expand','calendar','history','starred',...tree.children]:['setup'])]
      if(n!=='starred')return n.children||[]
      // VS Code needs distinct tree elements for the same problem in two branches.
      const items=stars().filter(key=>byKey.has(key)).map(key=>({key,fromStars:true}))
      return items.length?items:['emptyStars']
    },
    getTreeItem(n){
      if(n==='starred'){
        const item=new v.TreeItem('重点题目',v.TreeItemCollapsibleState.Collapsed)
        item.iconPath=new v.ThemeIcon('star-full')
        item.description=stars().length+' 题'
        item.tooltip='本机标记的重点题目，仅当前练习工程可见'
        return item
      }
      if(n==='emptyStars')return new v.TreeItem('点击题目旁的 ☆ 标记重点')
      if(typeof n==='string'){
        const t=new v.TreeItem({guide:'新手引导',setup:'选择工程目录',expand:'知识验证图',calendar:'练习日历',history:'提交记录'}[n])
        if(n==='expand'){t.contextValue='summary';t.description=passed.size+' / 182'}
        t.iconPath=new v.ThemeIcon({guide:'question',setup:'folder-opened',expand:'graph',calendar:'calendar',history:'history'}[n])
        t.command={command:'hdlbits.'+n,title:t.label}
        return t
      }
      if(n.children){
        const item=new v.TreeItem(n.label,v.TreeItemCollapsibleState.Collapsed)
        const {done,total}=sectionProgress(n)
        item.tooltip=n.label+' · 已通过 '+done+' / '+total+' 题'
        if(total && done===total)item.iconPath=passedIcon()
        else{
          const percent=total?Math.min(99,Math.round(100*done/total)):0
          item.iconPath=ring(percent)
          item.description=percent+'%'
        }
        return item
      }
      const q=byKey.get(n.key)
      const marked=stars().includes(n.key)
      const t=new v.TreeItem((marked&&!n.fromStars?'★ ':'')+q.title)
      t.id=(n.fromStars?'starred:':'problem:')+n.key
      t.contextValue=marked?'starredProblem':'problem'
      t.description=q.slug
      t.command={command:'hdlbits.open',title:'打开',arguments:[n.key]}
      t.iconPath=passed.has(n.key)?passedIcon():new v.ThemeIcon(failed.has(n.key)?'error':'circle-outline')
      return t
    }
  }})
  ctx.subscriptions.push(view,changed)
  ctx.subscriptions.push(W.onDidChangeActiveTextEditor(safe(followEditor)))
  if(!root)welcome()
  else followEditor(W.activeTextEditor)
}
module.exports={activate}


