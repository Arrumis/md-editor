const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

// Use .NET registry APIs so file names never pass through command parsing or
// the console code page. Only our ProgID and its named list entries are owned.
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$hk = [Microsoft.Win32.Registry]::CurrentUser
$root = $env:MDE_ROOT
$id = 'Local.MDEditor.Portable.Document'
$key = "$root\$id"
$apps = if ($root -eq 'Software\Classes') { 'Software\RegisteredApplications' } else { "$root\RegisteredApplications" }
$caps = "$key\Capabilities"
$appName = 'MD Editor'
$lists = '.md','.markdown','.txt' | ForEach-Object { "$root\$_\OpenWithProgids" }
$exe = $env:MDE_EXE
$action = $env:MDE_ACTION
function Read-State {
  $p = $hk.OpenSubKey($key)
  if (!$p) { return @{registered=$false;path=''} }
  $owner = $p.GetValue('PortableEditorPath','')
  $p.Dispose()
  if (!$owner) { throw 'foreign registration' }
  $cmd = $hk.OpenSubKey("$key\shell\open\command")
  $ok = $owner -eq $exe -and $cmd -and $cmd.GetValue('') -eq ('"' + $exe + '" "%1"')
  if ($cmd) { $cmd.Dispose() }
  foreach ($list in $lists) {
    $k = $hk.OpenSubKey($list)
    $ok = $ok -and $k -and ($k.GetValueNames() -contains $id)
    if ($k) { $k.Dispose() }
  }
  return @{registered=$ok;path=$owner}
}
$state = Read-State
$reg = $hk.OpenSubKey($apps)
$existing = if ($reg) { $reg.GetValue($appName); $reg.Dispose() }
if ($action -eq 'register') {
  if ($existing -and $existing -ne $caps) { throw 'different application' }
  $p = $hk.CreateSubKey($key)
  $p.SetValue('PortableEditorPath',$exe)
  $p.SetValue('','MD Editor')
  $p.SetValue('FriendlyAppName','MD Editor')
  $p.Dispose()
  $cmd = $hk.CreateSubKey("$key\shell\open\command")
  $cmd.SetValue('',('"' + $exe + '" "%1"'))
  $cmd.Dispose()
  $c = $hk.CreateSubKey($caps)
  $c.SetValue('ApplicationName',$appName)
  $c.SetValue('ApplicationDescription','Markdown and text editor')
  $c.Dispose()
  $types = $hk.CreateSubKey("$caps\FileAssociations")
  foreach ($ext in '.md','.markdown') { $types.SetValue($ext,$id) }
  $types.Dispose()
  $reg = $hk.CreateSubKey($apps)
  $reg.SetValue($appName,$caps)
  $reg.Dispose()
  foreach ($list in $lists) {
    $k = $hk.CreateSubKey($list)
    $k.SetValue($id,'')
    $k.Dispose()
  }
} elseif ($action -eq 'remove' -and $state.path) {
  if ($state.path -ne $exe) { throw 'different copy' }
  if ($existing -eq $caps) {
    $reg = $hk.OpenSubKey($apps,$true)
    $reg.DeleteValue($appName,$false)
    $reg.Dispose()
  }
  foreach ($list in $lists) {
    $k = $hk.OpenSubKey($list,$true)
    if ($k) { $k.DeleteValue($id,$false); $k.Dispose() }
  }
  $hk.DeleteSubKeyTree($key)
}
if ($action -ne 'status') {
  $state = Read-State
  if ($root -eq 'Software\Classes') {
    Add-Type -Namespace MDE -Name Shell -MemberDefinition '[System.Runtime.InteropServices.DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, System.IntPtr a, System.IntPtr b);'
    [MDE.Shell]::SHChangeNotify(0x08000000,0,[IntPtr]::Zero,[IntPtr]::Zero)
  }
}
$state | ConvertTo-Json -Compress
`;

async function openWith(action, exe, testId) {
  if (process.platform !== 'win32' || !['status', 'register', 'remove'].includes(action)
    || !path.isAbsolute(exe) || /["\r\n]/.test(exe) || !/\.exe$/i.test(exe)) throw new Error('Windows版の実行ファイルを指定してください。');
  let root = 'Software\\Classes';
  if (testId !== undefined) {
    if (!/^[a-f0-9-]{36}$/.test(testId)) throw new Error('Invalid test id');
    root = 'Software\\MDEditorTest-' + testId;
  }
  try {
    const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const { stdout } = await promisify(execFile)(shell, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { windowsHide: true, timeout: 15000, env: { ...process.env, MDE_ROOT: root, MDE_ACTION: action, MDE_EXE: exe } });
    return JSON.parse(stdout);
  } catch (cause) {
    throw new Error('「プログラムから開く」の登録状況とWindowsのアクセス権を確認してください。', { cause });
  }
}

module.exports = { openWith };
