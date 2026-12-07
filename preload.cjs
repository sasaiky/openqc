const {contextBridge,ipcRenderer,webUtils}=require('electron');
const api=Object.fromEntries(['library','loadTemplate','updateTemplateMetadata','templateDrafts','trashTemplateDraft','loadTemplateDraft','saveTemplateDraft','publishTemplateDraft','settings','storage','drafts','trashDraft','reportList','reportOpening','openReportFolder','changeStorage','reset','dirty','confirm','read','template','templateAction','save','saveProgress','export','export8D','closeReady'].map(k=>[k,(...a)=>ipcRenderer.invoke(k,...a)]));
api.pathFor=file=>webUtils.getPathForFile(file);
api.onFlushBeforeClose=handler=>{ipcRenderer.on('flushBeforeClose',()=>handler())};
contextBridge.exposeInMainWorld('qc',api);
