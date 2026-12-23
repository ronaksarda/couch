// shell.run: PowerShell as the normal user. Never elevated: the wrapper checks that before anything else runs.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { answer, BrainError } from '../gemma';
import { judgeCommand } from '../policy';
import { rt, ToolError, type Tool } from './rt';

const TIMEOUT = 120_000;
const KEEP = 6000;

// Keys from .env live in this process. Commands do not get them.
const SECRETS = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'BRAIN_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'SERPAPI_API_KEY', 'BROWSERBASE_API_KEY', 'BROWSERBASE_PROJECT_ID', 'MONGODB_URI', 'SENTRY_DSN', 'COUCH_WATCH_TOKEN'];

const HEAD = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'
if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { 'refused: running as administrator'; exit 77 }
function Recycle([Parameter(Mandatory)][string[]]$Path) {
  Add-Type -AssemblyName Microsoft.VisualBasic
  foreach ($p in $Path) { foreach ($i in @(Get-Item -Path $p -Force -ErrorAction Stop)) {
    if ($i.PSIsContainer) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($i.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }
    else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($i.FullName, 'OnlyErrorDialogs', 'SendToRecycleBin') }
    "Recycled $($i.FullName)"
  } }
}
Set-Alias Recycle-Item Recycle
function Find-File([Parameter(Mandatory)][string]$Name) {
  $Name = $Name.Trim('*'); $hits = @()
  try { # Windows keeps an index of the user's folders: under a second
    $c = New-Object -ComObject ADODB.Connection
    $c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
    $r = $c.Execute("SELECT TOP 20 System.ItemPathDisplay FROM SystemIndex WHERE System.FileName LIKE '%$($Name -replace "'", "''")%'")
    $hits = @(while (-not $r.EOF) { $r.Fields.Item(0).Value; $r.MoveNext() }); $c.Close()
  } catch {}
  if ($hits) { return $hits }
  $t = [Diagnostics.Stopwatch]::StartNew(); $q = New-Object System.Collections.Queue; $q.Enqueue($HOME)
  while ($q.Count -and $hits.Count -lt 20 -and $t.Elapsed.TotalSeconds -lt 40) {
    $p = $q.Dequeue()
    try {
      foreach ($d in [IO.Directory]::GetDirectories($p)) { if ($d -notmatch '\\\\(AppData|node_modules|\\.[^\\\\]+|venv)$') { $q.Enqueue($d) } }
      $hits += @([IO.Directory]::GetFiles($p) | Where-Object { [IO.Path]::GetFileName($_) -like "*$Name*" })
    } catch {}
  }
  if ($hits) { $hits } else { "Nothing named like that$(if ($q.Count) { ' so far, stopped after 40 seconds' })." }
}
`;

const clip = (s: string) => (s.length > KEEP ? `${s.slice(0, KEEP / 2)}\n... (${s.length - KEEP} characters cut) ...\n${s.slice(-KEEP / 2)}` : s);

export async function runCommand(command: string, signal: AbortSignal): Promise<{ code: number; out: string }> {
  signal.throwIfAborted();
  return new Promise((res, rej) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRETS.includes(k)));
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', 'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))'], { cwd: homedir(), env, windowsHide: true });
    let out = '';
    let late = false;
    const add = (d: Buffer) => (out = (out + d.toString('utf8')).slice(-200_000));
    // The command may have started others: end the whole tree, not only PowerShell.
    const kill = () => void spawn('taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => p.kill());
    const timer = setTimeout(() => ((late = true), kill()), TIMEOUT);
    signal.addEventListener('abort', kill, { once: true });
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    p.stdin.on('error', () => undefined);
    p.on('error', rej);
    p.on('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
      if (signal.aborted) return rej(signal.reason);
      res({ code: code ?? 1, out: clip(out.trim()) + (late ? '\n(stopped after two minutes)' : '') });
    });
    p.stdin.end(`${Buffer.from(`${HEAD}\n${command}\nif (-not $?) { exit 1 }`, 'utf8').toString('base64')}\n`);
  });
}

export const shellTools: Record<string, Tool<any>> = {
  'shell.run': {
    async prepare(a: { command: string }) {
      return { action: 'Run a command', source: a.command, dest: 'This PC, as you (not administrator)', size: '-', fingerprint: async () => a.command };
    },
    async run(a: { command: string }, ctx) {
      const v = judgeCommand(a.command, true);
      if (v.mode === 'refuse') throw new ToolError(v.reason, 'refuse'); // checked again here: this is the last stop
      rt.status(`Run: ${a.command.slice(0, 120)}`);
      try {
        const r = await runCommand(a.command, ctx.signal);
        const body = r.out || '(no output)';
        const say = await answer(`${ctx.userText}\n(The command "${a.command.slice(0, 300)}" ended with code ${r.code}, 0 means it worked. Say what came out of it.)`, body, ctx.signal);
        return { say, card: { title: a.command.slice(0, 80), body: `${a.command}\n\n${body}` }, failed: r.code !== 0 };
      } catch (e) {
        if (ctx.signal.aborted) throw new BrainError('cancelled');
        throw e;
      }
    },
  },
};
