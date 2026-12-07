const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const core=require('./core.cjs');
const {reportNaming}=require('./report-naming.js');
const {settingsFile,getStorage}=require('./storage-settings.cjs');
const {copyTemplateLibrary}=require('./template-library.cjs');
async function changeStorage(directory){
 const old=await getStorage();
 await fs.mkdir(directory,{recursive:true});
 await copyTemplateLibrary(directory);
 const previousDirectories=[...new Set([old.directory,...old.previousDirectories])].filter(p=>p!==directory);
 const settings={directory,previousDirectories};
 await core.atomic(settingsFile,JSON.stringify(settings,null,2));
 return settings;
}
async function reportTarget(r,directory){
 const name=requireReportName(r);
 const parent=directory||(await getStorage()).directory;
 return path.join(parent,name+'.qcreport');
}
function requireReportName(r){
 const {name,message}=reportNaming(r);
 if(!name)throw Error(message);
 return name;
}
const draftKeyPattern=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function isDraftPath(file,dir){
 const parts=path.relative(dir,file).split(path.sep);
 if(parts[0]==='..'||path.isAbsolute(parts[0]))return false;
 if(parts.length===1)return path.extname(parts[0]).toLowerCase()==='.qcreport'&&draftKeyPattern.test(path.parse(parts[0]).name);
 return parts.length===2&&parts[1]===parts[0]+'.qcreport';
}
function draftRoots({directory,previousDirectories}){
 return [...new Set([directory,...previousDirectories])].flatMap(dir=>[path.join(dir,'draft'),path.join(dir,'草稿')]);
}
function hasProjectFolder(file){
 return file&&path.basename(path.dirname(file))===path.parse(file).name;
}
async function renameProjectFolder(file,name){
 if(!hasProjectFolder(file))throw Error('当前报告不在独立项目文件夹中');
 const oldName=path.parse(file).name;
 const suffix=oldName.slice(name.length);
 if(oldName===name||(oldName.startsWith(name)&&/^ \(\d+\)$/.test(suffix)))return file;
 const folder=path.dirname(file),parent=await fs.realpath(path.dirname(folder));
 const source=await fs.realpath(folder);
 if(path.dirname(source)!==parent||(await fs.lstat(folder)).isSymbolicLink())throw Error('无法确认原项目文件夹位置');
 const targetFile=await core.reserveProject(path.join(parent,name+'.qcreport'));
 const target=await fs.realpath(path.dirname(targetFile));
 if(path.dirname(target)!==parent)throw Error('无法确认新项目文件夹位置');
 const targetName=path.parse(targetFile).name,moved=[];
 try{
  const entries=await fs.readdir(source,{withFileTypes:true});
  const fileNames=new Map(['.docx','.pdf','.qcreport'].map(ext=>[oldName.toLowerCase()+ext,targetName+ext]));
  const plan=entries.map(entry=>{
   const original=entry.name;
   return {original,replacement:entry.isFile()?fileNames.get(original.toLowerCase())||original:original};
  });
  if(new Set(plan.map(entry=>entry.replacement.toLowerCase())).size!==plan.length)throw Error('新报告名称与项目里的一份文件重名');
  // Check and move the report last so it stays at its original path on most failures.
  const reportEntry=path.basename(file).toLowerCase();
  plan.sort((a,b)=>Number(a.original.toLowerCase()===reportEntry)-Number(b.original.toLowerCase()===reportEntry));
  for(const entry of plan){
   const from=path.join(source,entry.original),to=path.join(target,entry.replacement);
   await fs.rename(from,to);
   moved.push({from,to});
  }
  await fs.rmdir(source);
  return targetFile;
 }catch(e){
  const unreturned=[];
  let savedFile=file;
  for(const entry of moved.reverse()){
   try{await fs.rename(entry.to,entry.from)}
   catch{
    unreturned.push(entry.to);
    if(path.basename(entry.from).toLowerCase()===path.basename(file).toLowerCase())savedFile=entry.to;
   }
  }
  await fs.rmdir(target).catch(()=>{});
  const detail=core.writeBlocked(e)?'文件或文件夹可能正在被占用，请关闭相关窗口后重试。':e.message;
  const recovery=unreturned.length?' 以下文件已保留在新目录：'+unreturned.join('、'):'';
  throw Object.assign(Error(detail+recovery,{cause:e}),{savedFile});
 }
}
async function renameAfterSave(file,name,report,key){
 let renamedFile;
 try{renamedFile=await renameProjectFolder(file,name)}
 catch(e){
  return {file:e.savedFile||file,renameFailed:true,warning:'内容已保存，文件夹改名失败。'+e.message};
 }
 try{await core.saveProject(report,renamedFile,true)}
 catch(e){return {file:renamedFile,warning:'内容已保存且文件夹已改名，命名记录暂未更新。'+e.message}}
 return {file:renamedFile,[key]:report[key]};
}
async function draftVersion(file){
 const paths=[file];
 if(hasProjectFolder(file)){
  const dir=path.dirname(file);
  paths.push(...(await fs.readdir(dir,{recursive:true})).sort().map(name=>path.join(dir,name)));
 }
 const marks=await Promise.all(paths.map(async p=>{
  const stat=await fs.lstat(p);
  return [p,stat.size,stat.mtimeMs,stat.ctimeMs];
 }));
 return JSON.stringify(marks);
}
async function copyDraftContents(source,destination){
 if(!hasProjectFolder(source))return;
 for(const entry of await fs.readdir(path.dirname(source))){
  if(entry===path.basename(source))continue;
  if(entry.toLowerCase()===path.basename(destination).toLowerCase())throw Error('草稿中的素材与新报告同名：'+entry);
  await fs.cp(path.join(path.dirname(source),entry),path.join(path.dirname(destination),entry),{recursive:true,errorOnExist:true,force:false,verbatimSymlinks:true});
 }
}
async function removeProjectFolder(folder,parent){
 const resolved=await fs.realpath(folder),root=await fs.realpath(parent);
 const relative=path.relative(root,resolved);
 if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||relative.includes(path.sep))throw Error('无法确认项目文件夹位置');
 await fs.rm(resolved,{recursive:true,force:true});
}
async function createProject(r,target,source,writeMaterials){
 const bytes=await core.pack({...r,projectLayout:'embedded-v1'});
 const destination=await core.reserveProject(target);
 try{
  await copyDraftContents(source,destination);
  if(writeMaterials)await writeMaterials(path.dirname(destination));
  await core.atomic(destination,bytes);
 }catch(e){
  await removeProjectFolder(path.dirname(destination),path.dirname(target)).catch(()=>{});
  throw e;
 }
 return destination;
}
async function saveDraft(r,file,previous,{directory:override,writeMaterials}={}){
 const {directory,previousDirectories}=await getStorage();
 const parent=override||[directory,...previousDirectories].find(dir=>file&&['draft','草稿'].some(name=>isDraftPath(file,path.join(dir,name))))||directory;
 const draftDirectory=path.join(parent,'draft');
 const name=reportNaming(r).name;
 const key=[previous?.key,r.draftKey].find(k=>typeof k==='string'&&draftKeyPattern.test(k))||randomUUID();
 const report={...r,draft:true,draftKey:key,draftName:name};
 const folderName=name||'未命名草稿_'+key.slice(0,8);
 const target=path.join(draftDirectory,folderName+'.qcreport');
 if(hasProjectFolder(file)&&isDraftPath(file,draftDirectory)){
  const oldName=previous?.name??'';
  await core.saveProject({...report,draftName:oldName},file,true);
  if(name===oldName)return {file,info:{key,name}};
  const result=await renameAfterSave(file,folderName,report,'draftName');
  return {...result,info:{key,name:result.renameFailed?oldName:name}};
 }
 const original=file?await draftVersion(file):null;
 const destination=await createProject(report,target,file,writeMaterials);
 let warning='';
 if(file&&file!==destination){
  try{await removeDraft(file,original)}
  catch(e){warning='新草稿已保存，旧草稿副本暂未清理。'+e.message}
 }
 return {file:destination,info:{key,name},warning};
}
async function saveFinal(r,{existing,draftFile,directory,projectName,renameExisting=false}={}){
 const name=requireReportName(r);
 const appliedName=existing?projectName??r.projectName??name:name;
 const {draft,draftKey,draftName,...report}=r;
 report.projectName=appliedName;
 const original=draftFile?await draftVersion(draftFile):null;
 let file=existing?await core.saveProject(report,existing,true):await createProject(report,await reportTarget(report,directory),draftFile);
 let result={file,projectName:appliedName};
 if(existing&&renameExisting&&appliedName!==name){
  const renamed=await renameAfterSave(file,name,{...report,projectName:name},'projectName');
  result={...result,...renamed};
  file=result.file;
 }
 if(draftFile){
  try{await removeDraft(draftFile,original)}
  catch(e){result.warning=[result.warning,'报告及素材已保存，旧草稿副本暂未清理。'+e.message].filter(Boolean).join('\n')}
 }
 return {...result,renamePending:result.projectName!==name};
}
async function removeDraft(file,original){
 const root=draftRoots(await getStorage()).find(dir=>isDraftPath(file,dir));
 if(!root)return;
 try{
  if((await core.readReportManifest(file)).draft!==true)return;
  if(original&&await draftVersion(file)!==original)throw Error('草稿在保存过程中又有更新');
  if(hasProjectFolder(file))await removeProjectFolder(path.dirname(file),root);
  else await fs.unlink(file);
 }catch(e){if(e.code==='ENOENT')return;throw e}
 if(path.basename(root)==='草稿'){
  try{await fs.rmdir(root)}
  catch(e){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code))throw e}
 }
}
async function listDrafts(){
 const {directory,previousDirectories}=await getStorage(),drafts=[];
 const locations=[directory,...previousDirectories];
 const roots=new Set([...locations.map(dir=>path.join(dir,'draft')),...locations.map(dir=>path.join(dir,'草稿'))]);
 for(const dir of roots){
  let names;
  try{names=await fs.readdir(dir,{withFileTypes:true})}
  catch(e){if(['ENOENT','ENOTDIR'].includes(e.code))continue;throw e}
  for(const entry of names){
   let file=entry.isDirectory()?path.join(dir,entry.name,entry.name+'.qcreport'):path.join(dir,entry.name);
   if((!entry.isFile()&&!entry.isDirectory())||!isDraftPath(file,dir))continue;
   try{
    const stat=await fs.stat(file);
    const report=await core.readReportManifest(file);
    if(report.draft!==true)continue;
    const key=report.draftKey||(draftKeyPattern.test(path.parse(file).name)?path.parse(file).name:undefined);
    if(path.basename(dir)==='草稿'||!hasProjectFolder(file)){
     const existing=key&&drafts.find(item=>item.key===key);
     try{
      if(existing&&existing.modified>=stat.mtimeMs)continue;
      const migrated=await saveDraft(await core.open(file),file,{key});
      file=migrated.file;
     }catch{}
    }
    const name=path.parse(file).name.startsWith('未命名草稿_')||!hasProjectFolder(file)?'未命名草稿 · '+report.template.name:path.parse(file).name;
    drafts.push({file,key,name,order:report.meta['采购单号'],supplier:String(report.meta['供应商']??'').trim(),modified:stat.mtimeMs});
   }catch(e){
    if(e.code!=='ENOENT')drafts.push({file,name:entry.name,modified:0});
   }
  }
 }
 const seen=new Set();
 return drafts.sort((a,b)=>b.modified-a.modified).filter(d=>{
  if(!d.key)return true;
  if(seen.has(d.key))return false;
  seen.add(d.key);return true;
 });
}
async function trashDraft(file,modified,trash){
 const draft=(await listDrafts()).find(item=>item.file===file);
 if(!draft)return false;
 const root=draftRoots(await getStorage()).find(dir=>isDraftPath(file,dir));
 if(!root)throw Error('无法确认草稿位置');
 const resolved=await fs.realpath(file);
 const expected=path.join(await fs.realpath(root),path.relative(root,file));
 if(path.relative(expected,resolved)||(await core.readReportManifest(file)).draft!==true)throw Error('无法确认这是可删除的报告草稿');
 if(draft.modified!==modified||(await fs.stat(file)).mtimeMs!==modified||path.relative(resolved,await fs.realpath(file)))throw Error('草稿已变化，请刷新后重试');
 await trash(hasProjectFolder(file)?path.dirname(resolved):resolved);
 return true;
}
module.exports={getStorage,changeStorage,requireReportName,saveDraft,saveFinal,listDrafts,trashDraft};
