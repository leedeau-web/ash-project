# -*- coding: utf-8 -*-
"""
extract_polls.py  -  nesdc 여론조사 결과표 PDF(한국갤럽/리얼미터/NBS)에서 국정 지지율·정당 지지율을 뽑아
                     pollData.ts(+poll_data.json)로 저장한다.  이미 읽은 PDF는 poll_cache.json에 저장해 두고 건너뛴다.

사용:  python extract_polls.py [--downloads 경로] [--out pollData.ts 경로] [--full]
필요:  pip install pdfplumber
"""
import argparse, glob, json, os, re, sys

import pdfplumber

HERE = os.path.dirname(os.path.abspath(__file__))
DEF_DL = os.path.join(HERE, "downloads")
DEF_OUT = os.path.join(HERE, "pollData.ts")
CACHE = os.path.join(HERE, "poll_cache.json")
RM_APPROVAL = os.path.join(HERE, "rm_approval.json")  # 리얼미터 국정 지지율 발표치(주간동향). fetch_rm_approval.py가 갱신


def mk(y, m, d):
    return "%04d-%02d-%02d" % (int(y), int(m), int(d))


def page_texts(path):
    """페이지별 레이아웃 텍스트(열 정렬 유지)."""
    out = []
    with pdfplumber.open(path) as pdf:
        for pg in pdf.pages:
            try:
                t = pg.extract_text(layout=True) or ""
            except Exception:
                t = pg.extract_text() or ""
            out.append(t.replace("\x00", " "))
    return out


def ns(t):
    """공백 제거본(문구 포함 여부 검사용)"""
    return re.sub(r"\s+", "", t)


# ───────────────────────── 리얼미터 ─────────────────────────
def parse_rm(path, pages):
    name = os.path.basename(path)
    txt = "\n".join(pages)
    r = {"org": "rm", "file": name, "date": name[:10]}
    m = re.search(r"조사기간\s*(\d{4})년\s*(\d+)월\s*(\d+)일[^~]*~\s*(?:(\d+)월\s*)?(\d+)일", txt)
    if m:
        y, m1, d1, m2, d2 = m.groups()
        r["date"] = mk(y, m2 or m1, d2)
    else:
        m2 = re.search(r"_(\d{6})\.pdf", name)
        if m2:
            s = m2.group(1)
            r["date"] = mk("20" + s[:2], s[2:4], s[4:6])
    lines = txt.splitlines()
    idx = next((i for i, l in enumerate(lines) if "정당지지도" in ns(l) and "◈" in l), None)
    if idx is None:
        return None
    hdr = " ".join(lines[idx:idx + 12])
    a_variant = hdr.find("개혁") < hdr.find("진보당")
    order = (["dp", "ppp", "cho", "reform", "jinbo", "etc", "none", "dk", "indep"] if a_variant
             else ["dp", "ppp", "cho", "jinbo", "reform", "etc", "none", "dk", "indep"])
    for i in range(idx, len(lines)):
        mm = re.search(r"◈\s*전\s*체\s*◈", lines[i])
        if mm:
            rest = re.sub(r"\(\d+\)", " ", lines[i][mm.end():])
            vals = [float(x) for x in re.findall(r"\d*\.\d+|\d+", rest)]
            vals = vals[-9:] if len(vals) > 9 else vals
            if len(vals) < 9:
                return None
            r["party"] = dict(zip(order, vals))
            break
    else:
        return None
    ap = {}
    for l in lines[idx:]:
        m = re.match(r"\s*(?:국\s*정\s+)?(잘\s*함|잘\s*못\s*함|잘\s*모\s*름)\s+\((\d+)\)\s+\((\d+)\)", l)
        if m:
            key = re.sub(r"\s+", "", m.group(1))
            if key not in ap and (key == "잘함" or "잘함" in ap):
                ap[key] = int(m.group(3))
    if len(ap) == 3:  # 국정 평가별 교차표 사례수로 환산
        tot = sum(ap.values())
        r["approve"] = round(ap["잘함"] / tot * 100, 1)
        r["disapprove"] = round(ap["잘못함"] / tot * 100, 1)
    return r


