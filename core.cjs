const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const JSZip = require('jszip');
const {checkpointRules,checkpointContentItems,inspectionTemplateName}=require('./checkpoint.js');
const {imageSize} = require('image-size');
const {getTemplateLibrary}=require('./template-library.cjs');
const {defaultInspectionConclusion,inspectionConclusion}=require('./opening.js');
const headers = ['采购单号','总数量','抽样数量','抽样标准','供应商','客户','质检员','验货开始时间','验货结束时间','验货持续时间','质检员结论','评论'];
const products = ['产品货号','产品名称','颜色','订单数量','客户PO号码','客户产品货号','出货数量','抽样数量','不良产品数','产品信息'];
const defects = ['疵点说明','严重性','评论','受影响产品','受影响数量'];
const levels = ['严重','重要','一般','建议性'];
const results = ['合格','不合格','待定','不适用'];
const check = (ok,msg)=>{if(!ok) throw Error(msg)};
const writeBlocked=e=>['EPERM','EBUSY','EACCES','EROFS'].includes(e?.code);
function unique(rows) {
  check(Array.isArray(rows),'清单格式错误');
  const keys = new Set();
  for(const x of rows){
    check(typeof x.id==='string' && /^[a-zA-Z0-9_-]+$/.test(x.id) && !(x.id in Object.prototype) && !keys.has(x.id),'编号重复或无效');
    keys.add(x.id);
  }
}
function validateTemplate(t,{allowBlankName=false}={}){
  const name=inspectionTemplateName(t);
  check(t?.version===1&&t.kind==='template'&&typeof name==='string'&&(allowBlankName||name.trim()),'质检清单名称或版本无效');
  t.name=name;
  delete t.checklist;
  check(t.status===undefined||['retired','deleted'].includes(t.status),'模板状态无效');
  unique([t]); unique(t.groups);
  unique(t.groups.flatMap(g=>g.items));
  for(const g of t.groups){
    check(typeof g.name==='string','分组名称无效');
    let parent;
    for(const q of g.items){
      q.rules=checkpointRules(q.rules);
      if(q.parentId)check(q.parentId===parent,'二级检查点应紧随所属的一级检查点');
      else parent=q.id;
      check(typeof q.name==='string' && typeof q.description==='string','检查点格式错误'); unique(q.fields);
      for(const f of q.fields) check(['text','check'].includes(f.type) && typeof f.label==='string','字段格式错误');
      if(q.optionGroups!==undefined){
        unique(q.optionGroups);
        const seen=new Set();
        for(const optionGroup of q.optionGroups){
          check(typeof optionGroup.label==='string'&&['single','multi'].includes(optionGroup.mode)&&Array.isArray(optionGroup.fieldIds),'选项组格式无效');
          for(const id of optionGroup.fieldIds){
            check(!seen.has(id)&&q.fields.some(f=>f.id===id),'子项必须是未分组的有效字段：'+id);
            seen.add(id);
          }
        }
      }
      q.optionGroups=checkpointContentItems(q);
      check(q.showReferenceImages===undefined||typeof q.showReferenceImages==='boolean','参考图显示设置无效');
      if(q.referenceImages!==undefined){
        check(Array.isArray(q.referenceImages),'参考图必须是数组');
        for(const image of q.referenceImages){
          check(typeof image?.data==='string'&&['name','caption'].every(k=>image[k]===undefined||typeof image[k]==='string'),'参考图格式无效');
          try{photo(image.data)}catch(e){throw Error(q.name+' 的参考图 '+(image.name||'')+' 无法读取',{cause:e})}
        }
      }
    }
  }
  return t;
}
function blank(t){
  return {kind:'report',version:1,template:structuredClone(validateTemplate(t)),meta:{'质检员结论':defaultInspectionConclusion},products:[],defects:[],answers:{}};
}
function photo(data){
  const bytes=Buffer.from(data,'base64'), dim=imageSize(bytes);
  check(['png','jpg','jpeg'].includes(dim.type),'照片支持 JPG 或 PNG');
  return {type:dim.type==='png'?'png':'jpg',bytes,width:dim.width,height:dim.height};
}
function validate(r){
  check(r?.kind==='report' && r.version===1,'报告版本无效'); validateTemplate(r.template);
  const record=(v,keys)=>{check(v && typeof v==='object' && !Array.isArray(v),'字段格式错误');for(const [k,x] of Object.entries(v))check(keys.includes(k) && ['string','number'].includes(typeof x),'未知字段或无效内容 '+k)};
  if(r.meta&&typeof r.meta==='object'&&!Array.isArray(r.meta)){
    r.meta['质检员结论']=inspectionConclusion(r.meta['质检员结论']);
  }
  record(r.meta,headers);
  for(const [rows,keys] of [[r.products,products],[r.defects,defects]]){check(Array.isArray(rows),'表格格式错误');rows.forEach(v=>{
    if(keys===defects){const {pictures=[],...fields}=v;record(fields,keys);check(Array.isArray(pictures),'瑕疵照片格式错误');pictures.forEach(p=>photo(p.data))}
    else record(v,keys);
  })}
  const points=new Map(r.template.groups.flatMap(g=>g.items.map(q=>[q.id,q])));
  for(const [id,a] of Object.entries(r.answers)){
    const q=points.get(id);check(q,'未知检查点 '+id);
    check(!a.result || results.includes(a.result),'检查结果无效'); check(!a.comment || typeof a.comment==='string','评论格式错误');
    for(const [k,v] of Object.entries(a.values||{})){
      const f=q.fields.find(x=>x.id===k);check(f && (f.type==='check'?typeof v==='boolean':['string','number'].includes(typeof v)),'检查字段无效 '+k);
    }
    for(const g of q.optionGroups||[]){
      check(g.mode!=='single'||g.fieldIds.filter(id=>a.values?.[id]===true).length<=1,q.name+'：'+g.label+'为单选，只能选一项');
    }
    for(const p of a.pictures||[])photo(p.data);
  }
  return r;
}
async function atomic(file,bytes){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,bytes); await fs.rename(temp,file)}finally{await fs.rm(temp,{force:true})}
}
async function templateFiles(){
  const library=await getTemplateLibrary();
  return (await fs.readdir(library)).filter(x=>x.endsWith('.qctemplate')).map(x=>path.join(library,x));
}
function templateEditTime(t,stat){
  return Number.isFinite(Date.parse(t.updatedAt))?t.updatedAt:stat.mtime.toISOString();
}
function templateSummary(t,updatedAt=t.updatedAt){
  return {id:t.id,name:inspectionTemplateName(t),category:String(t.category??''),model:String(t.model??''),status:t.status,
    checkpoints:t.groups.reduce((n,g)=>n+g.items.length,0),updatedAt};
}
async function list(){
  const map=new Map(),files=await templateFiles();
  const templates=await Promise.all(files.map(async file=>{
    const [json,stat]=await Promise.all([fs.readFile(file,'utf8'),fs.stat(file)]);
    const t=validateTemplate(JSON.parse(json));
    t.updatedAt=templateEditTime(t,stat);
    return t;
  }));
  for(const t of templates)map.set(t.id,t);
  return [...map.values()].filter(t=>t.status!=='deleted');
}
const catalogCache=new Map();
async function catalogEntries(){
  const files=await templateFiles(),known=new Set(files);
  for(const file of catalogCache.keys())if(!known.has(file))catalogCache.delete(file);
  const entries=await Promise.all(files.map(async file=>{
    try{
      const stat=await fs.stat(file),cached=catalogCache.get(file);
      if(cached&&cached.mtime===stat.mtimeMs&&cached.ctime===stat.ctimeMs&&cached.size===stat.size)return cached;
      const t=JSON.parse(await fs.readFile(file,'utf8'));
      const summary=templateSummary(t,templateEditTime(t,stat));
      const entry={file,summary,mtime:stat.mtimeMs,ctime:stat.ctimeMs,size:stat.size};
      catalogCache.set(file,entry);
      return entry;
    }catch(e){if(e.code!=='ENOENT')throw e}
  }));
  const byId=new Map();
  for(const entry of entries)if(entry)byId.set(entry.summary.id,entry);
  return [...byId.values()].filter(entry=>entry.summary.status!=='deleted');
}
async function catalog(){return (await catalogEntries()).map(entry=>entry.summary)}
async function loadTemplate(id){
  const entry=(await catalogEntries()).find(entry=>entry.summary.id===id);
  check(entry,'找不到这个模板，请刷新列表');
  const t=validateTemplate(JSON.parse(await fs.readFile(entry.file,'utf8')));
  check(t.id===id&&t.status!=='deleted','模板已变更，请刷新列表');
  t.updatedAt=entry.summary.updatedAt;
  return t;
}
async function storeTemplate(t,{preserveUpdatedAt=false}={}){
  validateTemplate(t);
  const updatedAt=preserveUpdatedAt&&t.updatedAt?t.updatedAt:new Date().toISOString();
  const saved={...t,updatedAt};
  await atomic(path.join(await getTemplateLibrary(),t.id+'.qctemplate'),JSON.stringify(saved,null,2));
  return saved;
}
async function templateDraftPath(id){
  check(typeof id==='string'&&/^[a-zA-Z0-9_-]+$/.test(id),'模板草稿编号无效');
  return path.join(await getTemplateLibrary(),'drafts',id+'.qctemplate');
}
async function storeTemplateDraft(t){
  validateTemplate(t,{allowBlankName:true});
  const saved={...t,updatedAt:new Date().toISOString()};
  await atomic(await templateDraftPath(t.id),JSON.stringify(saved,null,2));
}
async function loadTemplateDraft(id){
  const t=validateTemplate(JSON.parse(await fs.readFile(await templateDraftPath(id),'utf8')),{allowBlankName:true});
  check(t.id===id,'模板草稿编号不一致');
  return t;
}
async function listTemplateDrafts(){
  const templateDraftDirectory=path.join(await getTemplateLibrary(),'drafts');
  let names;
  try{names=await fs.readdir(templateDraftDirectory)}
  catch(e){if(e.code==='ENOENT')return [];throw e}
  const rows=await Promise.all(names.filter(name=>name.endsWith('.qctemplate')).map(async name=>{
    const t=JSON.parse(await fs.readFile(path.join(templateDraftDirectory,name),'utf8'));
    return templateSummary(t);
  }));
  return rows.sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
}
async function trashTemplateDraft(id,updatedAt,trash){
  const file=await templateDraftPath(id);
  try{
    const original=await fs.lstat(file);
    const resolved=await fs.realpath(file);
    const library=await fs.realpath(path.dirname(path.dirname(file)));
    check(original.isFile()&&!path.relative(path.join(library,'drafts',id+'.qctemplate'),resolved),'无法确认模板草稿位置');
    const draft=JSON.parse(await fs.readFile(resolved,'utf8'));
    check(draft.kind==='template'&&draft.id===id,'无法确认这是可删除的模板草稿');
    const current=await fs.lstat(resolved);
    check(typeof updatedAt==='string'&&draft.updatedAt===updatedAt&&current.ctimeMs===original.ctimeMs&&current.mtimeMs===original.mtimeMs,'草稿已变化，请刷新后重试');
    await trash(resolved);
    return true;
  }catch(e){if(e.code==='ENOENT')return false;throw e}
}
async function publishTemplateDraft(t){
  const saved=await storeTemplate(t);
  let warning='';
  try{await fs.rm(await templateDraftPath(t.id),{force:true})}
  catch(e){warning='模板已保存，草稿暂未清理。'+e.message}
  return {updatedAt:saved.updatedAt,warning};
}
async function updateTemplateMetadata(id,changes){
  const t=await loadTemplate(id);
  for(const [key,value] of Object.entries(changes)){
    check(['name','category','model'].includes(key)&&typeof value==='string','模板基本信息无效');
    t[key]=value.trim();
  }
  return templateSummary(await storeTemplate(t));
}
async function templateAction(id,action){
  const t=await loadTemplate(id);
  if(action==='copy'){
    t.id=randomUUID();t.name+=' 副本';delete t.status;
  }else if(action==='restore'){
    delete t.status;
  }else{
    check(['retire','delete'].includes(action),'未知模板操作');
    t.status=action==='retire'?'retired':'deleted';
  }
  await storeTemplate(t,{preserveUpdatedAt:action!=='copy'});
  return t;
}
async function pack(r){
  validate(r);const doc=structuredClone(r), zip=new JSZip();
  for(const a of [...Object.values(doc.answers),...doc.defects])for(const p of a.pictures||[]){
    const img=photo(p.data);p.asset='photos/'+randomUUID()+'.'+img.type;zip.file(p.asset,img.bytes);delete p.data;
  }
  zip.file('report.json',JSON.stringify(doc,null,2));return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
function safeName(value){
  let name=String(value).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,90).replace(/[ .]+$/,'')||'验货报告';
  if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name))name='_'+name;
  return name;
}
async function reserveProject(target){
  const file=path.resolve(target),base=safeName(path.parse(file).name),parent=path.dirname(file);
  await fs.mkdir(parent,{recursive:true});
  for(let i=1;;i++){
    const name=i===1?base:base+' ('+i+')',dir=path.join(parent,name);
    try{await fs.mkdir(dir);return path.join(dir,name+'.qcreport')}
    catch(e){if(e.code!=='EEXIST')throw e}
  }
}
async function saveProject(r,target,existing=false){
  const bytes=await pack({...r,projectLayout:'embedded-v1'});
  const file=existing?path.resolve(target):await reserveProject(target);
  await atomic(file,bytes);
  return file;
}
async function reportArchive(file){
  const zip=await JSZip.loadAsync(await fs.readFile(file));
  const manifest=JSON.parse(await zip.file('report.json').async('string'));
  return {zip,manifest};
}
async function readReportManifest(file){return (await reportArchive(file)).manifest}
async function open(file){
  if(path.extname(file).toLowerCase()==='.qctemplate')return validateTemplate(JSON.parse(await fs.readFile(file,'utf8')));
  check(path.extname(file).toLowerCase()==='.qcreport','请选择 .qcreport 或 .qctemplate 文件');
  const {zip,manifest:r}=await reportArchive(file);
  for(const a of [...Object.values(r.answers),...r.defects])for(const p of a.pictures||[]){p.data=await zip.file(p.asset).async('base64');delete p.asset}
  return validate(r);
}
module.exports={headers,products,defects,levels,results,blank,list,catalog,loadTemplate,storeTemplate,updateTemplateMetadata,listTemplateDrafts,trashTemplateDraft,loadTemplateDraft,storeTemplateDraft,publishTemplateDraft,templateAction,pack,open,atomic,validate,validateTemplate,photo,saveProject,readReportManifest,reserveProject,writeBlocked};

