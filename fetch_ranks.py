"""ポケモンバトルデータベース（champs.pokedb.tokyo）の使用率順位を毎日控える。

  docs/data/ranks.json
    {season, season_label, season_start, season_end, fetched_at,
     rules: {"0": {names: {key: 名前}, days: {日付: {key: 順位}}, depth: {日付: "full" | 50}}, "1": ...}}

日付はサイトの「更新日」。サイトは1日1回（朝9時ごろ）更新される。
シーズンが変わったら前のシーズンは ranks_s{N}.json に退避して新しく始める
（シーズンをまたいだ順位は比べられない：新しいポケモンが入って全体が押し下がる）。

使い方
  python fetch_ranks.py             毎日の取得（シングル・ダブルの一覧を1回ずつ、2秒あけて）
  python fetch_ranks.py --backfill  手元の記録（usage-fetch）と推移グラフから過去分を埋める
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "docs" / "data" / "ranks.json"
BASE = "https://champs.pokedb.tokyo"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
RULES = ("0", "1")  # 0=シングル 1=ダブル
USAGE_FETCH = Path(r"C:\Users\yt\usage-fetch\data")


def get(path: str) -> str:
    req = urllib.request.Request(BASE + path, headers={"User-Agent": UA, "Accept-Language": "ja"})
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8")
        except Exception as e:  # 403 は続けて叩いたとき。間を空けて取り直す
            if i == 2:
                raise
            print(f"取得失敗 {path}: {e}（{10 * (i + 1)}秒後に再試行）", file=sys.stderr)
            time.sleep(10 * (i + 1))
    raise RuntimeError


def parse_seasons(raw: str) -> list[dict]:
    out = []
    for m in re.finditer(r'<option value="(\d+)"[^>]*>\s*シーズン(M-\d+)\s*\(([^)]*)\)\s*'
                         r'(\d{4})/(\d{1,2})/(\d{1,2})\s*-\s*(\d{4})/(\d{1,2})/(\d{1,2})', raw):
        n, name, reg, y1, m1, d1, y2, m2, d2 = m.groups()
        out.append({"season": int(n), "label": f"{name} ({reg})",
                    "start": f"{y1}-{int(m1):02d}-{int(d1):02d}",
                    "end": f"{y2}-{int(m2):02d}-{int(d2):02d}"})
    return out


def parse_list(raw: str) -> tuple[str | None, dict[str, int], dict[str, str]]:
    """一覧ページ → (更新日, {key: 順位}, {key: 名前})"""
    upd = None
    m = re.search(r"更新日[\s\S]{0,300}?(\d{4})/(\d{1,2})/(\d{1,2})", raw)
    if m:
        upd = f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    ranks, names = {}, {}
    for m in re.finditer(r'href="/pokemon/show/(\d{4}-\d{2})\?[^"]*"[^>]*>\s*'
                         r'<div class="pokemon-rank[^"]*">\s*(\d+)\s*</div>[\s\S]*?'
                         r'<div class="pokemon-name">([^<]+)</div>', raw):
        key, rank, name = m.group(1), int(m.group(2)), html.unescape(m.group(3)).strip()
        if key not in ranks:
            ranks[key], names[key] = rank, name
    return upd, ranks, names


def parse_chart(raw: str) -> tuple[list[str], dict[str, dict[str, int]], dict[str, str]]:
    """推移グラフのページ → (日付, {日付: {key: 順位}}, 名前)。上位50位まで。"""
    m = re.search(r'pokemonUsageChart\((.*?)\)"', raw, re.S)
    if not m:
        return [], {}, {}
    d = json.loads(html.unescape(m.group(1)))
    days: dict[str, dict[str, int]] = {}
    names = {}
    for ds in d["datasets"]:
        names[ds["pokemon_key"]] = ds["display_name"]
        for r in ds["ranks"]:
            if r.get("rank"):
                days.setdefault(r["date"], {})[ds["pokemon_key"]] = int(r["rank"])
    return d["dates"], days, names


def load() -> dict:
    if OUT.exists():
        return json.loads(OUT.read_text(encoding="utf-8"))
    return {}


def save(db: dict) -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    for r in db["rules"].values():
        r["days"] = dict(sorted(r["days"].items()))
        r["depth"] = dict(sorted(r["depth"].items()))
    OUT.write_text(json.dumps(db, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def ensure_season(db: dict, info: dict) -> dict:
    if db and db.get("season") != info["season"]:
        old = OUT.with_name(f"ranks_s{db['season']}.json")
        old.write_text(json.dumps(db, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"シーズンが変わった: {db['season']} → {info['season']}（前のは {old.name} に退避）")
        db = {}
    if not db:
        db = {"rules": {r: {"names": {}, "days": {}, "depth": {}} for r in RULES}}
    db.update(season=info["season"], season_label=info["label"],
              season_start=info["start"], season_end=info["end"])
    return db


def daily() -> int:
    db = load()
    first = True
    for rule in RULES:
        if not first:
            time.sleep(2)  # 続けて叩くと 403 になるサイト
        first = False
        raw = get(f"/pokemon/list?rule={rule}")
        seasons = parse_seasons(raw)
        if not seasons:
            print("シーズンの選択肢が読めない", file=sys.stderr)
            return 1
        info = max(seasons, key=lambda s: s["season"])
        db = ensure_season(db, info)
        upd, ranks, names = parse_list(raw)
        if not upd or len(ranks) < 10:
            print(f"rule={rule}: 一覧が読めない（更新日={upd} 件数={len(ranks)}）", file=sys.stderr)
            return 1
        r = db["rules"][rule]
        r["names"].update(names)
        r["days"][upd] = ranks
        r["depth"][upd] = "full"
        print(f"rule={rule}: {upd} {len(ranks)}種")
    db["fetched_at"] = dt.datetime.now().isoformat(timespec="seconds")
    save(db)
    return 0


def backfill() -> int:
    """手元の記録から過去分を埋める（初回だけ使う）。

    - usage-fetch の nightly_ranks（0:00 取得・全順位・シングル/ダブル）は前日の更新分
    - usage_history（07:30 取得・シングルの上位220）も前日の更新分（サイトの更新は9時ごろ）
    - それでも無い日は推移グラフ（上位50位まで）
    推移グラフの日付と突き合わせて、上位50が一致した日だけ採用する。
    """
    db = load()
    for rule in RULES:
        raw = get(f"/pokemon/chart?rule={rule}")
        time.sleep(2)
        info = max(parse_seasons(raw), key=lambda s: s["season"])
        db = ensure_season(db, info)
        dates, chart, cnames = parse_chart(raw)
        r = db["rules"][rule]
        for k, v in cnames.items():
            r["names"].setdefault(k, v)

        cands: list[tuple[str, dict[str, int], dict[str, str], bool]] = []
        for p in sorted((USAGE_FETCH / "nightly_ranks").glob(f"*_r{rule}.json")):
            d = json.loads(p.read_text(encoding="utf-8"))
            if d.get("season") != info["season"]:
                continue
            ranks = {x["key"]: int(x["rank"]) for x in d["pokemon_ranking"]}
            names = {x["key"]: x["name"] for x in d["pokemon_ranking"]}
            cands.append((p.name[:10], ranks, names, True))  # 全順位
        if rule == "0":
            for p in sorted((USAGE_FETCH / "usage_history").glob("*.json.gz")):
                d = json.load(gzip.open(p, "rt", encoding="utf-8"))
                if d.get("season") != info["season"] or d.get("rule") != 0:
                    continue
                ranks = {k: int(v["rank"]) for k, v in d["pokemon"].items()}
                names = {k: v["name"] for k, v in d["pokemon"].items()}
                cands.append((p.name[:10], ranks, names, len(ranks) < 220))  # 上位220だけ

        for got, ranks, names, full in cands:
            day = (dt.date.fromisoformat(got) - dt.timedelta(days=1)).isoformat()
            if r["depth"].get(day) == "full":
                continue
            ch = chart.get(day, {})
            hit = sum(1 for k, v in ch.items() if ranks.get(k) == v)
            if not ch or hit < len(ch):
                print(f"rule={rule}: {got} 取得分は {day} のグラフと {hit}/{len(ch)} 一致 → 使わない")
                continue
            # usage_history は上位220だけ。全順位の nightly があればそちらが先に入っている
            r["days"][day] = ranks
            r["depth"][day] = "full" if full else max(ranks.values())
            for k, v in names.items():
                r["names"].setdefault(k, v)
            print(f"rule={rule}: {day} ← {got} 取得分（{len(ranks)}種・グラフと一致）")

        # 推移グラフの最終日は前日のコピーのことがある（12/8 に確認）ので使わない
        for day in dates[:-1]:
            if day in r["days"] or day not in chart:
                continue
            r["days"][day] = chart[day]
            r["depth"][day] = 50
            print(f"rule={rule}: {day} ← 推移グラフ（上位50位まで）")
    db["fetched_at"] = dt.datetime.now().isoformat(timespec="seconds")
    save(db)
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true")
    a = ap.parse_args()
    sys.exit(backfill() if a.backfill else daily())
