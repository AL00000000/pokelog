# ポケツール置き場（旧名ポケログ）

ポケモン系ツールのまとめページ（GitHub Pages: docs/）。

- **順位の伸び**: champs.pokedb.tokyo の使用率ランキングを毎日記録し、直近3日/1週間/2週間で上がった順に並べる。
  取得は `fetch_ranks.py`（毎日12:10、Windowsタスク `\StockAutomation\pokelog-ranks`、C:\Users\yt\automation\run_task.py 経由で commit/push）。
- **PCツールのボタン**: `pokelog://open/<名前>` を `launcher/register_protocol.ps1` で Windows に登録済み。
  中身は `pokechan-calc\wake\open_pokemon_tools.ps1`（`-Only` で1つだけ開ける）。
