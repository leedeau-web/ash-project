# -*- coding: utf-8 -*-
"""
ci_update.py - GitHub Actions에서 여론조사 데이터 갱신 (PC 불필요)
  1) download_nesdc.py --pages 2  : 추출 캐시에 없는 결과표 PDF만 받음 (NESDC_ONLY_NEEDED=1)
  2) fetch_rm_approval.py         : 리얼미터 국정 지지율 발표치
  3) extract_polls.py             : 새 PDF 파싱 -> 임시 pollData.ts
  4) 점검 후 src/app/tabs/pollData.ts 로 복사. 커밋·푸시는 워크플로가 함
결과 요약은 GITHUB_STEP_SUMMARY 로 남김.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SITE_DATA = os.path.join(ROOT, "src", "app", "tabs", "pollData.ts")
TMP = tempfile.mkdtemp()
LINES = []


def log(msg):
    print(msg, flush=True)
    LINES.append(msg)


def run(script, *args):
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", NESDC_ONLY_NEEDED="1")
    log("▶ %s %s" % (script, " ".join(args)))
    p = subprocess.run([sys.executable, os.path.join(HERE, script), *args], cwd=HERE, env=env,
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (p.stdout + p.stderr).strip().splitlines()
    for l in out[-12:]:
        log("    " + l)
    return p.returncode, "\n".join(out)


def parse_ts(path):
    s = open(path, encoding="utf-8").read()

    def arr(name):
        m = re.search(r"export const %s[^=]*=\s*(\[.*?\]);" % name, s, re.S)
        return json.loads(m.group(1)) if m else None
    return arr("APPROVAL_POLLS"), arr("PARTY_POLLS")


def sanity(new_path, old_path):
    try:
        a, p = parse_ts(new_path)
    except Exception as e:
        return "새 pollData.ts 해석 실패: %s" % e
    if not a or not p:
        return "국정/정당 데이터가 비어 있음"
    for r in a + p:
        if not re.match(r"\d{4}-\d{2}-\d{2}$", str(r.get("d", ""))):
            return "날짜 형식 오류: %s" % r.get("d")
        for k, v in r.items():
            if k in ("d", "o") or v is None:
                continue
            if not isinstance(v, (int, float)) or (v == v and not 0 <= v <= 100):
                return "범위를 벗어난 값: %s %s %s=%s" % (r.get("d"), r.get("o"), k, v)
    if os.path.exists(old_path):
        oa, op = parse_ts(old_path)
        if (oa and len(a) < len(oa)) or (op and len(p) < len(op)):
            return "기존보다 건수가 줄어듦 (국정 %d→%d, 정당 %d→%d)" % (len(oa or []), len(a), len(op or []), len(p))
    return None


def summary(status):
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write("## 여론조사 데이터 갱신: %s\n\n```\n%s\n```\n" % (status, "\n".join(LINES[-80:])))


def main():
    rc, out = run("download_nesdc.py", "--pages", "2")
    if rc:
        log("⚠ 다운로드 단계 오류(코드 %s) - nesdc.go.kr 접속 차단 여부 확인 필요" % rc)
    if "페이지 확인" not in out:
        log("⚠ nesdc 목록을 하나도 읽지 못함 (해외 서버 접속 차단 가능성)")
    rc, _ = run("fetch_rm_approval.py")
    if rc:
        log("⚠ 리얼미터 발표치 수집 실패 - 기존 rm_approval.json 사용")
    new = os.path.join(TMP, "pollData.ts")
    rc, _ = run("extract_polls.py", "--out", new)
    if rc or not os.path.exists(new):
        log("✖ 추출 실패")
        summary("실패")
        return 1
    bad = sanity(new, SITE_DATA)
    if bad:
        log("✖ 이상 감지로 반영 중단: " + bad)
        summary("중단")
        return 1
    norm = lambda x: open(x, encoding="utf-8").read().replace("\r\n", "\n")
    if os.path.exists(SITE_DATA) and norm(new) == norm(SITE_DATA):
        log("데이터 변화 없음")
        summary("변화 없음")
        return 0
    shutil.copyfile(new, SITE_DATA)
    a, p = parse_ts(SITE_DATA)
    last = lambda rows, o: max((r["d"] for r in rows if r["o"] == o), default="-")
    log("✔ pollData.ts 갱신 | 최신: 갤럽 %s · 리얼미터 %s · NBS %s" % (last(p, "gl"), last(p, "rm"), last(p, "nbs")))
    summary("갱신됨")
    return 0


if __name__ == "__main__":
    sys.exit(main())
