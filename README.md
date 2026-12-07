# OpenQC

OpenQC 是 Windows 上的离线质检工作台。可以填写和审核验货记录，生成验货报告与 8D 整改报告，并按供应商查看验货分析。

## Windows 软件

从仓库的 Releases 下载 Windows ZIP，解压后运行 `OpenQC.exe`。报告默认保存在 Windows 的「文档\openqc」，可以在软件的「设置」里修改。导出 PDF 使用 Microsoft Edge。

`samples` 里的 `initial.qcreport` 和 `reinspection.qcreport` 是同一虚构采购单的两次验货。可以直接用工作台的「打开文件」打开。要试 CLI 填报，可使用同目录的 JSON 和示例图片。

## CLI

发行包内的 `openqc.cmd` 自带运行环境。在源码目录可用 `node cli.cjs` 执行相同命令。

```powershell
.\openqc.cmd list
.\openqc.cmd schema pallet-ac
.\openqc.cmd fill pallet-ac ".\samples\initial.json"
.\openqc.cmd export "实际生成的报告.qcreport"
.\openqc.cmd merge ".\导出" ".\samples\initial.qcreport" ".\samples\reinspection.qcreport"
```

`fill` 创建草稿。`export` 生成单份验货报告的 Word 和 PDF。`merge` 按参数顺序把各份验货报告分别从新一页接入 Word 和 PDF，并将有瑕疵的报告集中生成一份 8D Word，保留每份整改报告的编号和附件。合并输出保存在指定目录中新建的子文件夹。

## Skill

`skills/inspection-report-fill/SKILL.md` 包含模板匹配、填写、单份导出和批量合并的流程。使用 Codex 时，将整个 `inspection-report-fill` 文件夹复制到用户的 `.agents/skills` 或 `.codex/skills`，并提供发行包或源码所在目录。

## 从源码运行

在 Windows 安装 Node.js，在仓库根目录执行：

```powershell
npm ci
npm start
npm run package:windows
```

打包生成的 ZIP 位于 `dist`。
