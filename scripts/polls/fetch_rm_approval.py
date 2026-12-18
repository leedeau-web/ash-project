# -*- coding: utf-8 -*-
"""
fetch_rm_approval.py - 리얼미터 주간 국정수행 긍정/부정 발표치를 rm_approval.json에 추가

nesdc 등록 통계표에는 언론에 발표되는 국정 지지율이 없어서 발표치를 따로 모은다.
realmeter.net은 인증서·봇 차단 문제로 자동 접속이 안 되므로, Google 뉴스 RSS에 실리는
리얼미터 공식 게시물 제목(출처가 '리얼미터'인 항목)에서 읽는다.
  예) [아시아경제-리얼미터 12월 2주 차 정기조사 주간 동향] 李 대통령 국정수행 긍정 평가 33.2%(2.1%P↓) ... - 리얼미터
부정 평가는 같은 주 기사 제목의 "부정 64.3%"에서 찾는다(없으면 비워 둠).
이미 있는 주차는 덮어쓰지 않는다(직접 고친 값 보호). 새 주차만 추가.

사용:  python fetch_rm_approval.py
"""
import datetime as dt
import email.utils
import html
import json
import os
import re
import sys
import urllib.request
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "rm_approval.json")
QUERIES = ["리얼미터 국정수행 긍정 평가 주간 동향", "리얼미터 국정수행 긍정"]
RSS = "https://news.google.com/rss/search?q={q}&hl=ko&gl=KR&ceid=KR:ko"

TITLE_RE = re.compile(r"(\d{1,2})\s*월\s*(\d)\s*주\s*차?.{0,40}?국정\s*수행\s*긍정(?:\s*평가)?\s*([\d.]+)\s*%", re.S)
NEG_RE = re.compile(r"부정\W{0,4}\s*(\d{1,2}\.\d)\s*%(?!\s*[pP])")


def week_monday(year, month, wk):
    """'M월 N주'(그 주 목요일이 속한 달 기준) -> 그 주 월요일"""
    d = dt.date(year, month, 1)
    d -= dt.timedelta(days=d.weekday())
    while d <= dt.date(year, month, 28) + dt.timedelta(days=7):
        th = d + dt.timedelta(days=3)
        if th.month == month and (th.day - 1) // 7 + 1 == wk:
            return d
        d += dt.timedelta(days=7)
    return None


def guess_monday(month, wk, ref):
    """제목에 연도가 없으므로 기사 날짜(ref) 이전의 가장 가까운 해로 판단"""
    for y in (ref.year, ref.year - 1):
        m = week_monday(y, month, wk)
        if m and m <= ref:
            return m
    return None


def fetch_items():
    items = []
    for q in QUERIES:
        req = urllib.request.Request(RSS.format(q=quote(q)), headers={"User-Agent": "Mozilla/5.0"})
        xml = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
        for m in re.finditer(r"<item>.*?<title>(.*?)</title>.*?<pubDate>(.*?)</pubDate>.*?</item>", xml, re.S):
            title = html.unescape(re.sub(r"<!\[CDATA\[|\]\]>", "", m.group(1))).strip()
            try:
                pub = email.utils.parsedate_to_datetime(m.group(2)).astimezone(dt.timezone(dt.timedelta(hours=9))).date()
            except Exception:
                continue
            items.append((title, pub))
    return items


def parse(items):
    """{월요일: (긍정, 부정, 제목)}"""
    found = {}
    for title, pub in items:
        if not title.rstrip().endswith("- 리얼미터"):  # 리얼미터 공식 게시물만
            continue
        m = TITLE_RE.search(title)
        if not m:
            continue
        mon = guess_monday(int(m.group(1)), int(m.group(2)), pub)
        a = float(m.group(3))
        if mon and 10 <= a <= 90 and mon.isoformat() not in found:
            found[mon.isoformat()] = [a, None, title]
    # 부정: 같은 긍정 수치를 담은 기사 제목에서 (발표 후 1주 이내)
    for w, rec in found.items():
        mon = dt.date.fromisoformat(w)
        for title, pub in items:
            if mon <= pub <= mon + dt.timedelta(days=14) and ("%.1f%%" % rec[0]) in title.replace("％", "%"):
                n = NEG_RE.search(title)
                if n and 10 <= float(n.group(1)) <= 95:
                    rec[1] = float(n.group(1))
                    break
    return found


def main():
    data = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else []
    have = {w["week"] for w in data}
    try:
        items = fetch_items()
    except Exception as e:
        print("  [경고] Google 뉴스 RSS 읽기 실패: %s" % e)
        return 2
    found = parse(items)
    new = [w for w in sorted(found) if w not in have]
    for w in new:
        a, n, title = found[w]
        th = dt.date.fromisoformat(w) + dt.timedelta(days=3)
        data.append({"week": w, "label": "%d년 %d월 %d주" % (th.year, th.month, (th.day - 1) // 7 + 1),
                     "a": a, "n": n, "src": "리얼미터 주간동향 발표치 (자동 수집)", "title": title[:120]})
        print("  추가: %s 긍정 %.1f 부정 %s" % (w, a, n))
    # 이미 있는 주와 값이 다르면 경고만
    byw = {w["week"]: w for w in data}
    for w, (a, _, _) in found.items():
        if w in have and abs(byw[w]["a"] - a) > 0.05:
            print("  [확인 필요] %s 기존 %.1f / 발표 %.1f (기존 값 유지)" % (w, byw[w]["a"], a))
    data.sort(key=lambda x: x["week"])
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print("완료: 게시물에서 %d개 주차 확인, 새로 추가 %d개 (전체 %d주)" % (len(found), len(new), len(data)))
    if not found:
        print("  [경고] 리얼미터 게시물을 하나도 찾지 못함")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
