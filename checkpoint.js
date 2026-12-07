const checkpointResults={'合格':'Pass','不合格':'Fail'};
function inspectionTemplateName(template){
 const legacy=template?.checklist;
 return typeof legacy==='string'&&legacy.trim()?legacy:template?.name;
}
function checkpointRules(saved={}){
 const count=Number(saved.count);
 return {...saved,comment:saved.comment??true,photo:saved.photo??true,count:Number.isSafeInteger(count)&&count>0?count:3};
}
const previousCheckpointResults={'待定':'Pending','不适用':'Not applicable'};
function checkpointResultLabel(value,separator='\n'){
 if(!value)return '未填写'+separator+'Not filled in';
 const english=checkpointResults[value]||previousCheckpointResults[value];
 return english?value+separator+english:value;
}
function checkpointNameParts(name){
 const line=name.indexOf('\n');
 if(line>=0)return [name.slice(0,line),name.slice(line+1)];
 if(!/[\u3400-\u9fff]/.test(name))return ['',name];
 const bilingual=name.match(/^(.+[\u3400-\u9fff])\s+([A-Za-z][A-Za-z .'-]*[a-z][A-Za-z .'-]*)$/);
 return bilingual?[bilingual[1],bilingual[2]]:[name,''];
}
function optionLabel(group,field){
 const prefix=group.label+' · ';
 return field.label.startsWith(prefix)?field.label.slice(prefix.length):field.label;
}
function checkpointContentItems(point){
 const items=point.optionGroups||[];
 const byField=new Map(items.flatMap(item=>item.fieldIds.map(id=>[id,item])));
 if(point.fields.every(field=>byField.has(field.id)))return items;
 const ids=new Set(items.map(item=>item.id)),ordered=new Set();
 let loose;
 for(const field of point.fields){
  const item=byField.get(field.id);
  if(item){ordered.add(item);loose=undefined;continue}
  if(!loose||loose.fieldIds.length===3){
   let id='item-'+field.id;
   while(ids.has(id))id+='-';
   ids.add(id);
   loose={id,label:'',mode:'multi',fieldIds:[]};
   ordered.add(loose);
  }
  loose.fieldIds.push(field.id);
 }
 return [...new Set([...ordered,...items])];
}
function checkpointContentRows(point,values,includeEmpty){
 const fields=new Map(point.fields.map(field=>[field.id,field]));
 const rows=[];
 for(const item of checkpointContentItems(point)){
  const options=item.fieldIds.map(id=>fields.get(id));
  if(!options.length&&!item.label.trim()&&!includeEmpty)continue;
  const choices=options.filter(field=>field.type==='check');
  const choiceCount=choices.length;
  if(includeEmpty||item.label.trim()||options.length>3)rows.push([{text:item.label,span:6,role:'content-title',item,choiceCount}]);
  for(let i=0;i<options.length;i+=3){
   rows.push([options[i],options[i+1],options[i+2]].map(field=>{
    if(!field)return {text:'',span:2,role:'content-option',item};
    const label=optionLabel(item,field);
    const value=values?.[field.id];
    const text=field.type==='check'?[value===true?'☑':'☐',label].filter(Boolean).join(' '):[label,String(value??'')].filter(Boolean).join('\n');
    return {text,span:2,role:'content-option',item,field,label,choiceCount,firstChoice:field===choices[0]};
   }));
  }
 }
 return rows;
}
// The editor and both document exporters consume the same ordered cell grid.
function checkpointRows(group,point,answer={},includeEmptyContent=false){
 const cell=(text,span=1,role='',field=null)=>({text:String(text??''),span,role,field});
 const first=group.items.find(p=>!p.hidden&&(!p.parentId||!group.items.find(parent=>parent.id===p.parentId)?.hidden));
 const rows=[
  ...(first?.id===point.id?[[cell('检查项名称\n(Inspection Item Name)'),cell(group.name,5)]]:[]),
  [cell('检查点名称\n(Checkpoint Name)'),cell(checkpointNameParts(point.name).filter(Boolean).join('\n'),1,'name'),cell('检查点说明\n(Checkpoint Description)'),cell(point.description,2,'description'),cell(checkpointResultLabel(answer.result),1,'result')],
  [cell('检查点评论\n(Checkpoint Comments)'),cell(answer.comment,5,'comment')]
 ];
 if(point.rules?.score)rows.push([cell('评分'),cell(answer.score,5,'score')]);
 rows.push([cell('检查内容',6,'section')]);
 return rows.concat(checkpointContentRows(point,answer.values,includeEmptyContent));
}
if(typeof module!=='undefined')module.exports={checkpointRows,checkpointContentItems,checkpointResults,checkpointRules,checkpointResultLabel,inspectionTemplateName};
