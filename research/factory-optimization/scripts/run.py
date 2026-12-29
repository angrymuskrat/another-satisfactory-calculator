import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SERIES = sorted((ROOT / "experiments").iterdir())
MODES = {
    "01": "stock cuts greedy minus time union unioncuts",
    "02": "stock off gap lean rich lazy cap repeat lazy+cap seed",
    "03": "ref demand groups rc blocks dg all test203 stock better native180 combined180 all180 scip180 limit180 scip203 floor202 plain202 exclude202 better360 dg600 scip600 target600 clean600 active active203 close203 swap1 swap2 swap3 swap4",
    "04": "baseline reverse exclude screen focus adaptive extend benders combo near polish repeat final partial swaps audit",
}
CUTS = dict(ref="x", demand="d", groups="g", rc="r", blocks="b", dg="dg", all="dgrb")
LOCAL = dict(active="active", active203="active", close203="plus2",
             **{f"swap{i}": f"dist{i}" for i in range(1, 5)})
LONG = {
    "better": "scip plain 0 0", "native180": "highs plain 204 0",
    "combined180": "highs dg 204 0", "all180": "dual all 204 1",
    "scip180": "scip dg 204 0", "limit180": "feas dg 203 0",
    "scip203": "scipfeas plain 203 0", "floor202": "scip dg 202 0",
    "plain202": "highs plain 202 0", "exclude202": "dual all 202 0",
    "better360": "scip groups 203 0", "dg600": "dual dg 204 0",
    "scip600": "scip all 204 37", "target600": "highs groups 203 42",
    "clean600": "scip plain 0 0",
}


