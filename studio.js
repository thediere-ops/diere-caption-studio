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
  const dirty=new Map();
  let inflight;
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
  let revision=null, availabilityTimer, lastList='';
  function lineOptions(){
    const parts=current?.parts||[];
    const selector=$('target-line');
    $('line-tools').hidden=!parts.length || Boolean(revision);
    const signature=JSON.stringify(parts.map(({id,text})=>[id,text]));
    if(signature!==lastList){
      const selected=selector.value;
      selector.replaceChildren(...parts.map((line,i)=>new Option((i+1)+' · '+line.text,line.id)));
      if(parts.some(line=>line.id===selected))selector.value=selected;
      lastList=signature;
    }
    clearTimeout(availabilityTimer);
    const line=parts.find(line=>line.id===selector.value);
    const remaining=(line?.availableAt||0)-Date.now();
    $('edit-line').disabled=!line || remaining>0;
    $('edit-line').textContent=remaining>0?'입력 중…':'줄 수정';
    if(remaining>0)availabilityTimer=setTimeout(lineOptions,remaining+10);
  }
  function stamp(page){
    for(const line of page.parts||[])line.availableAt=Date.now()+(line.waitMs||0);
    return page;
  }
  function closeRevision(){
    revision=null;$('revision').hidden=true;lineOptions();
  }
  $('target-line').onchange=lineOptions;
  $('edit-line').onclick=()=>{
    const line=current.parts.find(line=>line.id===$('target-line').value);
    if(!line)return;
    revision={page:current._id,id:line.id,original:line.text};
    $('revision-text').value=line.text;$('revision-note').textContent='';
    $('revision').hidden=false;lineOptions();$('revision-text').focus();
  };
  $('cancel-line').onclick=closeRevision;
  $('save-line').onclick=async()=>{
    const draft=revision;
    if(!draft)return;
    $('save-line').disabled=true;
    try{
      const saved=await api('/revisions/'+draft.page,'PATCH',{id:draft.id,original:draft.original,text:$('revision-text').value});
      receive(saved,{...(inflight?.id===draft.page?inflight.snapshot:{}),...dirty.get(draft.page)});
      if(revision===draft)closeRevision();
      status('수정 저장됨');
    }catch(e){$('revision-note').textContent=e.message;}
    finally{$('save-line').disabled=false;}
  };
  function fitInput(input){
    input.style.height='auto';
    input.style.height=(input.scrollHeight+input.offsetHeight-input.clientHeight)+'px';
  }
  function fitInputs(){
    if(!current || $('studio').hidden)return;
    fitInput($('all-words'));
    fitInput($('words'));
  }
  window.addEventListener('resize',fitInputs);
  function preview(){
    lineOptions();
    const shared=$('all-words');
    const text=combinedText(current);
    if(shared.value!==text)shared.value=text;
    fitInputs();
    const values=typography(current);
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
  function select(p){
    current=p;closeRevision();
    for(const [id,key] of [['words','text'],['size','size'],['align','align'],['name','name']])$(id).value=p[key];
    $('visible').checked=p.visible;nav();preview();
  }
  function receive(remote,local={}){
    stamp(remote);
    let p=pages.find(item=>item._id===remote._id);
    if(!p){pages.push({...remote});nav();return;}
    if((p.revision||0)>(remote.revision||0))return;
    const oldName=p.name;
    Object.assign(p,remote,local);
    if(oldName!==p.name)nav();
    if(p!==current)return;
    for(const [id,key] of [['words','text'],['size','size'],['align','align'],['name','name']]){
      if($(id).value!==String(p[key]))$(id).value=p[key];
    }
    $('visible').checked=p.visible;
    preview();
  }
  async function watch(session){
    let after='';
    while(token===session){
      try{
        const result=await api('/changes?after='+encodeURIComponent(after));
        if(token!==session)return;
        after=result.version;
        for(const page of result.pages)receive(page,{...(inflight?.id===page._id?inflight.snapshot:{}),...dirty.get(page._id)});
      }catch(e){
        if(token!==session)return;
        status(e.message);await new Promise(resolve=>setTimeout(resolve,1200));
      }
    }
  }
  async function flush(){
    if(busy||!dirty.size)return;
    busy=true;
    try{
      while(dirty.size){
        const [id,snapshot]=dirty.entries().next().value;
        inflight={id,snapshot};dirty.delete(id);
        let saved;
        try{saved=await api('/pages/'+id,'PATCH',snapshot);}
        catch(e){dirty.set(id,{...snapshot,...dirty.get(id)});throw e;}
        inflight=null;receive(saved,dirty.get(id));

      }
      status('저장됨');
    }catch(e){status(e.message);clearTimeout(timer);timer=setTimeout(flush,1600);}
    finally{busy=false;inflight=null;}
  }
  function change(key,value){
    const patch={[key]:value};
    if(key==='style')for(const field of Object.keys(controls))patch[field]=null;
    Object.assign(current,patch);preview();if(key==='name')nav();
    dirty.set(current._id,{...dirty.get(current._id),...patch});status('반영 중');flush();
  }
  for(const [id,key] of [['words','text'],['align','align'],['name','name']])$(id).oninput=()=>change(key,$(id).value);
  $('size').oninput=()=>change('size',Number($('size').value));
  $('visible').onchange=()=>change('visible',$('visible').checked);
  names.forEach((name,i)=>{
    const b=document.createElement('button'),s=document.createElement('span');
    s.className='sample s'+i;s.textContent='가나다';b.append(s,name);b.onclick=()=>change('style',i);$('presets').append(b);
  });
  $('add').onclick=async()=>{try{const p=await api('/pages','POST',{});receive(p);select(pages.find(item=>item._id===p._id));$('words').focus();}catch(e){status(e.message);}};
  $('copy').onclick=async()=>{const url=location.origin+'/overlay#'+current._id;try{await navigator.clipboard.writeText(url);status('OBS 주소 복사됨');}catch{prompt('OBS 브라우저 소스 주소',url);}};
  async function load(){
    try{pages=(await api('/pages')).map(stamp);$('login').hidden=true;$('studio').hidden=false;select(pages[0]);status('편집 준비됨');}catch(e){status(e.message);}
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
  window.addEventListener('beforeunload',e=>{if(dirty.size||busy){e.preventDefault();e.returnValue='';}});
  status('편집기 잠김');
}






