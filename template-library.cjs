const fs=require('node:fs/promises');
const {COPYFILE_EXCL}=require('node:fs').constants;
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {getStorage}=require('./storage-settings.cjs');

const legacyLibrary=path.join(os.homedir(),'.inspection-studio','templates');
const builtin=path.join(__dirname,'templates','pallet-ac.qctemplate');
const libraryFolder='templates';
const override=process.env.QC_LIBRARY;

async function exists(file){
 try{await fs.access(file);return true}
 catch(e){if(e.code==='ENOENT')return false;throw e}
}

async function copyTemplate(source,destination){
 if(await exists(destination))return;
 const temp=destination+'.'+randomUUID()+'.tmp';
 await fs.mkdir(path.dirname(destination),{recursive:true});
 try{
  const {atime,mtime}=await fs.stat(source);
  await fs.copyFile(source,temp);
  await fs.utimes(temp,atime,mtime);
  try{await fs.link(temp,destination)}
  catch(e){
   if(!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV'].includes(e.code))throw e;
   await fs.copyFile(temp,destination,COPYFILE_EXCL);
   await fs.utimes(destination,atime,mtime);
  }
 }catch(e){if(e.code!=='EEXIST')throw e}
 finally{await fs.rm(temp,{force:true})}
}

async function copyTemplates(source,destination){
 if(!source||path.relative(source,destination)==='')return;
 for(const part of ['','drafts']){
  const folder=path.join(source,part);
  let files;
  try{files=await fs.readdir(folder,{withFileTypes:true})}
  catch(e){if(e.code==='ENOENT')continue;throw e}
  for(const file of files){
   if(file.isFile()&&file.name.endsWith('.qctemplate'))await copyTemplate(path.join(folder,file.name),path.join(destination,part,file.name));
  }
 }
}

async function prepareLibrary(directory,source){
 const marker=path.join(directory,'.initialized');
 if(await exists(marker))return directory;
 await copyTemplates(source,directory);
 await copyTemplate(builtin,path.join(directory,path.basename(builtin)));
 await fs.writeFile(marker,'',{flag:'a'});
 return directory;
}

async function getTemplateLibrary(){
 if(override)return prepareLibrary(override);
 const {directory}=await getStorage();
 return prepareLibrary(path.join(directory,libraryFolder),legacyLibrary);
}

async function copyTemplateLibrary(directory){
 if(override)return;
 const target=path.join(directory,libraryFolder);
 await copyTemplates(await getTemplateLibrary(),target);
 await prepareLibrary(target);
}

module.exports={getTemplateLibrary,copyTemplateLibrary};
