'use strict';

function createSearchPicker({root,esc}){
 let serial=0,active=null;

 function render({label,value='',options,attributes='',placeholder='',clearLabel='',addLabel=''}){
  const listId='picker-results-'+(++serial);
  const choices=(clearLabel?[['',clearLabel]]:[]).concat(options.map(name=>[name,name]));
  return '<div class="search-picker" data-add-label="'+esc(addLabel)+'"><div class="search-picker-control">'+
   '<input type="text" role="combobox" aria-label="'+esc(label)+'" aria-expanded="false" aria-controls="'+listId+'" aria-autocomplete="list" autocomplete="off" data-picker-value value="'+esc(value)+'" placeholder="'+esc(placeholder)+'" '+attributes+'>'+
   '<button type="button" data-picker-toggle aria-label="展开'+esc(label)+'选项" title="展开'+esc(label)+'选项">▾</button></div>'+
   '<div class="search-picker-popup" popover="manual"><input type="search" data-picker-search aria-label="搜索'+esc(label)+'" placeholder="搜索'+esc(label)+'">'+
   '<div class="search-picker-options" id="'+listId+'" role="listbox" aria-label="'+esc(label)+'选项">'+choices.map(([key,name])=>
    '<button type="button" role="option" aria-selected="false" data-picker-option="'+esc(key)+'">'+esc(name)+'</button>').join('')+
   '<button type="button" role="option" aria-selected="false" data-picker-add hidden></button></div><p data-picker-empty hidden>没有匹配项</p></div></div>';
 }

 function close(restoreFocus=false){
  if(!active)return;
  const {input,popup}=active;
  active=null;
  if(popup.matches(':popover-open'))popup.hidePopover();
  input.setAttribute('aria-expanded','false');
  if(restoreFocus)input.focus({preventScroll:true});
 }

 function position(){
  if(!active)return;
  const {control,popup}=active;
  const rect=control.getBoundingClientRect(),width=Math.min(Math.max(220,rect.width),innerWidth-16);
  if(!control.isConnected||rect.bottom<0||rect.top>innerHeight){close();return}
  popup.style.width=width+'px';
  popup.style.left=Math.max(8,Math.min(rect.left,innerWidth-width-8))+'px';
  const below=innerHeight-rect.bottom,above=rect.top;
  const flip=below<popup.offsetHeight+8&&above>below;
  popup.style.top=Math.max(4,flip?rect.top-popup.offsetHeight-4:rect.bottom+4)+'px';
 }

 function refresh(query){
  const {box,input,popup}=active;
  const entry=query.trim(),term=entry.toLocaleLowerCase();
  const options=[...popup.querySelectorAll('[data-picker-option]')];
  for(const option of options){
   option.hidden=Boolean(term)&&!option.dataset.pickerOption.toLocaleLowerCase().includes(term);
   option.setAttribute('aria-selected',String(option.dataset.pickerOption===input.value));
  }
  const add=popup.querySelector('[data-picker-add]');
  add.hidden=!box.dataset.addLabel||!entry||options.some(el=>el.dataset.pickerOption.toLocaleLowerCase()===term);
  add.dataset.value=entry;
  add.textContent='新增'+box.dataset.addLabel+'「'+entry+'」';
  popup.querySelector('[data-picker-empty]').hidden=options.some(el=>!el.hidden)||!add.hidden;
  position();
 }

 function open(input,{focusSearch=false,query=''}={}){
  const box=input.closest('.search-picker');
  if(active?.box!==box){
   close();
   const popup=box.querySelector('.search-picker-popup');
   active={box,input,popup,control:box.querySelector('.search-picker-control'),search:popup.querySelector('[data-picker-search]')};
   popup.showPopover();
   input.setAttribute('aria-expanded','true');
  }
  active.search.value=query;
  refresh(query);
  if(focusSearch)active?.search.focus({preventScroll:true});
 }

 function select(option){
  const {input}=active;
  input.value=option.hasAttribute('data-picker-add')?option.dataset.value:option.dataset.pickerOption;
  close(true);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('picker-commit',{bubbles:true}));
 }

 root.addEventListener('click',event=>{
  const box=event.target.closest('.search-picker');
  if(active?.box!==box)close();
  if(!box)return;
  const option=event.target.closest('[data-picker-option],[data-picker-add]');
  if(option&&active){select(option);return}
  if(event.target.closest('[data-picker-toggle]')){
   if(active)close(true);
   else open(box.querySelector('[data-picker-value]'),{focusSearch:true});
  }
 });
 root.addEventListener('focusout',event=>{
  if(active&&!active.box.contains(event.relatedTarget))close();
 });
 root.addEventListener('input',event=>{
  const input=event.target;
  if(input.hasAttribute('data-picker-value')&&event.isTrusted)open(input,{query:input.value});
  else if(input===active?.search)refresh(input.value);
 });
 root.addEventListener('keydown',event=>{
  const input=event.target;
  if(input.hasAttribute('data-picker-value')&&event.key==='ArrowDown'&&!active){
   event.preventDefault();open(input,{focusSearch:true});return;
  }
  if(!active?.box.contains(input))return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return}
  const options=[...active.popup.querySelectorAll('button[role="option"]:not([hidden])')];
  if(event.key==='Enter'&&input===active.search){
   event.preventDefault();event.stopPropagation();if(options.length)select(options[0]);
  }
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   const index=options.indexOf(input),next=event.key==='ArrowDown'?index+1:index-1;
   (options[next]||active.search).focus();
  }
 });
 document.addEventListener('scroll',event=>{
  if(active&&!active.popup.contains(event.target))position();
 },true);
 window.addEventListener('resize',position);
 return {render,open,close};
}
