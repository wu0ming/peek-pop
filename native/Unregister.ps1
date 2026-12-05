[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Vivaldi', 'Edge', 'Chrome')]
    [string]$Browser
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\Common.ps1"

$keyPath = Get-PeekPopRegistryKey $Browser
$manifest = Get-PeekPopRegistration $Browser
if (-not $manifest) { return }
if ((Get-PeekPopRegistrationBrowser $manifest) -ne $Browser) {
    throw "HKCU\$keyPath does not point to a Peek Pop installation for $Browser."
}
if ($PSCmdlet.ShouldProcess("HKCU\$keyPath", 'Unregister the Peek Pop companion')) {
    $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser', 'Registry32')
    try { $root.DeleteSubKey($keyPath, $false) }
    finally { $root.Dispose() }
}
