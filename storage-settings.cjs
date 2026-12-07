const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');

const settingsFile=process.env.QC_SETTINGS_FILE||path.join(os.homedir(),'.inspection-studio','storage.json');
async function documents(){
 if(process.platform==='win32'){
  try{
   const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')"],{windowsHide:true});
   const directory=stdout.trim();
   if(path.isAbsolute(directory))return directory;
  }catch(e){if(e.code!==1&&e.code!=='ENOENT')throw e}
 }
 return path.join(os.homedir(),'Documents');
}

let documentsDirectory;
async function getStorage(){
 let settings={};
 try{settings=JSON.parse(await fs.readFile(settingsFile,'utf8'))}
 catch(e){if(e.code!=='ENOENT')throw e}
 if(settings.directory)return {directory:settings.directory,previousDirectories:settings.previousDirectories||[]};
 const base=await (documentsDirectory??=documents());
 return {directory:path.join(base,'openqc'),previousDirectories:[path.join(base,'TOYO 质检')]};
}

module.exports={settingsFile,getStorage};
