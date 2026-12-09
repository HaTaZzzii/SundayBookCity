const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const appScript=new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/social.js'),'utf8'));
function chat(){
  const nodes=new Map(), requests=[];
  const ctx={crypto:webcrypto,document:{
    hidden:false,addEventListener(){},querySelector:()=>null,getElementById(id){
      if(!nodes.has(id)) nodes.set(id,{textContent:'',innerHTML:'',scrollTop:0,scrollHeight:350,clientHeight:350});
      return nodes.get(id);
    }
  },addEventListener(){},clearTimeout(){},setTimeout(){},acSession:{id:'me'},acBase:'http://test.invalid',acSessionActive:()=>true,
  pages:{},current:'friends',ic:()=>'',acEsc:text=>String(text??'').replaceAll('<','&lt;'),acApi:async(p,b)=>{requests.push({p,b});return {};},
  go(page){ctx.current=page;ctx.soAfterRender(page);}};
  ctx.pfSelf=()=>({...ctx.acSession,name:'我',avatarVersion:'self'});
  ctx.pfDisplayName=user=>user.displayName||user.name;
  ctx.pfAvatar=(user,cls)=>'<span class="'+cls+'" data-version="'+(user.avatarVersion||'')+'"></span>';
  ctx.pfHydrate=()=>{};
  ctx.window=ctx;vm.createContext(ctx);appScript.runInContext(ctx);
  ctx.soOpen({id:'peer',name:'书友'});
  return {ctx,requests,get:key=>vm.runInContext(key,ctx)};
}
const msg=(id,text='hello')=>({id,text,senderId:'peer',created:'2026-01-01T09:00:00Z',resource:null});
test('editing an account invalidates both pending lookups and previously rendered invitations',async()=>{
  const {ctx}=chat();
  ctx.soStartSearch();
  const input=ctx.document.getElementById('so-query'),result=ctx.document.getElementById('so-result');
  input.form={elements:{account:input}};input.value='alice';
  let finish;
  ctx.acApi=()=>new Promise(done=>{finish=done;});
  const pending=ctx.soFind(input.form);
  input.value='bobby';ctx.soEditQuery(input.value);
  finish({user:{id:'id-alice',name:'alice',relation:'none'}});await pending;
  assert.equal(result.innerHTML,'');
  const posts=[];
  ctx.acApi=async(path,body)=>{
    if(path==='social/requests'){posts.push(body.userId);return {};}
    if(path==='social/friends')return {friends:[],incoming:[],outgoing:[]};
    return {user:{id:'id-bobby',name:'bobby',relation:'none'}};
  };
  await ctx.soFind(input.form);assert.match(result.innerHTML,/id-bobby/);
  await ctx.soRequest({dataset:{id:'id-alice'}});assert.equal(posts.length,0);
  await ctx.soRequest({dataset:{id:'id-bobby'}});assert.deepEqual(posts,['id-bobby']);
  input.value='other';ctx.soEditQuery(input.value);
  assert.equal(result.innerHTML,'');
  await ctx.soRequest({dataset:{id:'id-bobby'}});assert.deepEqual(posts,['id-bobby']);
});
test('retries a lost send response with the same id and keeps incoming messages between local posts',async()=>{
  const {ctx,get}=chat();
  const outbound=[], fetched=[];
  ctx.acApi=async(p,b)=>{
    if(p.endsWith('/read'))return {};
    if(b){
      outbound.push({...b});
      if(outbound.length===1)throw Error('连接中断');
      return {message:{...msg(17,b.text),senderId:'me'}};
    }
    fetched.push(p);
    return {messages:fetched.length===1?[msg(13)]:[msg(15),msg(17)],hasMore:false};
  };
  await ctx.soMessages(get('soGeneration'));
  ctx.soInput({value:'这是一条消息'});
  await ctx.soSend();
  assert.equal(ctx.soDraft().text,'这是一条消息');
  await ctx.soSend();
  assert.equal(outbound.length,2);assert.deepEqual(outbound[0],outbound[1]);assert.match(outbound[0].clientId,/^[\da-f-]{36}$/i);
  assert.equal(ctx.soDraft().text,'');
  await ctx.soMessages(get('soGeneration'));
  assert.match(fetched[1],/after=13$/);
  assert.deepEqual(Array.from(get('soFeed'),m=>m.id),[13,15,17]);
});
test('file selection only stages a message and never crosses to another account or conversation',async()=>{
  const {ctx,get}=chat();
  let resolve;const uploaded=new Promise(r=>{resolve=r;});
  const pending=ctx.soAttach(()=>uploaded,false);
  ctx.soSwitchUser();ctx.acSession={id:'other'};ctx.soOpen({id:'different',name:'朋友'});
  resolve({id:'old',filename:'上一账号.txt'});await pending;
  assert.equal(ctx.soDraft().file,null);
  let sends=0;ctx.acApi=async()=>{sends++;return {};};
  await ctx.soAttach(async()=>({id:'ready',filename:'新书.epub'}),false);
  assert.equal(ctx.soDraft().file.id,'ready');assert.equal(sends,0);
  ctx.soInput({value:'待发内容'});ctx.soOpen({id:'separate',name:'另一个好友'});
  assert.equal(ctx.soDraft().file,null);assert.equal(ctx.soDraft().text,'');
  ctx.soOpen({id:'different',name:'朋友'});
  assert.equal(ctx.soDraft().file.id,'ready');assert.equal(ctx.soDraft().text,'待发内容');
  ctx.soSwitchUser();assert.equal(get('soDrafts.size'),0);
});
test('a slower previous directory request cannot replace a resolved invitation',async()=>{
  const {ctx,get}=chat();
  let resolve;const oldResult=new Promise(r=>{resolve=r;});
  const friend={id:'peer',name:'书友',unread:0};
  ctx.current='friends';ctx.acApi=()=>oldResult;
  const old=ctx.soLoadDirectory(get('soGeneration'));
  ctx.acApi=async()=>({friends:[friend],incoming:[],outgoing:[]});await ctx.soLoadDirectory(get('soGeneration'));
  resolve({friends:[],incoming:[{...friend,requestId:'earlier'}],outgoing:[]});await old;
  assert.equal(get('soDirectory.friends.length'),1);assert.equal(get('soDirectory.incoming.length'),0);
});
test('choosing a book makes its archive disclosure visible before upload and does not send it',async()=>{
  const {ctx}=chat(),book={kind:'work',key:'w1',title:'私密草稿',author:'作者'};
  let uploads=0;
  ctx.topbar=()=>'';
  ctx.arShareChoices=()=>[book];
  ctx.arShareBook=async(kind,key)=>{assert.equal(kind,'work');assert.equal(key,'w1');uploads++;return {id:'r1',title:book.title};};
  const choice={dataset:{kind:'work',key:'w1'}};
  ctx.soChoose(choice);
  assert.equal(ctx.current,'friendShareConfirm');assert.equal(uploads,0);
  assert.match(ctx.soShareConfirm(),/运营人员可查看和下载/);
  ctx.go('friendShare');assert.equal(uploads,0);
  ctx.soChoose(choice);await ctx.soConfirmBook({disabled:false});
  assert.equal(uploads,1);assert.equal(ctx.current,'friendChat');assert.equal(ctx.soDraft().file.id,'r1');
});
test('a picker restored after recreation keeps the text and attaches only to the original recipient',()=>{
  const {ctx}=chat();
  ctx.soInput({value:'一起读这本'});
  const record=ctx.soActiveConversation();
  ctx.soSwitchUser();ctx.soRestoreConversation(record);
  assert.equal(ctx.soDraft().text,'一起读这本');
  ctx.soOpen({id:'other',name:'另一位读者'});ctx.soRecoveredFile({id:'restored'},record);
  assert.equal(ctx.soActiveConversation().id,'other');assert.equal(ctx.soDraft().file,null);
  assert.equal(ctx.soDraft(record.id).file.id,'restored');
});
test('an expired file can be replaced while a message 404 keeps the friend, session and text draft',async()=>{
  const {ctx}=chat();
  const stale={id:'expired',title:'旧版本'},refresh={id:'new',title:'新版本'};
  ctx.soInput({value:'保留这段话'});
  await ctx.soAttach(async()=>stale,false);
  ctx.acApi=async()=>{throw Object.assign(Error('找不到文件。'),{status:404});};
  await ctx.soSend();
  assert.match(ctx.document.getElementById('so-notice').textContent,/移除附件.*重新选择/);
  assert.equal(ctx.soDraft().file.id,'expired');
  ctx.soClearFile();assert.equal(ctx.soDraft().text,'保留这段话');
  await ctx.soSend();
  assert.doesNotMatch(ctx.document.getElementById('so-notice').textContent,/移除附件/);
  assert.equal(ctx.soActiveConversation().id,'peer');assert.equal(ctx.acSession.id,'me');
  await ctx.soAttach(async()=>refresh,false);
  let sent;
  ctx.acApi=async(p,body)=>{sent={...body};return {message:msg(8,body.text)};};
  await ctx.soSend();
  assert.equal(sent.resourceId,'new');assert.equal(sent.text,'保留这段话');assert.equal(ctx.soDraft().file,null);
});

