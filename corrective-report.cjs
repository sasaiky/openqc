const fs=require('node:fs/promises');
const path=require('node:path');
const {randomInt}=require('node:crypto');
const JSZip=require('jszip');
const {photo,validate}=require('./core.cjs');
const {reportedDefects}=require('./opening.js');
const {inspectionDateTime}=require('./report-naming.js');

const templatePath=path.join(__dirname,'assets','8d-report-template.docx');
const esc=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const value=v=>String(v??'').trim();
const unique=values=>[...new Set(values.map(value).filter(Boolean))];

function quantity(raw){
 const text=value(raw);
 if(!/^(?:\d+|\d{1,3}(,\d{3})+)$/.test(text))return null;
 const number=Number(text.replaceAll(',',''));
 return Number.isSafeInteger(number)?number:null;
}
function total(products,key){
 const quantities=products.map(p=>quantity(p[key]));
 return quantities.length&&quantities.every(n=>n!==null)?quantities.reduce((sum,n)=>sum+n,0):null;
}

function reportFields(report,defects,start,number){
 const {meta,template,products}=report;
 const inspectedProducts=products.filter(p=>Object.values(p).some(v=>value(v)));
 const productNames=unique([template.model,...inspectedProducts.map(p=>p['产品名称']||p['产品信息']||p['产品货号'])]);
 const model=productNames.join('、')||template.name;
 const sampled=quantity(meta['抽样数量'])??total(inspectedProducts,'抽样数量');
 const defective=total(inspectedProducts,'不良产品数');
 const rate=sampled>0&&defective!==null&&defective<=sampled?(defective/sampled*100).toFixed(1):'';
 const summaries=unique(defects.map(d=>d['疵点说明']||d['评论']));
 const issueText=summaries.map(s=>s.replace(/\s*\r?\n\s*/g,' / ').replace(/[。；;]+$/g,'')).join('；');
 const severity=defects.some(d=>d['严重性']==='严重')?'严重':defects.some(d=>d['严重性']==='重要')?'中等':defects.some(d=>['一般','建议性'].includes(d['严重性']))?'轻微':'';
 const supplier=value(meta['供应商']),end=inspectionDateTime(meta['验货结束时间'])?.date;
 const dates=end&&end>start?start+' 至 '+end:start;
 const issueDescription=issueText?'发现'+issueText:'记录了 '+defects.length+' 条瑕疵';
 const sampleDetails=sampled===null?'':'，抽检 '+sampled+' 台';
 const defectDetails=defective===null?'':'，不良 '+defective+' 台'+(rate?'（不良率 '+rate+'%）':'');
 const now=new Date();
 return {
  TITLE:(supplier?(supplier.endsWith('工厂')?supplier:supplier+'工厂'):'')+'质量问题 8D 报告',
  REPORT_NO:number,PRODUCTS:model,ORDER_NO:value(meta['采购单号']),INSPECTION_DATE:dates,
  SAMPLED:(sampled??'______')+' 台',DEFECTIVE:(defective??'______')+' 台',RATE:(rate||'______')+'%',
  ISSUES:summaries.map(s=>'☑ '+s.replace(/\s*\r?\n\s*/g,' / ')).join('   '),
  SEVERITY:['轻微','中等','严重'].map(s=>(s===severity?'☑':'□')+s).join('  '),
  FACTORY_CONTACT:'',QC_CONTACT:value(meta['质检员']),WRITTEN_DATE:[now.getFullYear(),now.getMonth()+1,now.getDate()].join('.'),
  DESCRIPTION:dates+'对'+(supplier?supplier+'供应的':'')+model+'进行抽检'+sampleDetails+defectDetails+'，'+issueDescription+'。'
 };
}

function attachmentCell(zip,picture,label,num){
 const width=3488,cell='<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>';
 if(!picture)return cell+'<w:p/></w:tc>';
 const image=photo(picture.data);
 const scale=Math.min(215/image.width,205/image.height,1);
 const cx=Math.max(1,Math.round(image.width*scale*9525)),cy=Math.max(1,Math.round(image.height*scale*9525));
 const id='rId8dImage'+num,name='8d-photo-'+num+'.'+image.type;
 zip.file('word/media/'+name,image.bytes);
 const extent=' cx="'+cx+'" cy="'+cy+'"';
 const para='<w:p><w:pPr><w:spacing w:before="40" w:after="40"/><w:jc w:val="center"/></w:pPr>';
 const drawing='<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent'+extent+'/><wp:docPr id="'+num+'" name="'+name+'" descr="'+esc(label)+'"/>'+
  '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
  '<pic:nvPicPr><pic:cNvPr id="'+num+'" name="'+name+'"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext'+extent+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>';
 const relationship='<Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/'+name+'"/>';
 return {relationship,xml:cell+para+'<w:r>'+drawing+'</w:r></w:p>'+para+'<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">'+esc(label)+'</w:t></w:r></w:p></w:tc>'};
}

