#!/usr/bin/env python3
"""巴士班次監察記錄器：抓取運輸署開放 ETA，append 到 data/records.json。
只用 Python 標準庫。用法：python3 scripts/recorder.py [--config config.json] [--out data/records.json] [--dry-run]
"""
import argparse, json, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from pathlib import Path

HKT = timezone(timedelta(hours=8))
KMB = "https://data.etabus.gov.hk/v1/transport/kmb"
CTB = "https://rt.data.gov.hk/v2/transport/citybus"

def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "bus-headway-monitor/1.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)

def kmb_stops(point):
    """回傳 {seq: stop_id}，seq 1..4。"""
    url = f"{KMB}/route-stop/{point['route']}/{point['bound']}/{point.get('serviceType','1')}"
    data = fetch(url).get("data") or []
    return {int(d["seq"]): d["stop"] for d in data if int(d["seq"]) <= 4}

def kmb_eta(point, stop, seq):
    url = f"{KMB}/eta/{stop}/{point['route']}/{point.get('serviceType','1')}"
    want_dir = "O" if point["bound"] == "outbound" else "I"
    out = []
    for d in fetch(url).get("data") or []:
        if d.get("dir") != want_dir or int(d.get("seq", -1)) != seq:
            continue
        if d.get("eta"):
            out.append(d["eta"])
    return sorted(set(out))

def ctb_stops(point):
    url = f"{CTB}/route-stop/CTB/{point['route']}/{point['bound']}"
    data = fetch(url).get("data") or []
    return {int(d["seq"]): d["stop"] for d in data if int(d["seq"]) <= 4}

def ctb_eta(point, stop, seq):
    url = f"{CTB}/eta/CTB/{stop}/{point['route']}"
    want_dir = "O" if point["bound"] == "outbound" else "I"
    out = []
    for d in fetch(url).get("data") or []:
        if d.get("dir") != want_dir or int(d.get("seq", -1)) != seq:
            continue
        if d.get("eta"):
            out.append(d["eta"])
    return sorted(set(out))

def record_point(point):
    if point.get("operator") == "ctb":
        stops, eta_fn = ctb_stops(point), ctb_eta
    else:
        stops, eta_fn = kmb_stops(point), kmb_eta
    if 1 not in stops:
        raise RuntimeError("搵唔到總站 stop id")
    deps = eta_fn(point, stops[1], 1)
    downstream = []
    if point.get("downstream", True):  # 211 downstream=false，唔追第2/3/4站
        for seq in (2, 3, 4):
            if seq in stops:
                downstream += eta_fn(point, stops[seq], seq)
    return {"deps": deps, "downstream": sorted(set(downstream))}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.json")
    ap.add_argument("--out", default="data/records.json")
    ap.add_argument("--dry-run", action="store_true", help="只抓取唔寫檔")
    args = ap.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    now = datetime.now(HKT).replace(second=0, microsecond=0)
    snapshot = {"ts": now.isoformat(), "points": {}}
    errors = []
    def one(point):
        try:
            return point["id"], record_point(point), None
        except Exception as e:
            return point["id"], {"deps": [], "downstream": [], "error": str(e)}, f"{point['id']}: {e}"
    with ThreadPoolExecutor(max_workers=10) as ex:
        for pid, rec, err in ex.map(one, cfg["points"]):
            snapshot["points"][pid] = rec
            if err:
                errors.append(err)
    total_deps = sum(len(p["deps"]) for p in snapshot["points"].values())
    total_down = sum(len(p["downstream"]) for p in snapshot["points"].values())
    print(f"{snapshot['ts']} points={len(snapshot['points'])} deps={total_deps} downstream={total_down} errors={len(errors)}")
    for e in errors:
        print("ERROR", e, file=sys.stderr)
    if args.dry_run:
        print(json.dumps(snapshot, ensure_ascii=False)[:1000])
        return 0 if total_deps else 1
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists() and out.stat().st_size:
        store = json.loads(out.read_text(encoding="utf-8"))
    else:
        store = {"version": 1, "snapshots": []}
    # 同一分鐘重跑唔好重複 append
    store["snapshots"] = [s for s in store["snapshots"] if s["ts"] != snapshot["ts"]]
    store["snapshots"].append(snapshot)
    store["snapshots"].sort(key=lambda s: s["ts"])
    out.write_text(json.dumps(store, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} snapshots={len(store['snapshots'])}")
    return 0 if total_deps else 1

if __name__ == "__main__":
    sys.exit(main())
