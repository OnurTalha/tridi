/**
 * Sets up the slicing helper on this computer (server/slicer/worker.ts), so a Tridi server
 * elsewhere can use the Bambu Studio installed here.
 *
 *   npm run slicer:setup -- <Tridi address> <code>   install, or update and restart
 *   npm run slicer:setup                             update and restart, same server
 *   npm run slicer:setup -- --remove                 stop and delete it
 *
 * The address and code are in Tridi under Settings → Automation. Everything goes in ~/.tridi-slicer.
 * On a Mac it starts by itself when you log in; elsewhere this prints the command to run.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
// Not in the project folder: macOS keeps background programs out of Documents and Desktop.
const home = process.env.TRIDI_SLICER_HOME ?? path.join(os.homedir(), '.tridi-slicer');
const configFile = path.join(home, 'config.json');
const program = path.join(home, 'worker.mjs');
const LABEL = 'com.tridi.slicer';
const agent = path.join(os.homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
const mac = process.platform === 'darwin';

function stop(): void {
  if (mac) spawnSync('launchctl', ['bootout', `gui/${process.getuid!()}/${LABEL}`], { stdio: 'ignore' });
}

/** This Node, by a path that survives an update (Homebrew's real path has the version in it). */
function nodePath(): string {
  const real = fs.realpathSync(process.execPath);
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.join(dir, 'node');
    // npm puts node_modules/.bin and its own folders first; those aren't Node itself.
    if (path.isAbsolute(dir) && fs.existsSync(file) && fs.realpathSync(file) === real) return file;
  }
  return process.execPath;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function start(): void {
  const args = [nodePath(), program];
  if (!mac) {
    console.log(`\nKeep this running, e.g. as a systemd service:\n  ${args.join(' ')}`);
    return;
  }
  const log = path.join(home, 'helper.log');
  fs.mkdirSync(path.dirname(agent), { recursive: true });
  fs.writeFileSync(
    agent,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>WorkingDirectory</key><string>${xml(home)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`,
  );
  // Right after a stop, launchd can still be busy with the old one.
  for (let i = 0; ; i++) {
    const r = spawnSync('launchctl', ['bootstrap', `gui/${process.getuid!()}`, agent], { encoding: 'utf8' });
    if (r.status === 0) break;
    if (i === 9) throw new Error(`Couldn't start the helper: ${r.stderr.trim()}`);
    spawnSync('sleep', ['1']);
  }
  console.log(`The helper is running and starts by itself when you log in. Its log: ${log}`);
}

async function setup(address: string | undefined, token: string | undefined): Promise<void> {
  const before = fs.existsSync(configFile) ? (JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, string>) : null;
  if (address && !/^https?:\/\/[^\s/]+$/i.test(address.replace(/\/+$/, ''))) throw new Error('The address should look like https://example.com.');
  if (address ? !token : !before) throw new Error('Copy the whole command from Tridi: Settings → Automation.');

  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const config = address ? { ...before, url: address.replace(/\/+$/, ''), token } : before;
  await build({
    configFile: false,
    root,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: 'server/slicer/worker.ts',
      target: 'node20',
      outDir: home,
      emptyOutDir: false,
      copyPublicDir: false,
      rollupOptions: { output: { entryFileNames: 'worker.next.mjs' } },
    },
  });
  const next = path.join(home, 'worker.next.mjs');

  // Try it before replacing one that works.
  const trial = `${configFile}.old`;
  if (before) fs.copyFileSync(configFile, trial);
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.chmodSync(configFile, 0o600);
  try {
    execFileSync(process.execPath, [next, '--check'], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
  } catch (err) {
    if (before) fs.renameSync(trial, configFile);
    else fs.rmSync(configFile, { force: true });
    fs.rmSync(next, { force: true });
    throw new Error(String((err as { stderr?: string }).stderr ?? '').trim() || (err as Error).message);
  }
  fs.rmSync(trial, { force: true });
  stop();
  fs.renameSync(next, program);
  start();
}

const args = process.argv.slice(2);
try {
  if (args.includes('--remove')) {
    stop();
    fs.rmSync(agent, { force: true });
    fs.rmSync(home, { recursive: true, force: true });
    console.log('The helper is stopped and deleted. Disconnect it in Tridi too: Settings → Automation.');
  } else {
    await setup(args[0], args[1]);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