async function attachments(zip,defects,nextImageId){
 const pictures=defects.flatMap((d,i)=>(d.pictures||[]).map(p=>({p,label:['瑕疵 '+(i+1),value(p.caption||d['疵点说明'])].filter(Boolean).join('  ').replace(/[\r\n]+/g,' ')})));
 if(!pictures.length)return '';
 const relsPath='word/_rels/document.xml.rels',typesPath='[Content_Types].xml';
 const rels=await zip.file(relsPath).async('string'),types=await zip.file(typesPath).async('string');
 const cells=pictures.map(({p,label})=>attachmentCell(zip,p,label,nextImageId()));
 zip.file(relsPath,rels.replace('</Relationships>',cells.map(c=>c.relationship).join('')+'</Relationships>'));
 const imageTypes=[['png','image/png'],['jpg','image/jpeg']].filter(([ext])=>!types.includes('Extension="'+ext+'"')).map(([ext,mime])=>'<Default Extension="'+ext+'" ContentType="'+mime+'"/>').join('');
 zip.file(typesPath,types.replace('</Types>',imageTypes+'</Types>'));
 const border=['top','left','bottom','right','insideH','insideV'].map(side=>'<w:'+side+' w:val="single" w:sz="4" w:color="BFBFBF"/>').join('');
 let rows='';
 for(let i=0;i<cells.length;i+=3)rows+='<w:tr><w:trPr><w:cantSplit/></w:trPr>'+[0,1,2].map(n=>cells[i+n]?.xml||attachmentCell(zip)).join('')+'</w:tr>';
 return '<w:tbl><w:tblPr><w:tblW w:w="10464" w:type="dxa"/><w:tblBorders>'+border+'</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'+('<w:gridCol w:w="3488"/>'.repeat(3))+'</w:tblGrid>'+rows+'</w:tbl>';
}

function fillBody(source,fields,table){
 return source.replace(/<w:p(?:\s[^>]*)?>(?:(?!<\/w:p>)[\s\S])*<\/w:p>/g,p=>{
  if(p.includes('{{ATTACHMENT_TABLE}}'))return table;
  if(p.includes('{{ATTACHMENT_TITLE}}'))return table?p.replace('{{ATTACHMENT_TITLE}}','附件：'):'';
  if(p.includes('{{ATTACHMENT_SUBTITLE}}'))return table?p.replace('{{ATTACHMENT_SUBTITLE}}','问题产品照片'):'';
  return p.replace(/\{\{([A-Z_]+)\}\}/g,(_m,key)=>{
   if(!Object.hasOwn(fields,key))throw Error('8D 模板字段无效：'+key);
   return esc(fields[key]).replace(/\r?\n/g,'</w:t><w:br/><w:t xml:space="preserve">');
  });
 });
}

async function build(reports){
 const zip=await JSZip.loadAsync(await fs.readFile(templatePath));
 const document='word/document.xml';
 const source=await zip.file(document).async('string');
 const body=/<w:body>([\s\S]*?)(<w:sectPr\b[\s\S]*?<\/w:sectPr>)<\/w:body>/.exec(source);
 if(!body)throw Error('无法读取 8D 报告模板的正文和页面设置');
 const content=body[1].replace(/<w:bookmark(?:Start|End)\b[^>]*\/>|\s+w14:(?:paraId|textId)="[^"]*"/g,'');
 let imageId=0;
 const pages=[];
 for(const {report,defects,start,number} of reports){
  const table=await attachments(zip,defects,()=>++imageId);
  pages.push(fillBody(content,reportFields(report,defects,start,number),table));
 }
 const pageBreak='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
 zip.file(document,source.replace(body[0],()=>'<w:body>'+pages.join(pageBreak)+body[2]+'</w:body>'));
 return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}

function correctiveInput(report){
 validate(report);
 const defects=reportedDefects(report);
 if(!defects.length)return null;
 const start=inspectionDateTime(report.meta['验货开始时间'])?.date;
 if(!start)throw Error('请先填写验货开始时间');
 return {report,defects,start};
}

function correctiveNumber(date){
 return '8D-TY-'+date.slice(2).replaceAll('-','')+'-'+randomInt(1000,10000);
}

async function renderCorrectiveReports(reports){
 const inputs=reports.map(correctiveInput).filter(Boolean);
 if(!inputs.length)return null;
 const used=new Set();
 for(const input of inputs){
  let number;
  for(let attempt=0;attempt<32;attempt++){
   const candidate=correctiveNumber(input.start);
   if(!used.has(candidate)){number=candidate;break}
  }
  if(!number)throw Error('未能分配未使用的 8D 报告编号，请重试');
  used.add(number);
  input.number=number;
 }
 return {doc:await build(inputs),count:inputs.length};
}

async function exportCorrectiveReport(report,projectFile){
 if(!path.isAbsolute(projectFile||''))throw Error('请先正式保存质检报告');
 const input=correctiveInput(report);
 if(!input)throw Error('请先填写瑕疵点');
 for(let attempt=0;attempt<32;attempt++){
  const number=correctiveNumber(input.start);
  const file=path.join(path.dirname(projectFile),number+'.docx');
  let output;
  try{output=await fs.open(file,'wx')}
  catch(e){if(e.code==='EEXIST')continue;throw e}
  try{await output.writeFile(await build([{...input,number}]));await output.close();return file}
  catch(e){await output.close().catch(()=>{});await fs.unlink(file).catch(()=>{});throw e}
 }
 throw Error('未能分配未使用的 8D 报告编号，请重试');
}

module.exports={exportCorrectiveReport,renderCorrectiveReports};