test('friends with identical display names retain distinct account names, avatars and invitation targets',async()=>{
  const {ctx,get}=chat(),alba={id:'id-alba',name:'alba',displayName:'江<月',avatarVersion:'first'},
    birch={id:'id-birch',name:'birch',displayName:'江<月',avatarVersion:'second'};
  const escName=/江&lt;月/;
  const hydrated=[];
  ctx.pfHydrate=node=>hydrated.push(node);
  ctx.topbar=label=>label;
  ctx.current='friends';
  ctx.acApi=async()=>({friends:[alba,birch],incoming:[{...birch,requestId:'new-request'}],outgoing:[]});
  await ctx.soLoadDirectory(get('soGeneration'));
  const directory=ctx.document.getElementById('so-directory');
  assert.match(directory.innerHTML,escName);assert.doesNotMatch(directory.innerHTML,/江<月/);
  assert.match(directory.innerHTML,/账户名 · birch/);
  assert.match(directory.innerHTML,/还没有聊天/);
  assert.doesNotMatch(directory.innerHTML,/soFriend/);
  ctx.soOpenContacts();ctx.soPaintDirectory();
  assert.equal(ctx.current,'friendList');
  for(const peer of [alba,birch]){
    assert.match(directory.innerHTML,new RegExp('@'+peer.name));
    assert.match(directory.innerHTML,new RegExp('data-version="'+peer.avatarVersion+'"'));
  }
  assert.ok(hydrated.includes(directory));
  ctx.soStartSearch();
  const input=ctx.document.getElementById('so-query');
  input.form={elements:{account:input}};input.value='birch';
  const lookups=[];
  ctx.acApi=async p=>{lookups.push(p);return {user:{...birch,relation:'none'}};};
  await ctx.soFind(input.form);
  const result=ctx.document.getElementById('so-result');
  assert.match(result.innerHTML,escName);assert.match(result.innerHTML,/账户名 · birch/);
  assert.match(result.innerHTML,/data-id="id-birch"/);assert.ok(hydrated.includes(result));
  input.value='江月';ctx.soEditQuery(input.value);await ctx.soFind(input.form);
  assert.equal(result.innerHTML,'');assert.deepEqual(lookups,['social/search?account=birch']);
});

