const fs = require('node:fs/promises');
const path = require('node:path');
const core = require('./core.cjs');
const { getStorage } = require('./storage-settings.cjs');
const { inspectionDateTime } = require('./report-naming.js');
const { inspectionMetrics } = require('./report-analysis.js');
const { inspectionConclusion } = require('./opening.js');

async function reportFiles(directory, warnings) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') warnings.push(directory);
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.qcreport') {
      files.push(path.join(directory, entry.name));
    } else if (entry.isDirectory() && !['draft', '草稿', 'templates'].includes(entry.name)) {
      const file = path.join(directory, entry.name, entry.name + '.qcreport');
      try {
        if ((await fs.lstat(file)).isFile()) files.push(file);
      } catch (error) {
        if (error.code !== 'ENOENT') warnings.push(file);
      }
    }
  }
  return files;
}

async function listReports() {
  const { directory, previousDirectories } = await getStorage();
  const reports = [], warnings = [], seen = new Set();
  for (const root of new Set([directory, ...previousDirectories])) {
    for (const file of await reportFiles(root, warnings)) {
      try {
        const real = await fs.realpath(file);
        if (seen.has(real)) continue;
        seen.add(real);
        const report = await core.readReportManifest(file);
        if (report.draft === true) continue;
        if (report.kind !== 'report' || report.version !== 1 || !Array.isArray(report.products) || !report.meta || !report.template) {
          warnings.push(file);
          continue;
        }
        const meta = report.meta;
        const clean = key => String(meta[key] ?? '').trim();
        const when = inspectionDateTime(meta['验货结束时间']) || inspectionDateTime(meta['验货开始时间']);
        const products = report.products.map(product => [product['产品名称'], product['产品货号']].filter(Boolean).join(' / ')).filter(Boolean);
        reports.push({ file, date: when?.date || '', time: when?.input || '', modified: (await fs.stat(file)).mtimeMs,
          supplier: clean('供应商'), order: clean('采购单号'), result: inspectionConclusion(clean('质检员结论')), inspector: clean('质检员'),
          customer: clean('客户'), category: report.template.category || '', products, ...inspectionMetrics(report.products) });
      } catch (error) {
        if (error.code !== 'ENOENT') warnings.push(file);
      }
    }
  }
  reports.sort((a, b) => b.time.localeCompare(a.time) || b.modified - a.modified);
  return { reports, warnings: warnings.length };
}

module.exports = { listReports };
