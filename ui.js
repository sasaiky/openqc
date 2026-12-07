(() => {
'use strict';
const root=xui('mount').get(0);
root.style.setProperty('--report-photo-size',reportPhotoSize+'px');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const picker=createSearchPicker({root,esc});
const uid=()=>crypto.randomUUID();
const reportSections=new Map([['overview','质检报告'],['defects','瑕疵点'],['inspection','验货信息']]);
const templateSettingsPage='template-settings';
const checklistNameHint='请输入中英文名称 / Chinese and English name';
const catalogCollator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const editTimeFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
let templateSort=localStorage.getItem('qc.templateSort')==='edited'?'edited':'category',templateSearch='';
const rememberedDirection=localStorage.getItem('qc.templateSortDirection');
let templateSortDirection=['ascending','descending'].includes(rememberedDirection)?rememberedDirection:defaultSortDirection(templateSort);
const namingHint='填写'+namingFields.join('、')+'后自动命名，验货开始时间只取日期（YYYY-MM-DD）';
const resultTones=new Map([['合格','pass'],['不合格','fail'],['待定','neutral'],['不适用','neutral']]);
function updateResultBadge(id,result){
 const badge=root.querySelector('aside [data-id="'+id+'"] .node-result');
 if(!badge)return;
 const tone=resultTones.get(result);
 badge.dataset.tone=tone||'';
 badge.textContent=tone?result:'';
 badge.hidden=!tone;
}
let screen='records',templates=[],config,t,r,selected='overview',struct=false,libraryMode='records',dirty=false,busy=false,drag=null,bindings=[],timer;
let newReportBack='records';
const group=()=>t.groups.find(g=>g.id===selected || g.items.some(q=>q.id===selected));
const point=()=>group()?.items.find(q=>q.id===selected);
const answer=q=>r.answers[q.id]??={values:{},pictures:[]};
const inlineRemovalLabels=new Map([
 ['removeRow','确认移除'],['removePhoto','确认移除'],['removeDefectPhoto','确认移除'],
 ['removeReference','确认移除'],['removeOptionGroup','确认移除'],['removeField','确认移除'],
 ['clearOption','确认清空'],['trashDraft','确认删除']
]);
const button=(text,action,id='',cls='')=>'<button class="'+cls+(inlineRemovalLabels.has(action)?' catalog-action':'')+'" data-act="'+action+'" data-id="'+esc(id)+'">'+esc(text)+'</button>';
const trashIcon='<svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/></svg>';
function draftActions(id,openAction,label){
 return '<div class="draft-actions"><button type="button" class="catalog-action draft-delete" data-act="trashDraft" data-id="'+esc(id)+'" title="删除草稿" aria-label="删除草稿">'+trashIcon+'</button>'+button(label,openAction,id,'catalog-action')+'</div>';
}
let pendingRemoval;
function cancelRemoval(except){
 if(!pendingRemoval||pendingRemoval.button===except)return;
 const {button,children,attributes}=pendingRemoval;
 pendingRemoval=null;
 button.replaceChildren(...children);
 for(const [key,value] of attributes){
  if(value===null)button.removeAttribute(key);
  else button.setAttribute(key,value);
 }
 button.removeAttribute('data-removal-confirming');
}
function confirmRemoval(button,label,event){
 if(pendingRemoval?.button===button){
  if(event.detail>1)return false;
  cancelRemoval();
  return true;
 }
 cancelRemoval();
 pendingRemoval={button,children:[...button.childNodes],attributes:['title','aria-label'].map(key=>[key,button.getAttribute(key)])};
 button.setAttribute('data-removal-confirming','');
 button.setAttribute('title',label);
 button.setAttribute('aria-label',label);
 button.textContent=label;
 return false;
}
const panel=(title,body)=>'<section class="panel"><h3>'+esc(title)+'</h3>'+body+'</section>';
function toast(s){const el=document.querySelector('#toast');el.textContent=s;clearTimeout(timer);timer=setTimeout(()=>el.textContent='',4500)}
let autoTimer,pendingSave,revision=0,actionPending=false,reportFile='',isDraft=false,recovered=false,saveError=false;
let renamePending=false,renameFailed=false;
let drafts=[],saveDirectory='';
let templateDraft=false,templateDraftSaved=false,templateDraftRows=[];
async function runAction(action){
 if(actionPending||busy)return;
 actionPending=true;
 clearTimeout(autoTimer);
 try{return await action()}finally{actionPending=false;scheduleSave()}
}
function saveProgress(){
 if(pendingSave)return pendingSave;
 if(!dirty||(!r&&!templateDraft))return Promise.resolve(true);
 const snapshot=revision;
 pendingSave=(async()=>{
  try{
   if(templateDraft){
    await qc.saveTemplateDraft(t);templateDraftSaved=true;
   }else{
    const saved=await qc.saveProgress(r);
    reportFile=saved.file;isDraft=saved.isDraft;recovered=Boolean(saved.recovered);
    syncRenameStatus(saved);
    if(saved.warning)toast(saved.warning);
   }
   saveError=false;
   if(revision===snapshot)mark(false);
   return true;
  }catch(err){saveError=true;updateStatus();toast('自动保存失败：'+err.message);return false}
  finally{pendingSave=null;if(revision!==snapshot)scheduleSave()}
 })();
 return pendingSave;
}
async function flushProgress(){
 clearTimeout(autoTimer);
 if(pendingSave)await pendingSave;
 return !dirty||await saveProgress();
}
function scheduleSave(){
 clearTimeout(autoTimer);
 if((r||templateDraft)&&dirty&&!busy&&!actionPending&&!pendingSave)autoTimer=setTimeout(saveProgress,reportFile||templateDraftSaved?900:0);
}
function statusText(){
 if(dirty)return r||templateDraft?(saveError?'自动保存失败':'等待自动保存…'):'有未保存的修改';
 if(templateDraft&&templateDraftSaved)return '模板草稿已保存';
 if(recovered)return '已存恢复草稿，待正式保存';
 if(renameFailed)return '内容已保存，文件夹改名失败';
 if(renamePending)return '内容已保存，文件夹待改名';
 if(r&&reportFile)return isDraft?'草稿已保存':'已同步';
 return '';
}
function updateStatus(){const e=document.querySelector('#status');if(e)e.textContent=statusText()}
function syncRenameStatus(result){
 renamePending=Boolean(result.renamePending);
 renameFailed=Boolean(result.renameFailed||(renameFailed&&renamePending));
}
function mark(v=true){
 if(v&&r&&struct&&!r.templateEdited){
  r.templateEdited=true;
  updateForkButton();
 }
 revision++;dirty=v;qc.dirty(v,templateDraft?'template-draft':undefined);scheduleSave();updateStatus();update8DButton();
}
function bind(obj,k){bindings.push([obj,k]);return ' data-bind="'+(bindings.length-1)+'"'}
function input(obj,k,label=k,type='text',opts=[],placeholder=''){
 const b=bind(obj,k), v=obj[k]??'';
 if(type==='check')return '<label class="check"><input type="checkbox"'+b+(v?' checked':'')+'>'+esc(label)+'</label>';
 let control;
 if(type==='select')control='<select'+b+'>'+opts.map(o=>'<option '+(o===v?'selected':'')+' value="'+esc(o)+'">'+esc(o||'未填写')+'</option>').join('')+'</select>';
 else if(type==='area')control='<textarea'+b+'>'+esc(v)+'</textarea>';
 else control='<input type="'+type+'"'+(type==='number'?' min="0"':'')+b+' value="'+esc(v)+'"'+(placeholder?' placeholder="'+esc(placeholder)+'"':'')+'>';
 return '<label class="field">'+esc(label)+control+'</label>';
}
let widgets=[],forkWidget=null,eightDWidget=null;
function update8DButton(){
 if(!eightDWidget)return;
 const disabled=!r||!reportedDefects(r).length;
 const el=eightDWidget.getRoot().get(0);
 if(el.getAttribute('aria-disabled')===String(disabled))return;
 eightDWidget.setDisabled(disabled);
 el.setAttribute('aria-disabled',String(disabled));
 el.title=disabled?'填写至少一条瑕疵后可生成 8D 报告':'';
}
function updateForkButton(){
 if(!forkWidget)return;
 const disabled=!r.templateEdited;
 forkWidget.setDisabled(disabled);
 const el=forkWidget.getRoot().get(0);
 el.setAttribute('aria-disabled',String(disabled));
 el.title=disabled?'编辑模板并修改内容后，可另存为模板':'';
}
let pageEditing=false;
let previewing=false,lastPage='overview';
let editStart=null;
function pageParts(){
 const parts=[];
 if(selected===templateSettingsPage){
  parts.push([t,['name','category','model']]);
 }else if(point()){
  parts.push([point(),['name','description','fields','optionGroups','referenceImages','showReferenceImages','hidden','photos','rules']]);
 }else if(group())parts.push([group(),['name']]);
 return parts;
}
function snapshotPage(wasDirty){
 return {wasDirty,parts:pageParts().map(([obj,keys])=>({obj,keys,original:structuredClone(Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]])))}))};
}
function rememberEdits(){editStart=snapshotPage(dirty)}
function pageChanged(){
 if(!editStart||!dirty)return false;
 const comparable=v=>JSON.stringify(v,(_k,value)=>value===''?undefined:value);
 return editStart.parts.some(({obj,keys,original})=>keys.some(k=>comparable(obj[k])!==comparable(original[k])));
}
async function canLeave(file=false){
 if(r||templateDraft)return !file||await flushProgress();
 const changed=pageChanged();
 if(!changed&&(!file||!dirty))return true;
 clearTimeout(autoTimer);
 const choice=await qc.confirm(file?'file':'page');
 if(choice==='save')return await save();
 if(choice==='keep')return true;
 if(choice!=='discard'){scheduleSave();return false}
 if(!file){
  for(const {obj,keys,original} of editStart.parts)for(const k of keys){
   if(Object.hasOwn(original,k))obj[k]=structuredClone(original[k]);else delete obj[k];
  }
  mark(editStart.wasDirty);
 }
 return true;
}
let railCollapsed=false;
function applyRailState(){
 const shell=root.querySelector('.dashboard'), toggle=shell.querySelector('.rail-toggle');
 shell.classList.toggle('rail-collapsed',railCollapsed);
 shell.querySelector('.rail').inert=railCollapsed;
 toggle.setAttribute('aria-expanded',String(!railCollapsed));
 toggle.title=railCollapsed?'展开主导航':'收起主导航';
 toggle.setAttribute('aria-label',toggle.title);
}
let renderedTemplate,renderedPage;
let catalogRefresh;
let quickEdit,pendingQuickSave;
const quickFields=['name','category','model'];
function knownCategories(){
 return [...new Set(templates.map(item=>item.category?.trim()).filter(Boolean))].sort(catalogCollator.compare);
}
function supplierNames(){
 const names=[...analysis.supplierNames(),...drafts.map(item=>item.supplier)].filter(Boolean);
 return [...new Set(names)].sort(catalogCollator.compare);
}
function defaultSortDirection(key){return key==='edited'?'descending':'ascending'}
function compareTemplates(a,b){
 const retiredA=a.status==='retired',retiredB=b.status==='retired';
 if(retiredA||retiredB)return Number(retiredA)-Number(retiredB);
 const categoryA=a.category?.trim()||'',categoryB=b.category?.trim()||'';
 if(templateSort==='category'&&Boolean(categoryA)!==Boolean(categoryB))return categoryA?-1:1;
 const valueOrder=templateSort==='edited'?Date.parse(a.updatedAt)-Date.parse(b.updatedAt):catalogCollator.compare(categoryA,categoryB);
 const order=templateSortDirection==='ascending'?valueOrder:-valueOrder;
 return order||catalogCollator.compare(a.name,b.name)||catalogCollator.compare(a.id,b.id);
}
function sortHeader(key,label){
 const sort=templateSort===key?templateSortDirection:'none';
 return '<th aria-sort="'+sort+'"><button type="button" class="catalog-sort" data-sort-key="'+key+'">'+label+
  '<span class="sort-arrows" aria-hidden="true"><span class="sort-up"></span><span class="sort-down"></span></span></button></th>';
}
function sortCatalog(key){
 if(templateSort===key)templateSortDirection=templateSortDirection==='ascending'?'descending':'ascending';
 else{templateSort=key;templateSortDirection=defaultSortDirection(key)}
 localStorage.setItem('qc.templateSort',templateSort);
 localStorage.setItem('qc.templateSortDirection',templateSortDirection);
 for(const button of root.querySelectorAll('[data-sort-key]')){
  button.closest('th').setAttribute('aria-sort',button.dataset.sortKey===key?templateSortDirection:'none');
 }
 renderCatalogRows();
}
function filterCatalog(){
 const rows=root.querySelectorAll('[data-template-text]');
 const terms=templateSearch.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
 let visible=0;
 for(const row of rows){
  row.hidden=row.dataset.templateId!==quickEdit?.id&&!terms.every(term=>row.dataset.templateText.includes(term));
  if(!row.hidden)visible++;
 }
 const empty=root.querySelector('#template-empty');
 if(empty)empty.hidden=visible>0;
}
function renderCatalogRows(){
 const table=root.querySelector('#template-rows');
 if(table){table.innerHTML=catalogRows(libraryMode==='manage');filterCatalog()}
}
function renderCatalogRow(id){
 const selector='[data-template-id="'+CSS.escape(id)+'"]';
 const row=root.querySelector(selector),item=templates.find(t=>t.id===id);
 if(row&&item)row.outerHTML=catalogRow(item,libraryMode==='manage');
 filterCatalog();
 return root.querySelector(selector);
}
function quickInput(key,label,value){
 const hint=key==='name'?' placeholder="'+esc(checklistNameHint)+'"':'';
 return '<input size="1" class="quick-input" data-quick-field="'+key+'" aria-label="'+label+'" value="'+esc(value)+'"'+hint+'>';
}
function quickCategorySelect(value){
 return picker.render({label:'品类',value,options:knownCategories(),attributes:'size="1" class="quick-input" data-quick-field="category"',placeholder:'未分类',clearLabel:'未分类',addLabel:'品类'});
}
function startQuickEdit(id,categoryOnly){
 const item=templates.find(t=>t.id===id);
 if(!item)throw Error('找不到这个模板，请刷新列表');
 const original=Object.fromEntries(quickFields.map(key=>[key,String(item[key]??'').trim()]));
 quickEdit={id,categoryOnly,original,values:{...original}};
 const row=renderCatalogRow(id);
 const control=row.querySelector(categoryOnly?'[data-quick-field="category"]':'[data-quick-field="name"]');
 control.focus({preventScroll:true});
 if(categoryOnly)picker.open(control,{focusSearch:true});
}
function quickChanges(edit=quickEdit){
 return Object.fromEntries(quickFields.map(key=>[key,edit.values[key].trim()]).filter(([key,value])=>value!==edit.original[key]));
}
function finishQuickEdit(cancel=false){
 if(pendingQuickSave)return pendingQuickSave;
 if(!quickEdit)return Promise.resolve(true);
 pendingQuickSave=(async()=>{
  const id=quickEdit.id;
  const changes=quickChanges();
  const changed=!cancel&&Object.keys(changes).length>0;
  const row=root.querySelector('.catalog-editing');
  try{
   if(changed){
    if(changes.name==='')throw Error('质检清单名称不能为空');
    if(row)row.inert=true;
    const saved=await qc.updateTemplateMetadata(id,changes);
    templates=templates.map(item=>item.id===saved.id?saved:item);
    toast('模板已保存');
   }
   quickEdit=null;await qc.dirty(false,'catalog');
   if(changed)renderCatalogRows();else renderCatalogRow(id);
   return true;
  }catch(e){
   if(row)row.inert=false;
   toast('快速编辑未保存。'+e.message);
   return false;
  }
 })().finally(()=>{pendingQuickSave=null});
 return pendingQuickSave;
}
function catalogRow(t,managing){
  const edit=managing&&quickEdit?.id===t.id?quickEdit:null,retired=t.status==='retired';
  const category=t.category?.trim()||'未分类';
  const action=(text,key)=>button(text,key,t.id,'catalog-action');
  const menu=managing?'<details class="template-menu"><summary aria-label="'+esc(t.name)+'的操作" title="更多操作">▾</summary><div>'+action('快速编辑','quickEdit')+action('复制','copyTemplate')+action('删除','deleteTemplate')+action(retired?'恢复使用':'弃用',retired?'restoreTemplate':'retireTemplate')+'</div></details>':'';
  const actions=edit?action('完成','finishQuick')+action('取消','cancelQuick'):action(managing?'编辑模板':'开始填写','choose')+menu;
  const nameCell=edit&&!edit.categoryOnly?quickInput('name','质检清单名称',edit.values.name):'<strong>'+esc(t.name)+'</strong>'+(retired?'<small class="retired-label">已弃用</small>':'');
  const categoryCell=edit?quickCategorySelect(edit.values.category):
   '<span class="catalog-category-name">'+esc(category)+'</span>'+(managing?'<button type="button" class="catalog-category" data-act="quickCategory" data-id="'+esc(t.id)+'" title="修改品类" aria-label="修改'+esc(t.name)+'的品类"><span aria-hidden="true">▾</span></button>':'');
  const modelCell=edit&&!edit.categoryOnly?quickInput('model','适用型号',edit.values.model):esc(t.model);
  const searchText=[t.name,category,t.model].join(' ').toLocaleLowerCase();
  const updated=Number.isFinite(Date.parse(t.updatedAt))?editTimeFormat.format(new Date(t.updatedAt)):'';
  return '<tr class="'+(retired?'catalog-retired ':'')+(edit?'catalog-editing':'')+'" data-template-id="'+esc(t.id)+'" data-template-text="'+esc(searchText)+'"><td>'+nameCell+'</td><td>'+categoryCell+'</td><td>'+modelCell+'</td><td>'+t.checkpoints+'</td><td class="template-time">'+esc(updated)+'</td><td><div class="template-actions">'+actions+'</div></td></tr>';
}
function catalogRows(managing){
 return templates.filter(t=>managing||t.status!=='retired').sort(compareTemplates).map(t=>catalogRow(t,managing)).join('')+
  '<tr id="template-empty" hidden><td colspan="6">没有匹配的模板</td></tr>';
}
function refreshCatalog(){
 if(catalogRefresh)return catalogRefresh;
 catalogRefresh=qc.library().then(items=>{
  if(quickEdit)return;
  const changed=JSON.stringify(templates)!==JSON.stringify(items);
  templates=items;
  if(changed)renderCatalogRows();
 }).catch(e=>toast(e.message)).finally(()=>{catalogRefresh=null});
 return catalogRefresh;
}
function reportHomeHeader(extra=''){
 return '<div class="head"><h1>验货报告</h1><div class="actions">'+extra+button('＋ 新建','newReport','','catalog-action')+'</div></div>'+
  '<nav class="library-tabs" aria-label="验货报告"><button type="button" data-act="records" aria-current="'+(screen==='records'?'page':'false')+'">正式报告</button><button type="button" data-act="drafts" aria-current="'+(screen==='drafts'?'page':'false')+'">草稿</button></nav>';
}
function draw(){
 cancelRemoval();
 picker.close();
 const sameDocument=screen==='edit' && renderedTemplate===t;
 const offsets={
  rail:root.querySelector('.rail')?.scrollTop||0,
  library:screen==='library'?root.querySelector('.workspace')?.scrollTop||0:0,
  list:sameDocument?root.querySelector('aside')?.scrollTop||0:0,
  work:sameDocument && renderedPage===selected?root.querySelector('.work')?.scrollTop||0:0
 };
 for(const w of widgets)w.destroy();widgets=[];forkWidget=eightDWidget=null;
 bindings=[];let body;
 const managing=libraryMode==='manage';
 const libraryTabs='<nav class="library-tabs" aria-label="管理模板"><button data-act="manage" aria-current="'+(screen==='library'?'page':'false')+'">模板</button><button data-act="templateDrafts" aria-current="'+(screen==='library'?'false':'page')+'">草稿</button></nav>';
 const managementActions=button('导入模板','open')+button('＋ 新建模板','new');
 if(screen==='library'){
  const filters='<div class="catalog-filters"><input type="search" id="template-search" aria-label="搜索模板" placeholder="搜索模板名称、品类或型号" value="'+esc(templateSearch)+'"></div>';
  const headers='<th>模板名称</th>'+sortHeader('category','品类')+'<th>适用型号</th><th>检查点</th>'+sortHeader('edited','编辑时间')+'<th>操作</th>';
  const header=managing?'<div class="head"><h1>管理模板</h1><div class="actions">'+managementActions+'</div></div>'+libraryTabs:
   '<div class="head"><h1>选择验货模板</h1>'+button('返回验货报告',newReportBack,'','catalog-action')+'</div>';
  body='<main class="library">'+header+filters+'<table class="catalog"><thead class="xui-uibar"><tr>'+headers+'</tr></thead><tbody id="template-rows">'+catalogRows(managing)+'</tbody></table></main>';
 }
 if(screen==='drafts'){
  const rows=drafts.map(d=>'<tr><td>'+esc(d.name)+'</td><td>'+esc(d.order||'')+'</td><td>'+esc(d.modified?new Date(d.modified).toLocaleString():'')+'</td><td>'+draftActions(d.file,'openDraft','继续填写')+'</td></tr>').join('');
  body='<main class="library">'+reportHomeHeader()+(rows?'<table class="catalog"><thead class="xui-uibar"><tr><th>草稿名称</th><th>采购单号</th><th>最后保存</th><th>操作</th></tr></thead><tbody>'+rows+'</tbody></table>':'<p class="empty-drafts">还没有草稿。开始填写后会自动保存到这里。</p>')+'</main>';
 }
 if(screen==='templateDrafts'){
  const rows=templateDraftRows.map(d=>'<tr><td>'+esc(d.name.trim()||'未命名模板')+'</td><td>'+esc(d.category||'未分类')+'</td><td>'+esc(d.model)+'</td><td class="template-time">'+esc(editTimeFormat.format(new Date(d.updatedAt)))+'</td><td>'+draftActions(d.id,'openTemplateDraft','继续编辑')+'</td></tr>').join('');
  body='<main class="library"><div class="head"><h1>管理模板</h1><div class="actions">'+managementActions+'</div></div>'+libraryTabs+
   (rows?'<table class="catalog"><thead class="xui-uibar"><tr><th>模板名称</th><th>品类</th><th>适用型号</th><th>最后保存</th><th>操作</th></tr></thead><tbody>'+rows+'</tbody></table>':'<p class="empty-drafts">还没有模板草稿。</p>')+'</main>';
 }
 if(screen==='preferences')body='<main class="library preferences-page"><div class="head"><h1>设置</h1></div>'+
  panel('默认保存位置','<p>正式报告保存在此目录。模板与模板草稿在 templates 子文件夹，报告草稿在 draft 子文件夹。</p><div class="storage-path">'+esc(saveDirectory)+'</div>'+button('更改文件夹','chooseStorage'))+
  '<div class="settings-space"><div class="settings-easter-egg" hidden><img src="assets/settings-easter-egg.png" alt="彩蛋" draggable="false"><time datetime="2026-12-03">2026/12/03</time></div></div></main>';
 if(screen==='files')body='<main class="library"><h1>打开文件</h1><section class="drop"><p>将报告或模板拖到此处</p><small>.qcreport　/　.qctemplate</small>'+button('选择文件','open')+'</section></main>';
 if(screen==='records'||screen==='suppliers')body=analysis.view(screen,screen==='records'?reportHomeHeader(button('刷新','analysis-refresh','','catalog-action')):'');
 if(screen==='edit'){
 const structureEditing=struct&&pageEditing;
 const nav=(label,id,cl='',level='')=>{
  const result=id==='overview'?r?.meta['质检员结论']:level?r?.answers[id]?.result:undefined;
  const count=id==='defects'?r?.defects.length:0;
  const tone=count?'neutral':resultTones.get(result);
  const badge=r&&(id==='overview'||id==='defects'||level)?'<small class="node-result" data-tone="'+(tone||'')+'"'+(tone?'':' hidden')+'>'+esc(count||(tone?result:''))+'</small>':'';
  return '<button data-act="select" data-id="'+id+'" class="tree-row '+(level?'xui-uibar xui-uigradient ':'')+(selected===id?'active ':'')+cl+'">'+
   (level&&structureEditing?'<span class="drag-grip" title="拖动排序" aria-hidden="true"></span>':'')+
   '<span class="node-headline">'+badge+'<span class="node-label">'+esc(label)+'</span></span>'+
   (level?'<small class="node-level">'+level+'</small>':'')+'</button>';
 };
 let side='<div class="report-navigation">'+(struct?nav('模板设置',templateSettingsPage,'report-section'):'')+[...reportSections].map(([id,label])=>nav(label,id,'report-section')).join('')+'</div>';
 for(const g of t.groups){
  side+='<section data-sort-group="'+esc(g.id)+'">';
  side+=(struct?nav(g.name,g.id,'group'):'<div class="group">'+esc(g.name)+'</div>');
  for(const q of g.items.filter(q=>struct||(!q.hidden&&!g.items.find(p=>p.id===q.parentId)?.hidden))){
   const inherited=g.items.find(p=>p.id===q.parentId)?.hidden;
   const state=q.hidden?'（已隐藏）':inherited?'（随父项隐藏）':'';
   side+='<div class="'+(state?'muted-point':'')+'" data-point="'+q.id+'" data-parent="'+esc(q.parentId||'')+'" draggable="'+structureEditing+'">'+nav(q.name+state,q.id,'',q.parentId?'二级':'一级')+'</div>';
  }
  if(structureEditing)side+=button('＋ 检查点','addPoint',g.id);
  side+='</section>';
 }
 if(structureEditing)side+=button('＋ 新分组','addGroup');
 const full=selected==='full-preview';
 const modeButton=button(pageEditing?'预览':'退出预览','pageMode');
 const tools=r?modeButton+(full?'':button(struct?'退出模板编辑':'编辑模板','toggle'))+button('另存为模板','fork')+button('导出 Word 和 PDF','export')+button('生成 8D 整改报告','export8D')+button('保存报告','save','','primary')
 :modeButton+(templateDraft?button('保存草稿','saveTemplateDraft'):button('导出模板','download')+button('另存副本','fork'))+button('保存模板','save','','primary');
 body='<div class="layout"><div class="check-column"><button class="check-title" data-act="select" data-id="full-preview" aria-pressed="'+full+'"><span>'+esc(t.name||'未命名模板')+'</span><small>全文预览</small></button><aside aria-label="检查清单">'+side+'</aside></div><div class="work-column"><div class="toolbar">'+tools+'<small id="status" role="status">'+statusText()+'</small>'+button('临时图库','photoLibrary','','toolbar-photo-library')+'</div><div class="work">'+
 (full?fullPreview():selected===templateSettingsPage?templateSettings():reportSections.has(selected)?overview():point()?pointPage():groupPage())+'</div></div></div>';
 }
 const tabs=[['records','验货报告','≣'],['suppliers','供应商分析','▥'],['manage','管理模板','▦'],['files','打开文件','▱'],['preferences','设置','⚙']];
 const nav=tabs.map(([action,label,icon])=>'<button data-act="'+action+'" aria-current="'+(libraryMode===action?'page':'false')+'" class="rail-tab '+(libraryMode===action?'xui-uibar':'')+'"><i aria-hidden="true">'+icon+'</i>'+label+'</button>').join('');
 root.innerHTML='<div class="dashboard"><nav id="main-nav" class="rail xui-uibase" aria-label="主导航">'+nav+'</nav><button type="button" class="rail-toggle xui-uibar" aria-controls="main-nav"></button><div class="workspace">'+body+'</div></div>';
 const settingsSpace=root.querySelector('.settings-space');
 if(settingsSpace){
  let clicks=0;
  settingsSpace.onclick=()=>{
   if(++clicks!==5)return;
   window.getSelection()?.removeAllRanges();
   settingsSpace.firstElementChild.hidden=false;
  };
 }
 root.querySelector('.rail-toggle').onclick=()=>{railCollapsed=!railCollapsed;applyRailState()};
 applyRailState();
 for(const n of root.querySelectorAll('.panel,.drop,aside'))n.classList.add('xui-uibase','xui-uiborder');
 for(const old of root.querySelectorAll('button[data-act]:not(.rail-tab,.tree-row,.check-title,.reference-gallery button,.catalog-action,.catalog-category,.library-tabs button,.analysis-page button)')){
   const w=new xui.UI.Button().setPosition('relative').setWidth('auto').setHeight('auto').setCaption(esc(old.textContent)).render();
   const el=w.getRoot().get(0);Object.assign(el.dataset,old.dataset);
   el.classList.add(...old.classList);old.replaceWith(el);widgets.push(w);
   if(r&&el.dataset.act==='fork'){forkWidget=w;updateForkButton()}
   if(r&&el.dataset.act==='export8D'){eightDWidget=w;update8DButton()}
 }
 for(const n of root.querySelectorAll('input:not([type=checkbox]):not([type=radio]),textarea,select'))n.classList.add('xui-ui-input','xui-uiborder-inset');
 document.querySelector('#toast').classList.add('xui-uibar');
 root.querySelector('.rail').scrollTop=offsets.rail;
 if(screen==='library'){filterCatalog();root.querySelector('.workspace').scrollTop=offsets.library}
 if(screen==='edit'){
  root.querySelector('aside').scrollTop=offsets.list;
  root.querySelector('.work').scrollTop=offsets.work;
 }
 if(!sameDocument||renderedPage!==selected)editStart=null;
 if(screen==='edit'&&!r&&!templateDraft&&pageEditing&&!editStart)rememberEdits();
 renderedTemplate=screen==='edit'?t:null;
 renderedPage=selected;

}
function editableCell(obj,key,label,type='text',opts=[]){
 if(!pageEditing || !obj)return esc(obj?.[key]??'');
 const b=bind(obj,key),v=obj[key]??'',attrs=b+' aria-label="'+esc(label)+'"';
 if(type==='area')return '<textarea'+attrs+'>'+esc(v)+'</textarea>';
 if(key==='result'){
  const legacy=v&&!Object.hasOwn(checkpointResults,v)?'<option disabled selected value="'+esc(v)+'">'+esc(checkpointResultLabel(v,' / '))+'</option>':'';
  return '<select'+attrs+'><option value="" '+(!v?'selected':'')+'>未填写 / Not filled in</option>'+legacy+Object.keys(checkpointResults).map(o=>'<option value="'+o+'" '+(o===v?'selected':'')+'>'+checkpointResultLabel(o,' / ')+'</option>').join('')+'</select>';
 }
 if(type==='select')return '<select'+attrs+'>'+opts.map(o=>'<option value="'+esc(o)+'" '+(o===v?'selected':'')+'>'+esc(o?openingOptionLabel(key,o,' / '):'未填写 / Not filled in')+'</option>').join('')+'</select>';
 if(type==='check')return '<input type="checkbox"'+attrs+(v?' checked':'')+'>';
 return '<input type="'+type+'"'+attrs+' value="'+esc(v)+'">';
}
function photoPlaceholder(label){
 return '<div class="preview-photo"><span aria-hidden="true">＋</span><small>'+esc(label)+'</small></div>';
}
function remainingPhotoSlots(q,filled,filling){
 const rules=checkpointRules(q.rules);
 const missing=Math.max(0,(rules.photo?rules.count:1)-filled);
 if(!missing)return filling?button('＋ 添加照片','photos','','plus'):'';
 return Array.from({length:missing},(_,i)=>{
  const label=rules.photo?'照片 '+(filled+i+1):'现场照片位置';
  return filling?button('＋ '+label,'photos','','plus'):photoPlaceholder(label);
 }).join('');
}
function fullPreview(){
 const pages=[overview(true)];
 for(const g of t.groups){
  const hidden=new Set(g.items.filter(q=>q.hidden).map(q=>q.id));
  for(const q of g.items)if(!q.hidden&&!hidden.has(q.parentId))pages.push(pointPage(q,g));
 }
 return '<div class="full-preview">'+pages.join('')+'</div>';
}
let pendingProduct;
function entryAttrs(key){
 if(!key||!r||struct||!pageEditing)return '';
 return ' data-entry="'+esc(key)+'"';
}
function overview(full=false,report=r,template=t,readOnly=false){
 let controls='';
 const editing=Boolean(!readOnly&&r&&pageEditing&&!struct);
 if(r&&!full&&selected==='overview'&&isDraft){
  controls+='<p class="report-filename"><strong>报告名称</strong><span id="report-name">'+esc(reportNaming(r).name||namingHint)+'</span></p>';
 }
 pendingProduct={};
 function content(c){
  if(c.defectActions!==undefined){
   const i=c.defectActions;
   const sort=(i?button('上移','defectUp',i):'')+(i+1<r.defects.length?button('下移','defectDown',i):'');
   return '<div class="actions defect-heading"><span>'+esc(c.text)+'</span><div class="actions">'+sort+button('移除此瑕疵点','removeRow','defects/'+i)+'</div></div>';
  }
  if(c.action)return button(c.text,c.action,c.id);
  if(c.style==='photo'){
   if(c.addPhoto)return button('＋ 添加照片','defectPhotos',c.defect,'preview-photo');
   if(c.photoPlaceholder)return photoPlaceholder('照片位置');
   if(!c.picture)return '';
   const p=c.picture;
   return '<img alt="瑕疵照片" src="data:image/'+(p.data.startsWith('/9j/')?'jpeg':'png')+';base64,'+esc(p.data)+'">'+(editing?input(p,'caption','图注')+button('移除照片','removeDefectPhoto',c.defect+'/'+c.index):esc(p.caption));
  }
  if(editing&&c.key&&!c.obj)c={...c,obj:pendingProduct};
  if(!editing||!c.obj||!c.key){
   if(!c.text&&c.key)return '<span class="preview-field">待填'+esc(c.key)+'</span>';
   return esc(c.text);
  }
  const opts=c.key==='严重性'?['',...config.levels]:c.key==='质检员结论'?config.results:null;
  if(c.key==='产品信息'&&c.obj[c.key]==null)return '<input aria-label="产品信息"'+bind(c.obj,c.key)+' value="'+esc(c.text)+'">';
  if(c.key==='供应商')return picker.render({label:'供应商',value:c.obj[c.key],options:supplierNames(),attributes:bind(c.obj,c.key)+' required',placeholder:'选择或输入供应商',addLabel:'供应商'});
  if(namingFields.includes(c.key)){
   const isDate=c.key==='验货开始时间';
   const value=isDate?inspectionDateTime(c.obj[c.key])?.input:c.obj[c.key];
   return '<input required type="'+(isDate?'datetime-local':'text')+'" aria-label="'+c.key+'"'+bind(c.obj,c.key)+' value="'+esc(value)+'">';
  }
  return editableCell(c.obj,c.key,c.key,opts?'select':['评论','疵点说明'].includes(c.key)?'area':/数量|不良产品数/.test(c.key)?'number':'text',opts||[]);
 }
 const opening=openingRows(template,report,editing,!report&&(full||selected==='defects')),defectsStart=opening.findIndex(row=>row[0].sectionId==='defects');
 const inspectionStart=opening.findIndex(row=>row[0].sectionId==='inspection');
 const rows=full?opening:selected==='overview'?opening.slice(0,defectsStart-1):selected==='defects'?opening.slice(defectsStart,inspectionStart):opening.slice(inspectionStart);
 if(selected==='inspection'&&editing)rows.push([{span:6,style:'control',text:'＋ 添加产品',action:'addRow',id:'products'}]);
 function openingEntry(c){
  if(!c.key||c.obj===t)return '';
  const index=r?r.defects.indexOf(c.obj):-1;
  return index>=0?'defect-'+index+'-'+c.key:'field-'+Math.max(0,r?.products.indexOf(c.obj)??0)+'-'+c.key;
 }
 function openingCell(c){
  const index=c.removeProduct;
  const classes=c.style+(index===undefined?'':' product-row-end');
  const remove=index===undefined?'':'<button type="button" class="catalog-action product-remove" data-act="removeRow" data-id="products/'+index+'" title="移除此产品" aria-label="移除第 '+(index+1)+' 条产品">'+trashIcon+'</button>';
  const photo=c.style==='photo'?' data-defect-photo="'+c.defect+'"':'';
  return '<td colspan="'+c.span+'" class="'+classes+'"'+photo+entryAttrs(openingEntry(c))+'>'+content(c)+remove+'</td>';
 }
 return controls+'<article class="report-sheet"><table class="opening"><colgroup>'+'<col>'.repeat(6)+'</colgroup><tbody>'+rows.map(row=>'<tr>'+row.map(openingCell).join('')+'</tr>').join('')+'</tbody></table></article>';
}
const analysis=createAnalysisView({esc,root,draw,picker,renderReport:report=>overview(true,report,report.template,true),editReport:read});
root.addEventListener('submit',event=>{
 if(event.target.id!=='analysis-filters')return;
 event.preventDefault();
 analysis.filter(event.target);
});
function templateSettings(){
 const fields=[['name','质检清单名称'],['category','产品品类'],['model','适用型号']];
 if(!pageEditing)return panel('模板设置','<dl class="template-properties">'+fields.map(([key,label])=>'<div><dt>'+label+'</dt><dd>'+esc(t[key]||'未设置')+'</dd></div>').join('')+'</dl>');
 const category='<div class="field">产品品类'+picker.render({label:'产品品类',value:t.category,options:knownCategories(),attributes:bind(t,'category'),placeholder:'选择或输入品类',clearLabel:'未分类',addLabel:'品类'})+'</div>';
 return panel('模板设置',input(t,'name','质检清单名称','text',[],checklistNameHint)+category+input(t,'model','适用型号'));
}
function groupPage(){const g=group();return panel('检查分组',editableCell(g,'name','分组名称')+(pageEditing?button('＋ 添加检查点','addPoint',g.id):''))}
const imageSource=p=>'data:image/'+(p.data.startsWith('/9j/')?'jpeg':'png')+';base64,'+esc(p.data);
const photoLibrary=createPhotoLibrary({
 esc,imageSource,zoom:showReference,confirmRemoval,cancelRemoval,
 photosInDocument:()=>[
  ...[...Object.values(r?.answers||{}),...(r?.defects||[])].flatMap(item=>item.pictures||[]),
  ...(t?.groups||[]).flatMap(group=>group.items.flatMap(point=>point.referenceImages||[]))
 ]
});
function referenceGallery(q,editing){
 const pictures=q.referenceImages||[];
 if(!editing&&!pictures.length)return '';
 const items=pictures.map((p,i)=>{
  const label=p.caption||p.name||'参考图 '+(i+1);
  const remove=editing?'<button type="button" class="reference-remove" data-act="removeReference" data-id="'+i+'" aria-label="移除参考图 '+esc(label)+'" title="移除参考图">×</button>':'';
  const dragAttrs=editing?' draggable="true" data-photo="'+i+'"':'';
  return '<figure'+dragAttrs+'><div class="reference-picture"><button type="button" data-act="viewReference" class="reference-thumb" aria-label="放大 '+esc(label)+'"'+(editing?' title="点击放大，拖动排序"':'')+'><img draggable="false" src="'+imageSource(p)+'" alt="'+esc(label)+'"></button>'+remove+'</div>'+
   (editing?input(p,'caption','参考图图注'):'<figcaption>'+esc(label)+'</figcaption>')+'</figure>';
 }).join('');
 const add=editing?'<button type="button" class="reference-slot" data-act="addReference" aria-label="添加参考图" title="添加参考图">＋</button>':'';
 return '<section class="reference-section"><h3>参考图</h3><div class="reference-gallery">'+items+add+'</div></section>';
}
function showReference(thumb,image=thumb.querySelector('img')){
 const dialog=document.createElement('dialog');
 dialog.className='reference-dialog';
 dialog.setAttribute('aria-label',image.alt);
 const preview=image.cloneNode();
 preview.loading='eager';
 dialog.append(preview);
 dialog.addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{dialog.remove();thumb.focus()},{once:true});
 document.body.append(dialog);dialog.showModal();
}
function contentTitle(c,editing){
 if(!editing)return esc(c.text);
 const {item,choiceCount}=c,[zh,en]=checkpointNameParts(item.label);
 const mode=choiceCount>1?'<label class="field">选择方式<select data-option-mode="'+esc(item.id)+'"><option value="single" '+(item.mode==='single'?'selected':'')+'>单选</option><option value="multi" '+(item.mode==='multi'?'selected':'')+'>多选</option></select></label>':'';
 return '<div class="content-title-editor" data-content-title="'+esc(item.id)+'"><label class="field">中文<input data-content-language="zh" aria-label="检查项中文名称" value="'+esc(zh)+'"></label>'+
  '<label class="field">English<input data-content-language="en" aria-label="检查项英文名称" value="'+esc(en)+'"></label>'+mode+
  '<div class="content-actions">'+button('＋ 添加子项','addOption',item.id)+button('移除此项','removeOptionGroup',item.id)+'</div></div>';
}
function contentOption(c,q,a,editing,filling){
 const {field,item,label,choiceCount}=c;
 if(!field)return '';
 if(editing){
  return '<label class="field">子项名称<input type="text"'+bind(field,'label')+' value="'+esc(label)+'"></label>'+
   '<div class="content-actions"><select aria-label="子项类型"'+bind(field,'type')+'><option value="text" '+(field.type==='text'?'selected':'')+'>填写值</option><option value="check" '+(field.type==='check'?'selected':'')+'>勾选项</option></select>'+button('移除','removeField',field.id)+'</div>';
 }
 if(field.type==='text')return filling?(label?'<span>'+esc(label)+'</span>':'')+editableCell(a.values,field.id,label||item.label||'填写值'):esc(c.text);
 const single=item.mode==='single'&&choiceCount>1;
 const attrs=filling?' data-choice="'+esc(field.id)+'" data-option-group="'+esc(item.id)+'"':' disabled';
 const control='<label class="content-choice"><input type="'+(filling&&single?'radio':'checkbox')+'" name="'+esc(q.id+':'+item.id)+'" aria-label="'+esc(label||item.label||'勾选项')+'"'+attrs+(a.values?.[field.id]===true?' checked':'')+'>'+esc(label)+'</label>';
 return control+(c.firstChoice&&single&&filling?button('清空选择','clearOption',item.id):'');
}
function pointPage(q=point(),g=group()){
 const editingStructure=pageEditing&&struct,filling=pageEditing&&r&&!struct;
 const showReferences=q.showReferenceImages??Boolean(q.referenceImages?.length);
 const a=filling?answer(q):r?.answers[q.id]||{};
 if(filling){a.values??={};a.pictures??=[]}
 function content(c){
  if(c.role==='content-title')return contentTitle(c,editingStructure);
  if(c.role==='content-option')return contentOption(c,q,a,editingStructure,filling);
  if(editingStructure){
   if(c.role==='name'){
    const [zh,en]=checkpointNameParts(q.name);
    return '<label class="field">中文<input data-lang="zh" aria-label="检查点中文名称" value="'+esc(zh)+'"></label><label class="field">English<input data-lang="en" aria-label="检查点英文名称" value="'+esc(en)+'"></label>';
   }
   if(c.role==='description')return editableCell(q,'description','检查点说明','area');
  }
  if(filling){
   if(c.role==='result')return editableCell(a,'result','检查结果','select');
   if(c.role==='comment'||c.role==='score')return editableCell(a,c.role,c.role==='score'?'评分':'检查点评论',c.role==='score'?'number':'area');
  }
  if((!r||(!struct&&selected!=='full-preview'))&&!c.text){
   const hint={description:'检查点说明',comment:'评论',score:'评分'}[c.role];
   if(hint)return '<span class="preview-field">待填'+hint+'</span>';
  }
  return esc(c.text);
 }
 const rows=checkpointRows(g,q,a,editingStructure).map(row=>'<tr>'+row.map(c=>{
  const entry=c.field?'value-'+c.field.id:['result','comment','score'].includes(c.role)?c.role:'';
  return '<td colspan="'+c.span+'" class="'+(!c.role&&c.span===1?'caption':c.role)+'"'+entryAttrs(entry)+'>'+content(c)+'</td>';
 }).join('')+'</tr>');
 let b='<article class="report-sheet"><h2>检查点 (Checkpoints)</h2><table class="report-grid"><colgroup>'+('<col>'.repeat(6))+'</colgroup><tbody>'+rows.join('')+'</tbody></table>';
 if(editingStructure)b+=button('＋ 添加一行','addContentItem','','insert-row');
 if(showReferences)b+=referenceGallery(q,editingStructure);
 if(q.photos!==false){
  b+='<h3>现场照片</h3><div class="photos">'+(a.pictures||[]).map((p,i)=>'<article draggable="'+!!filling+'" '+(filling?'data-photo="'+i+'"':'')+'><img draggable="false" alt="现场照片" src="data:image/'+(p.data.startsWith('/9j/')?'jpeg':'png')+';base64,'+esc(p.data)+'">'+(filling?input(p,'caption','图注')+button('移除','removePhoto',i):esc(p.caption))+'</article>').join('')+remainingPhotoSlots(q,a.pictures?.length||0,filling)+'</div>';
 }
 b+='</article>';
 if(editingStructure){
  q.rules??={};
  const referenceToggle='<label class="check"><input type="checkbox" data-reference-toggle'+bind(q,'showReferenceImages')+(showReferences?' checked':'')+'>显示参考图</label>';
  b+='<section class="sheet-settings" aria-label="检查点设置">'+
   '<div class="settings-row"><strong>页面显示</strong><div>'+input(q,'hidden','隐藏此检查点','check')+referenceToggle+input(q,'photos','显示照片区','check')+input(q.rules,'score','显示评分栏','check')+'</div></div>'+
   '<div class="settings-row"><strong>填写要求</strong><div>'+input(q.rules,'comment','需要评论','check')+input(q.rules,'photo','需要拍照','check')+'<fieldset class="photo-quota" '+(q.rules.photo?'':'disabled')+'>'+input(q.rules,'count','要求张数','number')+'</fieldset>'+'</div></div></section>';
 }
 return b;
}
async function enter(data,{draft=false,savedDraft=false}={}){
 const report=data.kind==='report';
 await qc.reset(report);
 reportFile='';isDraft=report;recovered=saveError=renamePending=renameFailed=false;
 r=report?data:null;t=r?r.template:data;struct=!r;
 templateDraft=draft;templateDraftSaved=savedDraft;
 previewing=false;pageEditing=true;screen='edit';selected=lastPage=r?'overview':templateSettingsPage;mark(false);draw();
}
async function read(file,origin='files'){
 if(busy)return;
 if(quickEdit&&!await finishQuickEdit())return;
 if(!await canLeave(true))return;
 const obj=await qc.read(file);if(!obj){scheduleSave();return}
 isDraft=obj.isDraft;recovered=saveError=renameFailed=false;renamePending=obj.renamePending;
 const data=obj.data;libraryMode=origin;r=data.kind==='report'?data:null;t=r?r.template:data;
 reportFile=r?obj.file:'';
 templateDraft=templateDraftSaved=false;
 if(!r){t.id=uid();delete t.status;toast('已导入为独立模板，保存后加入模板库')}
 struct=!r;previewing=false;pageEditing=true;screen='edit';selected=lastPage=r?'overview':templateSettingsPage;mark(!r);draw();
}
async function save(output){
 if(busy)return;
 if(r){
  const naming=reportNaming(r);
  if(!naming.name){
   selected='overview';struct=false;previewing=false;pageEditing=true;draw();
   const key=naming.invalidDate?'验货开始时间':naming.missing[0];
   const fields=[...root.querySelectorAll('input[aria-label="'+key+'"]')];
   (fields.find(input=>!input.value.trim())||fields[0])?.focus();
   toast(naming.message);return false;
  }
 }
 clearTimeout(autoTimer);busy=true;root.inert=true;
 try{if(pendingSave)await pendingSave;
 if(r){
  const saved=await qc.save(r),{file:f,warning,recovered:inRecovery}=saved;
  recovered=Boolean(inRecovery);
  if(recovered){saveError=false;mark(false);toast(warning);return false}
  syncRenameStatus(saved);
  reportFile=f;isDraft=false;delete r.draft;delete r.draftKey;delete r.draftName;saveError=false;mark(false);
  root.querySelector('.report-filename')?.remove();
  if(output){
   try{
    const corrective=output==='8d';
    const exported=await (corrective?qc.export8D(r):qc.export(r));
    const message=corrective?'已生成 8D 整改报告':'已保存报告、Word 和 PDF';
    toast([message,corrective?exported.file:f,warning,exported.folderWarning].filter(Boolean).join('\n'));
   }
   catch(err){toast('项目已保存，导出未完成。\n'+err.message+(warning?'\n'+warning:''))}
  }else toast('已保存\n'+f+(warning?'\n'+warning:''));
 }else{
  if(templateDraft){
   const saved=await qc.publishTemplateDraft(t);
   t.updatedAt=saved.updatedAt;templateDraft=templateDraftSaved=false;
   mark(false);draw();toast(saved.warning||'已保存到模板库');
  }else{
   await qc.template(t,false);mark(false);if(editStart)rememberEdits();toast('已保存到模板库');
  }
  await refreshCatalog();
 }
 return true}finally{busy=false;root.inert=false}
}
async function saveTemplateDraft(){
 if(busy)return;
 clearTimeout(autoTimer);busy=true;root.inert=true;
 try{
  if(pendingSave)await pendingSave;
  await qc.saveTemplateDraft(t);
  templateDraftSaved=true;saveError=false;mark(false);toast('模板草稿已保存');
 }finally{busy=false;root.inert=false}
}
async function act(action,id){
 if(action.startsWith('analysis-'))return analysis.run(action,id);
 if((action==='select'&&id!==selected)||['addGroup','addPoint','toggle'].includes(action)){
  if(!await canLeave())return;
  if(action==='toggle')editStart=null;
 }
 switch(action){
 case 'manage':case 'newReport':case 'files':case 'drafts':case 'templateDrafts':case 'preferences':case 'records':case 'suppliers':{
  const catalog=action==='manage'||action==='newReport';
  const mode=action==='drafts'||action==='newReport'?'records':action==='templateDrafts'?'manage':action;
  if(catalog&&screen==='library'){
   if(libraryMode===mode)return;
   libraryMode=mode;draw();void refreshCatalog();return;
  }
  if(!await canLeave(true))return;
  if(action==='newReport')newReportBack=screen==='drafts'?'drafts':'records';
  if(action==='records')await Promise.all([analysis.refresh(),qc.drafts().then(items=>{drafts=items})]);
  if(action==='drafts')drafts=await qc.drafts();
  if(action==='templateDrafts')templateDraftRows=await qc.templateDrafts();
  if(action==='preferences')saveDirectory=(await qc.storage()).directory;
  if(action==='suppliers')await analysis.refresh();
  await qc.reset();r=t=null;templateDraft=templateDraftSaved=false;mark(false);libraryMode=mode;
  screen=catalog?'library':action;
  if(catalog)void refreshCatalog();
  break;
 }
 case 'choose':{const tpl=await qc.loadTemplate(id);if(libraryMode!=='manage'&&tpl.status==='retired'){toast('这个模板已弃用');void refreshCatalog();return}return enter(libraryMode==='manage'?tpl:{version:1,kind:'report',template:tpl,meta:{'质检员结论':defaultInspectionConclusion},products:[],defects:[],answers:{}})}
 case 'openDraft':return read(id,'records');
 case 'trashDraft':{
  let removed;
  if(screen==='templateDrafts'){
   removed=await qc.trashTemplateDraft(id,templateDraftRows.find(d=>d.id===id)?.updatedAt);
   templateDraftRows=await qc.templateDrafts();
  }else{
   removed=await qc.trashDraft(id,drafts.find(d=>d.file===id)?.modified);
   drafts=await qc.drafts();
  }
  toast(removed?'草稿已移到回收站':'这份草稿已从列表移除');
  break;
 }
 case 'chooseStorage':{
  const choice=await qc.changeStorage();
  if(!choice)return;
  saveDirectory=choice.directory;break;
 }
 case 'quickEdit':case 'quickCategory':startQuickEdit(id,action==='quickCategory');return;
 case 'finishQuick':case 'cancelQuick':return finishQuickEdit(action==='cancelQuick');
 case 'copyTemplate':case 'deleteTemplate':case 'retireTemplate':case 'restoreTemplate':{
  const operation=action.replace('Template','');
  const updated=await qc.templateAction(id,operation);
  if(!updated)return;
  templates=await qc.library();
  toast({copy:'已创建副本：'+updated.name,delete:'已删除模板',retire:'已弃用模板',restore:'模板已恢复使用'}[operation]);
  break;
 }
 case 'new':return enter({kind:'template',version:1,id:uid(),name:'',category:'',model:'',groups:[]},{draft:true});
 case 'openTemplateDraft':return enter(await qc.loadTemplateDraft(id),{draft:true,savedDraft:true});
 case 'open':return read();
 case 'select':
  if(id==='full-preview'&&selected!==id)lastPage=selected;
  selected=id;pageEditing=!previewing&&id!=='full-preview';break;
 case 'pageMode':
  if(selected==='full-preview'){selected=lastPage;previewing=false}
  else previewing=!previewing;
  pageEditing=!previewing;break;
 case 'toggle':
  struct=!struct;previewing=false;pageEditing=true;
  if(struct&&selected==='overview')selected=templateSettingsPage;
  if(!struct&&!reportSections.has(selected)&&(!point()||point().hidden||group().items.find(p=>p.id===point().parentId)?.hidden))selected='overview';
  break;
 case 'addGroup':{const g={id:uid(),name:'新分组',items:[]};t.groups.push(g);selected=g.id;pageEditing=true;mark();break}
 case 'addPoint':{
 const g=t.groups.find(g=>g.id===id);
 const q={id:uid(),name:'新检查点',description:'',fields:[],photos:true,hidden:false,rules:checkpointRules()};
 g.items.push(q);selected=q.id;pageEditing=true;mark();break}
 case 'indent':case 'promote':{
  const g=t.groups.find(g=>g.items.some(q=>q.id===id)),i=g.items.findIndex(q=>q.id===id),q=g.items[i];
  if(action==='indent'){
   const parent=g.items.slice(0,i).findLast(p=>!p.parentId);
   if(q.parentId||!parent||g.items.some(p=>p.parentId===id))return;
   q.parentId=parent.id;
  }else{
   if(!q.parentId)return;
   const last=g.items.findLastIndex(p=>p.parentId===q.parentId);
   g.items.splice(i,1);g.items.splice(last,0,q);delete q.parentId;
  }
  mark();draw();root.querySelector('[data-point="'+id+'"]').scrollIntoView({block:'nearest'});return;
 }
 case 'deleteGroup':{
  const index=t.groups.findIndex(g=>g.id===id),g=t.groups[index],previous=t.groups[index-1];
  const choice=await chooseGroupRemoval(g,previous);
  if(choice!=='keep'&&choice!=='remove')return;
  if(choice==='keep'&&previous)previous.items.push(...g.items);
  if(choice==='remove'){
   for(const q of g.items){
    if(r)delete r.answers[q.id];
    if(selected===q.id)selected='overview';
   }
  }
  t.groups.splice(index,1);
  if(selected===id)selected=previous?.id||'overview';
  mark();break}
 case 'deleteNode':{
 const g=t.groups.find(g=>g.id===id||g.items.some(q=>q.id===id)),i=g.items.findIndex(q=>q.id===id),q=g.items[i];
  const removed=g.items.filter(p=>p.id===id||p.parentId===id);
  if(!window.confirm('删除「'+q.name+'」？将移除 '+removed.length+' 个检查点及其填写内容。'))return;
  const ids=new Set(removed.map(p=>p.id));
  g.items=g.items.filter(p=>!ids.has(p.id));
  if(r)for(const key of ids)delete r.answers[key];
  if(ids.has(selected))selected=g.id;
 mark();break}
 case 'addContentItem':{
  const q=point(),id=uid();
  (q.optionGroups??=[]).push({id,label:'',mode:'single',fieldIds:[]});
  mark();draw();root.querySelector('[data-content-title="'+id+'"] input')?.focus();return;
 }
 case 'addOption':{
  const q=point(),g=q.optionGroups.find(g=>g.id===id),field={id:uid(),label:'',type:'check'};
  q.fields.push(field);g.fieldIds.push(field.id);mark();break;
 }
 case 'removeOptionGroup':{
  const q=point(),g=q.optionGroups.find(g=>g.id===id);
  for(const fieldId of [...g.fieldIds])removeField(q,fieldId);
  q.optionGroups=q.optionGroups.filter(g=>g.id!==id);mark();break;
 }
 case 'clearOption':changeOptions(point().optionGroups.find(g=>g.id===id));break;
 case 'removeField':removeField(point(),id);mark();break;
 case 'photoLibrary':photoLibrary.open();return;
 case 'addReference':pickPhotos(point(),'referenceImages');return;
 case 'removeReference':{
  const q=point();
  q.referenceImages.splice(Number(id),1);
  q.showReferenceImages??=true;
  mark();break;
 }
 case 'photos':pickPhotos(answer(point()));return;
 case 'defectPhotos':pickPhotos(r.defects[Number(id)]);return;
 case 'removeDefectPhoto':{const [d,i]=id.split('/').map(Number);r.defects[d].pictures.splice(i,1);mark();break}
 case 'defectUp':case 'defectDown':{const i=Number(id),target=i+(action==='defectUp'?-1:1);if(target<0||target>=r.defects.length)return;r.defects.splice(target,0,r.defects.splice(i,1)[0]);mark();break}
 case 'removePhoto':answer(point()).pictures.splice(+id,1);mark();break;
 case 'addRow':{
  r[id].push({});mark();draw();
  const index=r[id].length-1;
  const key=id==='defects'?'defect-'+index+'-疵点说明':'field-'+index+'-'+(selected==='inspection'?'产品信息':'产品货号');
  root.querySelector('[data-entry="'+key+'"] :is(input,textarea)')?.focus();
  return;
 }
 case 'removeRow':{const [key,i]=id.split('/');r[key].splice(+i,1);mark();break}
 case 'save':return save();
 case 'saveTemplateDraft':return saveTemplateDraft();
 case 'export':case 'export8D':
  if(action==='export8D'&&!reportedDefects(r).length)return;
  if((isDraft||dirty||recovered)&&await qc.confirm('export')!=='save')return;
  return save(action==='export8D'?'8d':'inspection');
 case 'download':if(await qc.template(t,true))toast('已导出模板');return;
 case 'fork':{if(r&&!r.templateEdited)return;const clone=structuredClone(t);clone.id=uid();delete clone.status;clone.name+=' 副本';await qc.template(clone,false);toast('已加入模板库：'+clone.name);return}
 }
 draw();
}
function removeField(q,id){
 q.fields=q.fields.filter(f=>f.id!==id);
 for(const g of q.optionGroups||[])g.fieldIds=g.fieldIds.filter(key=>key!==id);
 if(r?.answers[q.id]?.values)delete r.answers[q.id].values[id];
}
function changeOptions(group,id,checked){
 const values=answer(point()).values;
 if(group.mode==='single')for(const key of group.fieldIds)if(key!==id&&values[key]===true)values[key]=false;
 if(id)values[id]=checked;
 for(const input of root.querySelectorAll('[data-option-group="'+group.id+'"]')){
  input.checked=values[input.dataset.choice]===true;
 }
 mark();
}
function chooseGroupRemoval(group,previous){
 const dialog=document.createElement('dialog'),count=group.items.length;
 const detail=!count?'这个分组为空。':previous?'保留时，组内 '+count+' 个检查点及填写内容将按原顺序移到「'+previous.name+'」末尾。':'这是第一个分组，没有上一个分组可以接收检查点。';
 dialog.className='group-removal';
 dialog.setAttribute('aria-labelledby','remove-title');
 dialog.innerHTML='<h3 id="remove-title">删除「'+esc(group.name)+'」？</h3><p>'+esc(detail)+'</p><form method="dialog"><button value="keep" '+(!previous&&count?'disabled':'')+'>保留检查点</button><button value="remove">同时删除检查点</button><button value="cancel" autofocus>取消</button></form>';
 document.body.append(dialog);
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>{const choice=dialog.returnValue;dialog.remove();resolve(choice)},{once:true});
  dialog.showModal();
 });
}
root.addEventListener('contextmenu',e=>{
 const row=e.target.closest('[data-point],aside button.group');
 if(!struct||!pageEditing||!row)return;
 e.preventDefault();root.querySelector('.node-menu')?.remove();
 const id=row.dataset.point||row.dataset.id,g=t.groups.find(g=>g.id===id||g.items.some(p=>p.id===id));
 const i=g.items.findIndex(q=>q.id===id),q=g.items[i],menu=document.createElement('div');
 menu.className='node-menu xui-uibase xui-uiborder';menu.popover='auto';
 if(!q)menu.innerHTML=button('新增一级检查点','addPoint',id);
 else if(q.parentId)menu.innerHTML=button('升为一级','promote',id);
 else if(g.items.slice(0,i).some(p=>!p.parentId)&&!g.items.some(p=>p.parentId===id))menu.innerHTML=button('降为二级','indent',id);
 menu.innerHTML+=button(q?'删除检查点':'删除分组',q?'deleteNode':'deleteGroup',id);
 root.append(menu);menu.showPopover();
 menu.style.left=Math.max(0,Math.min(e.clientX,innerWidth-menu.offsetWidth))+'px';
 menu.style.top=Math.max(0,Math.min(e.clientY,innerHeight-menu.offsetHeight))+'px';
});
root.addEventListener('click',e=>{
 for(const menu of root.querySelectorAll('.template-menu[open]'))if(!menu.contains(e.target))menu.open=false;
 const sort=e.target.closest('[data-sort-key]');
 const el=e.target.closest('[data-act]');
 cancelRemoval(el);
 const removalLabel=inlineRemovalLabels.get(el?.dataset.act);
 if(removalLabel&&!confirmRemoval(el,removalLabel,e))return;
 const targetRow=e.target.closest('[data-template-id]');
 if(quickEdit&&targetRow?.dataset.templateId!==quickEdit.id){
  const menu=e.target.closest('.template-menu summary');
  if(menu)e.preventDefault();
  runAction(async()=>{
   if(!await finishQuickEdit())return;
   if(sort)sortCatalog(sort.dataset.sortKey);
   else if(el)await act(el.dataset.act,el.dataset.id);
   else if(menu){
    const next=root.querySelector('[data-template-id="'+CSS.escape(targetRow.dataset.templateId)+'"] .template-menu');
    if(next)next.open=true;
   }
  }).catch(e=>toast(e.message));
  return;
 }
 if(sort){sortCatalog(sort.dataset.sortKey);return}
 const thumb=e.target.closest('.reference-thumb');
 if(thumb){showReference(thumb);return}
 if(el){
  const {act:action,id}=el.dataset;
  el.closest('.node-menu')?.hidePopover();runAction(()=>act(action,id)).catch(e=>toast(e.message));
 }
});
root.addEventListener('input',e=>{
 if(e.target.id==='template-search'){templateSearch=e.target.value;filterCatalog();return}
 if(e.target.dataset.quickField&&quickEdit){
  quickEdit.values[e.target.dataset.quickField]=e.target.value;
  qc.dirty(Object.keys(quickChanges()).length>0,'catalog');return;
 }
 if(e.target.dataset.lang){
  const q=point(),cell=e.target.closest('td');
  q.name=cell.querySelector('[data-lang="zh"]').value+'\n'+cell.querySelector('[data-lang="en"]').value;
  const label=root.querySelector('[data-point="'+q.id+'"] .node-label');
  if(label)label.textContent=q.name.trim()+(q.hidden?'（已隐藏）':group().items.find(p=>p.id===q.parentId)?.hidden?'（随父项隐藏）':'');
  mark();return;
 }
 if(e.target.dataset.contentLanguage){
  const editor=e.target.closest('[data-content-title]'),q=point();
  const item=q.optionGroups.find(g=>g.id===editor.dataset.contentTitle);
  const zh=editor.querySelector('[data-content-language="zh"]').value;
  const en=editor.querySelector('[data-content-language="en"]').value;
  const label=en?zh+'\n'+en:zh;
  if(label===item.label)return;
  for(const field of q.fields.filter(f=>item.fieldIds.includes(f.id))){
   field.label=optionLabel(item,field);
  }
  item.label=label;mark();return;
 }
 const k=e.target.dataset.bind;if(k===undefined)return;const [obj,key]=bindings[k];
 if(obj===pendingProduct && !r.products.includes(obj))r.products.push(obj);
 obj[key]=e.target.type==='checkbox'?e.target.checked:e.target.type==='datetime-local'?e.target.value.replace('T',' '):e.target.value;
 const reportName=root.querySelector('#report-name');
 if(reportName&&namingFields.includes(key))reportName.textContent=reportNaming(r).name||namingHint;
 if(key==='result'&&obj===r?.answers[selected])updateResultBadge(selected,obj.result);
 if(key==='质检员结论'){
  updateResultBadge('overview',obj[key]);
  const td=e.target.closest('td');
  td.classList.remove('pass','fail');
  const style=conclusionStyle(obj[key]);if(style)td.classList.add(style);
 }
 if(selected==='defects'&&r&&['严重性','受影响数量'].includes(key)){
  const totals=openingRows(t,r).flat().filter(c=>c.style==='number');
  root.querySelectorAll('.opening .number').forEach((el,i)=>el.textContent=totals[i].text);
 }
 if(obj===point()?.rules && ['photo','count'].includes(key)){
  root.querySelector('.photo-quota').disabled=!obj.photo;
  const gallery=root.querySelector('.work .photos');
  if(gallery){gallery.querySelectorAll('.preview-photo').forEach(el=>el.remove());gallery.insertAdjacentHTML('beforeend',remainingPhotoSlots(point(),r?.answers[selected]?.pictures?.length||0,false))}
 }
 if(obj===t && key==='name')root.querySelector('.check-title span').textContent=t.name||'未命名模板';
 if(key==='type' && r?.answers[selected]?.values)delete r.answers[selected].values[obj.id];mark()});