test('chat updates peer presentation after a rename while preserving the account, draft, and message cursor',async()=>{
  const {ctx,get}=chat();
  const original={id:'peer',name:'account_22',displayName:'初名',avatarVersion:'v1'};
  ctx.topbar=label=>label;
  ctx.soOpen(original);ctx.soInput({value:'待发草稿'});
  assert.match(ctx.soChat(),/初名/);
  ctx.acApi=async(path)=>{
    if(path.endsWith('/read'))return {};
    if(path.endsWith('/messages'))return {messages:[msg(1)],peer:original};
    assert.match(path,/after=1$/);
    return {messages:[],peer:{...original,displayName:'新名',avatarVersion:'v2'}};
  };
  await ctx.soMessages(get('soGeneration'));await ctx.soMessages(get('soGeneration'));
  const header=ctx.document.getElementById('so-chat-identity').innerHTML;
  assert.match(header,/新名/);assert.match(header,/data-version="v2"/);
  assert.match(ctx.document.getElementById('so-stream').innerHTML,/新名/);
  assert.match(ctx.soDetails(),/账户名 · account_22/);
  assert.equal(ctx.soDraft().text,'待发草稿');
  const selected=ctx.soActiveConversation();
  ctx.soSwitchUser();ctx.soRestoreConversation(selected);
  assert.match(ctx.soDetails(),/新名/);
  assert.equal(ctx.soActiveConversation().id,'peer');
});

