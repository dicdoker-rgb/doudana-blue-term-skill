#!/usr/bin/env python3
import json
import os
from pathlib import Path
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
        print(json.dumps(api_request(cfg, "GET", "blue-terms/videos" + (f"?{qs}" if qs else "")), ensure_ascii=False, indent=2))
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
            print(json.dumps(submitted, ensure_ascii=False, indent=2))
            return
        deadline = time.time() + float(flags.get("timeout-ms", 120000)) / 1000.0
        latest = submitted
        while time.time() < deadline:
            time.sleep(4)
            latest = api_request(cfg, "GET", f"blue-terms/queries/{urllib.parse.quote(submitted['id'])}?videoId={urllib.parse.quote(submitted['videoId'])}")
            if not latest.get("checking"):
                break
        print(json.dumps(latest, ensure_ascii=False, indent=2))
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
        print(json.dumps({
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
        }, ensure_ascii=False, indent=2))
        return

    if cmd == "real-search-order":
        if flags.get("confirm") not in (True, "true"):
            raise RuntimeError("安全拦截：真人搜下单会扣除账户积分，请先运行 real-search-quote 向用户确认数量与积分，获得明确同意后再添加 --confirm 参数执行。")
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
