import { existsSync } from 'node:fs';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, build, Platform } from 'electron-builder';

const root = fileURLToPath(new URL('../', import.meta.url));
const publisher = process.env.PAPA_SIGNING_PUBLISHER;
const cert = process.env.CSC_LINK;
if (process.platform !== 'win32') throw new Error('Construire les versions signées sur Windows.');
if (!publisher || publisher.length > 512 || !/(?:^|,\s*)CN=[^,]+/.test(publisher) ||
    !/(?:^|,\s*)O=[^,]+/.test(publisher) || /[\r\n]/.test(publisher)) {
  throw new Error('PAPA_SIGNING_PUBLISHER doit être le sujet complet du certificat, avec CN et O.');
}
if (!cert || !path.isAbsolute(cert) || !existsSync(cert) || !process.env.CSC_KEY_PASSWORD) {
  throw new Error('Configurer CSC_LINK (fichier PFX local) et CSC_KEY_PASSWORD pour signer les exécutables.');
}
const resources = [
  { from: 'docs/deployment.md', to: 'deployment.md' },
];
const hasAgent = existsSync(path.join(root, 'artifacts', 'agent', 'Papa.WindowsAgent.exe'));
if (hasAgent) {
  resources.push(
    { from: 'artifacts/agent', to: 'agent' },
    { from: 'docs/windows-agent.md', to: 'windows-agent.md' },
    { from: 'apps/windows-agent/windows-agent-task.ps1', to: 'windows-agent-task.ps1' },
  );
}
const artifacts = path.join(root, 'artifacts');
await mkdir(artifacts, { recursive: true });
const out = await mkdtemp(path.join(artifacts, 'signed-installer-'));
const outputs = await build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  config: {
    appId: 'fr.papabrowser.desktop',
    productName: 'PapaBrowser',
    directories: { output: out },
    asar: true,
    files: ['dist/**', 'dist-electron/**', 'package.json'],
    extraResources: resources,
    win: {
      target: ['nsis'],
      forceCodeSigning: true,
      signtoolOptions: { publisherName: [publisher] },
    },
    nsis: { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false },
    publish: null,
  },
  publish: 'never',
});
const executables = outputs.filter(file => file.toLowerCase().endsWith('.exe'));
if (executables.length !== 1) throw new Error('Installateur signé introuvable.');
const systemRoot = process.env.SystemRoot;
if (!systemRoot || !path.isAbsolute(systemRoot)) throw new Error('Répertoire système Windows introuvable.');
const psHome = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
const verify = spawnSync(path.join(psHome, 'powershell.exe'), [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', path.join(root, 'scripts', 'verify-publisher.ps1'),
  '-Installer', executables[0],
  '-Application', path.join(out, 'win-unpacked', 'PapaBrowser.exe'),
  '-Publisher', publisher,
  ...(hasAgent ? ['-Agent', path.join(out, 'win-unpacked', 'resources', 'agent', 'Papa.WindowsAgent.exe')] : []),
], { cwd: root, encoding: 'utf8', env: { ...process.env, PSModulePath: path.join(psHome, 'Modules') } });
if (verify.status !== 0) {
  if (verify.stderr) console.error(verify.stderr);
  if (verify.error) console.error(verify.error.message);
  throw new Error('La vérification Windows de la signature a échoué ; ne publiez pas ces fichiers.');
}
console.log(`Installateur vérifié : ${executables[0]}`);