# ───────────────────────── NBS ─────────────────────────
def parse_nbs(path, pages):
    name = os.path.basename(path)
    lines = "\n".join(pages).splitlines()
    r = {"org": "nbs", "file": name, "date": name[:10]}

    def find(title):
        for i, l in enumerate(lines):
            if re.search(r"[\[<]\s*표\s*\d+(?:-\d+)?\s*[\]>]\s*" + title + r"\s*$", l):
                for j in range(i, min(i + 60, len(lines))):
                    if "전체" in ns(lines[j]) and re.search(r"\(\s*[\d,]+\s*\)", lines[j]):
                        rest = re.sub(r"\(\s*[\d,]+\s*\)", " ", re.split(r"전\s*체", lines[j], maxsplit=1)[1])
                        return [float(x) for x in re.findall(r"\d*\.\d+|\d+", rest)]
        return None

    v = find(r"국정\s*운영\s*평가")
    if v and len(v) >= 7:
        if v[-1] == 100.0 and len(v) >= 8:
            r["approve"], r["disapprove"] = v[-3], v[-2]
        else:
            r["approve"], r["disapprove"] = v[-2], v[-1]
    p = find(r"정당\s*지지도")
    if not p or len(p) < 8:
        return None
    r["party"] = {"dp": p[0], "ppp": p[1], "cho": p[2], "reform": p[3], "jinbo": p[4], "etc": p[5], "indep": p[6] + p[7]}
    return r


# ───────────────────────── 한국갤럽 ─────────────────────────
HEADS = [("dp", "더불어"), ("ppp", "국민의"), ("cho", "조국"), ("reform", "개혁"), ("jinbo", "진보당"),
         ("basic", "기본"), ("social", "사회"), ("other", "이외"), ("indep", "무당층")]


def gl_party(pdf_page):
    words = pdf_page.extract_words()
    target = None
    for c in sorted([w for w in words if w["text"] == "전체"], key=lambda w: w["top"]):
        row = sorted([w for w in words if abs(w["top"] - c["top"]) < 3.5], key=lambda w: w["x0"])
        txts = [w["text"] for w in row]
        if sum(1 for t in txts if t.endswith("%")) >= 3 and any(re.fullmatch(r"[\d,]+", t) for t in txts):
            target, trow = c, row
            break
    if target is None:
        return None
    hdr = {}
    for w in words:
        if w["top"] < target["top"]:
            for key, txt in HEADS:
                if txt in w["text"]:
                    if key not in hdr or abs(w["top"] - target["top"]) < abs(hdr[key]["top"] - target["top"]):
                        hdr[key] = w
    cx = {k: (w["x0"] + w["x1"]) / 2 for k, w in hdr.items()}
    res = {}
    start = [i for i, w in enumerate(trow) if w is target or (w["text"] == "전체" and abs(w["x0"] - target["x0"]) < 1)][0]
    for w in trow[start + 1:]:
        if w["text"].endswith("%"):
            c = (w["x0"] + w["x1"]) / 2
            k = min(cx, key=lambda kk: abs(cx[kk] - c))
            res.setdefault(k, float(w["text"].rstrip("%")))
    return res


def gl_row_pcts(pdf_page):
    """'전체' 행의 % 값들을 (단어 목록, 행 단어)로 돌려준다."""
    words = pdf_page.extract_words()
    for c in sorted([w for w in words if w["text"] == "전체"], key=lambda w: w["top"]):
        row = sorted([w for w in words if abs(w["top"] - c["top"]) < 3.5], key=lambda w: w["x0"])
        txts = [w["text"] for w in row]
        if sum(1 for t in txts if t.endswith("%")) >= 3 and any(re.fullmatch(r"[\d,]+", t) for t in txts):
            return [t for t in txts if t.endswith("%")]
    return None


def parse_gl(path, pages):
    name = os.path.basename(path)
    r = {"org": "gl", "file": name, "date": name[:10]}
    m = re.search(r"조사기간:?(\d{4})년(\d+)월(\d+)(?:월(\d+))?[~\-,](?:(\d+)월)?(\d+)일", ns("\n".join(pages[:3])))
    if m:  # 조사 종료일(파일명 날짜는 발표일이라 며칠 늦을 수 있음)
        y, m1, d1, _, m2, d2 = m.groups()
        r["date"] = mk(y, m2 or m1, d2)
    ap_pages, pa_pages = [], []
    for p, t in enumerate(pages):
        n = ns(t)
        if "직무수행평가" in n and "잘하고" in n and "잘못하고" in n and "가중적용" in n and "표준오차" not in n:
            ap_pages.append(p)
        if "정당지지도(현재지지하는정당)" in n and "교차" not in n and "무당층" in n:
            pa_pages.append(p)
    res = None
    with pdfplumber.open(path) as pdf:
        for p in ap_pages:
            pc = gl_row_pcts(pdf.pages[p])
            if pc and len(pc) >= 2:
                r["approve"], r["disapprove"] = int(pc[0].rstrip("%")), int(pc[1].rstrip("%"))
                break
        for p in pa_pages:
            res = gl_party(pdf.pages[p])
            if res:
                break
    if not res:
        return None
    r["party"] = {"dp": res.get("dp"), "ppp": res.get("ppp"), "cho": res.get("cho", 0), "reform": res.get("reform", 0),
                  "jinbo": res.get("jinbo", 0), "basic": res.get("basic", 0),
                  "etc": round(res.get("other", 0) + res.get("social", 0), 1), "indep": res.get("indep")}
    return r


