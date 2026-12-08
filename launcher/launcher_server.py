"""ポケツール置き場のボタンから PC のポケモンツールを開く受け口（http://127.0.0.1:8852）。

2026-12-08 本人の報告「全部ブラウザで開いても、それぞれのツールの名前のところを押しても開かないよ」。
pokelog:// （Windows に登録したプロトコル）は Windows 側から呼べば動くのに、Chrome から押すと
確認の窓も出ず起動ログにも届かなかった（原因は特定できず）。そこで Chrome の外部プロトコルを使わず、
ページのボタンがこの受け口を小さな窓で開く形に変えた（ページの上での読み込み＝fetch は Chrome が公開サイト→localhost を
止めるが、窓を開く＝画面の移動は止めない）。

  GET /open/<名前>   pokelog_open.ps1 に pokelog://open/<名前> を渡す（名前の決まりは ps1 と同じ）
  GET /close/all     全部閉じる
  GET /ping          生きているか

ログオン時にタスクスケジューラ（PokeToolLauncher）で pythonw から起動する。
"""
from __future__ import annotations

import re
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8852
HERE = Path(__file__).resolve().parent
PS1 = HERE / "pokelog_open.ps1"
NAMES = {"all", "voice", "pani", "usage", "overlay", "pokelink", "builder", "damecalc", "sets"}
LABEL = {"all": "ポケモンツールを全部", "voice": "音声ダメージ計算", "pani": "ぱにぱにツール", "usage": "使用率取得",
         "overlay": "相手の採用率", "pokelink": "ポケ戦リンク", "builder": "構築ツール", "damecalc": "ダメ計（対戦外）",
         "sets": "型管理"}

PAGE = """<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>{title}</title>
<style>body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#14161b;color:#e8e9ec;
font-family:"Yu Gothic UI",Meiryo,sans-serif;font-size:16px;text-align:center}}small{{color:#9aa0ab}}</style></head>
<body><div>{msg}<br><small>この窓は自動で閉じます</small></div>
<script>setTimeout(()=>window.close(),{wait})</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def page(self, code, title, msg, wait=1500):
        body = PAGE.format(title=title, msg=msg, wait=wait).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/ping":
            return self.page(200, "ok", "動いています", 800)
        m = re.fullmatch(r"/(open|close)/([a-z]+)/?", path)
        if not m or (m.group(1) == "open" and m.group(2) not in NAMES) or (m.group(1) == "close" and m.group(2) != "all"):
            return self.page(404, "?", "知らない名前です", 3000)
        verb, name = m.groups()
        subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                          "-File", str(PS1), "-Url", f"pokelog://{verb}/{name}"],
                         creationflags=0x08000000)   # CREATE_NO_WINDOW
        msg = f"{LABEL[name]}を開いています…" if verb == "open" else "ポケモンツールを全部閉じています…"
        return self.page(200, "ポケツール", msg)


def main():
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
