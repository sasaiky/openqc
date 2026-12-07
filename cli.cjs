const fs=require('node:fs/promises');
const path=require('node:path');
const {COPYFILE_EXCL}=require('node:fs').constants;
const core=require('./core.cjs');
const {requireReportName,saveDraft,saveFinal}=require('./storage.cjs');
const {exportPair,renderInspectionReports}=require('./export.cjs');
const {renderCorrectiveReports}=require('./corrective-report.cjs');
const usage='用法：list | schema ID | fill ID input.json [输出目录] | export report.qcreport | merge 输出目录 report.qcreport [其他报告...]';
async function archiveInputs(project,raw,pictures,materials){
 const directory=path.join(project,'素材');
 await core.atomic(path.join(directory,'填报数据.json'),raw);
 const entries=[
  ...pictures.map(p=>{const image=core.photo(p.data);return {name:p.name||'验货照片.'+image.type,bytes:image.bytes}}),
  ...materials.map(file=>({name:path.basename(file),file}))
 ];
 for(const entry of entries){
  const name=entry.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^\.+|[ .]+$/g,'')||'素材';
  const {name:stem,ext}=path.parse(name);
  for(let i=1;;i++){
   const candidate=path.join(directory,stem.slice(0,70)+(i===1?'':' ('+i+')')+ext.slice(0,12));
   try{
    if(entry.file)await fs.copyFile(entry.file,candidate,COPYFILE_EXCL);
    else await fs.writeFile(candidate,entry.bytes,{flag:'wx'});
    break;
   }catch(e){if(e.code!=='EEXIST')throw e}
  }
 }
}
async function mergeReports(directory,inputs){
 if(!directory||!inputs.length)throw Error(usage);
 const reports=[], seen=new Set();
 for(const input of inputs){
  const file=await fs.realpath(input);
  if(path.extname(file).toLowerCase()!=='.qcreport')throw Error('请选择验货报告项目：'+input);
  if(seen.has(file))throw Error('报告文件重复：'+input);
  seen.add(file);
  const report=await core.open(file);
  try{requireReportName(report)}catch(error){throw Error(path.basename(file)+'：'+error.message,{cause:error})}
  reports.push(report);
 }
 const [inspection,corrective]=await Promise.all([renderInspectionReports(reports),renderCorrectiveReports(reports)]);
 const reserved=await core.reserveProject(path.join(directory,'合并验货报告.qcreport'));
 const folder=path.dirname(reserved);
 const word=path.join(folder,'验货报告合并.docx'),pdf=path.join(folder,'验货报告合并.pdf');
 const correctiveWord=path.join(folder,'8D整改报告合并.docx');
 const created=[];
 try{
  for(const [file,data] of [[word,inspection.doc],[pdf,inspection.pages],...(corrective?[[correctiveWord,corrective.doc]]:[])]){
   await core.atomic(file,data);
   created.push(file);
  }
 }catch(error){
  await Promise.allSettled(created.map(file=>fs.unlink(file)));
  await fs.rmdir(folder).catch(()=>{});
  throw error;
 }
 return {directory:folder,inspection:{count:reports.length,word,pdf},
  corrective:corrective?{count:corrective.count,word:correctiveWord}:null};
}

async function run([cmd,...args]){
 const [id,input,output]=args;
 if(cmd==='merge')return mergeReports(id,args.slice(1));
 if(cmd==='list')return (await core.list()).filter(t=>t.status!=='retired').map(({id,name,category,model})=>({id,name,category,model}));
 if(!['schema','fill','export'].includes(cmd)||!id||(cmd==='fill'&&!input))throw Error(usage);
 if(cmd==='export'){
  let file=path.resolve(id);
  const r=await core.open(file);
  const name=requireReportName(r);
  if(r.draft){
   const saved=await saveFinal(r,{draftFile:file});
   if(saved.warning)console.error(saved.warning);
   try{return [saved.file,...await exportPair(r,saved.file)]}
   catch(e){throw Error('报告及素材已保存：'+saved.file+'\n'+e.message,{cause:e})}
  }else if(r.projectName!==undefined&&r.projectName!==name){
   const saved=await saveFinal(r,{existing:file,renameExisting:true});
   if(saved.warning)console.error(saved.warning);
   file=saved.file;
  }else if(r.projectLayout!=='embedded-v1')file=await core.saveProject(r,file);
  return exportPair(r,file);
 }
 const t=(await core.list()).find(t=>t.id===id);
 if(!t)throw Error('请用 list 查看模板 ID');
 if(cmd==='schema')return {template:t,headers:core.headers,products:core.products,defectPhotos:{pictures:[{path:"照片路径",caption:"图注"}]},defects:core.defects,levels:core.levels,results:core.results};
 if(t.status==='retired')throw Error('此模板已弃用，请选择在用模板');
 const raw=await fs.readFile(input);
 const {materials=[],...values}=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));
 if(!Array.isArray(materials)||materials.some(file=>typeof file!=='string'||!file.trim()))throw Error('materials 应为素材文件路径数组');
 const r=core.blank(t);
 for(const [key,val] of Object.entries(values)){if(!['meta','products','defects','answers'].includes(key))throw Error('未知字段 '+key);r[key]=val}
 for(const [i,defect] of r.defects.entries()){
  const severity=defect['严重性'];
  if(severity&& !core.levels.includes(severity))throw Error('第 '+(i+1)+' 条瑕疵的严重性无效，请使用：'+core.levels.join('、'));
 }
 const pictures=[...Object.values(r.answers),...r.defects].flatMap(a=>a.pictures||[]);
 for(const p of pictures){
 if(p.path){p.name=path.basename(p.path);p.data=(await fs.readFile(path.resolve(path.dirname(input),p.path))).toString('base64');delete p.path}
 }
 const location=output?path.resolve(output):undefined;
 const directory=location?.toLowerCase().endsWith('.qcreport')?path.dirname(location):location;
 const sources=materials.map(file=>path.resolve(path.dirname(input),file));
 const draft=await saveDraft(r,undefined,undefined,{directory,writeMaterials:project=>archiveInputs(project,raw,pictures,sources)});
 return [draft.file];
}
run(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{console.error(e.message);process.exitCode=1});

