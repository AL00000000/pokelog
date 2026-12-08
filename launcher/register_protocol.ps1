# pokelog:// を Windows に登録する（このユーザーだけ・管理者権限は不要）。一度流せばよい。
# 消すとき: Remove-Item -Recurse HKCU:\Software\Classes\pokelog
$vbs = Join-Path $PSScriptRoot "pokelog_open.vbs"
$key = "HKCU:\Software\Classes\pokelog"
New-Item -Path "$key\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path $key -Name "(default)" -Value "URL:ポケログ"
Set-ItemProperty -Path $key -Name "URL Protocol" -Value ""
Set-ItemProperty -Path "$key\shell\open\command" -Name "(default)" -Value "wscript.exe `"$vbs`" `"%1`""
Write-Output "登録した: $((Get-ItemProperty "$key\shell\open\command").'(default)')"
