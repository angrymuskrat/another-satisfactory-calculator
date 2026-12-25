import json
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
from html.parser import HTMLParser
from urllib.parse import urlsplit

root = Path(__file__).resolve().parents[1]
runner = Path(__file__).with_name("run.py")
if not __debug__:
    raise RuntimeError("Нужен Python без -O")


def snapshot():
    return {f.relative_to(root): sha256(f.read_bytes()).digest()
            for group in ("reports", "results", "models", "proofs", "fixtures", "solutions")
            for f in (root / group).rglob("*") if f.is_file()}


class Links(HTMLParser):
    def handle_starttag(self, tag, attrs):
        if tag == "a":
            link = urlsplit(dict(attrs)["href"])
            assert not link.scheme and (root / link.path).is_file(), link


def run(*args, expected=0):
    proc = subprocess.run([sys.executable, str(runner), *args], capture_output=True)
    assert proc.returncode == expected, (args, proc.stdout, proc.stderr)
    return proc.stdout.decode("utf8").splitlines()


before = snapshot()
Links().feed((root / "index.html").read_text(encoding="utf8"))
assert len(list((root / "reports").glob("*.html"))) == 5
for series, count in (("01-performance", 42), ("02-optimum", 120)):
    files = list((root / "results" / series).glob("*.json"))
    assert len(files) == count
    for f in files:
        d = json.loads(f.read_text(encoding="utf8"))
        assert d["name"] in ("control", "all", "base") and d["results"]
for args in ([], ["01"], ["02", "unknown"], ["03", "ref", "--case", "base"],
             ["04", "reverse", "--kind", "solo"], ["verify", "--seconds", "1"]):
    run(*args, expected=2)
for value in ("0", "-1", "nan", "", "1.5", "inf"):
    run("04", "reverse", "--seconds", value, expected=2)
with ThreadPoolExecutor(2) as pool:
    dirs = list(pool.map(lambda _: Path(run("03", "ref", "--seconds", "1")[0]), range(2)))
assert dirs[0] != dirs[1]
for directory in dirs:
    result = json.loads((directory / "proof3/ref.json").read_text())
    assert result["tag"] == "ref" and 177 < result["lp"] < 178
assert before == snapshot()
print("OK", len(before), "files")
