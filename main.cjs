const {app,BrowserWindow,dialog,ipcMain,Menu,shell}=require('electron');
const path=require('node:path');
const core=require('./core.cjs');
const storage=require('./storage.cjs');
const reportLibrary=require('./report-library.cjs');
const {reportNaming}=require('./report-naming.js');
const {exportPair}=require('./export.cjs');
const {exportCorrectiveReport}=require('./corrective-report.cjs');
let win,active='',projectName,draftInfo=null,recoveryDraft=null,editingReport=false,catalogDirty=false,dirty=false,closing=false,allowClose=false;
const handle=(name,fn)=>ipcMain.handle(name,(_e,...args)=>fn(...args));
const filter=(template)=>[{name:template?'质检模板':'可编辑报告',extensions:[template?'qctemplate':'qcreport']}];
async function trashDraftItem(target){
 try{await shell.trashItem(target)}
 catch(e){throw Error('无法将草稿移到回收站，请检查目录权限或关闭占用的文件后重试。',{cause:e})}
}
handle('library',core.catalog);
handle('loadTemplate',core.loadTemplate);
handle('updateTemplateMetadata',core.updateTemplateMetadata);
handle('templateDrafts',core.listTemplateDrafts);
handle('trashTemplateDraft',(id,updatedAt)=>core.trashTemplateDraft(id,updatedAt,trashDraftItem));
handle('loadTemplateDraft',core.loadTemplateDraft);
handle('saveTemplateDraft',core.storeTemplateDraft);
handle('publishTemplateDraft',core.publishTemplateDraft);
handle('templateAction',async(id,action)=>{
 if(action==='delete'){
  const template=(await core.catalog()).find(t=>t.id===id);
  if(!template)return null;
  const {response}=await dialog.showMessageBox(win,{type:'warning',message:'删除模板「'+template.name+'」？',detail:'已经保存的报告仍可以打开。',buttons:['删除模板','取消'],defaultId:1,cancelId:1});
  if(response!==0)return null;
 }
 const {id:updatedId,name}=await core.templateAction(id,action);
 return {id:updatedId,name};
});
handle('settings',()=>Object.fromEntries(['headers','products','defects','levels','results'].map(k=>[k,core[k]])));
handle('storage',storage.getStorage);
handle('drafts',storage.listDrafts);
let listedReports=new Set();
handle('reportList',async()=>{
 const result=await reportLibrary.listReports();
 listedReports=new Set(result.reports.map(report=>report.file));
 return result;
});
function requireListedReport(file){
 if(!listedReports.has(file))throw Error('请先刷新验货报告');
 return file;
}
handle('reportOpening',async file=>{
 const {template,meta,products,defects}=await core.open(requireListedReport(file));
 return {template:{name:template.name},meta,products,defects};
});
async function openReportFolder(file){
 const error=await shell.openPath(path.dirname(file));
 if(error)throw Error('无法打开报告文件夹：'+error);
}
handle('openReportFolder',file=>openReportFolder(requireListedReport(file)));
handle('trashDraft',(file,modified)=>storage.trashDraft(file,modified,trashDraftItem));
handle('changeStorage',async()=>{
 const {directory}=await storage.getStorage();
 const choice=await dialog.showOpenDialog(win,{title:'选择默认保存文件夹',defaultPath:directory,properties:['openDirectory','createDirectory']});
 if(choice.canceled)return null;
 return storage.changeStorage(choice.filePaths[0]);
});
handle('reset',(report=false)=>{active='';projectName=undefined;draftInfo=recoveryDraft=null;editingReport=report;dirty=catalogDirty=false});
handle('dirty',(v,scope)=>{dirty=!!v;catalogDirty=dirty&&(scope==='catalog'||scope==='template-draft')});
handle('confirm',async scope=>{
 if(scope==='export'){
  const {response}=await dialog.showMessageBox(win,{
   message:'报告有尚未正式保存的内容，保存后再导出吗？',
   buttons:['保存并导出','取消'],defaultId:0,cancelId:1
  });
  return response===0?'save':'stay';
 }
 const page=scope==='page';
 const choices=page?['keep','save','discard','stay']:['save','discard','stay'];
 const labels={keep:'保留修改并切换',save:'保存并切换',discard:page?'放弃本页修改':'放弃文件修改',stay:'继续编辑'};
 const {response}=await dialog.showMessageBox(win,{message:page?'切换前，如何处理当前页的修改？':'离开前，保存当前文件的修改吗？',buttons:choices.map(key=>labels[key]),defaultId:0,cancelId:choices.length-1});
 return choices[response];
});
handle('read',async file=>{
 if(!file){const d=await dialog.showOpenDialog(win,{filters:[{name:'质检文件',extensions:['qcreport','qctemplate']}],properties:['openFile']});if(d.canceled)return null;file=d.filePaths[0]}
 const data=await core.open(file);
 editingReport=data.kind==='report';active=editingReport?file:'';
 draftInfo=editingReport&&data.draft===true?{key:data.draftKey,name:data.draftName}:null;
 const desiredName=editingReport?reportNaming(data).name:undefined;
 projectName=editingReport&&!draftInfo?data.projectName??desiredName:undefined;
 recoveryDraft=null;
 dirty=catalogDirty=false;
 const renamePending=Boolean(desiredName&&(draftInfo?draftInfo.name!==desiredName:projectName!==desiredName));
 return {data,file,isDraft:Boolean(draftInfo),renamePending};
});
handle('template',async(t,download)=>{
 core.validateTemplate(t);
 if(download){const d=await dialog.showSaveDialog(win,{defaultPath:path.join(app.getPath('desktop'),t.name.replace(/[<>:"/\\|?*]/g,'_')+'.qctemplate'),filters:filter(true)});if(d.canceled)return false;await core.atomic(d.filePath,JSON.stringify(t,null,2))}
 else await core.storeTemplate(t);
 return true;
});
handle('saveProgress',async r=>{
 if(!active||draftInfo||!reportNaming(r).name){
  const source=draftInfo?{file:active,info:draftInfo}:recoveryDraft;
  const saved=await storage.saveDraft(r,source?.file,source?.info);
  active=saved.file;draftInfo=saved.info;recoveryDraft=null;
  return {file:active,isDraft:true,warning:saved.warning,renameFailed:saved.renameFailed,renamePending:saved.renameFailed};
 }
 return saveExistingReport(r);
});
async function saveExistingReport(r,renameExisting=false){
 const original=active;
 try{
  const saved=await storage.saveFinal(r,{existing:original,draftFile:recoveryDraft?.file,projectName,renameExisting});
  active=saved.file;projectName=saved.projectName;
  recoveryDraft=null;
  return {...saved,isDraft:false};
 }catch(e){
  if(!core.writeBlocked(e))throw e;
  recoveryDraft=await storage.saveDraft(r,recoveryDraft?.file,recoveryDraft?.info);
  return {file:original,isDraft:false,recovered:true,warning:'原报告文件无法覆盖。最新修改已存为恢复草稿，请关闭占用文件或确认目录可写后，再点保存报告。\n'+recoveryDraft.file};
 }
}
handle('save',async r=>{
 if(active&&!draftInfo){
  const saved=await saveExistingReport(r,true);
  if(saved.renameFailed)await dialog.showMessageBox(win,{
   type:'warning',
   message:'内容已保存，文件夹改名失败',
   detail:saved.warning.replace(/^内容已保存，文件夹改名失败。/,'')+'\n\n报告位置：'+saved.file,
   buttons:['知道了']
  });
  return saved;
 }
 const saved=await storage.saveFinal(r,{existing:draftInfo?'':active,draftFile:draftInfo?active:''});
 active=saved.file;projectName=saved.projectName;draftInfo=null;
 return saved;
});
async function openExportFolder(file){
 try{await openReportFolder(file);return ''}
 catch(error){return error.message}
}
handle('export',async r=>{
 const files=await exportPair(r,active);
 return {files,folderWarning:await openExportFolder(files[0])};
});
handle('export8D',async r=>{
 if(!active||!editingReport||draftInfo)throw Error('请先正式保存质检报告');
 const file=await exportCorrectiveReport(r,active);
 return {file,folderWarning:await openExportFolder(file)};
});
handle('closeReady',ok=>{
 if(!closing)return;
 closing=false;
 if(ok){allowClose=true;win.close()}
 else confirmClose();
});
function confirmClose(){
 if(dialog.showMessageBoxSync(win,{message:'关闭会放弃未保存的修改。',buttons:['继续编辑','放弃并关闭'],cancelId:0,defaultId:0})===1){
  allowClose=true;win.close();
 }
}
if(!app.requestSingleInstanceLock()){
 app.quit();
}else{
app.on('second-instance',()=>{
 if(!win||win.isDestroyed())return;
 if(win.isMinimized())win.restore();
 win.show();win.focus();
});
app.whenReady().then(()=>{
 Menu.setApplicationMenu(null);
 const icon=path.join(__dirname,'assets',process.platform==='win32'?'qc-checklist.ico':'qc-checklist.png');
 win=new BrowserWindow({width:1280,height:840,minWidth:880,minHeight:620,icon,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',e=>e.preventDefault());
 win.on('close',e=>{
  if(allowClose||!dirty)return;
  e.preventDefault();
  if(closing)return;
  if((editingReport||catalogDirty)&&!win.webContents.isCrashed()){
   closing=true;win.webContents.send('flushBeforeClose');
  }else confirmClose();
 });
 win.loadFile('index.html');
});
app.on('window-all-closed',()=>app.quit());
}
