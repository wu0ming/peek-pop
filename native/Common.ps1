$PeekPopHostName = 'com.peekpop.profiles'
$PeekPopHostExe = 'PeekPop.Profiles.exe'
$PeekPopRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PeekPop\Native'
$PeekPopBrowserFiles = @{ Vivaldi = 'vivaldi.exe'; Edge = 'msedge.exe'; Chrome = 'chrome.exe' }
$PeekPopBrowserDirs = @{ Vivaldi = 'Vivaldi'; Edge = 'Microsoft\Edge'; Chrome = 'Google\Chrome' }

function Resolve-PeekPopBrowser {
    param([string]$Browser, [string]$BrowserExe)

    $browsers = if ($Browser -eq 'Auto') { 'Vivaldi', 'Edge', 'Chrome' } else { 'Vivaldi', 'Edge', 'Chrome' -eq $Browser }
    if ($BrowserExe) {
        if ($Browser -eq 'Auto') { throw 'Choose -Browser Vivaldi, Edge, or Chrome when using -BrowserExe.' }
        $Browser = [string]$browsers
        if ($BrowserExe -notmatch '\A[a-z]:[\\/]' -or
            [IO.Path]::GetFileName($BrowserExe) -ne $PeekPopBrowserFiles[$Browser] -or
            -not [IO.File]::Exists($BrowserExe)) {
            throw "-BrowserExe must be the full local path to $($PeekPopBrowserFiles[$Browser])."
        }
        return @{ Name = $Browser; Executable = [IO.Path]::GetFullPath($BrowserExe) }
    }

    $baseDirs = @($env:LOCALAPPDATA, $env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)})
    foreach ($name in $browsers) {
        $file = $PeekPopBrowserFiles[$name]
        foreach ($hive in 'CurrentUser', 'LocalMachine') {
            foreach ($view in 'Registry32', 'Registry64') {
                $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
                try {
                    $key = $root.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\App Paths\$file")
                    if ($null -ne $key) {
                        try { $path = ([string]$key.GetValue('')).Trim('"') }
                        finally { $key.Dispose() }
                        if ($path -match '\A[a-z]:[\\/]' -and [IO.Path]::GetFileName($path) -eq $file -and [IO.File]::Exists($path)) {
                            return @{ Name = $name; Executable = [IO.Path]::GetFullPath($path) }
                        }
                    }
                } catch [System.Security.SecurityException], [System.UnauthorizedAccessException] {
                    # An unreadable App Paths key doesn't rule out a standard installation.
                } finally { $root.Dispose() }
            }
        }
        foreach ($base in $baseDirs) {
            if (-not $base) { continue }
            $path = Join-Path $base "$($PeekPopBrowserDirs[$name])\Application\$file"
            if ([IO.File]::Exists($path)) { return @{ Name = $name; Executable = $path } }
        }
    }
    throw "Could not find $Browser browser. Specify -Browser and -BrowserExe for a nonstandard installation."
}

function Build-PeekPopHost {
    param([string]$Output)

    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
    if (-not [IO.File]::Exists((Join-Path $framework 'csc.exe'))) {
        $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
    }
    $compiler = Join-Path $framework 'csc.exe'
    if (-not [IO.File]::Exists($compiler)) { throw 'The Windows .NET Framework C# compiler was not found.' }
    & $compiler /nologo /target:exe /optimize+ /warnaserror+ "/out:$Output" `
        "/reference:$(Join-Path $framework 'System.Web.Extensions.dll')" (Join-Path $PSScriptRoot 'Host.cs')
    if ($LASTEXITCODE -ne 0) { throw "Could not compile the native host (exit $LASTEXITCODE)." }
}

function Get-PeekPopRegistryKey {
    param([string]$Browser)

    # Vivaldi on Windows uses the Chrome registration for compatibility.
    $vendor = if ($Browser -eq 'Edge') { 'Microsoft\Edge' } else { 'Google\Chrome' }
    "Software\$vendor\NativeMessagingHosts\$PeekPopHostName"
}

function Get-PeekPopRegistration {
    param([string]$Browser)

    $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', 'Registry32')
    try {
        $key = $root.OpenSubKey((Get-PeekPopRegistryKey $Browser))
        if ($null -ne $key) {
            try { [string]$key.GetValue('') }
            finally { $key.Dispose() }
        }
    } finally { $root.Dispose() }
}

function Get-PeekPopRegistrationBrowser {
    param([string]$ManifestPath)

    foreach ($browser in 'Vivaldi', 'Edge', 'Chrome') {
        $prefix = [regex]::Escape((Join-Path $PeekPopRoot "$browser\Hosts"))
        $manifest = [regex]::Escape("$PeekPopHostName.json")
        if ($ManifestPath -match "\A$prefix\\[0-9a-f]{32}\\$manifest\z") { return $browser }
    }
}

function Write-PeekPopJson {
    param([string]$Path, $Data)

    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText($Path, ($Data | ConvertTo-Json -Depth 4), $utf8)
}