def stage(work):
    for folder in SERIES:
        for pattern in ("*.ts", "*.py"):
            for f in folder.glob(pattern):
                shutil.copyfile(f, work / f.name)
    for folder in ("proof3", "proof4", "runs", "proofs"):
        (work / folder).mkdir()
    for folder in ("models", "fixtures", "solutions", "proofs", "results/03-lower-bounds", "results/04-search-202"):
        for f in (ROOT / folder).iterdir():
            if f.suffix not in (".json", ".cuts"):
                continue
            if folder == "results/03-lower-bounds" and f.stem != "better":
                continue
            if folder == "results/04-search-202" and f.stem not in {
                "reverse", "near", "polish", "repeat", "final", "partial", "adaptive",
                "extended", "benders", "screen"
            }:
                continue
            target = "proof4" if "04-" in folder or f.stem in ("audit", "swaps") else "proof3"
            shutil.copyfile(f, work / target / f.name)
    shutil.copyfile(work / "proof4/partial.json", work / "proof3/partial.json")
    seed = json.loads((work / "proof3/verified-seed.json").read_text(encoding="utf8"))
    (work / "proof3/seed.json").write_text(json.dumps({k: seed[k] for k in ("m", "counts")}))
    source = (ROOT.parents[1] / "packages/solver/solve.ts").read_text(encoding="utf8")
    mark = "const optimum = optimize(expression);"
    if source.count(mark) != 1:
        raise RuntimeError("Изменилась первая ступень solve.ts. Проверьте адаптер.")
    source = source.replace("from '../domain/", "from '../../../../packages/domain/")
    source = source.replace("from './", "from '../../../../packages/solver/")
    (work / "first.ts").write_text(source.replace(mark, mark +
        "\n      if (expression === built.machineCount) return materialize(values);"), encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description="Стенд оптимизации заводов")
    parser.add_argument("series", choices=["list", "verify", "audit", *MODES])
    parser.add_argument("mode", nargs="?")
    parser.add_argument("--seconds", type=int, help="Срок поиска в секундах")
    parser.add_argument("--case", choices=["all", "control", "base"])
    parser.add_argument("--kind", choices=["solo", "full"])
    args = parser.parse_args()
    series, mode = args.series, args.mode
    if args.case and series not in ("audit", "01", "02"):
        parser.error("--case доступен для audit, 01 и 02")
    if args.kind and series != "02":
        parser.error("--kind доступен только для 02")
    args.case = args.case or "all"
    args.kind = args.kind or "solo"
    if series in MODES and mode not in MODES[series].split():
        parser.error("Доступные опыты: " + MODES[series])
    if series not in MODES and mode:
        parser.error("Лишний аргумент")
    if args.seconds is not None and (args.seconds < 1 or series in ("verify", "list") or mode in ("partial", "swaps", "audit")):
        parser.error("Для поиска укажите положительное целое число секунд")
    if series == "list":
        for key, modes in MODES.items():
            print(key, modes)
        return
    if not __debug__ or os.environ.get("PYTHONOPTIMIZE"):
        parser.error("Проверки требуют Python без оптимизации")
    sec = args.seconds or {"audit": 25, "01": 25, "02": 60 if args.kind == "solo" else 25,
                          "03": 60, "04": {"near": 90, "polish": 100, "repeat": 100, "final": 60, "focus": 60}.get(mode, 180)}.get(series, 25)
    runs = ROOT / ".runs"
    runs.mkdir(exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=f"{series}-{mode or 'run'}-", dir=runs))
    print(work, flush=True)
    stage(work)
    env = dict(os.environ, LAB_SECONDS=str(sec), LAB_MS=str(sec * 1000), PYTHONUTF8="1")
    (work / "command.json").write_text(json.dumps(dict(vars(args), seconds=sec), indent=2))

    def call(script, *params):
        command = ["node", "--import", "tsx"] if script.endswith(".ts") else [sys.executable]
        subprocess.run([*command, script, *map(str, params)], cwd=work, env=env, check=True)

    if series == "verify":
        for key, expected, filename in [("seed", 204, "factory-204"), ("better", 203, "factory-203"),
                                        ("partial", 202, "partial-factory-202")]:
            archived = ROOT / "solutions" / (filename + ".json")
            call("import3.ts", key)
            plan = json.loads(archived.read_text(encoding="utf8"))
            assert plan == json.loads((work / "proof3" / archived.name).read_text(encoding="utf8"))
            fixture = ROOT / "fixtures" / ("partial-order.json" if key == "partial" else "order.json")
            assert plan["targets"] == json.loads(fixture.read_text(encoding="utf8"))["targets"]
            call("model3.ts", key)
            if key != "partial":
                call("rational.py", key)
            result = json.loads((work / "proof3" / f"verified-{key}.json").read_text(encoding="utf8"))
            assert result["m"] == expected
            assert len(plan["targets"]) == 6 and plan["targets"] == result["p"]["targets"]
            assert all(t["rate"] == (0.992455316 if key == "partial" else 1) for t in plan["targets"])
            print(filename, "OK")
        call("round4.py", "audit")
        for name, bound in (("dg600", 199), ("active203", 203), ("swap4", 203)):
            proof = json.loads((ROOT / "proofs" / (name + ".json")).read_text())
            assert abs(proof["dual"] - bound) < 1e-6
    elif series == "audit":
        call("audit.ts", args.case)
    elif series == "01":
        call("measure.ts", mode, 1, args.case)
    elif series == "02":
        call("wave.ts", mode, 1, args.case, args.kind)
    elif series == "03":
        if mode in CUTS:
            call("strength.py", mode, CUTS[mode], sec)
        elif mode in LOCAL:
            call("local3.py", mode, LOCAL[mode], sec, "seed" if mode == "active" else "better")
        elif mode in LONG:
            solver, source, cap, seed = LONG[mode].split()
            call("long3.py", mode, solver, source, cap, sec, seed, *(["better"] if mode == "better360" else []))
        else:
            call("simple3.py", mode, sec, 203 if mode == "test203" else 0)
    else:
        call("round4.py", mode, sec)


if __name__ == "__main__":
    main()
