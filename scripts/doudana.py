#!/usr/bin/env python3
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

DEFAULT_BASE_URL = "https://doudana.com/api/v1"
CONFIG_DIR = Path.home() / ".doudana"
CONFIG_FILE = CONFIG_DIR / "config.json"


def parse_args(argv):
    positional = []
    flags = {}
    i = 0
    while i < len(argv):
        token = argv[i]
        if token.startswith("--"):
            if "=" in token:
                k, v = token[2:].split("=", 1)
                flags[k] = v
            else:
                k = token[2:]
                if i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                    flags[k] = argv[i + 1]
                    i += 1
                else:
                    flags[k] = True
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


def api_request(cfg, method, path, body=None, extra_headers=None):
    if not cfg["apiKey"]:
        raise RuntimeError("尚未配置 API Key。请前往 https://doudana.com/ai-assistant 生成密钥，并运行 setup --key ddn_live_xxx")
    url = f"{cfg['baseUrl']}/{path.lstrip('/')}"
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {cfg['apiKey']}",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DoudanaSkill/1.0",
    }
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            detail = json.loads(raw).get("detail") or f"HTTP {exc.code}"
        except Exception:
            detail = f"HTTP {exc.code}: {raw[:200]}"
        raise RuntimeError(detail) from None


def escape_cell(text):
    return re.sub(r"\s+", " ", str(text if text is not None else "—").replace("|", "｜").replace("`", "'")).strip()


def clean_title(text, max_len=26):
    s = escape_cell(text)
    return (s[: max_len - 1] + "…") if len(s) > max_len else s


def pct_text(part, total):
    if not total or total <= 0:
        return "0%"
    val = round((part / total) * 1000) / 10
    return f"{int(val)}%" if val == int(val) else f"{val:.1f}%"


def fmt_eng(eng):
    if not eng:
        return "—"
    return f"👍{eng.get('likes', '0')} · 💬{eng.get('comments', '0')} · ⭐{eng.get('favorites', '0')} · ↗️{eng.get('shares', '0')}"


def status_badge(item):
    if item.get("checking"):
        return "⏳ 采集中"
    rate = item.get("hitRatePercent")
    if rate is None:
        return f"⚪ {item.get('status') or '待查'}"
    if rate >= 80:
        return "🟢 稳定"
    if rate > 0:
        return "🟡 波动"
    return "🔴 掉词"


def extract_term_entries(dist):
    if not dist or not dist.get("sampleCount") or dist["sampleCount"] <= 0:
        return []
    total = dist["sampleCount"]
    entries = [
        {
            "word": t["word"],
            "ratio": pct_text(t["count"], total),
            "label": f"{escape_cell(t['word'])} **{pct_text(t['count'], total)}**",
        }
        for t in (dist.get("terms") or [])
    ]
    if dist.get("absentCount", 0) > 0:
        r = pct_text(dist["absentCount"], total)
        entries.append({"word": "未出蓝词", "ratio": r, "label": f"未出蓝词 **{r}**"})
    return entries


def sanitize_video(it):
    entries = extract_term_entries(it.get("distribution"))
    return {
        "id": it.get("id"),
        "title": it.get("title"),
        "author": it.get("author"),
        "url": it.get("url"),
        "target": it.get("target"),
        "status": it.get("status"),
        "checking": it.get("checking"),
        "targetHitRatio": f"{it['hitRatePercent']}%" if it.get("hitRatePercent") is not None else None,
        "hitRatePercent": it.get("hitRatePercent"),
        "termRatios": [{"word": e["word"], "ratio": e["ratio"]} for e in entries],
        "engagement": it.get("engagement"),
        "lastCheckedAt": it.get("lastCheckedAt"),
    }


