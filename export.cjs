const {openingRows,reportPhotoSize}=require('./opening.js');
const {checkpointRows}=require('./checkpoint.js');
const {Document,Packer,Paragraph,TextRun,Table,TableRow,TableCell,ImageRun,WidthType,SectionType}=require('docx');
const {chromium}=require('playwright-core');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {writeBlocked,validate,photo}=require('./core.cjs');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function reportRows(r){
 const rows=openingRows(r.template,r).filter(row=>row[0].style!=='photo'||row.some(c=>c.picture));
 const heading=text=>[{text,span:6,style:'section'}];
 let first=true;
 for(const g of r.template.groups)for(const q of g.items){
   if(q.hidden||g.items.find(p=>p.id===q.parentId)?.hidden)continue;
   const a=r.answers[q.id]||{};
   if(first){rows.push(heading('检查点 (Checkpoints)'));first=false}
   const grid=checkpointRows(g,q,a);
   for(const [i,row] of grid.entries()){
     if(row[0].role==='section'&&i===grid.length-1)continue;
     rows.push(row.map(c=>({...c,style:['section','content-title'].includes(c.role)?c.role:['content-option','description','comment'].includes(c.role)?'left':''})));
   }
   if(q.photos===false||!a.pictures?.length)continue;
   rows.push(heading('现场照片'));
   for(let i=0;i<a.pictures.length;i+=3){
     rows.push([0,1,2].map(n=>({span:2,style:'photo',text:'',picture:a.pictures[i+n]})));
   }
 }
 return rows;
}
function keepNext(row){
 return row.length===1&&['title','summary','stats','section','gap','content-title'].includes(row[0].style)||row.every(c=>c.style==='label');
}
function wordTable(v){
 const para=(s,opts={})=>new Paragraph({...opts,children:String(s??'').split('\n').map((text,i)=>new TextRun({text,break:i?1:0}))});
    const fills={title:'386CF8',summary:'BFCEF8',stats:'E0E1E4',section:'E2EBFF','content-title':'F5F5F6',label:'F8F9FB',gap:'E1E2FA',fail:'FFB6BC',pass:'D0F4C4'};
    const border={style:'single',size:4,color:'D6DBE2'};
    const rows=v.map(row=>new TableRow({cantSplit:row[0].style==='photo',children:row.map(c=>{
     const parts=c.text.split('\n').map((text,i)=>new TextRun({text,break:i?1:0,size:c.style==='title'?20:15,color:c.style==='title'?'FFFFFF':c.style==='fail'?'AA0000':c.style==='pass'?'216923':'222222',bold:['title','section','summary','stats','fail','pass'].includes(c.style)}));
     const children=[new Paragraph({alignment:['summary','stats','section','left'].includes(c.style)?'left':'center',keepNext:keepNext(row),spacing:{before:0,after:0},children:parts})];
     if(c.picture){const img=photo(c.picture.data),scale=Math.min(reportPhotoSize/img.width,reportPhotoSize/img.height,1);children.splice(0,1,new Paragraph({alignment:'center',spacing:{before:0,after:0},children:[new ImageRun({type:img.type,data:img.bytes,transformation:{width:Math.max(1,Math.round(img.width*scale)),height:Math.max(1,Math.round(img.height*scale))}})]}));if(c.picture.caption)children.push(para(c.picture.caption,{alignment:'center'}))}
     return new TableCell({columnSpan:c.span,width:{size:1784*c.span,type:WidthType.DXA},verticalAlign:'center',shading:fills[c.style]?{fill:fills[c.style]}:undefined,children});
    })}));
 return new Table({layout:'fixed',width:{size:10704,type:WidthType.DXA},columnWidths:Array(6).fill(1784),borders:Object.fromEntries(['top','bottom','left','right','insideHorizontal','insideVertical'].map(k=>[k,border])),rows});
}
function word(reports){
 const page={size:{width:11906,height:16838},margin:{top:600,bottom:600,left:600,right:600}};
 const sections=reports.map(rows=>({properties:{type:SectionType.NEXT_PAGE,page},children:[wordTable(rows)]}));
 return Packer.toBuffer(new Document({styles:{default:{document:{run:{font:'Microsoft YaHei',size:20}}}},sections}));
}
async function pdf(reports){
 const body=reports.map(rows=>'<section class="inspection-document"><table class="opening"><colgroup>'+'<col>'.repeat(6)+'</colgroup>'+rows.map(row=>'<tr'+(keepNext(row)?' class="keep-next"':'')+'>'+row.map(c=>'<td colspan="'+c.span+'" class="'+c.style+'">'+(c.picture?'<img src="data:image/'+photo(c.picture.data).type+';base64,'+c.picture.data+'">'+esc(c.picture.caption):esc(c.text))+'</td>').join('')+'</tr>').join('')+'</table></section>').join('');
 const openingCss=await fs.readFile(path.join(__dirname,'opening.css'),'utf8');
 const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,headless:true});
 try{const p=await browser.newPage();await p.setContent('<meta charset=utf-8><style>@page{size:A4;margin:30pt}body{margin:0;--report-photo-size:'+reportPhotoSize+'px;font:10pt "Microsoft YaHei",sans-serif;color:#222}.keep-next{break-after:avoid}.inspection-document+.inspection-document{break-before:page}'+openingCss+'@media print{.opening td.photo{height:auto}}</style>'+body);return await p.pdf({preferCSSPageSize:true,printBackground:true})}finally{await browser.close()}
}
async function renderInspectionReports(reports){
 const rows=reports.map(report=>reportRows(validate(report)));
 const [doc,pages]=await Promise.all([word(rows),pdf(rows)]);
 return {doc,pages};
}
async function exportPair(r,file){
 const base=path.join(path.dirname(file),path.basename(file,path.extname(file)));
 const {doc,pages}=await renderInspectionReports([r]);
 const files=[{label:'Word',file:base+'.docx',data:doc},{label:'PDF',file:base+'.pdf',data:pages}];
 const nonce=randomUUID();
 for(const entry of files){
  entry.stage=entry.file+'.'+nonce+'.tmp';
  entry.backup=entry.file+'.'+nonce+'.bak';
 }
 let current;
 try{
  for(const entry of files){current=entry;await fs.writeFile(entry.stage,entry.data,{flag:'wx'})}
  // Move both originals aside before publishing either replacement.
  for(const entry of files){
   current=entry;
   let stat;
   try{stat=await fs.lstat(entry.file)}
   catch(e){if(e.code!=='ENOENT')throw e}
   if(!stat)continue;
   if(!stat.isFile())throw Error('同路径已存在目录或其他类型的文件');
   await fs.rename(entry.file,entry.backup);
   entry.moved=true;
  }
  for(const entry of files){
   current=entry;await fs.rename(entry.stage,entry.file);entry.installed=true;
  }
 }catch(e){
  const restoreErrors=[];
  for(const entry of [...files].reverse()){
   try{
    if(entry.moved)await fs.rename(entry.backup,entry.file);
    else if(entry.installed)await fs.unlink(entry.file);
   }catch{restoreErrors.push(entry.moved?entry.backup:entry.file)}
  }
  const reason=writeBlocked(e)?'文件可能正在使用，请关闭「'+path.basename(current.file)+'」或确认目录可写后重试。':e.message;
  const recovery=restoreErrors.length?'\n部分文件无法恢复，相关文件：'+restoreErrors.join('、'):'';
  throw Error(current.label+' 导出失败。'+reason+recovery,{cause:e});
 }finally{
  await Promise.allSettled(files.map(entry=>fs.rm(entry.stage,{force:true})));
 }
 await Promise.allSettled(files.filter(entry=>entry.moved).map(entry=>fs.rm(entry.backup,{force:true})));
 return files.map(entry=>entry.file);
}
module.exports={exportPair,renderInspectionReports};

