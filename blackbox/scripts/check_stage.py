"""检查暂存区快照，不输出命中内容。仅覆盖常见风险，仍需逐行复核。"""
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args])


def main():
    paths = git("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRT").split(b"\0")
    danger = re.compile(
        rb"(?i)\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,}|bearer\s+[\w.-]{12,}"
        rb"|-----BEGIN [\w ]*PRIVATE KEY|(?:key|token|password|secret)\s*[:=][ \t]*[^\s]"
    )
    failed = False
    for path in filter(None, paths):
        name = path.decode()
        check = subprocess.run(["git", "check-ignore", "--no-index", "-q", "--", name])
        blob = git("show", ":" + name)
        lines = blob.splitlines()
        safe_schema = {b'  raw_token: password', b'  actor_token: password',
                       b'  raw_token: ""', b'  actor_token: ""'}
        sensitive = name not in ("scripts/check_stage.py", "blackbox/scripts/check_stage.py") and any(
            danger.search(line) for line in lines if line not in safe_schema)
        if check.returncode != 1 or b"\0" in blob or sensitive or len(blob) > 262144:
            print("需复核", ascii(name))
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
