#!/usr/bin/env python3
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid

DEFAULT_BASE_URL = "https://doudana.com/api/v1"
REAL_SEARCH_MIN_QUANTITY = 50
CONFIG_DIR = Path.home() / ".doudana"
CONFIG_FILE = CONFIG_DIR / "config.json"
REFS_FILE = CONFIG_DIR / "refs.json"


def parse_args(argv):
    positional = []
    flags = {}
    i = 0
    while i < len(argv):
        token = argv[i]
        if token.startswith("--"):
            if "=" in token:
                key, value = token[2:].split("=", 1)
            else:
                key = token[2:]
                if i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                    value = argv[i + 1]
                    i += 1
                else:
                    value = True
            if key in ("word", "alternative"):
                flags.setdefault(key, []).append(value)
            else:
                flags[key] = value
        else:
            positional.append(token)
        i += 1
    cmd = positional[0] if positional else "help"
    return cmd, positional[1:], flags


def load_config():
    cfg = {}
    if CONFIG_FILE.is_file():
        try:
            cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    return {
        "apiKey": os.environ.get("DOUDANA_API_KEY") or cfg.get("apiKey") or "",
        "baseUrl": (os.environ.get("DOUDANA_BASE_URL") or cfg.get("baseUrl") or DEFAULT_BASE_URL).rstrip("/"),
    }


def save_config(cfg):
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if os.name != "nt":
        try:
            os.chmod(CONFIG_FILE, 0o600)
        except OSError:
            pass