root.addEventListener('picker-commit',e=>{
 if(e.target.dataset.quickField==='category'&&quickEdit?.categoryOnly)runAction(()=>finishQuickEdit()).catch(e=>toast(e.message));
});
root.addEventListener('change',e=>{
 if(e.target.dataset.choice){
  const group=point().optionGroups.find(g=>g.id===e.target.dataset.optionGroup);
  changeOptions(group,e.target.dataset.choice,e.target.checked);
  if(!e.target.isConnected)root.querySelector('[data-choice="'+e.target.dataset.choice+'"]')?.focus({preventScroll:true});
  return;
 }
 if(e.target.dataset.optionMode){
  const g=point().optionGroups.find(g=>g.id===e.target.dataset.optionMode);
  const values=r?.answers[selected]?.values;
  if(e.target.value==='single'&&g.fieldIds.filter(id=>values?.[id]===true).length>1){
   toast('当前报告已选多项，请先清除多余选择');e.target.value=g.mode;return;
  }
  g.mode=e.target.value;mark();draw();return;
 }
 const binding=bindings[e.target.dataset.bind];
 if(!binding)return;
 const [obj,key]=binding;
 if(key==='type'){draw();return}
 if(key==='count'){obj.count=checkpointRules(obj).count;e.target.value=obj.count}
 if(['hidden','photos','score','showReferenceImages'].includes(key)&&e.target.type==='checkbox'){
  draw();
  if(key==='showReferenceImages')root.querySelector('[data-reference-toggle]')?.focus({preventScroll:true});
 }
 if(key==='name'){const label=root.querySelector('aside [data-id="'+obj.id+'"] .node-label');if(label)label.textContent=obj.name}
});
function pickPhotos(owner,key='pictures'){
 photoLibrary.open(photos=>insertPhotos(owner,photos,key));
}
function insertPhotos(owner,photos,key){
 (owner[key]??=[]).push(...photos.map(photo=>({...photo})));
 mark();draw();
}
async function attachPhotos(a,files,key='pictures'){
 if(busy||!files.length)return;
 busy=true;root.inert=true;clearTimeout(autoTimer);
 try{
  const { photos,failures }=await photoLibrary.importFiles(files);
  if(photos.length)insertPhotos(a,photos.map(({photo})=>photo),key);
  if(failures.length)toast(failures.join('\n'));
 }finally{busy=false;root.inert=false;scheduleSave()}
}
let marker,insertAt,edgeFrame=0,pointer;
function clearPreview(){
 cancelAnimationFrame(edgeFrame);edgeFrame=0;pointer=null;insertAt=null;
 marker?.remove();marker=null;
}
function finishDrag(){
 clearPreview();root.querySelector('.sorting-source')?.classList.remove('sorting-source');
 drag=null;document.body.classList.remove('fileover');
}
function previewAt(x,y){
 if(drag.gallery){previewPhoto(x,y);return}
 const el=document.elementFromPoint(x,y),section=el?.closest('[data-sort-group]');
 if(!section){marker?.remove();insertAt=null;return}
 if(marker?.contains(el))return;
 const rows=[...section.querySelectorAll('[data-point]')].filter(row=>row.dataset.parent===drag.parent);
 if(drag.parent && !rows.some(row=>row.dataset.point===el.closest('[data-point]')?.dataset.point)){
  marker?.remove();insertAt=null;return
 }
 const before=rows.find(row=>{
  const box=row.getBoundingClientRect();return y<box.top+box.height/2;
 });
 const anchor=before||(drag.parent?rows.at(-1).nextElementSibling:section.querySelector('[data-act="addPoint"]'));
 if(!marker){
  marker=document.createElement('div');marker.className='sort-slot';
  const source=root.querySelector('.sorting-source');
  marker.textContent=source.querySelector('.node-label').textContent;
  marker.style.minHeight=source.offsetHeight+'px';
 }
 if(marker.nextElementSibling!==anchor || marker.parentNode!==section)section.insertBefore(marker,anchor);
 insertAt={group:section.dataset.sortGroup,before:before?.dataset.point,parent:drag.parent};
}
function previewPhoto(x,y){
 const {gallery,pictures}=drag,el=document.elementFromPoint(x,y);
 if(!gallery.contains(el)){marker?.remove();insertAt=null;return}
 if(marker?.contains(el))return;
 const tiles=[...gallery.querySelectorAll('[data-photo]:not(.sorting-source)')];
 const before=tiles.find(tile=>{
  const b=tile.getBoundingClientRect();
  return y<b.top || (y<=b.bottom && x<b.left+b.width/2);
 });
 const anchor=before||gallery.querySelector('.reference-slot,[data-act="photos"]');
 marker??=createPhotoMarker();
 if(marker.nextElementSibling!==anchor||marker.parentNode!==gallery)gallery.insertBefore(marker,anchor);
 insertAt={index:before?Number(before.dataset.photo):pictures.length};
}
function createPhotoMarker(){
 const slot=document.createElement('div');
 slot.className='sort-slot photo-slot';
 slot.textContent='照片放在这里';
 slot.style.width=drag.width+'px';slot.style.height=drag.height+'px';
 return slot;
}
function scrollAtEdge(){
 edgeFrame=0;if(!pointer)return;
 const list=root.querySelector(drag.gallery?'.work':'aside'),rect=list.getBoundingClientRect(),{x,y}=pointer;
 if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return;
 const band=42,top=y-rect.top,bottom=rect.bottom-y;
 const speed=top<band?-Math.ceil((band-top)/5):bottom<band?Math.ceil((band-bottom)/5):0;
 if(!speed)return;
 const old=list.scrollTop;list.scrollTop+=speed;
 if(list.scrollTop!==old){previewAt(x,y);edgeFrame=requestAnimationFrame(scrollAtEdge)}
}
document.ondragstart=e=>{
 const p=e.target.closest('[draggable="true"]:is([data-photo],[data-point])');
 if(!p)return;
 if(p.dataset.photo!==undefined){
  const gallery=p.parentElement,{width,height}=p.getBoundingClientRect();
  const pictures=gallery.matches('.reference-gallery')?point().referenceImages:answer(point()).pictures;
  drag={gallery,pictures,photo:Number(p.dataset.photo),width,height};
  marker=createPhotoMarker();p.before(marker);insertAt={index:drag.photo};
 }else{
  drag={...p.dataset};
 }
 p.classList.add('sorting-source');e.dataTransfer.effectAllowed='move';
};
document.ondragend=finishDrag;
document.ondragover=e=>{
 e.preventDefault();
 if(drag){
  pointer={x:e.clientX,y:e.clientY};previewAt(pointer.x,pointer.y);
  e.dataTransfer.dropEffect=insertAt?'move':'none';
  if(!edgeFrame)edgeFrame=requestAnimationFrame(scrollAtEdge);
 }else if(e.dataTransfer.types.includes('Files'))document.body.classList.add('fileover');
};
document.ondragleave=e=>{if(!e.relatedTarget){clearPreview();document.body.classList.remove('fileover')}};
document.ondrop=async e=>{
 e.preventDefault();document.body.classList.remove('fileover');
 try{if(busy||actionPending)return;
 if(e.dataTransfer.files.length){
  const files=[...e.dataTransfer.files];
  if(files.length===1&&/\.(qcreport|qctemplate)$/i.test(files[0].name)){await runAction(()=>read(qc.pathFor(files[0])));return}
  if(struct&&pageEditing&&point()&&e.target.closest('.reference-gallery')){await attachPhotos(point(),files,'referenceImages');return}
  if(!r||struct||!pageEditing||!e.target.closest('.work'))throw Error('请将照片拖入正在编辑的检查点或瑕疵点照片格');
  const cell=e.target.closest('[data-defect-photo]');
  const q=point();
  const owner=selected==='defects'&&cell?r.defects[Number(cell.dataset.defectPhoto)]:q&&q.photos!==false?answer(q):null;
  if(!owner)throw Error('请将照片拖入对应检查点或瑕疵点照片格');
  await attachPhotos(owner,files);return;
 }
 if(!drag)return;
 if(drag.gallery){
  const {gallery,pictures,photo:source}=drag;
  if(!insertAt||!gallery.contains(e.target))return;
  const index=insertAt.index-(source<insertAt.index?1:0);
  if(index===source)return;
  pictures.splice(index,0,pictures.splice(source,1)[0]);
 }
 else if(drag.point && struct){
 if(!insertAt||!e.target.closest('aside')||insertAt.before===drag.point)return;
 const src=t.groups.find(g=>g.items.some(q=>q.id===drag.point)),dst=t.groups.find(g=>g.id===insertAt.group);
 const moved=src.items.filter(q=>q.id===drag.point||q.parentId===drag.point);
 src.items=src.items.filter(q=>!moved.includes(q));
 const index=insertAt.before?dst.items.findIndex(q=>q.id===insertAt.before):insertAt.parent?dst.items.findLastIndex(q=>q.id===insertAt.parent||q.parentId===insertAt.parent)+1:dst.items.length;
 dst.items.splice(index,0,...moved);
 }else return;mark();draw()}catch(err){toast(err.message)}finally{finishDrag()}
};
document.onkeydown=e=>{
 if(pendingRemoval&&e.key==='Escape'){
  e.preventDefault();
  const {button}=pendingRemoval;
  cancelRemoval();
  button.focus({preventScroll:true});
  return;
 }
 if(e.repeat&&pendingRemoval?.button===e.target&&['Enter',' '].includes(e.key)){e.preventDefault();return}
 if(e.target.closest?.('.photo-library-dialog,.reference-dialog'))return;
 const saveKey=(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s';
 if(quickEdit&&(saveKey||e.key==='Escape'||(e.key==='Enter'&&e.target.matches('[data-quick-field]')&&!e.isComposing))){
  e.preventDefault();runAction(()=>finishQuickEdit(e.key==='Escape')).catch(err=>toast(err.message));
 }else if(saveKey&&screen==='edit'){
  e.preventDefault();runAction(()=>templateDraft?saveTemplateDraft():save()).catch(err=>toast(err.message));
 }
};
qc.onFlushBeforeClose(async()=>{await qc.closeReady(!busy&&await (quickEdit?finishQuickEdit():flushProgress()))});
Promise.all([qc.settings(),qc.library(),analysis.refresh().catch(e=>toast(e.message)),qc.drafts().then(items=>{drafts=items}).catch(e=>toast(e.message))])
 .then(([v,items])=>{config=v;templates=items;draw()}).catch(e=>toast(e.message));


})();
