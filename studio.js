import {controls,fonts,typography} from './typography.js';
const $=id=>document.getElementById(id);
function combinedText(p){
  let display=p.text;
  if(p.parts){
    const lines=p.parts.map(line=>line.mine?p.text:line.text);
    if(!p.parts.some(line=>line.mine))lines.push(p.text);
    display=lines.filter(line=>line.trim()).join('\n');
  }
  return display;
}
function paint(element,p){
  element.textContent=p.visible?combinedText(p):'';
  element.className='caption s'+p.style;
  const t=typography(p);
  Object.assign(element.style,{
    textAlign:p.align,fontFamily:fonts[t.family][1],fontWeight:t.weight,
    fontStyle:t.italic?'italic':'normal',textDecoration:t.underline?'underline':'none',
    color:t.fill,letterSpacing:t.tracking/100+'em',lineHeight:String(t.leading/100),
    webkitTextStroke:t.stroke/100+'em '+t.edge,
    textShadow:t.offset||t.blur?'0 '+t.offset/100+'em '+t.blur/100+'em '+t.shade:'none'
  });
  element.style.setProperty('--font',(p.size/19.2)+'cqw');
}
if(location.pathname==='/overlay'){
  const id=location.hash.slice(1);
  if(/^[a-f0-9-]{36}$/.test(id)){
    const feed=new EventSource('/live/'+id);
    feed.onmessage=e=>paint(document.querySelector('.caption'),JSON.parse(e.data));
  }
}else{
  let pages=[],current,busy=false,timer,token;
  const pending=[];
  const confirmed=new Map();

  const status=t=>$('status').textContent=t;
  const names=['클래식','허니 골드','민트','로즈','라벤더','시네마'];
  async function api(path,method='GET',data){
    const options={method,headers:{}};
    if(data){options.headers['Content-Type']='application/json';options.body=JSON.stringify(data);}
    if(token)options.headers.Authorization='Bearer '+token;
    const r=await fetch(path,options);
    if(r.status===401){token=null;$('login').hidden=false;$('studio').hidden=true;throw Error('편집 비밀번호를 입력하세요');}
    if(r.status===409)throw Error('수정 중 원문이 바뀌었습니다. 취소 후 최신 줄을 다시 선택하세요.');
    if(r.status===423)throw Error('아직 입력 중인 줄입니다. 잠시 후 다시 저장하세요.');
    if(!r.ok)throw Error('연결을 확인하세요');
    return r.json();
  }
  function nav(){
    $('pages').replaceChildren(...pages.map(p=>{
      const b=document.createElement('button');b.textContent=p.name||'이름 없는 자막';
      b.setAttribute('aria-pressed',p===current);b.onclick=()=>select(p);return b;
    }));
  }
  const panel=$('font-panel');
  for(const [key,spec] of Object.entries(controls)){
    const label=document.createElement('label'),input=document.createElement(spec.options?'select':'input');
    label.htmlFor=input.id='font-'+key;
    label.textContent=spec.label;
    if(spec.options){
      for(const [value,title] of Object.entries(spec.options))input.add(new Option(title,value));
    }else{
      input.type=spec.type||'range';
      if(input.type==='range'){
        Object.assign(input,{min:spec.min,max:spec.max,step:spec.step});
        const output=document.createElement('output');
        output.id='value-'+key;label.append(output);
      }
    }
    input.oninput=()=>change(key,input.type==='checkbox'?input.checked:input.type==='range'?input.valueAsNumber:input.value);
    panel.append(label,input);
  }
  const rows=new Map();
  let wake;
  function fitInput(input){
    input.style.height='auto';
    input.style.height=(input.scrollHeight+input.offsetHeight-input.clientHeight)+'px';
  }
  function isEnter(e){return e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229;}
  function makeRow(id,page){
    const input=document.createElement('textarea');
    input.rows=1;input.maxLength=2000;
    let original=null,saving=false;
    async function save(){
      if(saving || original===null || input.value===original){if(!saving)original=null;return true;}
      const text=input.value;
      saving=true;input.readOnly=true;
      try{
        const saved=await api('/revisions/'+page,'PATCH',{id,original,text});
        original=null;receive(saved);status('수정 저장됨');return true;
      }catch(e){
        $('line-notice').textContent=e.message+' 수정한 문구를 복사하거나 Esc로 최신 내용을 불러오세요.';
        return false;
      }finally{saving=false;if(current?._id===page)renderLines();}
    }
    input.onfocus=()=>{if(!input.readOnly && original===null)original=input.value;};
    input.oninput=()=>{if(original===null)original=input.dataset.source;fitInput(input);};
    input.onblur=save;
    input.onkeydown=async e=>{
      if(e.key==='Escape'){original=null;input.value=input.dataset.source;$('line-notice').textContent='';$('words').focus();}
      if(isEnter(e)){e.preventDefault();if(await save())$('words').focus();}
    };
    $('shared-lines').append(input);
    return {input,update(line,i){
      input.dataset.source=line.text;
      input.readOnly=saving || (!original && line.until>Date.now());
      if(original===null || input.value===original){
        input.value=line.text;
        if(original!==null)original=line.text;
      }
      input.style.order=i;input.setAttribute('aria-label',(i+1)+'번째 자막 줄');
      fitInput(input);
    }};
  }
  function renderLines(){
    if(!current)return;
    clearTimeout(wake);
    const active=new Set(),parts=current.parts||[];
    let next=Infinity,ownOrder=parts.length;
    parts.forEach((line,i)=>{
      if(line.mine){ownOrder=i;return;}
      active.add(line.id);
      if(!rows.has(line.id))rows.set(line.id,makeRow(line.id,current._id));
      rows.get(line.id).update(line,i);
      if(line.until>Date.now())next=Math.min(next,line.until);
    });
    for(const [id,row] of rows)if(!active.has(id)){row.input.remove();rows.delete(id);}
    const words=$('words');
    words.style.order=ownOrder;
    if(words.value!==current.text)words.value=current.text;
    fitInput(words);
    if(Number.isFinite(next))wake=setTimeout(renderLines,Math.max(1,next-Date.now()+5));
  }
  window.addEventListener('resize',renderLines);
  function preview(){
    renderLines();    const values=typography(current);
    for(const [key,spec] of Object.entries(controls)){
      const input=$('font-'+key);
      if(spec.type==='checkbox')input.checked=values[key];
      else if(input.value!==String(values[key]))input.value=values[key];
      if(spec.unit)$('value-'+key).textContent=values[key]+spec.unit;
    }
    $('title').textContent=current.name||'이름 없는 자막';$('px').textContent=current.size+' px';
    paint(document.querySelector('.caption'),current);
    [...$('presets').children].forEach((b,i)=>b.setAttribute('aria-pressed',i===current.style));
  }
  function endRename(restoreFocus=false){
    $('rename-form').hidden=true;
    $('title').hidden=false;
    $('rename').hidden=false;
    if(restoreFocus)$('rename').focus();
  }
  $('rename').onclick=()=>{
    $('page-name').setCustomValidity('');
    $('page-name').value=current.name;
    $('title').hidden=true;
    $('rename').hidden=true;
    $('rename-form').hidden=false;
    $('page-name').select();
    $('page-name').focus();
  };
  $('rename-form').onsubmit=e=>{
    e.preventDefault();
    const name=$('page-name').value.trim();
    if(!name){$('page-name').setCustomValidity('페이지 이름을 입력하세요.');$('page-name').reportValidity();return;}
    if(name!==current.name)change('name',name);
    endRename(true);
  };
  $('page-name').oninput=()=>$('page-name').setCustomValidity('');
  $('page-name').onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();endRename(true);}
    if(e.key==='Enter' && (e.isComposing||e.keyCode===229))e.preventDefault();
  };
  $('cancel-rename').onclick=()=>endRename(true);
  function select(p,refreshNav=true){
    if(current!==p)endRename();
    current=p;
    for(const [id,key] of [['size','size'],['align','align'],['name','name']])if($(id).value!==String(p[key]))$(id).value=p[key];
    $('visible').checked=p.visible;if(refreshNav)nav();preview();
  }
  function project(id){
    const source=confirmed.get(id);
    const p={...source,parts:(source.parts||[]).map(line=>({...line}))};
    for(const op of pending){
      if(op.id!==id)continue;
      const {finishId,...patch}=op.patch;
      if(finishId && p.parts.some(line=>line.id===finishId))continue;
      Object.assign(p,patch);
      if(Object.hasOwn(patch,'text')){
        const at=p.parts.findIndex(line=>line.mine);
        const part={id:finishId||p.parts[at]?.id||'draft',mine:!finishId,text:patch.text};
        if(!patch.text.trim()){if(at>=0)p.parts.splice(at,1);}
        else if(at<0)p.parts.push(part);else p.parts[at]=part;
        if(finishId)p.text='';
      }
    }
    let existing=pages.find(item=>item._id===id);
    if(!existing){pages.push(p);nav();return;}
    const renamed=existing.name!==p.name;
    Object.assign(existing,p);
    if(renamed)nav();
    if(existing===current)select(current,false);
  }
  const removedPages=new Set();
  function receive(remote){
    if(removedPages.has(remote._id))return;
    if(!confirmed.has(remote._id) || confirmed.get(remote._id).revision<=remote.revision){
      for(const line of remote.parts||[])line.until=Date.now()+(line.waitMs||0);
      confirmed.set(remote._id,remote);
    }
    project(remote._id);
  }
  function syncPages(result){
    for(const id of result.removed||[]){
      removedPages.add(id);
      confirmed.delete(id);
    }
    for(const p of result.pages)receive(p);
    const before=pages.length;
    pages=pages.filter(p=>!removedPages.has(p._id));
    if(current && removedPages.has(current._id) && pages.length)select(pages[0]);
    else if(pages.length!==before)nav();
  }
  $('delete-page').onclick=async()=>{
    const selected=current;
    if(!selected)return;
    const name=selected.name||'이름 없는 자막';
    let message='「'+name+'」 페이지를 삭제할까요?\n이 페이지의 자막이 삭제되고 해당 OBS 소스는 비워집니다.';
    if(pages.length===1)message+='\n마지막 페이지를 삭제하면 빈 메인 자막 페이지가 생깁니다.';
    if(!window.confirm(message))return;
    $('delete-page').disabled=true;
    try{
      const result=await api('/pages/'+selected._id,'DELETE',{});
      syncPages(result);status('페이지 삭제됨');
    }catch(e){status(e.message);}
    finally{$('delete-page').disabled=false;}
  };
  async function watch(session){
    let after='';
    while(token===session){
      try{
        const result=await api('/changes?after='+encodeURIComponent(after));
        if(token!==session)return;
        after=result.version;
        syncPages(result);
      }catch(e){
        if(token!==session)return;
        status(e.message);await new Promise(resolve=>setTimeout(resolve,1200));
      }
    }
  }
  async function flush(){
    if(busy||!pending.length||!token)return;
    busy=true;
    try{
      while(pending.length){
        const op=pending[0];
        if(removedPages.has(op.id)){pending.shift();continue;}
        op.sent=true;
        const saved=await api('/pages/'+op.id,'PATCH',op.patch);
        pending.shift();receive(saved);
      }
      status('저장됨');
    }catch(e){status(e.message);clearTimeout(timer);timer=setTimeout(flush,1600);}
    finally{busy=false;}
  }
  function enqueue(patch){
    const id=current._id,last=pending.at(-1);
    if(last && !last.sent && last.id===id && !last.patch.finishId && !patch.finishId)Object.assign(last.patch,patch);
    else pending.push({id,patch});
    project(id);status('반영 중');flush();
  }
  function change(key,value){
    const patch={[key]:value};
    if(key==='style')for(const field of Object.keys(controls))patch[field]=null;
    enqueue(patch);
  }
  $('words').onkeydown=e=>{
    if(!isEnter(e))return;
    e.preventDefault();
    if(e.target.value.trim())enqueue({text:e.target.value,finishId:crypto.randomUUID()});
  };  for(const [id,key] of [['words','text'],['align','align'],['name','name']])$(id).oninput=()=>change(key,$(id).value);
  $('size').oninput=()=>change('size',Number($('size').value));
  $('visible').onchange=()=>change('visible',$('visible').checked);
  names.forEach((name,i)=>{
    const b=document.createElement('button'),s=document.createElement('span');
    s.className='sample s'+i;s.textContent='가나다';b.append(s,name);b.onclick=()=>change('style',i);$('presets').append(b);
  });
  $('add').onclick=async()=>{try{const p=await api('/pages','POST',{});receive(p);select(pages.find(item=>item._id===p._id));$('words').focus();}catch(e){status(e.message);}};
  $('copy').onclick=async()=>{const url=location.origin+'/overlay#'+current._id;try{await navigator.clipboard.writeText(url);status('OBS 주소 복사됨');}catch{prompt('OBS 브라우저 소스 주소',url);}};
  async function load(){
    try{pages=[];for(const page of await api('/pages'))receive(page);$('login').hidden=true;$('studio').hidden=false;select(pages[0]);status('편집 준비됨');}catch(e){status(e.message);}
  }
  let unlocking=false, autoTimer;
  async function unlock(){
    clearTimeout(autoTimer);
    if(unlocking || !$('password').value)return;
    unlocking=true;
    try{
      let browserId=localStorage.getItem('caption-writer');
      if(!browserId){browserId=crypto.randomUUID();localStorage.setItem('caption-writer',browserId);}
      const result=await api('/login','POST',{password:$('password').value,browserId});
      token=result.token;
      $('password').value='';
      if(current){$('studio').hidden=false;$('login').hidden=true;await flush();}
      else await load();
      watch(token);
      $('words').focus();
    }catch{status('비밀번호를 확인하세요');}
    finally{unlocking=false;}
  }
  $('login').onsubmit=e=>{e.preventDefault();unlock();};
  $('password').oninput=()=>{
    clearTimeout(autoTimer);
    if($('password').value.length===5)autoTimer=setTimeout(unlock,130);
  };
  window.addEventListener('beforeunload',e=>{if(pending.length||busy){e.preventDefault();e.returnValue='';}});
  status('편집기 잠김');
}










