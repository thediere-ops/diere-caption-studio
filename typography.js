export const fonts={
  gothic:['맑은 고딕','"Malgun Gothic","Apple SD Gothic Neo",sans-serif'],
  batang:['바탕','Batang,"AppleMyungjo",serif'],
  gungseo:['궁서','Gungsuh,Gungseo,Batang,serif'],
  dotum:['돋움','Dotum,"Malgun Gothic",sans-serif'],
  gulim:['굴림','Gulim,"Malgun Gothic",sans-serif'],
  mono:['고정폭','"D2Coding","GulimChe",monospace']
};
export const controls={
  family:{label:'글꼴',options:Object.fromEntries(Object.entries(fonts).map(([key,[label]])=>[key,label]))},
  weight:{label:'굵기',options:{400:'보통',500:'중간',600:'약간 굵게',700:'굵게',800:'아주 굵게',900:'최대 굵기'}},
  italic:{label:'기울임',type:'checkbox'},
  underline:{label:'밑줄',type:'checkbox'},
  fill:{label:'글자 색',type:'color'},
  tracking:{label:'자간',min:-10,max:30,step:0.5,unit:'%'},
  leading:{label:'줄간격',min:80,max:220,step:1,unit:'%'},
  stroke:{label:'외곽선 두께',min:0,max:18,step:0.1,unit:'%'},
  edge:{label:'외곽선 색',type:'color'},
  shade:{label:'그림자 색',type:'color'},
  blur:{label:'그림자 흐림',min:0,max:40,step:0.5,unit:'%'},
  offset:{label:'그림자 거리',min:0,max:30,step:0.5,unit:'%'}
};
const palettes=[
  ['#ffffff','#12141b','#000000'],['#ffe079','#362005','#000000'],
  ['#b4fff1','#073d41','#063431'],['#ffd8ec','#602644','#000000'],
  ['#ddd1ff','#332555','#2c164e'],['#fff6df','#251f1c','#000000']
];
export function typography(page){
  const i=page.style;
  const [fill,edge,shade]=palettes[i]||palettes[0];
  const values={family:i===5?'batang':'gothic',weight:'900',italic:false,underline:false,fill,edge,shade,tracking:-3.5,leading:128,stroke:i===5?4.5:7.4,blur:i===2?10:i===4?12:8,offset:i===2?4:i===4?5:5.5};
  for(const key of Object.keys(controls))if(page[key]!=null)values[key]=page[key];
  return values;
}
export function validSetting(key,value){
  const c=controls[key];
  if(value===null)return true;
  if(c.options)return typeof value==='string' && Object.hasOwn(c.options,value);
  if(c.type==='color')return typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
  if(c.type==='checkbox')return typeof value==='boolean';
  return Number.isFinite(value) && value>=c.min && value<=c.max;
}
