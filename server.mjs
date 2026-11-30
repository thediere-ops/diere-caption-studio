import {controls,validSetting} from './typography.js';
import http from 'node:http';
import { randomUUID, timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(fileURLToPath(import.meta.url));
const hosted = process.env.NODE_ENV === 'production' || Boolean(process.env.MONGODB_URI);
const password = process.env.EDITOR_PASSWORD || (!hosted && (await readFile(path.join(root,'.env.editor'),'utf8')).trim());
if (!password) throw Error('Set EDITOR_PASSWORD before starting the editor');
const port = Number(process.env.PORT || 4318);
const storageDir=process.env.CAPTION_DATA_DIR || (hosted?'/data':root);
if(hosted && !process.env.MONGODB_URI && process.env.FLY_APP_NAME){
  const mounts=await readFile('/proc/self/mountinfo','utf8');
  if(!mounts.split('\n').some(line=>line.split(' ')[4]===storageDir))throw Error('Caption volume must be mounted');
}
const filename = path.join(storageDir,'.captions.json');
const pages = new Map(), streams = new Map(), sessions = new Map();
const listeners = new Set();
const removedPages=new Set();
let version = randomUUID();
let collection;
if (process.env.MONGODB_URI) {
  const { MongoClient } = await import('mongodb');
  const client = await new MongoClient(process.env.MONGODB_URI).connect();
  collection = client.db('diere_caption_studio_v1').collection('pages');
  for (const page of await collection.find({}).toArray()) pages.set(page._id,page);
} else {
  try { for (const page of JSON.parse(await readFile(filename,'utf8'))) pages.set(page._id,page); }
  catch (err) { if(err.code !== 'ENOENT') throw err; }
}
const fresh = () => ({_id:randomUUID(),name:'새 자막',text:'',style:0,size:84,align:'center',visible:true});
async function save(page) {
  page.revision=(pages.get(page._id)?.revision || 0)+1;
  if(collection) await collection.replaceOne({_id:page._id},page,{upsert:true});
  else {
    const next = new Map(pages).set(page._id,page);
    await writeFile(filename+'.tmp',JSON.stringify([...next.values()]));
    await rename(filename+'.tmp',filename);
  }
  pages.set(page._id,page);
  version=randomUUID();
  for(const notify of listeners)notify();
  for(const stream of streams.get(page._id) || []) stream.write(frame(page));
}
function linesFor(page){
  return page.lines ?? (page.text ? [{owner:null,text:page.text}] : []);
}
function editorView(page,writer){
  const {lines:stored,commits,...view}=page;
  const lines=linesFor(page);
  view.parts=lines.map(line=>({
    id:lineId(line),mine:line.owner===writer || line.owner===null,text:line.text,
    waitMs:line.owner==='finished'?0:Math.max(0,(line.changedAt||0)+3000-Date.now())
  }));
  view.text=view.parts.find(line=>line.mine)?.text ?? '';
  return view;
}
function lineId(line){
  return line.id || createHash('sha256').update('line:'+(line.owner||'legacy')).digest('hex');
}
function updateLine(page,writer,text){
  const lines=[...linesFor(page)];
  const index=lines.findIndex(line=>line.owner===writer || line.owner===null);
  if(text.trim()){
    const line={owner:writer,text,id:index<0?randomUUID():lineId(lines[index]),changedAt:Date.now()};
    if(index<0)lines.push(line);else lines[index]=line;
  }else if(index>=0)lines.splice(index,1);
  return lines;
}
function frame(p) {return 'data: '+JSON.stringify({text:linesFor(p).map(line=>line.text).join('\n'),style:p.style,size:p.size,align:p.align,visible:p.visible,...Object.fromEntries(Object.keys(controls).map(k=>[k,p[k]]))})+'\n\n';}
if (!pages.size) await save({...fresh(),name:'메인 자막'});
let pending=Promise.resolve();
function queue(fn){const result=pending.then(fn);pending=result.catch(()=>{});return result;}
const digest=s=>createHash('sha256').update(s).digest();
const errors=new Map();
async function handle(req,res){
  const send=(status,value,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(type==='application/json'?JSON.stringify(value):value);};
  if(!hosted && !['localhost','127.0.0.1'].includes((req.headers.host||'').split(':')[0])) return send(403,{});
  const url=new URL(req.url,'http://localhost');
  const route=url.pathname;
  if(req.method==='GET' && ['/','/index.html','/studio.js','/typography.js','/style.css','/overlay'].includes(route)){
    const file=route==='/overlay'?'overlay.html':route==='/'?'index.html':route.slice(1);
    return send(200,await readFile(path.join(root,file)),file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html');
  }
  if(req.method==='GET' && route.startsWith('/live/')){
    const id=route.slice(6), page=pages.get(id);
    if(!page)return send(404,{});
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
    res.write(frame(page));
    if(!streams.has(id)) streams.set(id,new Set());
    streams.get(id).add(res);
    const timer=setInterval(()=>res.write(': ping\n\n'),15000);
    res.on('close',()=>{streams.get(id)?.delete(res);clearInterval(timer);});
    return;
  }
  let body={};
  if(req.method!=='GET'){
    if(!req.headers.origin || req.headers.origin !== (hosted?'https://':'http://')+req.headers.host || req.headers['content-type']!=='application/json')return send(403,{});
    let data='';for await(const chunk of req){data+=chunk.toString('binary');if(data.length>32000)return send(413,{});}
    try{body=JSON.parse(Buffer.from(data,'binary').toString('utf8'));}catch{return send(400,{});}
  }
  if(req.method==='POST' && route==='/login'){
    const key=req.socket.remoteAddress, prior=errors.get(key);
    if(prior?.until>Date.now() && prior.count>=20)return send(429,{});
    if(!timingSafeEqual(digest(String(body?.password ?? '')),digest(password))){
      errors.set(key,prior?.until>Date.now()?{...prior,count:prior.count+1}:{count:1,until:Date.now()+60000});return send(401,{});
    }
    errors.delete(key);
    const token=randomBytes(32).toString('hex');const browserId=typeof body.browserId==='string' && /^[a-f0-9-]{36}$/.test(body.browserId)?body.browserId:randomUUID();
    sessions.set(token,{until:Date.now()+86400000,writer:digest(browserId).toString('hex')});
    return send(200,{token});
  }
  const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!(sessions.get(token)?.until>Date.now()))return send(401,{});
  const writer=sessions.get(token).writer;
  const editorPages=()=>Array.from(pages.values(),p=>editorView(p,writer));
  if(route==='/changes' && req.method==='GET'){
    const reply=()=>{
      cleanup();
      if(!(sessions.get(token)?.until>Date.now()))return send(401,{});
      send(200,{version,pages:editorPages(),removed:[...removedPages]});
    };
    const cleanup=()=>{clearTimeout(timeout);listeners.delete(reply);};
    const timeout=setTimeout(reply,25000);
    if(url.searchParams.get('after')!==version)return reply();
    listeners.add(reply);
    res.on('close',cleanup);
    return;
  }
  if(route==='/pages' && req.method==='GET')return send(200,editorPages());
  if(route==='/pages' && req.method==='POST'){const p={...fresh(),name:'자막 '+(pages.size+1)};await queue(()=>save(p));return send(201,editorView(p,writer));}
  if(route.startsWith('/pages/') && req.method==='DELETE'){
    const id=route.slice('/pages/'.length);
    await queue(async()=>{
      if(!pages.has(id))return;
      const next=new Map(pages);
      next.delete(id);
      const blank=next.size?null:{...fresh(),revision:1,name:'메인 자막'};
      if(blank)next.set(blank._id,blank);
      if(collection){
        if(blank){await collection.insertOne(blank);pages.set(blank._id,blank);}
        await collection.deleteOne({_id:id});
      }else{
        await writeFile(filename+'.tmp',JSON.stringify([...next.values()]));
        await rename(filename+'.tmp',filename);
      }
      pages.delete(id);
      if(blank)pages.set(blank._id,blank);
      removedPages.add(id);
      for(const res of streams.get(id)||[])res.end(frame({...fresh(),visible:false}));
      streams.delete(id);
      version=randomUUID();
      for(const notify of listeners)notify();
    });
    return send(200,{pages:editorPages(),removed:[id]});
  }
  if(route.startsWith('/revisions/') && req.method==='PATCH'){
    const id=route.slice('/revisions/'.length);
    if(typeof body?.text!=='string'||body.text.length>2000||typeof body.original!=='string'||typeof body.id!=='string')return send(400,{});
    const result=await queue(async()=>{
      const page=pages.get(id);
      if(!page)return {status:404};
      const lines=[...linesFor(page)];
      const index=lines.findIndex(line=>lineId(line)===body.id);
      if(index<0 || lines[index].text!==body.original)return {status:409};
      const line=lines[index];
      if(line.owner!=='finished' && Date.now()<(line.changedAt||0)+3000)return {status:423};
      if(body.text.trim())lines[index]={...line,id:lineId(line),text:body.text,changedAt:Date.now()};
      else lines.splice(index,1);
      const next={...page,lines,text:lines.map(item=>item.text).join('\n')};
      await save(next);
      return {status:200,page:editorView(next,writer)};
    });
    return send(result.status,result.page||{});
  }
  if(route.startsWith('/pages/') && ['PATCH','PUT'].includes(req.method)){
    const p=pages.get(route.slice(7));if(!p)return send(404,{});
    if(!body || typeof body!=='object' || Array.isArray(body))return send(400,{});
    const finishId=body.finishId;
    if(finishId!==undefined && (typeof finishId!=='string'||!/^[a-f0-9-]{36}$/.test(finishId)||typeof body.text!=='string'))return send(400,{});
    const keys=['text','name','style','size','align','visible',...Object.keys(controls)];
    const patch=Object.fromEntries(keys.filter(k=>Object.hasOwn(body,k)).map(k=>[k,body[k]]));
    if(Object.keys(controls).some(k=>Object.hasOwn(patch,k) && !validSetting(k,patch[k])))return send(400,{});
    if(!Object.keys(patch).length)return send(400,{});
    const {text,name,style,size,align,visible}=req.method==='PATCH'?{...p,...patch}:patch;
    if((Object.hasOwn(patch,'text') && (typeof text!=='string'||text.length>2000))||typeof name!=='string'||name.length>64||!Number.isInteger(style)||style<0||style>5||!Number.isInteger(size)||size<32||size>160||!['left','center','right'].includes(align)||typeof visible!=='boolean')return send(400,{});
    const updated=await queue(async()=>{
      const latest=pages.get(p._id);
      if(!latest)return null;
      if(finishId && latest.commits?.includes(finishId))return latest;
      const next={...latest,...patch};
      if(Object.hasOwn(patch,'text')){
        next.lines=updateLine(latest,writer,patch.text);
        if(finishId){
          next.lines=next.lines.map(line=>line.owner===writer?{...line,owner:'finished',id:finishId,changedAt:0}:line);
          next.commits=[...(latest.commits||[]).slice(-127),finishId];
        }
        next.text=next.lines.map(line=>line.text).join('\n');
      }
      await save(next);
      return next;
    });
    return updated?send(200,editorView(updated,writer)):send(404,{});
  }
  send(404,{});
}
http.createServer((req,res)=>handle(req,res).catch(err=>{console.error(err.name);if(!res.headersSent)res.writeHead(500);res.end();})).listen(port,hosted?'0.0.0.0':'127.0.0.1',()=>console.log('Caption Studio listening on port '+port));









