const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');

async function packageWindows() {
  if (process.platform !== 'win32') throw Error('Build this package on Windows.');
  const root = path.dirname(__dirname);
  const electron = path.join(root, 'node_modules', 'electron', 'dist');
  try { await fs.access(path.join(electron, 'electron.exe')); }
  catch { throw Error('Run npm ci before packaging.'); }

  const dist = path.join(root, 'dist');
  await fs.mkdir(dist, { recursive: true });
  const output = await fs.realpath(dist);
  const archive = path.join(output, `OpenQC-${version}-win-${process.arch}.zip`);
  const stage = await fs.mkdtemp(path.join(output, 'stage-'));
  try {
    const portable = path.join(stage, 'OpenQC');
    await fs.cp(electron, portable, { recursive: true });
    await fs.rename(path.join(portable, 'electron.exe'), path.join(portable, 'OpenQC.exe'));
    const app = path.join(portable, 'resources', 'app');
    await fs.mkdir(app, { recursive: true });
    const sources = (await fs.readdir(root, { withFileTypes: true })).filter(entry =>
      entry.isFile() && /\.(?:js|cjs|css|html)$|^package(?:-lock)?\.json$/.test(entry.name));
    for (const { name } of sources) await fs.copyFile(path.join(root, name), path.join(app, name));
    for (const name of ['templates', 'vendor']) {
      await fs.cp(path.join(root, name), path.join(app, name), { recursive: true });
    }
    const assets = path.join(app, 'assets');
    await fs.mkdir(assets);
    for (const name of ['qc-checklist.png', 'qc-checklist.ico', 'settings-easter-egg.png', '8d-report-template.docx']) {
      await fs.copyFile(path.join(root, 'assets', name), path.join(assets, name));
    }
    for (const name of ['skills', 'samples', 'README.md', 'scripts/openqc.cmd']) {
      await fs.cp(path.join(root, name), path.join(portable, path.basename(name)), { recursive: true });
    }
    execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund'], { cwd: app, stdio: 'inherit' });
    const stagedArchive = path.join(stage, 'OpenQC.zip');
    execFileSync('tar.exe', ['-a', '-cf', stagedArchive, '-C', stage, 'OpenQC'], { stdio: 'inherit' });
    await fs.rename(stagedArchive, archive);
    console.log(archive);
  } finally {
    const resolved = await fs.realpath(stage);
    if (path.dirname(resolved) === output && path.basename(resolved).startsWith('stage-')) {
      await fs.rm(resolved, { recursive: true, force: true });
    }
  }
}

packageWindows().catch(error => { console.error(error.message); process.exitCode = 1; });
