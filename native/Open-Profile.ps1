[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateScript({ $_ -cmatch '\A[a-z0-9-]{1,32}\z' })]
    [string]$Profile,

    [ValidateSet('Auto', 'Vivaldi', 'Edge', 'Chrome')]
    [string]$Browser = 'Auto'
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\Common.ps1"

$browsers = if ($Browser -eq 'Auto') { 'Vivaldi', 'Edge', 'Chrome' } else { $Browser }
foreach ($name in $browsers) {
    $manifest = Get-PeekPopRegistration $name
    if ((Get-PeekPopRegistrationBrowser $manifest) -ne $name) { continue }

    $hostPath = Join-Path ([IO.Path]::GetDirectoryName($manifest)) $PeekPopHostExe
    if (-not [IO.File]::Exists($manifest) -or -not [IO.File]::Exists($hostPath)) {
        throw 'The registered companion is missing. Re-run Install.ps1.'
    }
    & $hostPath --setup $Profile
    if ($LASTEXITCODE -ne 0) { throw "Profile setup failed (exit $LASTEXITCODE)." }
    return
}
throw "No Peek Pop companion is registered for $Browser. Run Install.ps1 with the browser you use."
