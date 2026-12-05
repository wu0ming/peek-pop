[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidateScript({ $_ -cmatch '\A[a-p]{32}\z' })]
    [string]$ExtensionId,

    [ValidateSet('Auto', 'Vivaldi', 'Edge', 'Chrome')]
    [string]$Browser = 'Auto',

    [string]$BrowserExe,

    [ValidateSet('App', 'Window')]
    [string]$PreviewMode = 'App'
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\Common.ps1"

$selected = Resolve-PeekPopBrowser $Browser $BrowserExe
$name = $selected.Name
$PreviewMode = if ($PreviewMode -eq 'App') { 'App' } else { 'Window' }
$keyPath = Get-PeekPopRegistryKey $name
$previous = Get-PeekPopRegistration $name
$previousBrowser = Get-PeekPopRegistrationBrowser $previous
if ($previous -and -not $previousBrowser) {
    throw "HKCU\$keyPath already points to a manifest outside this companion's installation. Remove that registration before proceeding."
}

if (-not $PSCmdlet.ShouldProcess("HKCU\$keyPath", "Build and register the Peek Pop companion for $name")) { return }

$directory = Join-Path $PeekPopRoot "$name\Hosts\$([Guid]::NewGuid().ToString('N'))"
$null = [IO.Directory]::CreateDirectory($directory)
$hostPath = Join-Path $directory $PeekPopHostExe
$manifestPath = Join-Path $directory "$PeekPopHostName.json"
Build-PeekPopHost $hostPath

Write-PeekPopJson (Join-Path $directory 'settings.json') ([ordered]@{
    Browser = $name
    Executable = $selected.Executable
    ExtensionId = $ExtensionId
    PreviewMode = $PreviewMode
})
Write-PeekPopJson $manifestPath ([ordered]@{
    name = $PeekPopHostName
    description = 'Open Peek Pop previews in isolated browser profiles'
    path = $hostPath
    type = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
})

# Publish the registry pointer last so an interrupted build leaves a working registration.
$root = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', 'Registry32')
try {
    $key = $root.CreateSubKey($keyPath)
    try { $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String) }
    finally { $key.Dispose() }
} finally { $root.Dispose() }

if ($previousBrowser -and $previousBrowser -ne $name) {
    Write-Host "The shared registration now launches $name. The $previousBrowser profile data is still on disk."
}
Write-Host "Registered $PeekPopHostName for $name ($PreviewMode)."
Write-Host "Open a profile for extension setup with .\Open-Profile.ps1 -Browser $name -Profile research"