# ───────────────────────── 대상 파일 판별 ─────────────────────────
def kind(name):
    if "설문지" in name or "질문지" in name or "조사표" in name:
        return None
    parts = name.split("_")
    org = parts[1] if len(parts) > 1 else ""
    if org == "리얼미터" and "주간통계표" in name:
        return "rm"
    if org == "한국갤럽" and "결과분석" in name and "정당지지도" in name:
        return "gl"
    if org == "NBS" and "통계표" in name:
        return "nbs"
    return None


PARSERS = {"rm": parse_rm, "nbs": parse_nbs, "gl": parse_gl}


def load_cache():
    try:
        with open(CACHE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--downloads", default=DEF_DL)
    ap.add_argument("--out", default=DEF_OUT)
    ap.add_argument("--full", action="store_true", help="캐시를 무시하고 전부 다시 읽기")
    a = ap.parse_args()

    cache = {} if a.full else load_cache()
    files = sorted(os.path.basename(f) for f in glob.glob(os.path.join(a.downloads, "*.pdf")))
    new = fail = 0
    for n in files:
        k = kind(n)
        if not k or n in cache:
            continue
        try:
            res = PARSERS[k](os.path.join(a.downloads, n), page_texts(os.path.join(a.downloads, n)))
        except Exception as e:
            print("  [오류]", n, e)
            res = None
        if res:
            cache[n] = res
            new += 1
        else:
            fail += 1
            print("  [읽기 실패]", n)
    with open(CACHE, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False)

    approval, party, seen = [], [], set()
    for n in sorted(cache, key=lambda x: ("통합" in x, x)):
        r = cache[n]
        key = (r["org"], r["date"])
        if key in seen:
            continue
        seen.add(key)
        if "approve" in r and r["org"] != "rm":  # 리얼미터는 아래 발표치 사용
            approval.append({"d": r["date"], "o": r["org"], "a": r["approve"], "n": r["disapprove"]})
        p = r["party"]
        party.append({"d": r["date"], "o": r["org"], "dp": p.get("dp"), "ppp": p.get("ppp"), "cho": p.get("cho"),
                      "reform": p.get("reform"), "jinbo": p.get("jinbo"), "basic": p.get("basic"),
                      "etc": p.get("etc"), "indep": p.get("indep")})
    # 리얼미터 국정 지지율: 등록 통계표에는 발표치가 없어 주간동향 발표치를 사용. d = 조사 주의 금요일
    if os.path.exists(RM_APPROVAL):
        import datetime as _dt
        for w in json.load(open(RM_APPROVAL, encoding="utf-8")):
            d = (_dt.date.fromisoformat(w["week"]) + _dt.timedelta(days=4)).isoformat()
            approval.append({"d": d, "o": "rm", "a": w["a"], "n": w.get("n")})
    else:
        print("  [경고] rm_approval.json 없음 - 리얼미터 국정 지지율 제외")
    approval.sort(key=lambda x: (x["d"], x["o"]))
    party.sort(key=lambda x: (x["d"], x["o"]))

    js = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    head = ('// 자동 생성(extract_polls.py): nesdc 여론조사 결과표에서 추출. 직접 수정하지 마세요.\n'
            '// d: 조사 종료일, o: gl=한국갤럽 rm=리얼미터 nbs=NBS, 값은 %\n'
            '// 리얼미터 국정 지지율은 리얼미터 주간동향 발표치(rm_approval.json). 정당 지지율은 등록 통계표\n'
            'export type Org = "gl" | "rm" | "nbs";\n'
            'export type ApprovalPoll = { d: string; o: Org; a: number; n: number | null };\n'
            'export type PartyPoll = { d: string; o: Org; dp: number|null; ppp: number|null; cho: number|null; reform: number|null; jinbo: number|null; basic: number|null; etc: number|null; indep: number|null };\n\n')
    with open(a.out, "w", encoding="utf-8") as f:
        f.write(head + "export const APPROVAL_POLLS: ApprovalPoll[] = " + js(approval) + ";\n\nexport const PARTY_POLLS: PartyPoll[] = " + js(party) + ";\n")
    with open(os.path.splitext(a.out)[0] + ".json", "w", encoding="utf-8") as f:
        json.dump({"approval": approval, "party": party}, f, ensure_ascii=False)
    print("완료: 새로 읽은 PDF %d개, 실패 %d개 | 국정 %d건, 정당 %d건 -> %s" % (new, fail, len(approval), len(party), a.out))


if __name__ == "__main__":
    sys.exit(main())
