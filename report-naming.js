const namingFields=['验货开始时间','供应商','质检员','采购单号'];

function inspectionDateTime(value){
 const match=String(value??'').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
 if(!match)return null;
 const [,year,month,day,hour='00',minute='00',second='00']=match;
 const y=Number(year),m=Number(month),d=Number(day);
 const leap=y%4===0&&(y%100!==0||y%400===0);
 const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
 if(y<1||m<1||m>12||d<1||d>days[m-1]||Number(hour)>23||Number(minute)>59||Number(second)>59)return null;
 const date=year+'-'+month+'-'+day;
 return {date,input:date+'T'+hour+':'+minute};
}

function reportNaming(r){
 const meta=r.meta||{};
 const rawDate=String(meta['验货开始时间']??'').trim();
 const date=inspectionDateTime(rawDate);
 const values={
  '验货开始时间':date?.date,
  '供应商':String(meta['供应商']??'').trim(),
  '质检员':String(meta['质检员']??'').trim(),
  '采购单号':String(meta['采购单号']??'').trim()
 };
 const missing=namingFields.filter(key=>!values[key]&&(key!=='验货开始时间'||!rawDate));
 const invalidDate=Boolean(rawDate&&!date);
 const errors=[];
 if(missing.length)errors.push('请填写'+missing.join('、'));
 if(invalidDate)errors.push('验货开始时间须为有效日期，格式为 YYYY-MM-DD HH:mm');
 const limits=[10,18,12,22];
 const name=errors.length?'':namingFields.map((key,i)=>values[key]
  .replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')
  .slice(0,limits[i]).replace(/[ .\uD800-\uDBFF]+$/g,'')||'_').join('_');
 return {name,missing,invalidDate,message:errors.join('。')};
}

if(typeof module!=='undefined')module.exports={inspectionDateTime,reportNaming,namingFields};
