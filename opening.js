const severityLabels={'严重':'Critical','重要':'Major','一般':'Minor','建议性':'Cosmetic'};
const defaultInspectionConclusion='待定';
function inspectionConclusion(value){
 return typeof value==='string'?value.trim()||defaultInspectionConclusion:value??defaultInspectionConclusion;
}
function openingOptionLabel(key,value,separator='\n'){
 if(!value)return '';
 if(key==='质检员结论'){
  const format=typeof module==='undefined'?checkpointResultLabel:require('./checkpoint.js').checkpointResultLabel;
  return format(value,separator);
 }
 return key==='严重性'&&Object.hasOwn(severityLabels,value)?value+separator+severityLabels[value]:value;
}
function conclusionStyle(value){return value==='合格'?'pass':value==='不合格'?'fail':''}
function reportedDefects(report){
 return report.defects.filter(d=>d.pictures?.length||Object.entries(d).some(([key,value])=>key!=='pictures'&&String(value??'').trim()));
}
// Each row spans six equal columns, as in the inspection workbook.
function openingRows(template,report,editing=false,previewTemplate=false){
 const rows=[],meta=report?.meta||{},products=report?.products||[],defects=report?.defects||[];
 const getTemplateName=typeof module==='undefined'?inspectionTemplateName:require('./checkpoint.js').inspectionTemplateName;
 const cell=(text,span=1,style='')=>({text:String(text??''),span,style});
 const names={
  '采购单号':'Purchase Order No.','总数量':'Total Quantity','抽样数量':'Sampling Quantity','质检清单':'Quality Inspection Checklist','抽样标准':'Sampling Standards','供应商':'Supplier','客户':'Customer','质检员':'QC Name','验货开始时间':'Starting Time','验货结束时间':'End Time','验货持续时间':'Inspection Duration',
  '产品货号':'Product Item No.','产品名称':'Product Name','颜色':'Color','订单数量':'Order Quantity','客户PO号码':'Customer PO No.','客户产品货号':'Customer Article No.','质检员结论':"Inspector's Conclusion",'评论':'Comment',
  ...severityLabels,'合计':'Total','记录条数':'No. of Records','受影响数量':'Affected Quantity','疵点说明':'Defect Description','严重性':'Seriousness','受影响产品':'Affected Product Info','产品信息':'Product Info','出货数量':'Shipping Quantity','不良产品数':'Defective Quantity'
 };
 const label=(k,span=1)=>cell(({'供应商':'供应商名称','客户':'客户名称','受影响产品':'受影响产品信息','疵点说明':'疵点说明'}[k]||k)+'\n('+names[k]+')',span,'label');
 const field=(obj,key,span=1,fallback='')=>({...cell(obj?.[key]??fallback,span),obj,key});
 const option=(obj,key)=>({...field(obj,key),text:openingOptionLabel(key,obj?.[key])});
 const band=(s,style)=>rows.push([cell(s,6,style)]);
 const gap=()=>band('','gap');
 const control=(action,id,title)=>{if(editing)rows.push([{...cell(title,6,'control'),action,id}])};
 const productRow=(fields,product,index)=>{
  if(editing&&product)fields.at(-1).removeProduct=index;
  rows.push(fields);
 };
 band('质检报告\n(INSPECTION REPORT)','title');
 const left=c=>({...c,style:'left'});
 rows.push([label('采购单号'),left(field(meta,'采购单号',5))]);
 for(const [a,b] of [['总数量','抽样数量'],['质检清单','抽样标准'],['供应商','客户'],['质检员','验货开始时间'],['验货结束时间','验货持续时间']]){
  rows.push([label(a),left(a==='质检清单'?cell(getTemplateName(template),2):field(meta,a,2)),label(b),left(field(meta,b,2))]);
 }
 gap();
 const productKeys=['产品货号','产品名称','颜色','订单数量','客户PO号码','客户产品货号'];
 rows.push(productKeys.map(k=>label(k)));
 for(const [i,p] of (products.length?products:[null]).entries()){
  productRow(productKeys.map(k=>field(p,k)),p,i);
 }
 control('addRow','products','＋ 添加产品');gap();
 const conclusion=option(meta,'质检员结论');
 conclusion.style=conclusionStyle(meta['质检员结论']);
 rows.push([label('质检员结论'),conclusion,label('评论'),field(meta,'评论',3)]);
 gap();rows.push([{...cell('总结(Summarize)',6,'summary'),sectionId:'defects'}]);band('瑕疵点统计(Defect Point Statistics)','stats');
 const levels=Object.keys(severityLabels);
 rows.push([cell(''),...[...levels,'合计'].map(k=>label(k))]);
 const buckets=[...levels.map(k=>defects.filter(d=>d['严重性']===k)),defects];
 rows.push([label('记录条数'),...buckets.map(b=>cell(b.length,1,'number'))]);
 rows.push([label('受影响数量'),...buckets.map(b=>cell(b.reduce((s,d)=>s+(Number(d['受影响数量'])||0),0),1,'number'))]);
 gap();
 const defectsTitle=cell('瑕疵点(Spot Defects)：'+defects.length,6,'section');
 if(editing&&defects.length===1)defectsTitle.defectActions=0;
 rows.push([defectsTitle]);
 if(previewTemplate)band('第 1 条瑕疵点 · 样式预览','sample');
 for(const [i,d] of (previewTemplate?[{}]:defects).entries()){
  if(editing&&defects.length>1)rows.push([{...cell('瑕疵点 '+(i+1),6,'section'),defectActions:i}]);
  rows.push([label('疵点说明'),field(d,'疵点说明',3),label('严重性'),option(d,'严重性')]);
  rows.push([label('评论'),left(field(d,'评论',5))]);
  rows.push([label('受影响产品',4),label('受影响数量',2)]);
  rows.push([field(d,'受影响产品',4),field(d,'受影响数量',2)]);
  const pics=d?.pictures||[];
  for(let j=0;j<Math.max(1,pics.length);j+=3){
   rows.push([0,1,2].map(n=>{
    const index=j+n;
    const firstEmptySlot=!pics.length&&index===0;
    return {...cell('',2,'photo'),picture:pics[index],index,defect:i,
     addPhoto:editing&&firstEmptySlot,photoPlaceholder:!editing&&firstEmptySlot};
   }));
  }
  if(pics.length)control('defectPhotos',i,'＋ 添加照片');
  gap();
 }
 control('addRow','defects','＋ 添加瑕疵点');
 rows.push([{...cell('验货信息(Inspection Info)',6,'section'),sectionId:'inspection'}]);
 const inspectionKeys=['产品信息','订单数量','出货数量','抽样数量','不良产品数'];
 rows.push(inspectionKeys.map((k,i)=>label(k,i===0?2:1)));
 for(const [index,p] of (products.length?products:[null]).entries()){
  productRow(inspectionKeys.map((k,i)=>field(p,k,i===0?2:1,k==='产品信息'?[p?.产品名称,p?.颜色].filter(Boolean).join('、'):'')),p,index);
 }
 return rows;
}
// CSS pixels at 96 dpi. The original A4 report uses a 160 pt photo box.
const reportPhotoSize=213;
if(typeof module!=='undefined')module.exports={openingRows,reportPhotoSize,reportedDefects,defaultInspectionConclusion,inspectionConclusion};
