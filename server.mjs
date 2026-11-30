import http from 'node:http';
import { randomUUID, timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(fileURLToPath(import.meta.url));
const hosted = process.env.NODE_ENV === 'production' || Boolean(process.env.MONGODB_URI);
const password = process.env.EDITOR_PASSWORD;
if (hosted && (!password || password.length < 16 || !process.env.MONGODB_URI)) throw Error('Set MONGODB_URI and EDITOR_PASSWORD (16+ characters)');
const port = Number(process.env.PORT || 4318);
const filename = path.join(root,'.captions.json');
const pages = new Map(), streams = new Map(), sessions = new Map();
let collection;
if (hosted) {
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
  if(collection) await collection.replaceOne({_id:page._id},page,{upsert:true});
  else {
    const next = new Map(pages).set(page._id,page);
    await writeFile(filename+'.tmp',JSON.stringify([...next.values()]));
    await rename(filename+'.tmp',filename);
  }
  pages.set(page._id,page);
  for(const stream of streams.get(page._id) || []) stream.write(frame(page));
}
function frame(p) {return 'data: '+JSON.stringify({text:p.text,style:p.style,size:p.size,align:p.align,visible:p.visible})+'\n\n';}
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
  if(req.method==='GET' && ['/','/index.html','/studio.js','/style.css','/overlay'].includes(route)){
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
    res.on('close',()=>{streams.get(id).delete(res);clearInterval(timer);});
    return;
  }
  let body={};
  if(req.method!=='GET'){
    if(!req.headers.origin || req.headers.origin !== (hosted?'https://':'http://')+req.headers.host || req.headers['content-type']!=='application/json')return send(403,{});
    let data='';for await(const chunk of req){data+=chunk.toString('binary');if(data.length>32000)return send(413,{});}
    try{body=JSON.parse(Buffer.from(data,'binary').toString('utf8'));}catch{return send(400,{});}
  }
  if(hosted && req.method==='POST' && route==='/login'){
    const key=req.socket.remoteAddress, prior=errors.get(key);
    if(prior?.until>Date.now() && prior.count>=20)return send(429,{});
    if(!timingSafeEqual(digest(String(body.password)),digest(password))){
      errors.set(key,prior?.until>Date.now()?{...prior,count:prior.count+1}:{count:1,until:Date.now()+60000});return send(401,{});
    }
    errors.delete(key);
    const token=randomBytes(32).toString('hex');sessions.set(token,Date.now()+86400000);
    res.setHeader('Set-Cookie','studio='+token+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400');return send(200,{});
  }
  const token=(req.headers.cookie||'').match(/(?:^|; )studio=([a-f0-9]+)/)?.[1];
  if(hosted && !(sessions.get(token)>Date.now()))return send(401,{});
  if(route==='/pages' && req.method==='GET')return send(200,[...pages.values()]);
  if(route==='/pages' && req.method==='POST'){const p={...fresh(),name:'자막 '+(pages.size+1)};await queue(()=>save(p));return send(201,p);}
  if(route.startsWith('/pages/') && req.method==='PUT'){
    const p=pages.get(route.slice(7));if(!p)return send(404,{});
    const {text,name,style,size,align,visible}=body;
    if(typeof text!=='string'||text.length>2000||typeof name!=='string'||name.length>64||!Number.isInteger(style)||style<0||style>5||!Number.isInteger(size)||size<32||size>160||!['left','center','right'].includes(align)||typeof visible!=='boolean')return send(400,{});
    await queue(()=>save({_id:p._id,text,name,style,size,align,visible}));return send(200,{});
  }
  send(404,{});
}
http.createServer((req,res)=>handle(req,res).catch(err=>{console.error(err.name);if(!res.headersSent)res.writeHead(500);res.end();})).listen(port,hosted?'0.0.0.0':'127.0.0.1',()=>console.log('Caption Studio listening on port '+port));