test('own manuscript messages allow file saving while only the recipient can add the shared work to their shelf',async()=>{
  const {ctx,get}=chat(), file={id:'work-resource',kind:'work',format:'epub',filename:'山谷.epub',size:120};
  const own={...msg(5),resource:file,senderId:'me'}, received={...msg(6),resource:file};
  assert.doesNotMatch(ctx.soMessage(own),/加入书架/);
  assert.match(ctx.soMessage(own),/保存文件/);
  assert.match(ctx.soMessage(received),/加入书架/);
  get('soFeed').push(own,received);
  const calls=[];ctx.arReceive=async(f,mode,id)=>{calls.push([mode,id]);return true;};
  await ctx.soReceive({dataset:{message:'5'}},'shelf');
  await ctx.soReceive({dataset:{message:'5'}},'save');
  await ctx.soReceive({dataset:{message:'6'}},'shelf');
  assert.deepEqual(calls,[['save',undefined],['shelf',6]]);
});

test('expired invitations do not count as unread and can be renewed only for a listed peer',async()=>{
  const {ctx,get}=chat();
  const user={name:'reader',id:'expired-peer'};
  const badge={setAttribute(){}};
  ctx.document.querySelector=()=>badge;
  ctx.current='friends';
  let sent;
  ctx.acApi=async(path,body)=>{
    if(path==='social/requests'){sent=body.userId;return {};}
    return {incoming:[],outgoing:sent?[user]:[],expired:sent?[]:[user],friends:[]};
  };
  await ctx.soLoadDirectory(get('soGeneration'));
  assert.equal(badge.hidden,true);
  assert.match(ctx.soRows(),/已过期.*重新申请/);
  assert.doesNotMatch(ctx.soRows(),/soDecide/);
  await ctx.soReapply({dataset:{id:'other'}});assert.equal(sent,undefined);
  await ctx.soReapply({dataset:{id:user.id}});assert.equal(sent,user.id);
  assert.match(ctx.soRows(),/等待对方同意/);assert.doesNotMatch(ctx.soRows(),/已过期/);
});

test('chat uses avatars, gaps between adjacent messages and recomputes separators after loading history',()=>{
  const {ctx}=chat();
  const at=(id,seconds,senderId='peer')=>({...msg(id),senderId,created:new Date(1767200000000+seconds*1000).toISOString()});
  const stamps=()=>ctx.soStream().match(/class="soStamp"/g)?.length;
  ctx.soMerge([at(2,50),at(3,949,'me'),at(4,1849)],'initial');
  assert.equal(stamps(),2);
  ctx.soMerge([at(1,0)],'older');assert.equal(stamps(),2);
  ctx.soMerge([at(5,2750)],'new');assert.equal(stamps(),3);
  assert.equal(ctx.soStream().match(/class="soAvatar"/g).length,5);
  assert.match(ctx.soStream(),/soMine[^]*data-version="self"/);
  assert.doesNotMatch(ctx.soStream(),/我 · |书友 · /);
  const book=ctx.soMessage({...msg(7,'附言'),resource:{format:'epub',id:'r',filename:'溪边.EPUB',size:1024,author:'小林'}});
  assert.match(book,/soBookCard[^]*附言[^]*data-cover="r"[^]*溪边[^]*小林[^]*EPUB · 1 KB/);
  assert.doesNotMatch(book,/溪边.EPUB/);
  assert.doesNotMatch(ctx.soMessage({...msg(8),resource:{format:'file',filename:'笔记.pdf',size:12}}),/soJacket|加入书架/);
});