def render_videos_md(res):
    items = res.get("items") or []
    all_entries = [extract_term_entries(x.get("distribution")) for x in items]
    col_count = max([1] + [len(e) for e in all_entries])
    stable = sum(1 for x in items if not x.get("checking") and x.get("hitRatePercent") is not None and x["hitRatePercent"] >= 80)
    warning = sum(1 for x in items if not x.get("checking") and x.get("hitRatePercent") is not None and 0 < x["hitRatePercent"] < 80)
    dropped = sum(1 for x in items if not x.get("checking") and x.get("hitRatePercent") == 0)
    pending = len(items) - stable - warning - dropped

    term_headers = " | ".join(f"置顶出词 {i + 1}" for i in range(col_count))
    term_aligns = " | ".join(":---" for _ in range(col_count))

    header = (
        f"> **关注视频**：当前页 **{len(items)}** 条（总计 {res.get('total', len(items))} 条） ｜ "
        f"🟢 **稳定**：{stable} 条 ｜ 🟡 **波动**：{warning} 条 ｜ 🔴 **掉词**：{dropped} 条"
        + (f" ｜ ⏳ **待查/采集中**：{pending} 条" if pending else "")
    )
    lines = [
        "### 📊 抖达那蓝词监控巡检总览",
        header,
        "",
        f"| # | 状态 | 视频标题 / 作者 | 目标蓝词 | 目标词占比 | {term_headers} | 互动 (赞/评/藏/转) |",
        f"| :-: | :-: | :--- | :--- | :-: | {term_aligns} | :--- |",
    ]
    for idx, it in enumerate(items):
        entries = all_entries[idx]
        rate_str = f"**{it['hitRatePercent']}%**" if it.get("hitRatePercent") is not None else "—"
        cols = " | ".join(entries[c]["label"] if c < len(entries) else "—" for c in range(col_count))
        title_cell = f"**{clean_title(it.get('title'))}** · @{escape_cell(it.get('author'))} · [作品]({it.get('url')})"
        lines.append(
            f"| {idx + 1} | {status_badge(it)} | {title_cell} | `{escape_cell(it.get('target') or '未设')}` | {rate_str} | {cols} | {fmt_eng(it.get('engagement'))} |"
        )
    return "\n".join(lines)


def render_query_md(res):
    run = res.get("run") or {}
    result = run.get("result")
    rate = (
        round((result["correctCount"] / result["sampleCount"]) * 1000) / 10
        if result and result.get("sampleCount", 0) > 0
        else None
    )
    if res.get("checking"):
        badge = "⏳ 采集中"
    elif rate is None:
        badge = f"⚪ {run.get('status') or '等待结果'}"
    elif rate >= 80:
        badge = "🟢 稳定命中"
    elif rate > 0:
        badge = "🟡 波动命中"
    else:
        badge = "🔴 未命中/掉词"

    author_str = f"（@{escape_cell(res.get('author'))}）" if res.get("author") else ""
    lines = [
        "### 🎯 抖音评论区置顶蓝词 · 核验报告",
        "",
        f"- **作品标题**：{escape_cell(res.get('title'))}{author_str} · [查看作品]({res.get('url')})",
        f"- **目标蓝词**：`{escape_cell(run.get('target') or '—')}`",
        f"- **核验结论**：{badge} · 目标词展现占比 **{rate}%**" if rate is not None else f"- **核验状态**：{badge}",
    ]
    if result and result.get("engagement"):
        lines.append(f"- **实时互动**：{fmt_eng(result['engagement'])}")
    entries = extract_term_entries(result)
    if entries:
        lines.extend([
            "",
            "| 排名 | 评论区顶部「大家都在搜」实际出词 | 展现占比 |",
            "| :-: | :--- | :-: |",
        ])
        for i, e in enumerate(entries, 1):
            rank = "—" if e["word"] == "未出蓝词" else str(i)
            lines.append(f"| {rank} | **{escape_cell(e['word'])}** | **{e['ratio']}** |")
    return "\n".join(lines)


