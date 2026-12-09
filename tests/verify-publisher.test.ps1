$ErrorActionPreference = 'Stop'
$verifier = Join-Path $PSScriptRoot '..\scripts\verify-publisher.ps1'
$publisher = 'CN=Papa Browser Test, O=Papa Browser Tests'
$state = @{
    CheckedFiles = [Collections.Generic.List[string]]::new()
    Status = 'Valid'
    Certificate = [pscustomobject]@{ Subject = $publisher }
}

function Get-AuthenticodeSignature {
    param([string] $LiteralPath)
    $state.CheckedFiles.Add($LiteralPath)
    [pscustomobject]@{
        Status = $state.Status
        SignerCertificate = $state.Certificate
    }
}

& $verifier -Application 'browser.exe' -Publisher $publisher
if ($state.CheckedFiles.Count -ne 1 -or $state.CheckedFiles[0] -ne 'browser.exe') {
    throw 'Portable verification must check the application without requiring an installer.'
}
$state.CheckedFiles.Clear()
& $verifier -Installer 'setup.exe' -Application 'browser.exe' -Agent 'agent.exe' -Publisher $publisher
if (($state.CheckedFiles -join ',') -ne 'browser.exe,setup.exe,agent.exe') {
    throw 'Installer verification must still check all three binaries.'
}

function Assert-Rejected {
    $rejected = $false
    try {
        & $verifier -Application 'browser.exe' -Publisher $publisher
    } catch {
        if ($_.Exception.Message -notlike 'Authenticode signature or publisher mismatch:*') { throw }
        $rejected = $true
    }
    if (-not $rejected) { throw 'Invalid signature or publisher was accepted.' }
}

$state.Status = 'NotSigned'
Assert-Rejected
$state.Status = 'HashMismatch'
Assert-Rejected
$state.Status = 'Valid'
$state.Certificate = [pscustomobject]@{ Subject = 'CN=Another Publisher, O=Another Publisher' }
Assert-Rejected
$state.Certificate = $null
Assert-Rejected
Write-Output 'Publisher verification tests passed.'
