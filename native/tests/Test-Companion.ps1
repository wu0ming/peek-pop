[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$native = Split-Path -Parent $PSScriptRoot
. "$native\Common.ps1"

function Assert($condition, [string]$message) {
    if (-not $condition) { throw $message }
}

function New-Frame([byte[]]$body) {
    ,([BitConverter]::GetBytes([int]$body.Length) + $body)
}

function Read-Bytes($stream, [int]$length) {
    $buffer = New-Object byte[] $length
    $offset = 0
    while ($offset -lt $length) {
        $pending = $stream.ReadAsync($buffer, $offset, ($length - $offset))
        Assert ($pending.Wait(10000)) 'Timed out reading native protocol.'
        Assert ($pending.Result -gt 0) 'Unexpected EOF in native response.'
        $offset += $pending.Result
    }
    ,$buffer
}

function Read-Response($process) {
    $stream = $process.StandardOutput.BaseStream
    $length = [BitConverter]::ToInt32((Read-Bytes $stream 4), 0)
    Assert ($length -gt 0 -and $length -lt 1024) "Invalid response size $length."
    [Text.Encoding]::UTF8.GetString((Read-Bytes $stream $length))
}

function Assert-Response($process, [bool]$ok, [string]$errorText) {
    $raw = Read-Response $process
    if ($ok) {
        Assert ($raw -ceq '{"ok":true}') "Expected a successful response, got $raw"
    } else {
        $result = $raw | ConvertFrom-Json
        Assert (($result.PSObject.Properties.Name -join ',') -ceq 'ok,error') "Unexpected response shape: $raw"
        Assert ($result.ok -is [bool] -and -not $result.ok -and $result.error -is [string]) "Expected an error response, got $raw"
        if ($errorText) { Assert ($result.error -ceq $errorText) "Expected '$errorText', got $raw" }
    }
}

function Send-Bytes($process, [byte[]]$bytes, [switch]$Fragment) {
    $input = $process.StandardInput.BaseStream
    if ($Fragment) {
        $input.Write($bytes, 0, 2)
        $input.Flush()
        Start-Sleep -Milliseconds 30
        $input.Write($bytes, 2, 3)
        $input.Flush()
        Start-Sleep -Milliseconds 30
        $input.Write($bytes, 5, ($bytes.Length - 5))
    } else {
        $input.Write($bytes, 0, $bytes.Length)
    }
    $input.Flush()
}

function Send-Request($process, [string]$json, [switch]$Fragment) {
    Send-Bytes $process (New-Frame ([Text.Encoding]::UTF8.GetBytes($json))) -Fragment:$Fragment
}

function Start-Host([string]$executable, [string]$arguments) {
    $info = New-Object Diagnostics.ProcessStartInfo($executable, $arguments)
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.CreateNoWindow = $true
    $process = [Diagnostics.Process]::Start($info)
    $processes.Add($process)
    $process
}

function Wait-ForExit($process, [int]$code = 0) {
    Assert ($process.WaitForExit(10000)) 'Host did not exit.'
    if ($process.ExitCode -ne $code) { throw "Host exit $($process.ExitCode): $($process.StandardError.ReadToEnd())" }
    $pending = $process.StandardOutput.BaseStream.ReadAsync((New-Object byte[] 1), 0, 1)
    Assert ($pending.Wait(500) -and $pending.Result -eq 0) 'Extra stdout or a pipe leaked to the browser process.'
}

function Assert-Launch([string]$browser, [string]$profile, [string[]]$suffix) {
    $directory = Join-Path $testRoot "companion data\$browser\Profiles\profile-$profile"
    $log = Join-Path $directory 'test-arguments.txt'
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (-not [IO.File]::Exists($log) -and $timer.ElapsedMilliseconds -lt 10000) { Start-Sleep -Milliseconds 40 }
    Assert ([IO.File]::Exists($log)) "Missing browser launch for $browser/$profile."
    $expected = @("--user-data-dir=$directory", '--profile-directory=Default', '--no-first-run', '--no-default-browser-check') + $suffix
    $actual = [IO.File]::ReadAllLines($log)
    Assert (($actual -join "`n") -ceq ($expected -join "`n")) "Wrong browser arguments: $($actual -join ' | ')"
    [IO.File]::Delete($log)
}

$testRoot = Join-Path $native ".test-$([Guid]::NewGuid().ToString('N'))"
$processes = New-Object 'Collections.Generic.List[Diagnostics.Process]'
$extensionId = 'a' * 32
$origin = "chrome-extension://$extensionId/ --parent-window=0"
$manager = @{ Edge = 'edge://extensions/'; Vivaldi = 'vivaldi://extensions/'; Chrome = 'chrome://extensions/' }

try {
    $browserDir = Join-Path $testRoot 'stub browser & tools'
    $null = [IO.Directory]::CreateDirectory($browserDir)
    $template = Join-Path $testRoot $PeekPopHostExe
    Build-PeekPopHost $template

    $framework = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
    $compiler = Join-Path $framework 'csc.exe'
    if (-not [IO.File]::Exists($compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
    $stub = Join-Path $browserDir 'stub.exe'
    & $compiler /nologo /warnaserror+ "/out:$stub" (Join-Path $PSScriptRoot 'BrowserStub.cs')
    Assert ($LASTEXITCODE -eq 0) 'Could not build the browser fixture.'

    foreach ($browser in 'Edge', 'Vivaldi', 'Chrome') {
        $browserExe = Join-Path $browserDir $PeekPopBrowserFiles[$browser]
        [IO.File]::Copy($stub, $browserExe)
        $selection = Resolve-PeekPopBrowser $browser.ToLowerInvariant() $browserExe
        Assert ($selection.Name -ceq $browser -and $selection.Executable -ceq $browserExe) 'Browser override was not resolved.'
        $directory = Join-Path $testRoot "companion data\$browser\Hosts\test-build"
        $null = [IO.Directory]::CreateDirectory($directory)
        $executable = Join-Path $directory $PeekPopHostExe
        [IO.File]::Copy($template, $executable)
        $mode = if ($browser -eq 'Chrome') { 'Window' } else { 'App' }
        Write-PeekPopJson (Join-Path $directory 'settings.json') @{
            Browser = $browser; Executable = $browserExe; ExtensionId = $extensionId; PreviewMode = $mode
        }

        $process = Start-Host $executable $origin
        $url = 'https://example.test/caf%C3%A9?q=a%20b&other=%22quoted%22#fragment'
        Send-Request $process ('{"url":"' + $url + '","pr\u006ffile":"research"}') -Fragment
        Assert-Response $process $true
        $previewArgs = if ($mode -eq 'App') { @("--app=$url") } else { @('--new-window', $url) }
        Assert-Launch $browser 'research' $previewArgs

        Send-Request $process '{"action":"manage","profile":"research"}'
        Assert-Response $process $true
        Assert-Launch $browser 'research' @('--new-window', $manager[$browser])

        if ($browser -eq 'Edge') {
            $requests = @(
                '[]', '{}', '{profile:"a",url:"https://example.test"}',
                '{"profile":"a","url":"https://example.test",}', '{"profile":"a","url":123}',
                '{"profile":"a","action":"manage","url":"https://example.test"}',
                '{"profile":"a","pr\u006ffile":"b"}', '{"profile":"a","url":"https://example.test/\z"}',
                '{"profile":"a","action":"Manage"}', '{"profile":null,"action":"manage"}',
                '{"profile":"../other","action":"manage"}', '{"profile":"UPPER","action":"manage"}',
                '{"profile":"a\u0000","action":"manage"}', '{"profile":"a\n","action":"manage"}',
                '{"profile":"a_b","action":"manage"}', '{"profile":"","action":"manage"}',
                ('{"profile":"' + ('a' * 33) + '","action":"manage"}')
            )
            foreach ($request in $requests) { Send-Request $process $request; Assert-Response $process $false }
            $deniedUrls = 'edge://extensions/', 'chrome://extensions/', 'vivaldi://extensions/', 'file:///C:/Windows',
                'javascript:alert(1)', 'data:text/html,hello', '//example.test', 'https:///example.test',
                'http://', 'https://user:pass@example.test', 'https://@example.test', 'http://a\b',
                ' https://example.test/', 'https://example.test/path space', 'https://example.test/" --incognito',
                "https://example.test/path`r`n--incognito", ('https://example.test/' + ('a' * 8192))
            foreach ($url in $deniedUrls) {
                Send-Request $process (@{ profile = 'rejected'; url = $url } | ConvertTo-Json -Compress)
                Assert-Response $process $false 'URL must be an absolute HTTP(S) address without credentials or unescaped whitespace.'
            }
            Send-Request $process '{"profile":"rejected","action":"list"}'
            Assert-Response $process $false 'Unsupported action. Use manage to open the extension manager.'
            Send-Bytes $process (New-Frame ([byte[]]@(0xc3, 0x28)))
            Assert-Response $process $false 'Native message must be valid UTF-8.'
            Assert (-not [IO.Directory]::Exists((Join-Path $testRoot 'companion data\Edge\Profiles\profile-rejected'))) 'Invalid requests created a profile.'

            Send-Request $process '{"profile":"con","url":"http://localhost:8080/"}'
            Assert-Response $process $true
            Assert-Launch 'Edge' 'con' @('--app=http://localhost:8080/')
            $maxProfile = '1' * 32
            Send-Request $process ('{"profile":"' + $maxProfile + '","action":"manage"}')
            Assert-Response $process $true
            Assert-Launch 'Edge' $maxProfile @('--new-window', $manager.Edge)

            $junction = Join-Path $testRoot 'companion data\Edge\Profiles\profile-linked'
            $target = Join-Path $testRoot 'unrelated-profile'
            $null = [IO.Directory]::CreateDirectory($target)
            $junctionCreated = $false
            try {
                $null = New-Item -Path $junction -ItemType Junction -Target $target
                $junctionCreated = $true
            } catch [ComponentModel.Win32Exception] {
                if ($_.Exception.NativeErrorCode -ne 5) { throw }
                Write-Host 'Skipped junction test because Windows denied creation of the fixture.'
            }
            if ($junctionCreated) {
                try {
                    Send-Request $process '{"profile":"linked","action":"manage"}'
                    Assert-Response $process $false 'The isolated profile path must use ordinary directories.'
                    Assert (-not [IO.Directory]::Exists((Join-Path $target 'Default'))) 'A linked profile modified its target.'
                } finally {
                    [IO.Directory]::Delete($junction)
                }
            }

            $occupied = Join-Path $testRoot 'companion data\Edge\Profiles\profile-occupied'
            [IO.File]::WriteAllText($occupied, 'existing file')
            Send-Request $process '{"profile":"occupied","action":"manage"}'
            Assert-Response $process $false 'Could not open the isolated browser. Check the browser installation and profile directory.'
            Assert ([IO.File]::ReadAllText($occupied) -ceq 'existing file') 'A launch modified a file at the profile path.'
        }

        $process.StandardInput.BaseStream.Close()
        Wait-ForExit $process

        $setup = Start-Host $executable '--setup research'
        Wait-ForExit $setup
        Assert-Launch $browser 'research' @('--new-window', $manager[$browser])
    }

    $blocked = Start-Host $executable "chrome-extension://$('b' * 32)/ --parent-window=0"
    Send-Request $blocked '{"profile":"untrusted","action":"manage"}'
    Assert-Response $blocked $false 'Caller extension is not registered.'
    Wait-ForExit $blocked 1

    foreach ($header in @([BitConverter]::GetBytes(0), [BitConverter]::GetBytes(65537), [BitConverter]::GetBytes(-1), [byte[]]@(5, 0))) {
        $malformed = Start-Host $executable $origin
        Send-Bytes $malformed $header
        $malformed.StandardInput.BaseStream.Close()
        Assert-Response $malformed $false 'Invalid native message length (maximum 64 KiB).'
        Wait-ForExit $malformed
    }

    $truncated = Start-Host $executable $origin
    Send-Bytes $truncated ([BitConverter]::GetBytes(10) + [byte[]]@(0x7b, 0x7d))
    $truncated.StandardInput.BaseStream.Close()
    Assert-Response $truncated $false 'Incomplete native message.'
    Wait-ForExit $truncated

    [IO.File]::Delete((Join-Path $directory 'settings.json'))
    $unconfigured = Start-Host $executable $origin
    Send-Request $unconfigured '{"profile":"research","action":"manage"}'
    Assert-Response $unconfigured $false 'Companion configuration is unavailable. Re-run Install.ps1.'
    Wait-ForExit $unconfigured 1

    Write-Host 'Passed native framing, validation, caller checks, browser selection, and isolated setup/preview/management launches.'
} finally {
    foreach ($process in $processes) {
        if (-not $process.HasExited) { $process.Kill(); $null = $process.WaitForExit(10000) }
        $process.Dispose()
    }
    if ([IO.Directory]::Exists($testRoot)) {
        $resolved = (Resolve-Path -LiteralPath $testRoot).ProviderPath
        Assert ([IO.Path]::GetDirectoryName($resolved) -ieq $native -and [IO.Path]::GetFileName($resolved) -match '^\.test-[0-9a-f]{32}$') 'Unexpected test directory.'
        # The last stub may still be proving it has no access to stdout.
        Start-Sleep -Milliseconds 1700
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
