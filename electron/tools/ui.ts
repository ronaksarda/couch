// Screen, cursor, keyboard, and window control: persistent DPI-aware Win32+UIA PowerShell worker. Clicking and typing live in hands.ts.
import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chromium } from 'playwright-core';
import { ids, ref, ToolError, type Item, type Tool } from './rt';
import { KEY_VK, MOD_VK, parseKeys } from './ui-math';

// Win32 + UIAutomation preamble compiled once per persistent PowerShell worker.
const WIN32_HEAD = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
$uiaRefs = @(
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location,
  [System.Drawing.Bitmap].Assembly.Location
)
Add-Type -ReferencedAssemblies $uiaRefs -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

public static class CouchWin32 {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }

  public static void InitDpi() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }

  public static void Click(int x, int y, string btn) {
    InitDpi();
    SetCursorPos(x, y);
    var list = new List<INPUT>();
    uint down = btn == "right" ? 0x0008u : 0x0002u;
    uint up   = btn == "right" ? 0x0010u : 0x0004u;
    int reps  = btn == "double" ? 2 : 1;
    for (int i = 0; i < reps; i++) {
      list.Add(new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = down } } });
      list.Add(new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = up } } });
    }
    var arr = list.ToArray();
    SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Scroll(int delta) {
    var arr = new[] { new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = 0x0800u, mouseData = unchecked((uint)delta) } } } };
    SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Keys(ushort[] mods, ushort key) {
    var list = new List<INPUT>();
    foreach (var m in mods) list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = m } } });
    list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = key } } });
    list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = key, dwFlags = 2 } } });
    for (int i = mods.Length - 1; i >= 0; i--) list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = mods[i], dwFlags = 2 } } });
    var arr = list.ToArray();
    SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeText(string s, bool enter) {
    var list = new List<INPUT>();
    foreach (char ch in s) {
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wScan = ch, dwFlags = 4 } } });
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wScan = ch, dwFlags = 6 } } });
    }
    if (enter) {
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0x0D } } });
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = 2 } } });
    }
    var arr = list.ToArray();
    if (arr.Length > 0) SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }

  // Windows may refuse to hand over focus, so borrow the front window's input thread, then check who is really in front.
  public static bool FocusHandle(long hwnd) {
    var h = new IntPtr(hwnd);
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int i = 0; i < 4; i++) {
      var fg = GetForegroundWindow();
      if (fg == h) return true;
      uint pid; uint other = GetWindowThreadProcessId(fg, out pid); uint me = GetCurrentThreadId();
      // Never join a program that hangs: the keyboard of the user would hang with it.
      bool joined = other != 0 && other != me && !IsHungAppWindow(fg) && AttachThreadInput(me, other, true);
      try { BringWindowToTop(h); SetForegroundWindow(h); } finally { if (joined) AttachThreadInput(me, other, false); }
      System.Threading.Thread.Sleep(60);
    }
    return GetForegroundWindow() == h;
  }

  // The wheel goes to the window under the cursor, so put the cursor over the target first.
  public static void ScrollAt(long hwnd, int delta) {
    InitDpi(); POINT was; GetCursorPos(out was);
    var r = AutomationElement.FromHandle(new IntPtr(hwnd)).Current.BoundingRectangle;
    SetCursorPos((int)(r.X + r.Width * 0.6), (int)(r.Y + r.Height * 0.6));
    Scroll(delta); System.Threading.Thread.Sleep(60); SetCursorPos(was.X, was.Y);
  }

  static uint PidOf(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }
  static string ProcOf(uint pid) { try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  static string Clean(string s) { return (s ?? "").Replace("\\t", " ").Replace("\\r", " ").Replace("\\n", " ").Trim(); }

  // First line: the window the user is working in (top of the stack, not one of ours). Then the others.
  public static string Stack(int ownPid) {
    var rows = new List<string>();
    EnumWindows((h, _) => {
      if (!IsWindowVisible(h) || GetWindowTextLength(h) <= 0) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); // suspended Store apps look visible but are not
      if (cloaked != 0) return true;
      uint pid = PidOf(h);
      if (pid == ownPid) return true;
      var sb = new StringBuilder(300); GetWindowText(h, sb, sb.Capacity);
      string title = Clean(sb.ToString());
      if (title.Length == 0 || title == "Program Manager" || ProcOf(pid) == "msedgewebview2") return true; // the page inside an app: see PageOf
      rows.Add(h.ToInt64() + "\\t" + ProcOf(pid) + "\\t" + (IsIconic(h) ? "1" : "0") + "\\t" + title);
      return true;
    }, IntPtr.Zero);
    return string.Join("\\n", rows);
  }

  static List<AutomationElement> els = new List<AutomationElement>();
  static readonly HashSet<string> Useful = new HashSet<string> { "Button", "Edit", "ListItem", "Hyperlink", "TabItem", "MenuItem", "CheckBox", "RadioButton", "ComboBox", "TreeItem", "DataItem", "SplitButton", "Document", "Text", "Slider" };

  static string TypeOf(ControlType t) { var n = t.ProgrammaticName; return n.Substring(n.IndexOf('.') + 1); }

  // Numbered elements of one window. Position in els = id - 1, valid until the next Snapshot.
  public static string Snapshot(long hwnd, int max, int maxText) {
    InitDpi();
    els.Clear();
    var root = Root(hwnd);
    var cr = new CacheRequest();
    cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty);
    cr.Add(AutomationElement.IsEnabledProperty); cr.Add(AutomationElement.IsPasswordProperty); cr.Add(AutomationElement.HasKeyboardFocusProperty); cr.Add(AutomationElement.HelpTextProperty);
    AutomationElementCollection all;
    using (cr.Activate()) all = root.FindAll(TreeScope.Descendants, new AndCondition(new PropertyCondition(AutomationElement.IsOffscreenProperty, false), new PropertyCondition(AutomationElement.IsControlElementProperty, true)));
    var rows = new List<string>(); int texts = 0; string prevName = "";
    foreach (AutomationElement el in all) {
      if (els.Count >= max) break;
      string type = TypeOf(el.Cached.ControlType);
      if (!Useful.Contains(type)) continue;
      var r = el.Cached.BoundingRectangle;
      if (r.IsEmpty || r.Width < 3 || r.Height < 3) continue;
      string name = Clean(el.Cached.Name);
      if (name.Length == 0) name = Clean(el.Cached.HelpText);
      if (type == "Text") { if (name.Length == 0 || name == prevName || ++texts > maxText) continue; }
      prevName = name;
      bool pw = el.Cached.IsPassword;
      string val = "";
      if (!pw && (type == "Edit" || type == "ComboBox" || type == "Document")) {
        try { object p; if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) val = Clean(((ValuePattern)p).Current.Value); } catch {}
        if (val.Length > 300) val = val.Substring(0, 300);
      }
      if (name.Length > 200) name = name.Substring(0, 200);
      els.Add(el);
      rows.Add(string.Join("\\t", new string[] { els.Count.ToString(), type, el.Cached.IsEnabled ? "1" : "0", (lastField != null ? Automation.Compare(lastField, el) : el.Cached.HasKeyboardFocus) ? "1" : "0", pw ? "1" : "0",
        ((int)r.X).ToString(), ((int)r.Y).ToString(), ((int)r.Width).ToString(), ((int)r.Height).ToString(), name, val }));
    }
    return string.Join("\\n", rows);
  }

  // Press one element from the last Snapshot. It must still be the same thing, and really be on top at that spot.
  public static string PressEl(long hwnd, int id, string name, string btn) {
    if (id < 1 || id > els.Count) return "gone";
    var el = els[id - 1];
    System.Windows.Rect r; string now; string type;
    try { r = el.Current.BoundingRectangle; now = Clean(el.Current.Name); if (now.Length == 0) now = Clean(el.Current.HelpText); type = TypeOf(el.Current.ControlType); } catch { return "gone"; }
    if (now.Length > 200) now = now.Substring(0, 200);
    if (now != name) return "changed";
    if (r.IsEmpty || r.Width < 1) return "gone";
    if (!FocusHandle(hwnd)) return "nofocus";
    if (type == "Document") { try { el.SetFocus(); return "ok"; } catch { return "nofocus"; } } // the middle of a page could be any link
    int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    if (PidOf(WindowFromPoint(new POINT { X = x, Y = y })) != (uint)el.Current.ProcessId && PidOf(WindowFromPoint(new POINT { X = x, Y = y })) != PidOf(new IntPtr(hwnd))) return "covered";
    Click(x, y, btn);
    return "ok";
  }

  // ---------- background hands: act on a window without moving the mouse or taking the front from the user ----------

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] k);
  [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] k);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }

  static AutomationElement lastField; // where his typing goes: Windows only knows the user's focus
  static IntPtr clickAt = IntPtr.Zero; static POINT clickPt; static int clickTime;

  static void Nap(int ms) { System.Threading.Thread.Sleep(ms); }
  static bool IsEngine(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString().StartsWith("Chrome_WidgetWin"); }

  [StructLayout(LayoutKind.Sequential)] struct PROCINFO { public IntPtr a; public IntPtr b; public IntPtr c; public IntPtr d; public IntPtr pid; public IntPtr parent; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr p, int kind, ref PROCINFO info, int size, out int got);
  static uint ParentOf(uint pid) {
    try { using (var p = System.Diagnostics.Process.GetProcessById((int)pid)) { var i = new PROCINFO(); int got; return NtQueryInformationProcess(p.Handle, 0, ref i, Marshal.SizeOf(i), out got) == 0 ? (uint)i.parent.ToInt64() : 0; } } catch { return 0; }
  }

  // Some apps (WhatsApp) draw their page through a separate window that belongs to a helper process of theirs.
  // Their own window then looks empty. Zero when it is an ordinary app.
  static readonly Dictionary<IntPtr, IntPtr> pages = new Dictionary<IntPtr, IntPtr>();
  static IntPtr PageOf(IntPtr top) {
    IntPtr hit; if (pages.TryGetValue(top, out hit) && IsWindowVisible(hit)) return hit;
    hit = IntPtr.Zero; uint app = PidOf(top);
    EnumWindows((h, _) => {
      if (!IsEngine(h) || !IsWindowVisible(h) || PidOf(h) == app) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 100 || ProcOf(PidOf(h)) != "msedgewebview2" || ParentOf(PidOf(h)) != app) return true;
      hit = h; return false;
    }, IntPtr.Zero);
    if (hit != IntPtr.Zero) pages[top] = hit;
    return hit;
  }
  static AutomationElement Root(long hwnd) { var h = new IntPtr(hwnd); var page = IsEngine(h) ? IntPtr.Zero : PageOf(h); return AutomationElement.FromHandle(page != IntPtr.Zero ? page : h); }

  // The browser engine window at a point: the window itself (Chrome, Edge, Electron apps) or one inside it (WebView2 apps).
  // An engine takes posted mouse and key messages while another window has the front.
  static IntPtr Engine(IntPtr top, int x, int y) {
    if (IsEngine(top)) return top;
    IntPtr hit = IntPtr.Zero;
    EnumChildWindows(top, (c, _) => { RECT r; if (IsEngine(c) && IsWindowVisible(c) && GetWindowRect(c, out r) && x >= r.L && x < r.R && y >= r.T && y < r.B) hit = c; return true; }, IntPtr.Zero);
    return hit != IntPtr.Zero ? hit : PageOf(top);
  }
  static IntPtr Engine(IntPtr top) { RECT r; GetWindowRect(top, out r); return Engine(top, (r.L + r.R) / 2, (r.T + r.B) / 2); }

  [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint flags);
  // Classic controls are windows of their own and take posted clicks too. Selecting a row there would not count as a click.
  static IntPtr Classic(IntPtr top, AutomationElement el, string type, int x, int y) {
    if (Array.IndexOf(new[] { "ListItem", "TreeItem", "DataItem", "TabItem", "Button", "CheckBox", "RadioButton" }, type) < 0) return IntPtr.Zero;
    string kit = ""; try { kit = el.Current.FrameworkId; } catch {}
    if (kit != "Win32" && kit != "WinForm") return IntPtr.Zero;
    var w = top;
    for (int i = 0; i < 20; i++) { var p = new POINT { X = x, Y = y }; ScreenToClient(w, ref p); var c = ChildWindowFromPointEx(w, p, 1); if (c == IntPtr.Zero || c == w) break; w = c; }
    return w == top ? IntPtr.Zero : w;
  }

  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint how);
  // Behind the window of the user. A window put behind an always-on-top one (Stick himself, the taskbar) becomes always-on-top
  // too and then covers everything the user opens. So: behind the first ordinary window below it.
  static void Under(IntPtr h, IntPtr user) {
    if (user == IntPtr.Zero || user == h) return;
    var w = user;
    while (w != IntPtr.Zero && ((GetWindowLong(w, -20) & 8) != 0 || w == h || !IsWindowVisible(w))) w = GetWindow(w, 2);
    if (w != IntPtr.Zero) SetWindowPos(h, w, 0, 0, 0, 0, 0x13);
  }

  [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size; public uint time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT i);
  // Milliseconds since the user last touched the mouse or the keyboard.
  static int Idle() { var i = new LASTINPUT { size = 8 }; return GetLastInputInfo(ref i) ? unchecked(Environment.TickCount - (int)i.time) : 0; }

  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  static int pressed = -100000;
  // A window that comes forward within a moment of a key or a mouse button is the doing of the user. That one is left alone.
  public static bool Theirs() {
    bool now = false; for (int vk = 1; vk < 255; vk++) if ((GetAsyncKeyState(vk) & 0x8001) != 0) now = true;
    if (now && Idle() < 1500) pressed = Environment.TickCount;
    return unchecked(Environment.TickCount - pressed) < 1500;
  }
  // Alt+Tab, Win+Tab and drags are in progress while the key or button is down.
  static void LetSwitch() { for (int i = 0; i < 100 && (Down(0x12) || Down(0x5B) || Down(0x5C) || Down(1)); i++) Nap(30); }

  // Should the app jump forward, the front goes straight back to the window the user was in. Unless the user switched.
  static string Quietly(IntPtr target, Func<string> act) {
    LetSwitch(); Theirs();
    var user = GetForegroundWindow();
    // Two windows of one browser share a single "active" mark. Take it in a gap of the user's typing, and give it back at once.
    bool shared = user != IntPtr.Zero && user != target && PidOf(user) == PidOf(target) && IsEngine(user);
    if (shared && !HandsOff(400, 4000)) return "busy";
    string r = act();
    if (shared) { Nap(120); Pretend(user); }
    if (user == IntPtr.Zero || user == target) { Nap(150); return r; }
    for (int i = 0; i < 6; i++) {
      Nap(50);
      if (Theirs()) break;
      var now = GetForegroundWindow();
      if (now != user && PidOf(now) == PidOf(target)) { FocusHandle(user.ToInt64()); Under(target, user); }
    }
    return r;
  }

  // The user has touched nothing, the mouse included, for ms. Waits for that at most max ms.
  static bool HandsOff(int ms, int max) {
    for (int t = 0; Idle() < ms; t += 50) { if (t >= max) return false; Nap(50); }
    return true;
  }

  // A browser lists what is on a page only after it had the focus once. It gets it for a moment, see-through, while the user does nothing at all.
  static readonly Dictionary<IntPtr, int> woken = new Dictionary<IntPtr, int>();
  static bool Wake(IntPtr h) {
    int tries; woken.TryGetValue(h, out tries);
    if (tries >= 4 || Engine(h) == IntPtr.Zero || !HandsOff(2500, 0)) return false;
    woken[h] = tries + 1; // the first time often does not take
    var user = GetForegroundWindow();
    SeeThrough(h, 0, () => { FocusHandle(h.ToInt64()); Nap(150); if (user != IntPtr.Zero && !Theirs()) FocusHandle(user.ToInt64()); return 0; }, true);
    return true;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SetProp(IntPtr h, string name, IntPtr v);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetProp(IntPtr h, string name);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr h, string name);
  const string MARK = "StickSeeThrough"; // on the window itself, with its old style: whoever finds it can undo it
  static readonly object gate = new object();
  static void Solid(IntPtr h) {
    lock (gate) {
      long mark = GetProp(h, MARK).ToInt64(); if (mark == 0) return; int was = unchecked((int)mark);
      if ((was & 8) == 0) SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x13); if (h != GetForegroundWindow()) Under(h, GetForegroundWindow());
      SetLayeredWindowAttributes(h, 0, 255, 2); SetWindowLong(h, -20, was); RemoveProp(h, MARK);
    }
  }
  // A helper that was killed half way leaves a window invisible and on top of everything. The next one puts it right.
  public static void Heal() { EnumWindows((h, _) => { Solid(h); return true; }, IntPtr.Zero); }

  // A covered browser window stops updating its page. On top but fully see-through, it wakes up and the user sees nothing.
  static T SeeThrough<T>(IntPtr h, int ms, Func<T> act, bool front = false) {
    int ex = GetWindowLong(h, -20);
    LetSwitch();
    if (h == GetForegroundWindow() || (ex & 0x80000) != 0 || Engine(h) == IntPtr.Zero || PageOf(h) != IntPtr.Zero) return act();
    SetProp(h, MARK, new IntPtr((1L << 32) | (uint)ex)); // the extra bit: never zero
    SetWindowLong(h, -20, ex | 0x80000 | 0x20); SetLayeredWindowAttributes(h, 0, 0, 2);
    bool over = false;
    // Reading a big page takes a while. When the user switches to this window meanwhile, they must see it at once.
    var watch = System.Threading.Tasks.Task.Run(() => { while (!over) { if (GetForegroundWindow() == h && (!front || Theirs())) { Solid(h); return; } Nap(15); } });
    try { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13); Nap(ms); return act(); }
    finally { over = true; watch.Wait(200); Solid(h); }
  }

  public static string Look(long hwnd, int max, int maxText, int ms) {
    var h = new IntPtr(hwnd);
    string s = SeeThrough(h, ms, () => Snapshot(hwnd, max, maxText));
    while (h != GetForegroundWindow() && s.IndexOf(((char)9) + "Document" + ((char)9)) < 0 && Wake(h)) s = SeeThrough(h, 300, () => Snapshot(hwnd, max, maxText));
    return s;
  }

  // All text of the page or document, not only the part on the screen.
  public static string Read(long hwnd, int max) {
    var h = new IntPtr(hwnd);
    return SeeThrough(h, 200, () => {
      string best = "";
      foreach (AutomationElement d in Root(hwnd).FindAll(TreeScope.Descendants, new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)))) {
        try { object p; if (d.Current.IsPassword || !d.TryGetCurrentPattern(TextPattern.Pattern, out p)) continue; string t = ((TextPattern)p).DocumentRange.GetText(max); if (t.Length > best.Length) best = t; } catch {}
      }
      return Convert.ToBase64String(Encoding.UTF8.GetBytes(best), Base64FormattingOptions.InsertLineBreaks);
    });
  }


  // Put a window behind the one the user is in. A minimised one is opened there too. "min" = it was minimised.
  public static string Behind(long hwnd, long user) {
    var h = new IntPtr(hwnd); var u = new IntPtr(user); bool min = IsIconic(h);
    if (min) ShowWindow(h, 4);
    if (user != 0 && user != hwnd) { LetSwitch(); if (GetForegroundWindow() == h) { if (Theirs()) return "theirs"; FocusHandle(user); } Under(h, u); } // the user may have moved on to a third window: leave that
    return min ? "min" : "ok";
  }
  public static void Rest(long hwnd, bool min) { var h = new IntPtr(hwnd); var e = Engine(h); if (e != IntPtr.Zero && h != GetForegroundWindow()) { PostMessage(e, 6, IntPtr.Zero, IntPtr.Zero); PostMessage(e, 8, IntPtr.Zero, IntPtr.Zero); } if (min && h != GetForegroundWindow()) ShowWindow(h, 7); lastField = null; }

  // An engine takes keys only while it believes it is the active window. Telling it so moves nothing on the screen.
  static void Pretend(IntPtr w) { PostMessage(w, 6, new IntPtr(1), IntPtr.Zero); PostMessage(w, 7, IntPtr.Zero, IntPtr.Zero); }

  static IntPtr Pt(int x, int y) { return new IntPtr((y << 16) | (x & 0xffff)); }
  static void PostClick(IntPtr w, int x, int y, string btn, bool engine = true) {
    // Two clicks close together in time and place count as a double click.
    if (clickAt == w && Math.Abs(clickPt.X - x) < 10 && Math.Abs(clickPt.Y - y) < 10) Nap(Math.Max(0, 650 - (Environment.TickCount - clickTime)));
    var p = new POINT { X = x, Y = y }; ScreenToClient(w, ref p); var at = Pt(p.X, p.Y);
    uint down = btn == "right" ? 0x204u : 0x201u; var held = new IntPtr(btn == "right" ? 2 : 1);
    if (engine) Pretend(w);
    PostMessage(w, 0x200, IntPtr.Zero, at); PostMessage(w, down, held, at); PostMessage(w, down + 1, IntPtr.Zero, at);
    if (btn == "double") { PostMessage(w, 0x203, held, at); PostMessage(w, 0x202, IntPtr.Zero, at); }
    clickAt = w; clickPt = new POINT { X = x, Y = y }; clickTime = Environment.TickCount;
  }
  static void PostChars(IntPtr w, string s) { foreach (char ch in s) PostMessage(w, 0x102, new IntPtr(ch), new IntPtr(1)); }
  // The app reads Ctrl and Shift from its own key state, so that is set for the moment of the press.
  static void PostKey(IntPtr w, ushort[] mods, int vk) {
    uint pid; uint t = GetWindowThreadProcessId(w, out pid); uint me = GetCurrentThreadId();
    bool joined = mods.Length > 0 && !IsHungAppWindow(w) && AttachThreadInput(me, t, true); var old = new byte[256];
    if (joined) { GetKeyboardState(old); var k = (byte[])old.Clone(); foreach (var m in mods) { k[m] = 0x80; k[m == 0x11 ? 0xA2 : 0xA0] = 0x80; } SetKeyboardState(k); }
    try { PostMessage(w, 0x100, new IntPtr(vk), new IntPtr(1)); if (joined) Nap(60); PostMessage(w, 0x101, new IntPtr(vk), new IntPtr(unchecked((int)0xC0000001))); if (joined) Nap(40); }
    finally { if (joined) { foreach (var m in mods) { byte now = (byte)(Down(m) ? 0x80 : 0); old[m] = now; old[m == 0x11 ? 0xA2 : 0xA0] = now; } SetKeyboardState(old); AttachThreadInput(me, t, false); } }
  }

  static string ValueOf(AutomationElement el) { try { object p; if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return ((ValuePattern)p).Current.Value ?? ""; } catch {} return null; }

  // It must still be the thing the brain chose. Empty = fine.
  static string Check(int id, string name, out AutomationElement el, out System.Windows.Rect r, out string type) {
    el = null; r = System.Windows.Rect.Empty; type = "";
    if (id < 1 || id > els.Count) return "gone";
    el = els[id - 1]; string now;
    try { r = el.Current.BoundingRectangle; now = Clean(el.Current.Name); if (now.Length == 0) now = Clean(el.Current.HelpText); type = TypeOf(el.Current.ControlType); } catch { return "gone"; }
    if (now.Length > 200) now = now.Substring(0, 200);
    if (now != name) return "changed";
    return r.IsEmpty || r.Width < 1 ? "gone" : "";
  }

  static bool Pattern(AutomationElement el, string type) {
    object p; Action go = null;
    bool picks = type == "RadioButton" || type == "TabItem" || type == "TreeItem";
    if (type == "CheckBox" && el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var t = (TogglePattern)p; go = () => t.Toggle(); }
    else if (picks && el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var s = (SelectionItemPattern)p; go = () => s.Select(); }
    else if (el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { var i = (InvokePattern)p; go = () => i.Invoke(); }
    else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var s = (SelectionItemPattern)p; go = () => s.Select(); }
    else if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) { var e = (ExpandCollapsePattern)p; go = () => { if (e.Current.ExpandCollapseState == ExpandCollapseState.Expanded) e.Collapse(); else e.Expand(); }; }
    else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var t = (TogglePattern)p; go = () => t.Toggle(); }
    if (go == null) return false;
    // A button that opens a dialog only returns when the dialog closes, so do not wait for it.
    try { System.Threading.Tasks.Task.Run(go).Wait(2000); return true; } catch { return false; }
  }

  // All of these answer "ok", why not, or "front": only possible with the window in front.
  public static string BgPress(long hwnd, int id, string name, string btn) {
    AutomationElement el; System.Windows.Rect r; string type; string bad = Check(id, name, out el, out r, out type);
    if (bad.Length > 0) return bad;
    var top = new IntPtr(hwnd); int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    bool field = type == "Edit" || type == "ComboBox" || type == "Document";
    return Quietly(top, () => {
      var eng = Engine(top, x, y);
      lastField = field ? el : null;
      if (type == "Document") return "ok"; // the middle of a page could be any link
      if (eng != IntPtr.Zero) { PostClick(eng, x, y, btn); return "ok"; }
      var own = Classic(top, el, type, x, y);
      if (own != IntPtr.Zero) { PostClick(own, x, y, btn, false); return "ok"; }
      if (btn != "left") return "front";
      return type == "Edit" || Pattern(el, type) ? "ok" : "front";
    });
  }

  public static string BgType(long hwnd, int id, string name, string text, bool clear) {
    AutomationElement el = lastField; System.Windows.Rect r; string type;
    if (id > 0) { string bad = Check(id, name, out el, out r, out type); if (bad.Length > 0) return bad; }
    if (el == null) return "front";
    try { if (el.Current.IsPassword) return "password"; if (el.Current.ClassName.StartsWith("Omnibox")) return "address"; r = el.Current.BoundingRectangle; } catch { return "gone"; }
    var top = new IntPtr(hwnd); int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    string old = ValueOf(el); var none = new ushort[0];
    string did = Quietly(top, () => {
      var eng = Engine(top, x, y); int own = 0; try { own = el.Current.NativeWindowHandle; } catch {}
      if (eng != IntPtr.Zero) {
        if (lastField == null || !Automation.Compare(lastField, el)) { PostClick(eng, x, y, "left"); Nap(150); } else { Pretend(eng); Nap(60); }
        if (clear) PostKey(eng, new ushort[] { 0x11 }, 0x41); else if (!string.IsNullOrEmpty(old)) PostKey(eng, new ushort[] { 0x11 }, 0x23);
        var rows = text.Replace("\\r", "").Split('\\n');
        for (int i = 0; i < rows.Length; i++) { if (i > 0) PostKey(eng, new ushort[] { 0x10 }, 0x0D); PostChars(eng, rows[i]); }
      } else {
        object p; bool set = false;
        if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly) {
          string all = (clear || string.IsNullOrEmpty(old) ? "" : old) + text;
          try { ((ValuePattern)p).SetValue(all.Replace("\\r", "").Replace("\\n", "\\r\\n")); set = true; } catch {}
        }
        if (!set) { if (own == 0 || clear) return "front"; PostChars(new IntPtr(own), text.Replace("\\r", "").Replace("\\n", "\\r")); }
      }
      lastField = el;
      return "ok";
    });
    if (did != "ok" || text.Trim().Length == 0 || old == null) return did;
    return SeeThrough(top, 0, () => {
      for (int i = 0; i < 12; i++) { string now = ValueOf(el); if (now != old || (clear && now == text)) return "ok"; Nap(60); }
      // Nothing arrived, as far as Windows can tell. A browser page can be late to report it, and typing it again would double it.
      return Engine(top, x, y) != IntPtr.Zero ? "ok" : "front";
    });
  }

  public static string BgKeys(long hwnd, ushort[] mods, int vk) {
    foreach (var m in mods) if (m != 0x11 && m != 0x10) return "front";
    var top = new IntPtr(hwnd); IntPtr eng = Engine(top); int own = 0;
    if (lastField != null) try { var r = lastField.Current.BoundingRectangle; eng = Engine(top, (int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2)); own = lastField.Current.NativeWindowHandle; } catch {}
    if (eng == IntPtr.Zero && own == 0) return "front";
    return Quietly(top, () => { if (eng != IntPtr.Zero) { Pretend(eng); Nap(60); } PostKey(eng != IntPtr.Zero ? eng : new IntPtr(own), mods, vk); return "ok"; });
  }

  public static string BgScroll(long hwnd, int delta) {
    var top = new IntPtr(hwnd); RECT r; GetWindowRect(top, out r); int x = r.L + (r.R - r.L) * 6 / 10; int y = r.T + (r.B - r.T) * 6 / 10;
    var eng = Engine(top, x, y);
    if (eng != IntPtr.Zero) return SeeThrough(top, 150, () => { for (int i = 0; i < 5; i++) { PostMessage(eng, 0x20A, new IntPtr((delta / 5) << 16), Pt(x, y)); Nap(40); } Nap(250); return "ok"; });
    var box = AutomationElement.FromHandle(top).FindFirst(TreeScope.Descendants, new PropertyCondition(ScrollPattern.VerticallyScrollableProperty, true));
    if (box == null) return "front";
    ((ScrollPattern)box.GetCurrentPattern(ScrollPattern.Pattern)).ScrollVertical(delta < 0 ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement);
    return "ok";
  }

  public static string BgClickAt(long hwnd, int x, int y) {
    var top = new IntPtr(hwnd); var eng = Engine(top, x, y); if (eng == IntPtr.Zero) return "front";
    lastField = null; return Quietly(top, () => { PostClick(eng, x, y, "left"); return "ok"; });
  }

  // The last resort: wait until the user does nothing, not even moving the mouse, take the front for a moment, and put everything back.
  static string Borrow(long hwnd, Func<string> act) {
    if (!HandsOff(1500, 10000)) return "busy";
    var user = GetForegroundWindow(); POINT c; GetCursorPos(out c);
    if (!FocusHandle(hwnd)) return "nofocus";
    try { return act(); }
    finally { Nap(150); SetCursorPos(c.X, c.Y); if (user != IntPtr.Zero && user != new IntPtr(hwnd)) { FocusHandle(user.ToInt64()); Under(new IntPtr(hwnd), user); } }
  }
  public static string HardPress(long hwnd, int id, string name, string btn) { return Borrow(hwnd, () => PressEl(hwnd, id, name, btn)); }
  public static string HardClickAt(long hwnd, int x, int y) { return Borrow(hwnd, () => { Click(x, y, "left"); return "ok"; }); }
  public static string HardKeys(long hwnd, ushort[] mods, ushort key) { return Borrow(hwnd, () => { Keys(mods, key); return "ok"; }); }
  public static string HardScroll(long hwnd, int delta) { return Borrow(hwnd, () => { ScrollAt(hwnd, delta); return "ok"; }); }
  public static string HardType(long hwnd, int id, string name, string text, bool clear) {
    return Borrow(hwnd, () => {
      if (id > 0) { string did = PressEl(hwnd, id, name, "left"); if (did != "ok") return did; Nap(120); }
      // The click can land in a password box, so ask Windows what is focused now.
      try { if (AutomationElement.FocusedElement.Current.IsPassword) return "password"; } catch {}
      if (clear) Keys(new ushort[] { 0x11 }, 0x41);
      var rows = text.Replace("\\r", "").Split('\\n');
      for (int i = 0; i < rows.Length; i++) {
        if (i > 0) Keys(new ushort[] { 0x10 }, 0x0D);
        for (int at = 0; at < rows[i].Length; at += 400) { if (GetForegroundWindow() != new IntPtr(hwnd)) return "nofocus"; TypeText(rows[i].Substring(at, Math.Min(400, rows[i].Length - at)), false); Nap(30); }
      }
      return "ok";
    });
  }

  // A picture of one window, also when it is covered. "x,y,width,height" on the first line, then a JPEG.
  public static string Picture(long hwnd, int maxWidth) {
    var h = new IntPtr(hwnd); RECT r; GetWindowRect(h, out r); int w = Math.Max(1, r.R - r.L); int ht = Math.Max(1, r.B - r.T);
    SeeThrough(h, 350, () => 0);
    using (var full = new System.Drawing.Bitmap(w, ht)) {
      using (var g = System.Drawing.Graphics.FromImage(full)) { var dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); }
      double k = Math.Min(1.0, (double)maxWidth / w);
      using (var small = new System.Drawing.Bitmap(full, new System.Drawing.Size((int)(w * k), (int)(ht * k)))) using (var ms = new System.IO.MemoryStream()) {
        small.Save(ms, System.Drawing.Imaging.ImageFormat.Jpeg);
        return r.L + "," + r.T + "," + w + "," + ht + "\\n" + Convert.ToBase64String(ms.ToArray(), Base64FormattingOptions.InsertLineBreaks);
      }
    }
  }
}
"@
[CouchWin32]::InitDpi()
[CouchWin32]::Heal()
while ($line = [Console]::In.ReadLine()) {
  if ($line -eq "__EXIT__") { break }
  try {
    $cmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
    $res = Invoke-Expression $cmd | Out-String -Width 4000
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($res.Trim()))
    [Console]::Out.WriteLine("__OK__:" + $b64)
  } catch {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.Exception.Message))
    [Console]::Out.WriteLine("__ERR__:" + $b64)
  }
  [Console]::Out.Flush()
}
`;

let psProc: ChildProcessWithoutNullStreams | null = null;
let psBuf = '';
let psPending: { res: (v: string) => void; rej: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
let psQueue: Promise<unknown> = Promise.resolve();

function killPs() {
  if (psProc) {
    try { psProc.kill(); } catch {}
    psProc = null;
  }
  psBuf = '';
}
// Not killed: it may hold a window see-through for a moment. It puts that back, then ends by itself.
app?.on?.('before-quit', () => psProc?.stdin.end());

function ensurePs(): ChildProcessWithoutNullStreams {
  if (psProc && !psProc.killed && psProc.exitCode === null) return psProc;
  psBuf = '';
  // The script goes in as the first line of stdin: a Windows command line stops at 32k characters.
  const boot = 'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))';
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', boot], { windowsHide: true });
  p.stdin.on('error', () => undefined); // the worker died: its exit handler reports it
  p.stdin.write(`${Buffer.from(WIN32_HEAD, 'utf8').toString('base64')}\n`);
  p.stdout.on('data', (d: Buffer) => {
    if (psProc !== p) return; // a killed one has nothing to say to the request of the next one
    psBuf += d.toString('utf8');
    let nl: number;
    while ((nl = psBuf.indexOf('\n')) >= 0) {
      const line = psBuf.slice(0, nl).trim();
      psBuf = psBuf.slice(nl + 1);
      if (!psPending) continue;
      if (line.startsWith('__OK__:')) {
        const cur = psPending; psPending = null; clearTimeout(cur.timer);
        cur.res(Buffer.from(line.slice(7), 'base64').toString('utf8'));
      } else if (line.startsWith('__ERR__:')) {
        const cur = psPending; psPending = null; clearTimeout(cur.timer);
        cur.rej(new Error(Buffer.from(line.slice(8), 'base64').toString('utf8')));
      }
    }
  });
  p.on('exit', () => {
    if (psProc !== p) return;
    if (psPending) {
      const cur = psPending; psPending = null; clearTimeout(cur.timer);
      cur.rej(new Error('ps-worker-exited'));
    }
    psProc = null;
  });
  psProc = p;
  return p;
}

/** Run a PowerShell snippet against the persistent Win32 worker (< 15 ms after warm-up). */
export const runPs = (script: string, timeout = 8000): Promise<string> => {
  const job = psQueue.then(
    () =>
      new Promise<string>((res, rej) => {
        const p = ensurePs();
        const timer = setTimeout(() => {
          if (psPending) { psPending = null; killPs(); ensurePs(); rej(new Error('ps-timeout')); } // the new one starts with Heal()
        }, timeout);
        psPending = { res, rej, timer };
        p.stdin.write(`${Buffer.from(script, 'utf8').toString('base64')}\n`);
      }),
  );
  psQueue = job.catch(() => undefined);
  return job;
};

/** Text for a PowerShell command. Always this, never quotes: PowerShell also ends a string at a curly quote. */
export const b64 = (s: string) => `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(s, 'utf8').toString('base64')}'))`;
export const lines = (s: string) => s.split(/\r?\n/).filter(Boolean).map((l) => l.replace(/\r$/, '').split('\t'));

