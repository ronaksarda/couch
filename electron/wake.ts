// "Hey couch": Windows' own speech recogniser listens for these two words on this PC. No download, no internet, no key.
// Nothing is kept or sent until it thinks it heard them. No Electron imports.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export type Heard = { sure: number; /** What followed in the same breath, as a WAV with the wake words. */ audio: Uint8Array | null };

/** wavs: recordings to listen to instead of the microphone, for tests. */
export const script = (wavs: string[] = []) => `
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @"
using System; using System.IO; using System.Globalization; using System.Speech.Recognition;
public class Wake {
  static readonly object gate = new object();
  static void Say(string s) { lock (gate) { Console.Out.WriteLine(s); Console.Out.Flush(); } }
  static void Heard(RecognitionResult r) {
    if (r == null || r.Audio == null) return;
    string wav = "-";
    // "Hey couch" alone takes under 1.2 seconds. Longer: the request is already in there.
    if (r.Audio.Duration.TotalSeconds > 1.2) using (var m = new MemoryStream()) { r.Audio.WriteToWaveStream(m); wav = Convert.ToBase64String(m.ToArray()); }
    Say("heard " + r.Confidence.ToString("0.00", CultureInfo.InvariantCulture) + " " + wav);
  }
  public static void Run(string[] files) {
    SpeechRecognitionEngine e = null;
    foreach (var i in SpeechRecognitionEngine.InstalledRecognizers()) if (i.Culture.TwoLetterISOLanguageName == "en") { e = new SpeechRecognitionEngine(i); break; }
    if (e == null) { Say("no-english"); return; }
    using (e) {
      foreach (bool more in new[] { false, true }) {
        var b = new GrammarBuilder { Culture = e.RecognizerInfo.Culture };
        b.Append(new Choices("hey couch", "okay couch")); if (more) b.AppendWildcard();
        e.LoadGrammar(new Grammar(b));
      }
      e.UpdateRecognizerSetting("CFGConfidenceRejectionThreshold", 20);
      e.EndSilenceTimeout = TimeSpan.FromMilliseconds(700); e.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(700);
      if (files.Length > 0) { foreach (var f in files) { e.SetInputToWaveFile(f); Say("file " + Path.GetFileName(f)); for (int n = 0; n < 4; n++) { try { Heard(e.Recognize()); } catch (InvalidOperationException) { break; } } } return; }
      try { e.SetInputToDefaultAudioDevice(); } catch (Exception) { Say("no-mic"); return; }
      e.SpeechRecognized += (s, a) => Heard(a.Result);
      e.RecognizeAsync(RecognizeMode.Multiple);
      Say("ready");
      while (Console.In.ReadLine() != null) { } // the app closed, however it ended: stop listening
      e.RecognizeAsyncCancel();
    }
  }
}
"@
[Wake]::Run([string[]]@(${wavs.map((w) => `'${w.replace(/'/g, "''")}'`).join(',')}))
`;

/** What was said after the wake words. null = it was not for him: "Hi, coach" and the TV end here. */
export function afterWake(text: string): string | null {
  const m = /^[^\p{L}]*(?:hey|hay|hi|he|a|ok|okay)[\s,.!-]*(?:the )?(?:couch|coach|kouch|couche?s|cowch|cauch|kautsch|counch|crouch)\b[\s,.!?:;-]*(.*)$/isu.exec(text);
  return m ? m[1].trim() : null;
}

/** Under this the recogniser is guessing. Measured on recordings, December 2026. */
export const SURE = { alone: 0.8, more: 0.55 };

let proc: ChildProcessWithoutNullStreams | null = null;

export function stopWake() {
  proc?.stdin.end();
  proc?.kill();
  proc = null;
}

/** Listens until stopWake. onOff: it cannot listen, and why. */
export function startWake(onHeard: (h: Heard) => void, onOff: (why: 'no-english' | 'no-mic' | 'stopped') => void) {
  if (proc) return;
  const boot = 'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))';
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', boot], { windowsHide: true });
  proc = p;
  let buf = '';
  let told = false;
  const off = (why: Parameters<typeof onOff>[0]) => {
    if (proc !== p || told) return;
    told = true;
    onOff(why);
  };
  p.stdin.on('error', () => undefined);
  p.stdin.write(`${Buffer.from(script(), 'utf8').toString('base64')}\n`);
  p.on('error', () => off('stopped'));
  p.on('exit', () => {
    off('stopped');
    if (proc === p) proc = null;
  });
  p.stdout.on('data', (d: Buffer) => {
    buf += d.toString('latin1');
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const [what, sure, wav] = buf.slice(0, nl).trim().split(' ');
      buf = buf.slice(nl + 1);
      if (proc !== p) return;
      if (what === 'no-english' || what === 'no-mic') off(what);
      if (what !== 'heard') continue;
      const audio = wav === '-' ? null : new Uint8Array(Buffer.from(wav, 'base64'));
      if (Number(sure) >= (audio ? SURE.more : SURE.alone)) onHeard({ sure: Number(sure), audio });
    }
  });
}
