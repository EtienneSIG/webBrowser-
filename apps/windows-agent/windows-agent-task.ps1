param(
    [Parameter(Mandatory)]
    [ValidateSet('Install', 'Start', 'Stop', 'Uninstall')]
    [string]$Mode,

    [ValidateSet('win-x64', 'win-arm64')]
    [string]$RuntimeIdentifier = 'win-x64'
)

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'This command requires Windows.'
}

$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [System.Security.Principal.WindowsPrincipal]::new($identity)
if ($principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this command without elevation.'
}

$install = Join-Path $env:LOCALAPPDATA 'Papa Browser\windows-agent'
$exe = Join-Path $install 'Papa.WindowsAgent.exe'
$name = "Papa Browser Windows Agent $($identity.User.Value)"
$task = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue

if ($Mode -eq 'Install') {
    if ($null -ne $task) {
        throw 'The task already exists. Uninstall it before publishing another version.'
    }
    $packaged = Join-Path $PSScriptRoot 'agent'
    if (Test-Path -LiteralPath (Join-Path $packaged 'Papa.WindowsAgent.exe') -PathType Leaf) {
        New-Item -ItemType Directory -Path $install -Force | Out-Null
        Get-ChildItem -LiteralPath $packaged | Copy-Item -Destination $install -Recurse -Force
    } else {
        $project = Join-Path $PSScriptRoot 'WindowsAgent.csproj'
        dotnet publish $project -c Release -r $RuntimeIdentifier --self-contained false '-p:OutputType=WinExe' -o $install
        if ($LASTEXITCODE -ne 0) {
            throw 'Publish failed; no task was registered.'
        }
    }
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
        throw 'The agent executable is missing; no task was registered.'
    }

    $action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $install
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
    $taskPrincipal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval ([TimeSpan]::FromMinutes(1)) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskPath '\' -TaskName $name -Action $action -Trigger $trigger -Principal $taskPrincipal -Settings $settings
    return
}

if ($null -eq $task -or $task.Principal.UserId -notin @($identity.Name, $identity.User.Value) -or
    $task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $exe) {
    throw 'The task for this account was not found or does not match this agent.'
}

switch ($Mode) {
    'Start' { Start-ScheduledTask -InputObject $task }
    'Stop' { Stop-ScheduledTask -InputObject $task }
    'Uninstall' {
        Disable-ScheduledTask -InputObject $task | Out-Null
        Stop-ScheduledTask -InputObject $task
        Unregister-ScheduledTask -InputObject $task -Confirm:$false
    }
}
