; adbdeck 安装包脚本（Inno Setup 6.3+；编译：ISCC /DAppVersion=x.y.z installer.iss）
; 数据/代码许可见仓库 README；安装器自动补装缺失的系统运行时（.NET 8 桌面运行时 / Windows App SDK 1.6）。

#define AppName "adbdeck"
#define AppExe "Adbdeck.WinClient.exe"

[Setup]
AppId={{D4A8C0F1-9E27-4B6A-8C3D-5E1F2A7B9C60}
AppName={#AppName}
AppVersion={#AppVersion}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=adbdeck-setup-{#AppVersion}
OutputDir=out
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\{#AppExe}

[Files]
Source: "..\publish\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"

[Code]
// —— 命令输出捕获到文件（Inno 的 Exec 不带 stdout）——
function CmdCapture(const CmdLine, OutFile: String): Boolean;
var Code: Integer;
begin
  DeleteFile(OutFile);
  Result := Exec(ExpandConstant('{cmd}'), '/C ' + CmdLine + ' > "' + OutFile + '" 2>&1', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function FileContains(const FileName, Needle: String): Boolean;
var Text: AnsiString;
begin
  Result := False;
  if LoadStringFromFile(FileName, Text) then
    Result := Pos(Needle, Text) > 0;
end;

// .NET 8 桌面运行时（Microsoft.WindowsDesktop.App 8.x）
function HasNet8Desktop: Boolean;
var R: String;
begin
  R := ExpandConstant('{tmp}\adbdeck-dotnet.txt');
  if not CmdCapture('dotnet --list-runtimes', R) then
  begin
    Result := False;
    Exit;
  end;
  Result := FileContains(R, 'Microsoft.WindowsDesktop.App 8.');
end;

// Windows App SDK 1.6 运行时（按用户装或机器装都算）
function HasWinAppSdk: Boolean;
var R: String;
begin
  R := ExpandConstant('{tmp}\adbdeck-winsdk.txt');
  CmdCapture('powershell -NoProfile -Command "(Get-AppxPackage -Name Microsoft.WindowsAppRuntime.1.6* | Measure-Object).Count"', R);
  if FileContains(R, '0') = False then
  begin
    Result := True;
    Exit;
  end;
  CmdCapture('powershell -NoProfile -Command "(Get-AppxPackage -AllUsers -Name Microsoft.WindowsAppRuntime.1.6* -ErrorAction SilentlyContinue | Measure-Object).Count"', R);
  Result := FileContains(R, '0') = False;
end;

procedure InstallPrereqFromUrl(const Url, Args, Caption, ManualUrl: String);
var Code: Integer; Ps, Exe, Script: String;
begin
  WizardForm.StatusLabel.Caption := Caption;
  Exe := ExpandConstant('{tmp}dbdeck-prereq.exe');
  Ps := ExpandConstant('{tmp}dbdeck-prereq.ps1');
  Script := '$ProgressPreference="SilentlyContinue";' +
    '[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;' +
    'Invoke-WebRequest -Uri "' + Url + '" -OutFile "' + Exe + '" -UseBasicParsing;' +
    'Start-Process -FilePath "' + Exe + '" -ArgumentList "' + Args + '" -Wait';
  SaveStringToFile(Ps, Script, False);
  if not Exec(ExpandConstant('{powershell}'), '-NoProfile -ExecutionPolicy Bypass -File "' + Ps + '"', '', SW_SHOW, ewWaitUntilTerminated, Code) then
    MsgBox('自动安装组件失败：请手动从 ' + ManualUrl + ' 下载安装。', mbError, MB_OK);
  DeleteFile(Ps);
  DeleteFile(Exe);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Missing, Url, Installer, R: String;
  Code: Integer;
begin
  Result := '';
  Missing := '';
  if not HasNet8Desktop then
    Missing := Missing + #13#10 + '  · .NET 8 桌面运行时';
  if not HasWinAppSdk then
    Missing := Missing + #13#10 + '  · Windows App SDK 1.6 运行时';

  if Missing = '' then
    Exit;

  if MsgBox('adbdeck 需要以下系统组件（检测到未安装）：' + #13#10 + Missing + #13#10#13#10 +
    '现在自动下载并安装吗？（安装过程可能需要一两分钟，无需重启）',
    mbConfirmation, MB_YESNO) = IDNO then
  begin
    Result := '用户取消安装组件。仍可以继续手动安装后运行 adbdeck。';
    Exit;
  end;

  if not HasNet8Desktop then
    InstallPrereqFromUrl('https://aka.ms/dotnet/8.0/windowsdesktop-runtime-win-x64.exe',
      '/install /quiet /norestart', '正在安装 .NET 8 桌面运行时…',
      'https://dotnet.microsoft.com/download/dotnet/8.0');
  if not HasWinAppSdk then
    InstallPrereqFromUrl('https://aka.ms/windowsappsdk/1.6/latest/windowsappruntimeinstall-x64.exe',
      '-quiet', '正在安装 Windows App SDK 1.6 运行时…',
      'https://learn.microsoft.com/windows/apps/windows-app-sdk/downloads');

  R := ExpandConstant('{tmp}\adbdeck-dotnet.txt');
  DeleteFile(R);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Code: Integer;
begin
  if CurStep = ssPostInstall then
    Exec(ExpandConstant('{cmd}'), '/C exit 0', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;
