param(
    [Parameter(Mandatory)] [string] $Installer,
    [Parameter(Mandatory)] [string] $Application,
    [Parameter(Mandatory)] [string] $Publisher,
    [string] $Agent
)
$ErrorActionPreference = 'Stop'
$files = @($Installer, $Application)
if ($Agent) { $files += $Agent }
foreach ($file in $files) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or
        $null -eq $signature.SignerCertificate -or
        $signature.SignerCertificate.Subject -cne $Publisher) {
        throw "Authenticode signature or publisher mismatch: $file ($($signature.Status))."
    }
}
