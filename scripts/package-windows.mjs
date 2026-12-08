import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = fileURLToPath(new URL('../', import.meta.url));
const agent = path.join(root, 'artifacts', 'agent');
const hasAgent = existsSync(path.join(agent, 'Papa.WindowsAgent.exe'));
const paths = await packager({
  dir: root,
  out: path.join(root, 'artifacts'),
  name: 'PapaBrowser',
  executableName: 'PapaBrowser',
  platform: 'win32',
  arch: 'x64',
  asar: true,
  overwrite: true,
  ignore: [/^\/(?:\.github|artifacts|apps|docs|electron|scripts|src|tests)(?:\/|$)/, /^\/(?:index\.html|tsconfig.*|vite\.config\.ts)$/],
  extraResource: [
    path.join(root, 'docs', 'deployment.md'),
    ...(hasAgent ? [agent, path.join(root, 'docs', 'windows-agent.md'),
      path.join(root, 'apps', 'windows-agent', 'windows-agent-task.ps1')] : []),
  ],
});
console.log(paths.join('\n'));