test('book previews share a request, ignore detached messages and never reuse a previous account’s cover',async()=>{
  const {ctx}=chat();
  const jacket=()=>({dataset:{cover:'resource'},isConnected:true,style:{}});
  let finish,calls=0;
  ctx.acApi=path=>{
    assert.equal(path,'resources/resource/cover');
    calls++;
    return new Promise(resolve=>{finish=resolve;});
  };
  const first=jacket(),second=jacket();
  const pending=Promise.all([ctx.soShowCover(first),ctx.soShowCover(second)]);
  first.isConnected=false;finish({color:'#ba9c65'});await pending;
  assert.equal(calls,1);assert.equal(first.style.backgroundColor,undefined);
  assert.equal(second.style.backgroundColor,'#ba9c65');
  ctx.soSwitchUser();ctx.acSession={id:'other'};
  const third=jacket(),again=ctx.soShowCover(third);
  assert.equal(calls,2);
  ctx.soSwitchUser();ctx.acSession={id:'another'};
  finish({color:'#ba9c65'});await again;
  assert.equal(third.style.backgroundColor,undefined);
});
test('chat list excludes silent friends while contacts remain searchable across refresh',async()=>{
  const {ctx,get}=chat();
  ctx.current='friends';
  ctx.acApi=async()=>({incoming:[],outgoing:[],friends:[
    {id:'a',name:'alice',displayName:'小雨',lastMessage:null},
    {id:'b',name:'bob',displayName:'明月',lastMessage:msg(1,'早上好'),unread:2}
  ]});
  await ctx.soLoadDirectory(get('soGeneration'));
  const box=ctx.document.getElementById('so-directory');
  assert.match(box.innerHTML,/早上好/);assert.match(box.innerHTML,/2 条未读/);
  assert.doesNotMatch(box.innerHTML,/小雨/);
  ctx.soOpenContacts();
  get("soFilter='@ALi'");
  await ctx.soLoadDirectory(get('soGeneration'));
  assert.match(box.innerHTML,/小雨/);assert.doesNotMatch(box.innerHTML,/明月/);
  get("soFilter='月'");ctx.soPaintDirectory();
  assert.match(box.innerHTML,/明月/);assert.doesNotMatch(box.innerHTML,/早上好|小雨/);
  ctx.soOpenRow({dataset:{peer:'b'}});
  assert.equal(get('soChatBack'),'friendList');
  assert.equal(get('soPeer.id'),'b');
});
test('oversize phone files show a dialog without replacing the draft or alerting another chat',async()=>{
  const {ctx}=chat();
  const draft=ctx.soDraft(),dialog=ctx.document.getElementById('so-limit');
  draft.text='读一读';draft.file={id:'book'};
  dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;};
  const tooLarge=Object.assign(Error('文件过大'),{code:'SHARED_FILE_TOO_LARGE'});
  await ctx.soAttach(async()=>{throw tooLarge;},false);
  assert.equal(dialog.open,true);assert.equal(ctx.soBack(),true);assert.equal(dialog.open,false);
  assert.equal(draft.text,'读一读');assert.equal(draft.file.id,'book');assert.equal(draft.busy,false);
  await ctx.soAttach(async()=>{ctx.soOpen({id:'next',name:'另一位'});throw tooLarge;},false);
  assert.equal(dialog.open,false);
});
