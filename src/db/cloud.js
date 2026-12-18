// Same transport and controls in both apps. No SDK or remote requests until opt-in.
const json = JSON.stringify
const time = () => new Date().toLocaleString('ja-JP')
const url = 'https://www.gstatic.com/firebasejs/11.10.0/'
const sdk = name => import(/* @vite-ignore */ url + 'firebase-' + name + '.js')
export function ownerRules(uid){
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(uid))throw Error('login')
  return `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /payroll/{userId} {
      function owner() {
        return request.auth != null
          && request.auth.uid == '${uid}'
          && userId == request.auth.uid
          && request.auth.token.firebase.sign_in_provider == 'google.com';
      }
      allow get: if owner();
      allow create, update: if owner()
        && request.resource.data.keys().hasOnly(['version', 'rows'])
        && request.resource.data.version == 1
        && request.resource.data.rows is list
        && request.resource.data.rows.size() > 0
        && request.resource.data.rows.size() <= 600;
    }
  }
}`
}
export function config(text) {
  const field = name => text.match(new RegExp('["\x27]?'+name+'["\x27]?\\s*:\\s*["\x27]([^"\x27]+)["\x27]'))?.[1]
  const apiKey=field('apiKey'), projectId=field('projectId'), appId=field('appId')
  if(!/^AIza[\w-]{30,50}$/.test(apiKey||'') || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId||'') ||
    !/^1:\d+:web:[a-z0-9]+$/i.test(appId||'') || /private_key/i.test(text)) throw Error('config')
  return {apiKey,projectId,appId,authDomain:projectId+'.firebaseapp.com'}
}
async function connect(options,role) {
  const [base,a,f]=await Promise.all(['app','auth','firestore-lite'].map(sdk))
  const app=base.initializeApp(options,'pay41-'+role+'-'+options.projectId)
  const auth=a.getAuth(app)
  await auth.authStateReady()
  const store=f.getFirestore(app)
  return {
    user:()=>auth.currentUser,
    login:()=>a.signInWithPopup(auth,new a.GoogleAuthProvider()),
    logout:()=>a.signOut(auth),
    async transfer(uid,prepare,valid) {
      const ref=f.doc(store,'payroll',uid)
      function check(){if(!valid()||auth.currentUser?.uid!==uid)throw Error('changed')}
      const read=snap=>{
        check()
        if(!snap.exists())return []
        const data=snap.data()
        if(data.version!==1||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>600)throw Error('format')
        return data.rows
      }
      check()
      const rows=read(await f.getDoc(ref))
      const plan=await prepare(rows)
      check()
      if(plan.write){
        if(role!=='sender'||!plan.write.length||plan.write.length>600)throw Error('format')
        await f.runTransaction(store,async tx=>{
          const latest=read(await tx.get(ref))
          if(json(latest)!==json(rows))throw Error('changed')
          tx.set(ref,{version:1,rows:plan.write})
        })
      }
      return plan
    }
  }
}

