# -*- coding: utf-8 -*-
"""
fetch_rm_approval.py - 리얼미터 주간동향 발표치(이재명 대통령 국정수행 긍정/부정)를 rm_approval.json에 추가

nesdc에 등록되는 리얼미터 통계표에는 언론에 발표되는 국정 지지율이 없어서,
리얼미터 홈페이지(realmeter.net)의 주간동향 게시물 제목에서 발표치를 읽어 온다.
  예) [에너지경제신문-리얼미터 9월 2주 차, 주간 동향] 李 대통령 국정수행 긍정 평가 33.8%(3.6%P↓) ...
이미 있는 주차는 덮어쓰지 않는다(수동으로 고친 값 보호). 새 주차만 추가.

사용:  python fetch_rm_approval.py            (최근 게시물 확인)
"""
import asyncio
import datetime as dt
import json
import os
import re
import sys
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "rm_approval.json")
SEARCH = "https://www.realmeter.net/?s=" + quote("주간 동향") + "&paged={page}"
PAGES = 2

TITLE_RE = re.compile(r"(\d{1,2})\s*월\s*(\d)\s*주\s*차?.{0,40}?국정\s*수행\s*긍정(?:\s*평가)?\s*([\d.]+)\s*%", re.S)
NEG_RE = re.compile(r"부정\s*평가.{0,40}?(?<![\d.])(\d{1,2}\.\d)\s*%(?!\s*[pP])", re.S)  # 증감(%p)은 건너뜀


def week_monday(year, month, wk):
    """'M월 N주'(그 주 목요일이 속한 달 기준) -> 그 주 월요일"""
    d = dt.date(year, month, 1)
    d -= dt.timedelta(days=d.weekday())  # 1일이 속한 주의 월요일
    while True:
        th = d + dt.timedelta(days=3)
        if th.month == month and (th.day - 1) // 7 + 1 == wk:
            return d
        if d > dt.date(year, month, 28):
            return None
        d += dt.timedelta(days=7)


def guess_monday(month, wk, today):
    """제목에 연도가 없으므로 오늘 이전 가장 가까운 해로 판단"""
    for y in (today.year, today.year - 1):
        m = week_monday(y, month, wk)
        if m and m <= today:
            return m
    return None


async def main():
    from playwright.async_api import async_playwright
    data = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else []
    have = {w["week"] for w in data}
    today = dt.date.today()
    found = {}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        # realmeter.net 인증서 체인을 Playwright 브라우저가 검증하지 못함(ERR_CERT_AUTHORITY_INVALID).
        # 공개 게시물 제목만 읽는 용도라 이 수집기에서만 인증서 오류를 무시
        ctx = await browser.new_context(ignore_https_errors=True)
        page = await ctx.new_page()
        for n in range(1, PAGES + 1):
            try:
                await page.goto(SEARCH.format(page=n), wait_until="networkidle", timeout=45000)
            except Exception as e:
                print("  목록 열기 실패(%d페이지): %s" % (n, e))
                continue
            links = await page.eval_on_selector_all("a", "els => els.map(e => [e.textContent.replace(/\\s+/g,' ').trim(), e.href])")
            for text, href in links:
                if "李" not in text and "이재명" not in text:
                    continue
                m = TITLE_RE.search(text)
                if not m:
                    continue
                mon = guess_monday(int(m.group(1)), int(m.group(2)), today)
                if mon and mon.isoformat() not in found:
                    found[mon.isoformat()] = (float(m.group(3)), href, text)
        new = [w for w in sorted(found) if w not in have]
        for w in new:
            a, href, text = found[w]
            neg = None
            try:  # 부정 평가는 본문에서
                await page.goto(href, wait_until="networkidle", timeout=45000)
                body = await page.inner_text("body")
                mm = NEG_RE.search(body)
                neg = float(mm.group(1)) if mm else None
            except Exception as e:
                print("  본문 열기 실패: %s" % e)
            th = dt.date.fromisoformat(w) + dt.timedelta(days=3)
            data.append({"week": w, "label": "%d년 %d월 %d주" % (th.year, th.month, (th.day - 1) // 7 + 1),
                         "a": a, "n": neg, "src": "리얼미터 주간동향 발표치 (자동 수집)", "title": text[:120]})
            print("  추가: %s 긍정 %.1f 부정 %s" % (w, a, neg))
        await browser.close()
    data.sort(key=lambda x: x["week"])
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print("완료: 게시물에서 %d개 주차 확인, 새로 추가 %d개 (전체 %d주)" % (len(found), len(new), len(data)))
    if not found:
        print("  [경고] 리얼미터 게시물을 하나도 읽지 못함 - 사이트 구조 변경 여부 확인 필요")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