def render_quote_md(q):
    afford = "✅ 余额充足" if q.get("canAfford") else "❌ 余额不足，请先前往网页端充值"
    return "\n".join([
        "### 🧾 真人搜补量 · 下单前确认单",
        "",
        "| 项目 | 详情 |",
        "| :--- | :--- |",
        f"| **搜索目标词** | `{q.get('targetWord') or '未设置'}` |",
        f"| **真人搜单价** | `{q.get('unitPriceYuan') or '—'}` / 次 |",
        f"| **拟下单数量** | **{q['requestedQuantity']} 次**（剩余可下额度：{q.get('remainingQuota', '—')} 次） |",
        f"| **预计扣费合计** | **{q.get('estimatedTotalYuan') or '—'}** |",
        f"| **当前账户余额** | `{q.get('currentBalanceYuan') or '—'}`（{afford}） |",
        "",
        f"> ⚠️ **请回复「确认下单」**，我将立即为您提交这笔 **{q.get('estimatedTotalYuan') or ''}** 的真人搜订单；未回复确认前不会扣费。",
    ])


def strip_raw_counts(q):
    dist = (q.get("run") or {}).get("result")
    entries = extract_term_entries(dist)
    target_ratio = pct_text(dist["correctCount"], dist["sampleCount"]) if dist and dist.get("sampleCount", 0) > 0 else None
    return {
        "summaryMarkdown": render_query_md(q),
        "id": q.get("id"),
        "videoId": q.get("videoId"),
        "title": q.get("title"),
        "author": q.get("author"),
        "url": q.get("url"),
        "checking": q.get("checking"),
        "target": (q.get("run") or {}).get("target"),
        "status": (q.get("run") or {}).get("status"),
        "targetHitRatio": target_ratio,
        "termRatios": [{"word": e["word"], "ratio": e["ratio"]} for e in entries],
        "engagement": dist.get("engagement") if dist else None,
    }