export function createCloud(adapter,open=connect){
  const key='pay41.'+adapter.role
  const read=()=>{try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}}
  let state=read(), client, busy=false, again=false, plan, message='', timer, pending=[]
  const current=()=>read().session===state.session
  const save=patch=>{
    if(!current())throw Error('changed')
    const next={...state,...patch}
    localStorage.setItem(key,json(next))
    state=next
  }
  const draw=()=>document.querySelectorAll('pay-cloud').forEach(el=>el.paint())
  function pause(){
    if(state.on||plan){
      save({on:false,session:crypto.randomUUID()})
      plan=null; pending=[]; message='停止しました。保存済みの給与は残ります。';draw()
    }
  }
  async function run(fn){
    if(busy)return
    busy=true;message='接続中…';draw()
    try{
      if(!current())throw Error('changed')
      await fn()
    }catch(e){
      plan=null
      message=({
        config:'Firebase のウェブ設定を確認してください。',
        'permission-denied':'権限がありません。UID と Firestore ルールを確認してください。',
        'auth/unauthorized-domain':'Firebase の承認済みドメインを確認してください。',
        'auth/popup-blocked':'ポップアップを許可して再試行してください。',
        login:'同じ Google アカウントで再ログインしてください。',
        changed:'内容が変わりました。再読み込みして再確認してください。',
        format:'給与形式を確認できません。反映を停止しました。'
      })[e.code||e.message]||'未同期です。通信・設定・空き容量を確認し再試行してください。'
    }finally{
      busy=false;draw()
      if(again){again=false;schedule()}
    }
  }
  async function prepare(){
    if(!client)client=await open(config(json(state.options)),adapter.role)
    const user=client.user()
    if(!user||state.uid&&user.uid!==state.uid)throw Error('login')
    return user.uid
  }
  async function sync(mode){
    const session=state.session
    const uid=await prepare()
    const valid=()=>current()&&state.session===session&&client.user()?.uid===uid
    const result=await client.transfer(uid,async rows=>{
      const next=await adapter.plan(rows,state)
      if(!valid())throw Error('changed')
      if(mode==='preview')return {...next,write:null}
      if(mode==='enable'){
        if(!plan||plan.stamp!==next.stamp||plan.uid!==uid)throw Error('changed')
        await adapter.backup()
      }
      if(!valid())throw Error('changed')
      if(next.apply)await next.apply(valid)
      return next
    },valid)
    if(!valid())throw Error('changed')
    if(mode==='preview'){
      plan={...result,uid};message='初回の差分を確認してください。まだ反映していません。';return
    }
    pending=result.pending||[]
    plan=null
    const last=time()
    const history=state.history||[]
    const changed=result.write||result.lines.length>pending.length
    const log=changed||result.lines.length&&!history[0]?.endsWith('　'+result.summary)
    save({uid,on:true,last,history:log||!history.length?[last+'　'+result.summary,...history].slice(0,20):history})
    message=result.summary
  }
  function schedule(delay=600){
    clearTimeout(timer)
    if(!state.on||!current())return
    timer=setTimeout(()=>{
      if(!state.on||!current())return
      if(busy){again=true;return}
      if(!navigator.onLine){message='オフライン・再接続時に再試行します';draw();return}
      void run(()=>sync('auto'))
    },delay)
  }
  function start(){
    customElements.define('pay-cloud',class extends HTMLElement{
      connectedCallback(){if(!this.shadowRoot)this.attachShadow({mode:'open'});this.paint()}
      paint(){
        const root=this.shadowRoot
        const draft=root.querySelector('textarea')?.value||''
        root.innerHTML='<style>:host{display:block;margin:12px 0;font-size:14px;line-height:1.6;overflow-wrap:anywhere}button,textarea{font:inherit;font-size:16px;display:block;box-sizing:border-box;width:100%;padding:10px;border-radius:12px;margin:8px 0}button{border:0;background:#354da6;color:white;font-weight:600}button:disabled{opacity:.55}p{white-space:pre-line;margin:6px 0}small{display:block;white-space:pre-line}</style>'
        const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;root.append(el);return el}
        const button=(label,fn)=>{
          const b=add('button',label);b.type='button';b.disabled=busy;b.onclick=()=>run(fn)
        }
        add('b','給与の自動連携　'+(state.on?'ON':'OFF'))
        if(!state.options){
          const details=add('details','')
          const title=add('summary','Firebase を設定する');details.append(title)
          const box=add('textarea','');box.placeholder='firebaseConfig を貼り付け';box.value=draft;box.rows=4
          details.append(box)
          button('設定を保存',async()=>{
            const options=config(box.value)
            save({options,session:crypto.randomUUID()})
            client=await open(options,adapter.role);message='Google でログインしてください'
          })
          details.append(root.lastChild)
          if(draft)details.open=true
        }else{
          add('small',state.options.projectId)
          const user=client?.user()
          if(user){
            add('small',user.email+'\nUID　'+user.uid)
            if(!state.on&&adapter.role==='sender'&&/^[A-Za-z0-9_-]{1,128}$/.test(user.uid)){
              const d=add('details','')
              const rules=add('textarea','')
              rules.readOnly=true;rules.rows=7;rules.value=ownerRules(user.uid)
              rules.onclick=()=>rules.select()
              d.append(add('summary','本人専用ルールを表示'),add('p','新規の専用プロジェクトの Firestore ルールに全文を貼り付けて公開してください。'),rules)
            }
          }
          if(!client)button('接続を準備',async()=>{client=await open(config(json(state.options)),adapter.role);message='接続準備完了'})
          else if(!user||state.uid&&state.uid!==user.uid)button('Google でログイン',async()=>{
            await client.login();message='UID を確認し、本人専用ルールを設定してください。'
            if(state.on)await sync('auto')
          })
          else if(!state.on){
            add('p','勤務月・給与額・支給日・更新情報を本人の Firebase で共有します。現在残高は変更しません。')
            button('初回の差分を確認',()=>sync('preview'))
            if(plan){
              add('p',plan.lines.join('\n')||'対象なし。今後の変更を同期します。')
              button('確認して自動連携を開始',()=>sync('enable'))
            }
          }
          if(state.on){
            add('small','最終同期　'+state.last)
            button('今すぐ同期',()=>sync('auto'))
            if(pending.length)button('保留中の給与を確認（'+pending.length+'件）',async()=>{adapter.review(pending);message='下の明細を確認してください'})
            button('自動連携を停止',async()=>pause())
          }else button('ログアウトして設定を解除',async()=>{
            if(!client)client=await open(config(json(state.options)),adapter.role)
            await client.logout()
            localStorage.removeItem(key);state={};client=null;plan=null;message='設定を解除しました'
          })
          if(state.history?.length){
            const d=add('details','');d.append(add('summary','同期履歴'),add('small',state.history.join('\n')))
          }
        }
        add('p',message).setAttribute('role','status')
      }
    })
    window.addEventListener('online',()=>schedule())
    window.addEventListener('pageshow',()=>schedule())
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()})
    setInterval(()=>{if(!document.hidden)schedule()},60000)
    schedule()
  }
  return {start,pause,schedule}
}
