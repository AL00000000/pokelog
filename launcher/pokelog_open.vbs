' pokelog:// のリンクを踏んだときに Windows が呼ぶ。黒い窓を出さずに pokelog_open.ps1 を動かす。
If WScript.Arguments.Count < 1 Then WScript.Quit 1
Dim url, dir, sh
url = WScript.Arguments(0)
url = Replace(url, """", "")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\pokelog_open.ps1"" -Url """ & url & """", 0, False