export type Win = { hwnd: number; app: string; min: boolean; title: string };
/** Open windows front to back, without his own: after typing to him, his dialogue is the one in front. */
export async function stack(): Promise<Win[]> {
  return lines(await runPs(`[CouchWin32]::Stack(${process.pid})`)).map(([h, app = '', min, ...t]) => ({ hwnd: Number(h), app, min: min === '1', title: t.join(' ') }));
}
export const front = (rows: Win[]) => rows.find((r) => !r.min);

/** Keys and the wheel go to the window the user was working in. */
async function toFront(): Promise<Win> {
  const top = front(await stack());
  if (!top) throw new ToolError('No open window to do that in.');
  if ((await runPs(`[CouchWin32]::FocusHandle(${top.hwnd})`)) !== 'True') throw new ToolError("Windows wouldn't switch to that window.");
  return top;
}

// ponytail: optional CDP fast-path on localhost:9222 when user launches Chrome/Edge with --remote-debugging-port=9222.
async function tryFocusCdpTab(query: string): Promise<string | null> {
  try {
    const browser = await chromium.connectOverCDP('http://localhost:9222', { timeout: 500 });
    try {
      const pages = browser.contexts().flatMap((c) => c.pages());
      const q = query.toLowerCase();
      const match = pages.find((p) => p.url().toLowerCase().includes(q));
      if (match) {
        await match.bringToFront();
        return await match.title().catch(() => match.url());
      }
      for (const p of pages) {
        const t = await p.title().catch(() => '');
        if (t.toLowerCase().includes(q)) {
          await p.bringToFront();
          return t;
        }
      }
      return null;
    } finally {
      await browser.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export const uiTools: Record<string, Tool<any>> = {
  'window.list': {
    async run() {
      const wins = (await stack()).slice(0, 9);
      if (!wins.length) throw new ToolError('No open windows found.');
      const items: Item[] = ids(
        wins.map((w) => ({ kind: 'app' as const, title: w.title, detail: w.app, data: { hwnd: w.hwnd, title: w.title } })),
      );
      return { items, say: `${wins.length} open windows.` };
    },
  },
  'window.focus': {
    async run(a: { title?: string; ref?: string }, ctx) {
      const item = a.ref ? ref(a.ref, ctx) : null;
      const needle = (item ? String(item.data.title ?? item.title) : a.title ?? '').trim();
      if (!needle) throw new ToolError('Which window should I switch to?');
      const wins = await stack();
      const q = needle.toLowerCase();
      const itemHwnd = typeof item?.data.hwnd === 'number' ? item.data.hwnd : undefined;
      const hit =
        (itemHwnd ? wins.find((w) => w.hwnd === itemHwnd) : undefined) ??
        wins.find((w) => w.title.toLowerCase().includes(q) || w.app.toLowerCase().includes(q));
      const cdpTitle = hit ? null : await tryFocusCdpTab(needle);
      if (!hit && !cdpTitle) throw new ToolError(`Couldn't find an open window matching "${needle}".`);
      if (hit && (await runPs(`[CouchWin32]::FocusHandle(${hit.hwnd})`)) !== 'True') throw new ToolError("Windows wouldn't switch to that window.");
      return { say: `Switched to ${cdpTitle ?? hit!.title}.` };
    },
  },
  'ui.scroll': {
    async run(a: { direction: 'up' | 'down'; amount?: number }) {
      const n = Math.min(10, Math.max(1, a.amount ?? 3));
      const top = await toFront();
      await runPs(`[CouchWin32]::ScrollAt(${top.hwnd}, ${(a.direction === 'up' ? 120 : -120) * n})`);
      return { say: `Scrolled ${a.direction}.` };
    },
  },
  'ui.key': {
    async prepare(a: { keys: string }) {
      const { mods, key } = parseKeys(a.keys);
      return {
        action: `Press ${[...mods, key].join('+')}`,
        source: 'Keyboard',
        dest: 'Active window',
        size: '1 shortcut',
        fingerprint: async () => `key:${mods.join('+')}+${key}`,
      };
    },
    async run(a: { keys: string }) {
      const { mods, key } = parseKeys(a.keys);
      const modVks = mods.map((m) => MOD_VK[m]).join(',');
      await toFront();
      await runPs(`[CouchWin32]::Keys([uint16[]]@(${modVks}), ${KEY_VK[key]})`);
      return { say: `Pressed ${a.keys}.` };
    },
  },
};
