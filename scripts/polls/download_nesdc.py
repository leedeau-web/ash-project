"""여론조사심의위원회(nesdc.go.kr) 여론조사 결과 첨부파일 다운로더

사용 예:
  python download_nesdc.py                      # 전체 소스, 2025-06-04 이후 전체 기간
  python download_nesdc.py --sources NBS        # NBS만
  python download_nesdc.py --pages 2            # 각 소스 최신 2페이지만 (주간 자동 실행용)

이미 받은 파일은 건너뛰므로 여러 번 실행해도 안전합니다.
"""
import argparse
import asyncio
import os
import re
from urllib.parse import quote

from playwright.async_api import async_playwright

BASE = "https://www.nesdc.go.kr"
LIST_URL = BASE + "/portal/bbs/B0000005/list.do?menuNo=200467&searchCnd={cnd}&searchWrd={kw}&pageIndex={page}"
START_DATE = "2025-06-04"  # 이재명 대통령 취임일
SAVE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "downloads")
FILE_FILTER = None  # 예: ("결과", "통계표") 로 두면 결과 파일만 받음

NBS_MEMBERS = ["엠브레인", "케이스탯", "코리아리서치", "한국리서치"]

# GitHub Actions(서버)용: PDF를 보관하지 않으므로, 이미 추출 캐시에 있는 파일과
# 추출 대상이 아닌 파일(설문지 등)은 받지 않음. 환경변수 NESDC_ONLY_NEEDED=1 일 때만 적용(PC 실행은 기존과 같음)
ONLY_NEEDED = os.environ.get("NESDC_ONLY_NEEDED") == "1"
KNOWN = set()
_kind = None
if ONLY_NEEDED:
    import json as _json
    import sys as _sys
    _here = os.path.dirname(os.path.abspath(__file__))
    _sys.path.insert(0, _here)
    from extract_polls import kind as _kind  # noqa: E402
    _cp = os.path.join(_here, "poll_cache.json")
    if os.path.exists(_cp):
        KNOWN = set(_json.load(open(_cp, encoding="utf-8")))


def is_nbs(post):
    """전국지표조사(NBS): 4개 기관 공동 의뢰 + 전국 조사. 각 기관 단독 언론사/지자체 조사는 제외."""
    client = post["client"].replace("내서널", "내셔널")
    return all(m in client for m in NBS_MEMBERS) and post["sido"] == "전국"


# searchCnd: 1=조사기관명, 2=조사의뢰자
SOURCES = {
    "한국갤럽": {"cnd": "1", "kw": "한국갤럽", "match": lambda p: "한국갤럽" in p["agency"],
              "name": "{date}_한국갤럽_{reg_no}_{orig}"},
    "리얼미터": {"cnd": "1", "kw": "리얼미터", "match": lambda p: "리얼미터" in p["agency"],
              "name": "{date}_리얼미터_{reg_no}_{orig}"},
    # NBS는 사이트에 'NBS'/'전국지표조사'로 검색되지 않음 → 의뢰자에 4개 공동기관이 모두 적힌 게시물로 식별
    "NBS": {"cnd": "2", "kw": "케이스탯", "match": is_nbs,
            "name": "{date}_NBS_{orig}"},
}

COLS_JS = ("els => els.map(e => { const c = e.cloneNode(true); "
           "c.querySelectorAll('i').forEach(x => x.remove()); "
           "return c.textContent.replace(/\\s+/g, ' ').trim(); })")


def sanitize_filename(name: str) -> str:
    """윈도우 파일명으로 쓸 수 없는 특수문자 제거"""
    return re.sub(r'[\\/*?:"<>|]', "_", re.sub(r"\s+", " ", name)).strip()


async def collect_posts(page, label, src, max_pages=None):
    """검색 결과 목록을 페이지 단위로 돌며 기준일 이후 게시물을 수집"""
    posts = []
    page_num = 1
    while max_pages is None or page_num <= max_pages:
        await page.goto(LIST_URL.format(cnd=src["cnd"], kw=quote(src["kw"]), page=page_num),
                        wait_until="networkidle")
        rows = page.locator(".grid a.row.tr")
        n = await rows.count()
        if n == 0:
            break
        reached_old = False
        for i in range(n):
            row = rows.nth(i)
            cols = await row.locator("span.col").evaluate_all(COLS_JS)
            # cols: 등록번호, 조사기관명, 의뢰자, 방법, 추출틀, 명칭, 등록일, 시도
            reg_no, agency, client, _, _, title, reg_date, sido = (cols + [""] * 8)[:8]
            if reg_date < START_DATE:
                reached_old = True
                break
            post = {"href": BASE + await row.get_attribute("href"), "reg_no": reg_no,
                    "agency": agency, "client": client, "title": title,
                    "date": reg_date, "sido": sido}
            if src["match"](post):
                posts.append(post)
        print(f"  [{label}] {page_num}페이지 확인, 누적 {len(posts)}건")
        if reached_old:
            break
        page_num += 1
        await asyncio.sleep(0.5)
    return posts


async def download_post(page, post, src):
    await page.goto(post["href"], wait_until="networkidle")
    links = page.locator("p.file a")
    n = await links.count()
    if n == 0:
        print("  -> 첨부파일 없음")
        return 0
    got = 0
    for i in range(n):
        link = links.nth(i)
        orig_name = (await link.inner_text()).strip()
        if not orig_name:
            continue
        if FILE_FILTER and not any(k in orig_name for k in FILE_FILTER):
            continue
        safe_name = sanitize_filename(src["name"].format(orig=orig_name, **post))
        save_path = os.path.join(SAVE_DIR, safe_name)
        if ONLY_NEEDED and (safe_name in KNOWN or not _kind(safe_name)):
            continue
        if os.path.exists(save_path):
            print(f"  -> 이미 존재함 (건너뜀): {safe_name}")
            continue
        try:
            async with page.expect_download(timeout=30000) as dl_info:
                await link.click()
            dl = await dl_info.value
            await dl.save_as(save_path)
            print(f"  -> 다운로드 완료: {safe_name}")
            got += 1
            await asyncio.sleep(0.8)  # 서버 부하 방지 딜레이
        except Exception as e:
            print(f"  -> 다운로드 실패 ({orig_name}): {e}")
    return got


async def main(sources, max_pages):
    os.makedirs(SAVE_DIR, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(accept_downloads=True)
        page = await context.new_page()

        total_files = 0
        for label in sources:
            src = SOURCES[label]
            scope = f"최신 {max_pages}페이지" if max_pages else f"{START_DATE} 이후 전체"
            print(f"\n=== '{label}' 게시물 수집 ({scope}) ===")
            posts = await collect_posts(page, label, src, max_pages)
            print(f"  대상 게시물 {len(posts)}건")
            for idx, post in enumerate(posts, 1):
                print(f"[{idx}/{len(posts)}] {post['date']} | {post['agency']} | {post['title']}")
                total_files += await download_post(page, post, src)
                await asyncio.sleep(0.5)

        await browser.close()
        print(f"\n완료: 새로 받은 파일 {total_files}개. 저장 위치: {SAVE_DIR}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--sources", nargs="+", choices=list(SOURCES), default=list(SOURCES),
                    help="수집할 소스 (기본: 전체)")
    ap.add_argument("--pages", type=int, default=None,
                    help="소스별 최신 N페이지만 확인 (기본: 기준일까지 전체)")
    args = ap.parse_args()
    asyncio.run(main(args.sources, args.pages))