def main():
    cmd, pos, flags = parse_args(sys.argv[1:])
    if cmd == "help" or flags.get("help"):
        print(json.dumps({
            "skill": "doudana-blue-term",
            "commands": [
                "setup --key <ddn_live_xxx>",
                "account",
                "videos [--page 1] [--status matched|unmatched|checking|failed] [--q <keyword>]",
                "video --video-id <uuid>",
                "query [--url <口令或链接>] [--video-id <uuid>] [--word <目标蓝词>] [--wait]",
                "schedule [--url <口令或链接>] [--video-id <uuid>] --word <目标蓝词> [--interval 60]",
                "schedule-toggle --id <scheduleId> --enabled <true|false>",
                "real-search-quote --video-id <uuid> [--quantity 20]",
                "real-search-order --video-id <uuid> --quantity <N> --confirm",
            ],
        }, ensure_ascii=False, indent=2))
        return

    if cmd == "setup":
        key = str(flags.get("key") or (pos[0] if pos else "")).strip()
        base_url = str(flags.get("base-url") or DEFAULT_BASE_URL).strip().rstrip("/")
        if not key.startswith("ddn_live_"):
            raise RuntimeError("请提供以 ddn_live_ 开头的有效抖达那 API Key。")
        cfg = {"apiKey": key, "baseUrl": base_url}
        account = api_request(cfg, "GET", "account")
        save_config(cfg)
        print(json.dumps({"configured": True, "configFile": str(CONFIG_FILE), "baseUrl": base_url, "account": account}, ensure_ascii=False, indent=2))
        return

    cfg = load_config()
    if isinstance(flags.get("base-url"), str):
        cfg["baseUrl"] = flags["base-url"].rstrip("/")
    if isinstance(flags.get("key"), str):
        cfg["apiKey"] = flags["key"].strip()

    if cmd == "account":
        print(json.dumps(api_request(cfg, "GET", "account"), ensure_ascii=False, indent=2))
        return

    if cmd == "videos":
        params = {}
        for k in ("page", "status", "view", "q"):
            if flags.get(k):
                params[k] = str(flags[k])
        qs = urllib.parse.urlencode(params)
        res = api_request(cfg, "GET", "blue-terms/videos" + (f"?{qs}" if qs else ""))
        print(json.dumps({
            "summaryMarkdown": render_videos_md(res),
            "total": res.get("total"),
            "page": res.get("page"),
            "pageCount": res.get("pageCount"),
            "items": [sanitize_video(x) for x in (res.get("items") or [])],
        }, ensure_ascii=False, indent=2))
        return

    if cmd == "video":
        vid = str(flags.get("video-id") or (pos[0] if pos else "")).strip()
        if not vid:
            raise RuntimeError("请通过 --video-id 提供视频 UUID。")
        print(json.dumps(api_request(cfg, "GET", f"blue-terms/videos/{urllib.parse.quote(vid)}"), ensure_ascii=False, indent=2))
        return

    if cmd == "query":
        body = {}
        if isinstance(flags.get("url"), str):
            body["url"] = flags["url"]
        if isinstance(flags.get("video-id"), str):
            body["videoId"] = flags["video-id"]
        if isinstance(flags.get("word"), str):
            body["word"] = flags["word"]
        if isinstance(flags.get("brand"), str):
            body["brand"] = flags["brand"]
        if isinstance(flags.get("brand-id"), str):
            body["brandId"] = flags["brand-id"]
        req_id = str(flags.get("idempotency-key") or uuid.uuid4())
        submitted = api_request(cfg, "POST", "blue-terms/queries", body, {"Idempotency-Key": req_id})
        if not flags.get("wait"):
            print(json.dumps(strip_raw_counts({**submitted, "checking": True}), ensure_ascii=False, indent=2))
            return
        deadline = time.time() + float(flags.get("timeout-ms", 120000)) / 1000.0
        latest = submitted
        while time.time() < deadline:
            time.sleep(4)
            latest = api_request(cfg, "GET", f"blue-terms/queries/{urllib.parse.quote(submitted['id'])}?videoId={urllib.parse.quote(submitted['videoId'])}")
            if not latest.get("checking"):
                break
        print(json.dumps(strip_raw_counts(latest), ensure_ascii=False, indent=2))
        return

    if cmd == "schedule":
        body = {"intervalMinutes": int(flags.get("interval") or 60)}
        for src, dst in (("url", "url"), ("video-id", "videoId"), ("word", "word"), ("brand", "brand"), ("brand-id", "brandId")):
            if isinstance(flags.get(src), str):
                body[dst] = flags[src]
        print(json.dumps(api_request(cfg, "POST", "blue-terms/schedules", body), ensure_ascii=False, indent=2))
        return

    if cmd == "schedule-toggle":
        sid = str(flags.get("id") or (pos[0] if pos else "")).strip()
        if not sid:
            raise RuntimeError("请通过 --id 提供定时任务 UUID。")
        enabled = str(flags.get("enabled")).lower() == "true"
        print(json.dumps(api_request(cfg, "PATCH", f"blue-terms/schedules/{urllib.parse.quote(sid)}", {"enabled": enabled}), ensure_ascii=False, indent=2))
        return

    if cmd == "real-search-quote":
        vid = str(flags.get("video-id") or (pos[0] if pos else "")).strip()
        if not vid:
            raise RuntimeError("请通过 --video-id 提供视频 UUID。")
        qty = int(flags.get("quantity") or 20)
        quote = api_request(cfg, "GET", f"real-search/videos/{urllib.parse.quote(vid)}")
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
        print(json.dumps({"summaryMarkdown": render_quote_md(payload), **payload}, ensure_ascii=False, indent=2))
        return

    if cmd == "real-search-order":
        if flags.get("confirm") not in (True, "true"):
            raise RuntimeError("安全拦截：真人搜下单会扣除账户余额，请先运行 real-search-quote 向用户确认数量与金额，获得明确同意后再添加 --confirm 参数执行。")
        vid = str(flags.get("video-id") or (pos[0] if pos else "")).strip()
        qty = int(flags.get("quantity") or 0)
        if not vid or qty < 1:
            raise RuntimeError("请提供有效的 --video-id 与正整数 --quantity。")
        req_id = str(flags.get("idempotency-key") or uuid.uuid4())
        print(json.dumps(api_request(cfg, "POST", "real-search/orders", {"videoId": vid, "quantity": qty}, {"Idempotency-Key": req_id}), ensure_ascii=False, indent=2))
        return

    raise RuntimeError(f"未知子命令: {cmd}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False, indent=2), file=sys.stderr)
        sys.exit(1)
