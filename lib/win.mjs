// Windows only: npm, npx, vercel, firebase, gcloud and other CLIs are .cmd files, which Node starts only through cmd.exe.
// Every value is quoted; one that cmd.exe would still read as a command (", %, a line break) is refused, never run.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const word = (a) => {
  if (/["%\r\n\0]/.test(a)) throw new Error(`cannot pass this value to a Windows .cmd tool (it has a quote, a % or a line break): ${a.slice(0, 40)}`);
  return /^[\w@:./\\-]+$/.test(a) ? a : `"${a.replace(/\\+$/, '$&$&')}"`;
};
// the command line for a .cmd tool, or null when the program can be started as it is
export function winCommand(bin, args, {platform = process.platform, env = process.env} = {}) {
  if (platform !== 'win32') return null;
  for (const d of String(env.PATH || '').split(';').map((x) => x.replace(/"/g, '')).filter(Boolean)) for (const x of ['.exe', '.cmd', '.bat']) {
    const f = path.join(d, bin + x);
    if (fs.existsSync(f)) return x === '.exe' ? null : [`"${f}"`, ...args.map((a) => word(String(a)))].join(' ');
  }
  return null;
}
export function runTool(bin, args, opts = {}) {
  try {
    const line = winCommand(bin, args);
    return line ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {...opts, shell: false, windowsVerbatimArguments: true}) : spawnSync(bin, args, opts);
  } catch (error) { return {status: 1, error, stdout: '', stderr: error.message}; }
}
