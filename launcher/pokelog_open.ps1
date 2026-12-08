# ポケログのボタン（pokelog://open/<名前>）から PC のポケモンツールを開く。
# 名前は決まったものだけ受け付ける（どのサイトからでもこのリンクは踏めるので、それ以外は何もしない）。
#   pokelog://open/all       全部（pokechan-calc\wake\open_pokemon_tools.ps1 をそのまま）
#   pokelog://open/voice     音声ダメージ計算
#   pokelog://open/pani      ぱにぱにツール
#   pokelog://open/usage     使用率取得（= overlay。旧「使用率取得」アプリは2026-12-08に削除し、名前を overlay へ移した）
#   pokelog://open/overlay   使用率取得（旧名「相手の採用率」）
#   pokelog://open/pokelink  ポケ戦リンク
#   pokelog://open/builder   構築ツール（poke-builder。全部には含まない）
#   pokelog://open/damecalc  ダメージ計算・対戦外（poke-damecalc。全部には含まない）
#   pokelog://open/sets      型管理（poke-builder の /sets。全部には含まない）
#   pokelog://close/all      全部閉じる
param([string]$Url = "")

$log = Join-Path $PSScriptRoot "launcher.log"
$wake = "C:\Users\yt\pokechan-calc\wake"
$tools = @("voice", "pani", "usage", "overlay", "pokelink", "builder", "damecalc", "sets")

$m = [regex]::Match($Url, '^pokelog:/*(open|close)/([a-z]+)/?$')
if (-not $m.Success) {
    Add-Content -Path $log -Value ("{0} 受け付けない: {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Url) -Encoding UTF8
    exit 1
}
$verb, $name = $m.Groups[1].Value, $m.Groups[2].Value
Add-Content -Path $log -Value ("{0} {1} {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $verb, $name) -Encoding UTF8

if ($verb -eq "close") {
    if ($name -eq "all") { & (Join-Path $wake "close_pokemon_tools.ps1") }
    exit 0
}
if ($name -eq "all") {
    & (Join-Path $wake "open_pokemon_tools.ps1")
} elseif ($tools -contains $name) {
    & (Join-Path $wake "open_pokemon_tools.ps1") -Only $name
}