def save_refs(refs):
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        REFS_FILE.write_text(json.dumps(refs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except Exception:
        pass


def resolve_video_ref(raw):
    val = str(raw or "").strip()
    if not val:
        return ""
    m = re.match(r"^#?(\d+)$", val)
    if m and REFS_FILE.is_file():
        try:
            refs = json.loads(REFS_FILE.read_text(encoding="utf-8"))
            found = refs.get(f"#{m.group(1)}")
            if found and found.get("videoId"):
                return found["videoId"]
        except Exception:
            pass
    return val


class ApiResponseError(RuntimeError):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


def api_request(cfg, method, path, body=None, extra_headers=None, timeout=30):
    if not cfg["apiKey"]:
        raise RuntimeError("尚未配置 API Key。请前往 https://doudana.com/ai-assistant 生成密钥，并运行 setup --key ddn_live_xxx")
    url = f"{cfg['baseUrl']}/{path.lstrip('/')}"
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {cfg['apiKey']}",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DoudanaSkill/1.1.6",
    }
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            detail = json.loads(raw).get("detail") or f"HTTP {exc.code}"
        except Exception:
            detail = f"HTTP {exc.code}: {raw[:200]}"
        raise ApiResponseError(detail, exc.code) from None


def clean_inline(text):
    return re.sub(r"\s+", " ", str(text if text is not None else "—").replace("`", "'")).strip()


def text_options(flags, name):
    values = flags.get(name, [])
    if any(not isinstance(value, str) or not value.strip() for value in values):
        raise RuntimeError(f"请为 --{name} 提供非空文本。")
    return [value.strip() for value in values]


def brand_options(flags):
    return {
        target: flags[source]
        for source, target in (("brand", "brand"), ("brand-id", "brandId"))
        if isinstance(flags.get(source), str)
    }


def word_key(value):
    return " ".join(unicodedata.normalize("NFKC", value).split()).lower()


def target_word_payload(cfg, flags):
    brand = brand_options(flags)
    requested = {}
    for word in text_options(flags, "word"):
        requested.setdefault(word_key(word), word)
    if len(requested) < 2:
        if requested:
            brand["word"] = next(iter(requested.values()))
        return brand

    account = api_request(cfg, "GET", "account")
    brand_id = brand.get("brandId", "").strip().lower()
    brand_name = brand.get("brand", "").strip().lower()
    eligible_brands = account["brands"]
    if brand_id:
        eligible_brands = [
            item for item in eligible_brands if item["id"].lower() == brand_id
        ]
    elif brand_name:
        eligible_brands = [
            item for item in eligible_brands if item["name"].strip().lower() == brand_name
        ]
    if not eligible_brands:
        raise RuntimeError("当前账号没有匹配的可用品牌，请核对 --brand 或 --brand-id。")

    words_by_brand = {item["id"]: {} for item in eligible_brands}
    for item in account["words"]:
        if item["brandId"] in words_by_brand:
            words_by_brand[item["brandId"]][word_key(item["word"])] = item["id"]

    brand_matches = [
        saved for saved in words_by_brand.values() if requested.keys() <= saved.keys()
    ]
    if len(brand_matches) == 1:
        return {"wordIds": [brand_matches[0][key] for key in requested]}
    if len(brand_matches) > 1:
        raise RuntimeError("同一组目标词在多个品牌下均已保存，请用 --brand 或 --brand-id 指定。")
    missing = [
        word
        for key, word in requested.items()
        if not any(key in saved for saved in words_by_brand.values())
    ]
    if missing:
        raise RuntimeError(
            "请先用 add-word 保存目标词 " + "、".join(f"「{word}」" for word in missing) + "。"
        )
    raise RuntimeError("这些目标词分属不同品牌，请选择同一品牌下已保存的词。")


def render_words_md(result):
    page = result["page"]
    page_count = result["pageCount"]
    total = result["total"]
    lines = [f"### 已保存目标词（第 {page} / {page_count} 页，共 {total} 个）", ""]
    for item in result["items"]:
        line = f"- **{clean_inline(item['word'])}** ｜ 品牌 {clean_inline(item.get('brand'))}"
        alternatives = item.get("alternatives") or []
        if alternatives:
            line += f" ｜ {len(alternatives)} 个备选词"
        lines.append(line)
    if not result["items"]:
        lines.append("当前没有已保存的目标词。")
    return "\n".join(lines)


def pct_text(part, total):
    if not total or total <= 0:
        return "0%"
    val = round((part / total) * 1000) / 10
    return f"{int(val)}%" if val == int(val) else f"{val:.1f}%"


def delta_text(value, unit="", *, approximate=False):
    if not value:
        return ""
    signed = f"{value:+d}" if isinstance(value, int) else f"{value:+g}"
    prefix = "约 " if approximate else ""
    return f" **({prefix}{signed}{unit})**"


def fmt_eng_line(eng, comparison=None):
    if not eng and comparison is None:
        return "- **互动数据**：暂无"
    eng = eng or {}
    changes = (comparison or {}).get("engagement") or {}
    approximate = (comparison or {}).get("approximateEngagement") or ()
    metrics = []
    for field, label in (
        ("likes", "👍 点赞"),
        ("comments", "💬 评论"),
        ("favorites", "⭐ 收藏"),
        ("shares", "↗️ 分享"),
    ):
        value = eng.get(field, "0" if comparison is None else None)
        if value is None or value == "":
            metrics.append(f"{label} `—`")
        else:
            change = delta_text(changes.get(field), approximate=field in approximate)
            metrics.append(f"{label} `{value}`{change}")
    return "- **互动数据**：" + " · ".join(metrics)


def status_text(rate, fallback):
    if rate is None:
        return f"⚪ {fallback or '待查'}"
    if rate >= 80:
        return f"🟢 稳定命中（**{rate}%**）"
    if rate > 0:
        return f"🟡 波动命中（**{rate}%**）"
    return "🔴 掉词未命中（**0%**）"


def extract_term_ratios(dist):
    if not dist:
        return []
    terms = dist.get("terms") or []
    if terms and isinstance(terms[0].get("ratio"), str):
        res = [{"word": t["word"], "ratio": t["ratio"], "isAbsent": False} for t in terms]
        if dist.get("absentPercent") and dist["absentPercent"] > 0:
            res.append({
                "word": "未出蓝词",
                "ratio": dist.get("absentRatio") or f"{dist['absentPercent']}%",
                "isAbsent": True,
            })
        return res
    if not dist.get("sampleCount") or dist["sampleCount"] <= 0:
        return []
    total = dist["sampleCount"]
    res = [{"word": t["word"], "ratio": pct_text(t["count"], total), "isAbsent": False} for t in terms]
    if dist.get("absentCount", 0) > 0:
        res.append({"word": "未出蓝词", "ratio": pct_text(dist["absentCount"], total), "isAbsent": True})
    return res


def render_single_block(
    index, title, author, url, target, status, engagement, term_ratios, *, captured_at=None,
    engagement_comparison=None,
):
    prefix = f"#{index} " if index is not None else ""
    author_part = f"@{clean_inline(author)} · " if author else ""
    link_part = f"[查看作品]({url})" if url else ""
    meta_paren = f"（{author_part}{link_part}）" if (author_part or link_part) else ""
    line1 = f"**{prefix}《{clean_inline(title)}》**{meta_paren} ｜ **目标词**：`{clean_inline(target or '未设')}` ｜ **状态**：{status}"
    lines = [line1, fmt_eng_line(engagement, engagement_comparison)]
    if captured_at is not None:
        timestamp = datetime.fromtimestamp(captured_at / 1000, timezone(timedelta(hours=8)))
        lines.append(f"- **采集时间**：{timestamp:%Y-%m-%d %H:%M:%S}")
    if term_ratios:
        term_lines = [
            f"- **未出蓝词** —— **{item['ratio']}**"
            if item["isAbsent"]
            else f"- **出词 {idx + 1}**：`{clean_inline(item['word'])}` —— **{item['ratio']}**"
            for idx, item in enumerate(term_ratios)
        ]
    else:
        term_lines = ["- **出词情况**：暂无出词记录"]
    return "\n".join([*lines, *term_lines])


def build_video_refs(items):
    return {
        f"#{idx + 1}": {"videoId": it.get("id"), "target": it.get("target")}
        for idx, it in enumerate(items or [])
    }


def render_videos_md(res, details=False):
    items = res.get("items") or []
    header = (
        f"### 关注视频蓝词（第 {res.get('page', 1)} / {res.get('pageCount', 1)} 页"
        f" · 当前 {len(items)} 条 / 共 {res.get('total', len(items))} 条）"
    )
    if not items:
        return f"{header}\n\n没有符合条件的监控视频。"

    blocks = []
    for idx, it in enumerate(items, 1):
        title, target = it.get("title"), it.get("target")
        status_value = it.get("status")
        if it.get("checking") or is_pending_status(status_value):
            state = "查询中"
        else:
            state = status_value or "待查"
        rate = it.get("hitRatePercent")
        status = state if rate is None else f"{state} {rate:g}%"
        if details:
            blocks.append(render_single_block(
                idx, title, it.get("author"), it.get("url"), target, status,
                it.get("engagement"), extract_term_ratios(it.get("distribution")),
            ))
        else:
            blocks.append(f"- **#{idx}** 《{clean_inline(title)}》 · 目标词 `{clean_inline(target or '未设')}` · {status}")
    if details:
        return f"{header}\n\n---\n\n" + "\n\n---\n\n".join(blocks)
    return f"{header}\n\n" + "\n".join(blocks)


def render_query_md(res):
    run = res.get("run") or {}
    result = run.get("result")
    comparison = res.get("comparison") or {}
    rate = (
        result.get("targetHitPercent")
        if result and result.get("targetHitPercent") is not None
        else (
            round((result["correctCount"] / result["sampleCount"]) * 1000) / 10
            if result and result.get("sampleCount", 0) > 0
            else None
        )
    )
    status = status_text(rate, run.get("status"))
    if rate is not None:
        status += delta_text(comparison.get("hitRatePoints"), " 个百分点")
    block = render_single_block(
        None,
        res.get("title"),
        res.get("author"),
        res.get("url"),
        run.get("target"),
        status,
        result.get("engagement") if result else None,
        extract_term_ratios(result),
        captured_at=result.get("capturedAt") if result else None,
        engagement_comparison=comparison,
    )
    failure_reason = run.get("failureReason")
    if failure_reason:
        block += f"\n- **失败原因**：{clean_inline(failure_reason)}"
    return f"### 🎯 抖音评论区置顶蓝词 · 核验播报\n\n{block}"



def is_pending_status(status):
    return status in ("排队中", "采集中", "查询中", "queued", "pending", "checking", "running")


def query_is_pending(query):
    return is_pending_status((query.get("run") or {}).get("status"))


def format_query_result(query, full_json, run_id, poll_error=None, *, submitted=False):
    if query is None:
        checking = None
        status = None
        summary = "暂时无法读取本轮蓝词查询状态。"
        output = {"id": run_id, "videoId": None}
    else:
        checking = query_is_pending(query)
        status = "查询中" if checking else (query.get("run") or {}).get("status")
        if checking:
            summary = "已提交，查询中。" if submitted else "查询中。"
        else:
            summary = render_query_md(query)
        output = query if full_json else {"id": query["id"], "videoId": query["videoId"]}

    result = {"summaryMarkdown": summary, **output, "status": status, "checking": checking}
    if poll_error:
        result["pollError"] = poll_error
    if checking or poll_error:
        resume_command = f"query-status --run-id {run_id}"
        result["resumeCommand"] = resume_command
        result["summaryMarkdown"] += f"\n\n继续查询可运行 `{resume_command}`。"
    return result


def get_query_status(cfg, run_id, video_id=None, timeout=30):
    if not isinstance(run_id, str) or not run_id.strip():
        raise RuntimeError("请通过 --run-id 提供蓝词查询任务 ID。")
    suffix = "?" + urllib.parse.urlencode({"videoId": video_id}) if video_id else ""
    return api_request(cfg, "GET", f"blue-terms/queries/{urllib.parse.quote(run_id.strip(), safe='')}{suffix}", timeout=timeout)


def query_wait_seconds(flags):
    if flags.get("no-wait") or str(flags.get("wait", True)).strip().lower() == "false":
        return None
    timeout = flags.get("timeout-ms", 45_000)
    if isinstance(timeout, bool):
        raise RuntimeError("请为 --timeout-ms 提供毫秒数。")
    try:
        seconds = float(timeout) / 1000
    except ValueError:
        raise RuntimeError("请为 --timeout-ms 提供毫秒数。") from None
    if not math.isfinite(seconds) or seconds < 0:
        raise RuntimeError("请为 --timeout-ms 提供非负毫秒数。")
    return seconds or None


def follow_query(cfg, run_id, latest, wait_seconds):
    deadline = time.monotonic() + (wait_seconds if wait_seconds is not None else 30)
    delay = 0 if latest is None else 3
    poll_error = None
    while latest is None or query_is_pending(latest):
        if delay:
            if wait_seconds is None or time.monotonic() + delay >= deadline:
                break
            time.sleep(delay)

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        delay = 3
        video_id = latest.get("videoId") if latest else None
        try:
            latest = get_query_status(cfg, run_id, video_id, min(remaining, 30))
            poll_error = None
        except ApiResponseError as error:
            poll_error = str(error)
            if error.status not in (408, 429) and error.status < 500:
                break
        except (TimeoutError, urllib.error.URLError, ConnectionError, json.JSONDecodeError) as error:
            poll_error = str(error)
    return latest, poll_error


def format_cents(value):
    if type(value) is not int:
        return "—"
    magnitude = abs(value)
    return f"{'-' if value < 0 else ''}¥{magnitude // 100}.{magnitude % 100:02d}"


def read_int(value, label):
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
        value = int(value)
    if type(value) is not int or not 0 <= value <= 9007199254740991:
        raise RuntimeError(f"请提供有效的{label}。")
    return value


def schedule_duration(flags):
    days = read_int(flags.get("days", 0), "监控天数")
    hours = read_int(flags.get("hours", 0), "监控小时数")
    interval_minutes = read_int(flags.get("interval", 60), "查询间隔")
    total_hours = days * 24 + hours
    if not 1 <= total_hours <= 9007199254740991:
        raise RuntimeError("请填写至少 1 小时的监控时长。")
    if not 1 <= interval_minutes <= total_hours * 60:
        raise RuntimeError("查询间隔需为正数且不超过监控时长。")
    days, hours = divmod(total_hours, 24)
    return {"days": days, "hours": hours, "intervalMinutes": interval_minutes}


def query_quote_input(flags, positional_video=None):
    video_id = resolve_video_ref(flags.get("video-id") or positional_video)
    url = flags["url"].strip() if isinstance(flags.get("url"), str) else ""
    if bool(video_id) == bool(url):
        raise RuntimeError("请提供一个视频编号或抖音作品链接。")
    return {"videoId": video_id} if video_id else {"url": url}


def render_service_quote(title, price_cents, balance_cents, detail=None):
    lines = [f"### {title}报价"]
    if detail:
        lines.append(detail)
    cost = "免费" if price_cents == 0 else format_cents(price_cents)
    lines.extend([f"- **本次费用**：**{cost}**", f"- **当前余额**：{format_cents(balance_cents)}"])
    if price_cents > balance_cents:
        lines.append("- **余额不足**")
    return "\n".join(lines)


def render_account_welcome_md(account, is_first_setup=False):
    user = account.get("user") or {}
    user_name = clean_inline(user.get("name") or user.get("username") or "用户")
    balance_cents = int(account.get("balanceCents") or 0)
    balance_yuan = account.get("balanceYuan") or "¥0.00"
    pricing = account.get("pricing") or {}
    service = account.get("servicePricing") or {}
    query_cents = service.get("queryPriceCents")
    query_price = f"首查免费，后续 {format_cents(query_cents)}/次" if type(query_cents) is int else "以查询报价为准"
    day_price, hour_price = service.get("monitorDayPriceCents"), service.get("monitorHourPriceCents")
    monitor_price = (
        f"{format_cents(day_price)}/天、{format_cents(hour_price)}/小时"
        if day_price is not None and hour_price is not None
        else "暂未配置"
    )
    real_search_yuan = pricing.get("realSearchUnitYuan") or "待定"
    low_balance = balance_cents < 500
    title_line = (
        "### 👋 绑定成功！我是您的 Doudana 蓝词监控与真人搜助手"
        if is_first_setup
        else "### 👋 Doudana 蓝词监控与真人搜助手 · 账户概览"
    )
    lines = [
        title_line,
        "",
        "已为您接通 Doudana 真机蓝词监测系统，以后无需来回切换网页，在这里用自然语言就能随时使唤我：",
        "- **📊 关注列表日常巡检**：随时汇总关注视频的目标蓝词命中占比、掉词预警与全部真实出词分布；",
        "- **🎯 丢链接/口令即时测词**：直接发我一条抖音分享口令或作品链接，真机实时核验评论区置顶出词；",
        "- **⏱️ 定时监控管理**：一键为重点视频开启、调整或暂停定时蓝词追踪；",
        "- **🚀 真人搜补量下单**：对掉词或低占比视频，先帮您报价确认，确认后再从余额下单。",
        "",
        f"- **绑定账号**：`{user_name}`",
        f"- **账户余额**：`{balance_yuan}` ｜ **收费参考**：蓝词查询 {query_price} · 定时监控 {monitor_price} · 真人搜 `{real_search_yuan}`/次",
    ]
    if low_balance:
        lines.append(
            f"- **💡 余额与充值提醒**：当前余额仅 `{balance_yuan}`。查询费用以本次报价为准，余额不足时可前往 [Doudana · 余额充值](https://doudana.com/points)。"
        )
    lines.extend(["", "💬 **现在就能对我说**：*“帮我查一下我关注的视频今天蓝词情况”*，或直接发一段抖音口令给我！"])
    return "\n".join(lines)


def render_quote_md(q):
    afford = (
        "✅ 余额充足"
        if q.get("canAfford")
        else "❌ 余额不足，请前往 [Doudana · 余额充值](https://doudana.com/points) 充值"
    )
    return "\n".join([
        "### 🧾 真人搜补量 · 下单前确认单",
        f"- **搜索目标词**：`{q.get('targetWord') or '未设置'}`",
        f"- **单价与数量**：`{q.get('unitPriceYuan') or '—'}` / 次 × **{q['requestedQuantity']} 次**（该作品剩余可下额度：{q.get('remainingQuota', '—')} 次）",
        f"- **预计扣费合计**：**{q.get('estimatedTotalYuan') or '—'}**",
        f"- **当前账户余额**：`{q.get('currentBalanceYuan') or '—'}`（{afford}）",
        "",
        f"> ⚠️ **请回复「确认下单」**，我将立即为您提交这笔 **{q.get('estimatedTotalYuan') or ''}** 的真人搜订单；未回复确认前不会扣费。",
    ])


def main():
    cmd, pos, flags = parse_args(sys.argv[1:])
    full_json = bool(flags.get("json"))

    if cmd == "help" or flags.get("help"):
        print(json.dumps({
            "skill": "doudana-blue-term",
            "commands": [
                "setup --key <ddn_live_xxx>",
                "account",
                "videos [--page 1] [--status matched|unmatched|checking|failed] [--q <词>] [--details] [--json]",
                "video --video-id <#1|uuid>",
                "words [--page 1] [--json]",
                "add-word --word <词> [--brand <品牌>|--brand-id <UUID>] [--alternative <备选词>]...",
                "query-quote --url <口令或链接> | --video-id <#1|uuid>",
                "query [--url <口令或链接>] [--video-id <#1|uuid>] [--word <词>]... [--expected-price-cents <分>] [--no-wait]",
                "query-status --run-id <任务 ID> [--no-wait] [--timeout-ms 45000]",
                "schedule-quote [--days <天>] [--hours <小时>] [--interval 60]",
                "schedule [--url <链接>] [--video-id <#1|uuid>] --word <词>... [--days <天>] [--hours <小时>] [--interval 60] --expected-price-cents <分>",
                "schedule-toggle --id <scheduleId> --enabled <true|false>",
                f"real-search-quote --video-id <#1|uuid> [--quantity {REAL_SEARCH_MIN_QUANTITY}]",
                "real-search-order --video-id <#1|uuid> --quantity <N> --unit-price-cents <分> --target-word <目标词> --confirm [--idempotency-key <UUID>]",
            ],
        }, ensure_ascii=False, indent=2))
        return

    if cmd == "setup":
        key = str(flags.get("key") or (pos[0] if pos else "")).strip()
        base_url = str(flags.get("base-url") or DEFAULT_BASE_URL).strip().rstrip("/")
        if not key.startswith("ddn_live_"):
            raise RuntimeError("请提供以 ddn_live_ 开头的有效 Doudana API Key。")
        is_first_setup = not CONFIG_FILE.is_file()
        cfg = {"apiKey": key, "baseUrl": base_url}
        account = api_request(cfg, "GET", "account")
        save_config(cfg)
        if full_json:
            print(json.dumps({"summaryMarkdown": render_account_welcome_md(account, True), "configured": True, "isFirstSetup": is_first_setup, "configFile": str(CONFIG_FILE), "baseUrl": base_url, "account": account}, ensure_ascii=False, indent=2))
        else:
            print(json.dumps({
                "summaryMarkdown": render_account_welcome_md(account, True),
                "configured": True,
                "balanceYuan": account.get("balanceYuan"),
                "brands": [b.get("name") for b in (account.get("brands") or [])],
            }, ensure_ascii=False, indent=2))
        return

    cfg = load_config()
    if isinstance(flags.get("base-url"), str):
        cfg["baseUrl"] = flags["base-url"].rstrip("/")
    if isinstance(flags.get("key"), str):
        cfg["apiKey"] = flags["key"].strip()

    if cmd == "account":
        res = api_request(cfg, "GET", "account")
        if full_json:
            print(json.dumps({"summaryMarkdown": render_account_welcome_md(res, False), **res}, ensure_ascii=False, indent=2))
        else:
            print(json.dumps({
                "summaryMarkdown": render_account_welcome_md(res, False),
                "balanceYuan": res.get("balanceYuan"),
                "brands": [b.get("name") for b in (res.get("brands") or [])],
                "wordCount": len(res.get("words") or []),
            }, ensure_ascii=False, indent=2))
        return

    if cmd == "words":
        params = urllib.parse.urlencode({"page": flags.get("page") or 1})
        result = api_request(cfg, "GET", f"blue-terms/words?{params}")
        summary = render_words_md(result)
        output = result if full_json else {k: result[k] for k in ("page", "pageCount", "total")}
        print(json.dumps({"summaryMarkdown": summary, **output}, ensure_ascii=False, indent=2))
        return

    if cmd == "add-word":
        words = text_options(flags, "word")
        if len(words) != 1:
            raise RuntimeError("每次只保存一个目标词，请传一个 --word。")
        alternatives = text_options(flags, "alternative")
        body = {"word": words[0], **brand_options(flags)}
        if alternatives:
            body["alternatives"] = ",".join(alternatives)
        result = api_request(cfg, "POST", "blue-terms/words", body)
        summary = f"### 已保存目标词 · {clean_inline(result['word'])}"
        print(json.dumps({"summaryMarkdown": summary, **result}, ensure_ascii=False, indent=2))
        return

    if cmd == "videos":
        params = {}
        for k in ("page", "status", "view", "q"):
            if flags.get(k):
                params[k] = str(flags[k])
        qs = urllib.parse.urlencode(params)
        res = api_request(cfg, "GET", "blue-terms/videos" + (f"?{qs}" if qs else ""))
        refs = build_video_refs(res.get("items"))
        save_refs(refs)
        summary = render_videos_md(res, details=full_json or bool(flags.get("details")))
        if full_json:
            print(json.dumps({"summaryMarkdown": summary, "refs": refs, **res}, ensure_ascii=False, indent=2))
        else:
            print(json.dumps({
                "summaryMarkdown": summary,
                "page": res.get("page"),
                "pageCount": res.get("pageCount"),
                "total": res.get("total"),
                "refs": refs,
            }, ensure_ascii=False, indent=2))
        return

    if cmd == "video":
        vid = resolve_video_ref(flags.get("video-id") or (pos[0] if pos else ""))
        if not vid:
            raise RuntimeError("请通过 --video-id 提供视频 UUID 或序号（如 #1）。")
        print(json.dumps(api_request(cfg, "GET", f"blue-terms/videos/{urllib.parse.quote(vid)}"), ensure_ascii=False, indent=2))
        return

    if cmd == "query-quote":
        quote = api_request(cfg, "POST", "blue-terms/query-quote", query_quote_input(flags, pos[0] if pos else None))
        summary = render_service_quote("蓝词查询", quote["priceCents"], quote["balanceCents"])
        print(json.dumps({"summaryMarkdown": summary, **quote}, ensure_ascii=False, indent=2))
        return

    if cmd == "query-status":
        run_id = flags.get("run-id")
        if not isinstance(run_id, str) or not run_id.strip():
            raise RuntimeError("请通过 --run-id 提供蓝词查询任务 ID。")
        run_id = run_id.strip()
        item, poll_error = follow_query(cfg, run_id, None, query_wait_seconds(flags))
        result = format_query_result(item, full_json, run_id, poll_error)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    if cmd == "query":
        wait_seconds = query_wait_seconds(flags)
        body = {"fresh": True}
        if isinstance(flags.get("url"), str):
            body["url"] = flags["url"]
        if isinstance(flags.get("video-id"), str):
            body["videoId"] = resolve_video_ref(flags["video-id"])
        if "expected-price-cents" in flags:
            body["expectedPriceCents"] = read_int(flags["expected-price-cents"], "已确认金额（分）")
        body.update(target_word_payload(cfg, flags))
        req_id = str(flags.get("idempotency-key") or uuid.uuid4())
        submitted = api_request(cfg, "POST", "blue-terms/queries", body, {"Idempotency-Key": req_id})

        run_id = submitted["id"]
        latest, poll_error = follow_query(cfg, run_id, submitted, wait_seconds)
        result = format_query_result(latest, full_json, run_id, poll_error, submitted=True)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    if cmd == "schedule-quote":
        duration = schedule_duration(flags)
        account = api_request(cfg, "GET", "account")
        service = account.get("servicePricing") or {}
        day_price, hour_price = service.get("monitorDayPriceCents"), service.get("monitorHourPriceCents")
        if day_price is None or hour_price is None:
            raise RuntimeError("定时监控暂未定价。")
        price_cents = duration["days"] * day_price + duration["hours"] * hour_price
        if not 0 <= price_cents <= 9007199254740991:
            raise RuntimeError("监控时长超出可报价范围。")
        balance_cents = account["balanceCents"]
        detail = f"- **监控时长**：{duration['days']} 天 {duration['hours']} 小时 · 每 {duration['intervalMinutes']} 分钟查询一轮"
        result = {
            "summaryMarkdown": render_service_quote("定时监控", price_cents, balance_cents, detail),
            **duration,
            "priceCents": price_cents,
            "balanceCents": balance_cents,
            "free": price_cents == 0,
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    if cmd == "schedule":
        if "expected-price-cents" not in flags:
            raise RuntimeError("请先获取定时监控报价并确认金额。")
        body = {
            **query_quote_input(flags),
            **schedule_duration(flags),
            "expectedPriceCents": read_int(flags["expected-price-cents"], "已确认金额（分）"),
            **target_word_payload(cfg, flags),
        }
        req_id = str(flags.get("idempotency-key") or uuid.uuid4())
        result = api_request(cfg, "POST", "blue-terms/schedules", body, {"Idempotency-Key": req_id})
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    if cmd == "schedule-toggle":
        sid = str(flags.get("id") or (pos[0] if pos else "")).strip()
        if not sid:
            raise RuntimeError("请通过 --id 提供定时任务 UUID。")
        enabled = str(flags.get("enabled")).lower() == "true"
        print(json.dumps(api_request(cfg, "PATCH", f"blue-terms/schedules/{urllib.parse.quote(sid)}", {"enabled": enabled}), ensure_ascii=False, indent=2))
        return

    if cmd == "real-search-quote":
        vid = resolve_video_ref(flags.get("video-id") or (pos[0] if pos else ""))
        if not vid:
            raise RuntimeError("请通过 --video-id 提供视频 UUID 或序号（如 #1）。")
        qty = read_int(flags.get("quantity", REAL_SEARCH_MIN_QUANTITY), "真人搜次数")
        if qty < REAL_SEARCH_MIN_QUANTITY:
            raise RuntimeError(f"真人搜每笔至少 {REAL_SEARCH_MIN_QUANTITY} 次。")
        quote = api_request(cfg, "GET", f"real-search/videos/{urllib.parse.quote(vid)}")
        remaining = quote.get("remaining")
        if type(remaining) is int and remaining < REAL_SEARCH_MIN_QUANTITY:
            raise RuntimeError(f"这条视频还可下单 {remaining} 次，真人搜每笔至少 {REAL_SEARCH_MIN_QUANTITY} 次。")
        unit = quote.get("unitPrice")
        total = unit * qty if unit is not None else None
        fmt = lambda c: None if c is None else f"¥{c / 100:.2f}"
        payload = {
            "videoId": vid,
            "targetWord": quote.get("target"),
            "unitPriceCents": unit,
            "unitPriceYuan": fmt(unit),
            "requestedQuantity": qty,
            "estimatedTotalCents": total,
            "estimatedTotalYuan": fmt(total),
            "remainingQuota": quote.get("remaining"),
            "currentBalanceCents": quote.get("balance"),
            "currentBalanceYuan": fmt(quote.get("balance")),
            "canAfford": (quote.get("balance", 0) >= total) if total is not None else False,
        }
        if full_json:
            print(json.dumps({"summaryMarkdown": render_quote_md(payload), **payload}, ensure_ascii=False, indent=2))
        else:
            print(json.dumps({
                "summaryMarkdown": render_quote_md(payload),
                "videoId": vid,
                "targetWord": payload["targetWord"],
                "unitPriceCents": payload["unitPriceCents"],
                "requestedQuantity": qty,
                "canAfford": payload["canAfford"],
                "estimatedTotalCents": payload["estimatedTotalCents"],
                "estimatedTotalYuan": payload["estimatedTotalYuan"],
            }, ensure_ascii=False, indent=2))
        return

    if cmd == "real-search-order":
        if flags.get("confirm") not in (True, "true"):
            raise RuntimeError("真人搜下单会扣除账户余额。请先报价，确认目标词、数量和预计扣费，获得用户同意后再传 --confirm。")
        vid = resolve_video_ref(flags.get("video-id") or (pos[0] if pos else ""))
        qty = read_int(flags.get("quantity", 0), "真人搜次数")
        if not vid or qty < 1:
            raise RuntimeError("请提供有效的 --video-id 与正整数 --quantity。")
        target = flags.get("target-word")
        if not isinstance(target, str) or not target.strip() or "unit-price-cents" not in flags:
            raise RuntimeError("请先获取真人搜报价，提供用户已确认的单价和目标词。")
        unit_price = read_int(flags["unit-price-cents"], "已确认的真人搜单价（分）")
        if unit_price < 1:
            raise RuntimeError("真人搜单价必须大于 0 分。")
        if qty < REAL_SEARCH_MIN_QUANTITY and not flags.get("idempotency-key"):
            raise RuntimeError(f"真人搜每笔至少 {REAL_SEARCH_MIN_QUANTITY} 次。")
        req_id = str(flags.get("idempotency-key") or uuid.uuid4())
        payload = {"videoId": vid, "quantity": qty, "unitPrice": unit_price, "target": target}
        try:
            result = api_request(cfg, "POST", "real-search/orders", payload, {"Idempotency-Key": req_id})
        except ApiResponseError as error:
            if error.status == 409 and re.search(r"(?:单价|目标词)已变化", str(error)):
                raise ApiResponseError("真人搜单价或目标词已变化，请重新报价，并让用户确认新报价后再提交。", 409) from error
            raise
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    raise RuntimeError(f"未知子命令: {cmd}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False, indent=2), file=sys.stderr)
        sys.exit(1)
