#!/usr/bin/env python3
"""Local contest preflight. Service startup and a short demo session are opt-in."""
import argparse
import json
import re
import subprocess
import sys
from collections import Counter
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, ProxyHandler, Request, build_opener

PAGES = ("/", "/enterprise", "/events", "/pack-journey", "/identity", "/inspections",
         "/trace", "/approvals", "/transfers", "/risk", "/policies", "/lab",
         "/audit", "/investigation-audit", "/organizations")
SESSION = "/api/bff/session"


class DirectResponse(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def sample_summary(label, rows, key="code"):
    # Only show a bounded identifier for an explicitly simulated record.
    matches = [row for row in rows if row.get("simulation") is True]
    value = str(matches[0].get(key, "")) if matches else ""
    pattern = r"[A-Z0-9]{24}" if key == "code" else r"[A-Za-z0-9_.-]{1,96}"
    sample = f" · {key}={value}" if re.fullmatch(pattern, value) else ""
    print(f"{label} {len(matches)}{sample}")


def check(port: int, samples: bool):
    origin = f"http://127.0.0.1:{port}"
    client = build_opener(ProxyHandler({}), DirectResponse(), HTTPCookieProcessor(CookieJar()))

    def request(route, payload=None, expected=200):
        body = None if payload is None else json.dumps(payload).encode()
        req = Request(origin + route, body, {"Content-Type": "application/json", "Origin": origin})
        try:
            response = client.open(req, timeout=10)
        except HTTPError as exc:
            response = exc
        with response:
            if response.status != expected:
                raise RuntimeError(f"{route} 返回 HTTP {response.status}，预期 {expected}")
            if expected == 307:
                target = urlsplit(response.headers.get("Location", ""))
                if (target.path != "/login" or parse_qs(target.query).get("redirect") != [route]
                        or target.hostname not in (None, "localhost", "127.0.0.1")):
                    raise RuntimeError(f"{route} 未正确返回登录页")
                return
            if route == "/login":
                if b'workspace-login' not in response.read():
                    raise RuntimeError("未找到企业登录入口")
                return
            result = json.load(response)
            if not isinstance(result, dict):
                raise RuntimeError(f"{route} 响应结构异常")
            return result

    request("/login")
    catalog = request(SESSION)
    roles = catalog.get("identities", [])
    if (catalog.get("authenticated") is not False or catalog.get("actor") is not None
            or len({r["name"] for r in roles}) != 14
            or Counter(r["mspId"] for r in roles) != {"CellOrgMSP": 2, "PackOrgMSP": 6, "LabOrgMSP": 3, "RecycleOrgMSP": 3}):
        raise RuntimeError("匿名会话或四企业业务岗位目录不符")
    for route in PAGES:
        request(route, expected=307)
    for endpoint in ("assets", "policies", "audit", "platform-events"):
        if request("/api/bff/" + endpoint, expected=401).get("code") != "SESSION_REQUIRED":
            raise RuntimeError(f"{endpoint} 未正确拒绝匿名访问")
    print(f"登录入口、14 个业务岗位、{len(PAGES)} 个页面的登录跳转和 4 个接口的匿名拒绝检查通过。")
    if not samples:
        print("未登录业务岗位，未验证链上状态或安全实验。")
        return

    try:
        session = request(SESSION, {"intent": "login", "actorName": "lab-inspector"})
        actor = session.get("actor") or {}
        if actor.get("name") != "lab-inspector" or actor.get("mspId") != "LabOrgMSP" or actor.get("workspace") != "business":
            raise RuntimeError("未建立检测机构业务会话")
        listing = request("/api/bff/assets")
        batches = request("/api/bff/batches")["batches"]
        assets = [a for a in listing["assets"] if a.get("simulation") is True]
        print(f"检测员可见仿真资产 {len(assets)} 个，索引区块 {listing.get('indexedBlock') or '暂无'}。")
        sample_summary("未装配电芯", (a for a in assets if a["type"] == "CELL" and a["state"] == "REGISTERED" and not a.get("parentId")))
        sample_summary("在用 PACK", (a for a in assets if a["type"] == "PACK" and a["state"] == "IN_USE"))
        sample_summary("已报废 PACK", (a for a in assets if a["type"] == "PACK" and a["state"] == "PROCESSED" and a.get("scrappedAt")))
        sample_summary("含质检不合格电芯的仿真批次", (b for b in batches if any(
            c["quality"] == "QC_REJECTED" for c in b["cells"])), key="id")
        status = request("/api/bff/ai")
        print("外部模型已启用并配置" if status.get("available") is True else "外部模型不可用", "（未发起模型请求）")
    finally:
        if request(SESSION, {"logout": True}).get("authenticated") is not False:
            raise RuntimeError("未确认检测员会话已退出")
    request("/api/bff/assets", expected=401)
    print("检测员读取及退出已验证。管理签批、链上状态与安全实验需独立验收。")


def main():
    parser = argparse.ArgumentParser(description="仅检查本机工作台，默认不启动服务、不登录。")
    parser.add_argument("--port", type=int, default=3100)
    parser.add_argument("--start", action="store_true", help="先恢复已有本地网络和业务进程")
    parser.add_argument("--samples", action="store_true", help="临时登录检测员读取仿真样本，写入会话和访问审计")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or (args.start and args.port != 3100):
        parser.error("端口无效，--start 仅用于项目默认端口 3100")
    if args.start:
        from bootstrap import wait_web_ready
        for script, action in (("business_network.py", "resume"), ("business_services.py", "start")):
            subprocess.run([sys.executable, str(Path(__file__).with_name(script)), action], check=True)
        wait_web_ready()
    check(args.port, args.samples)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, KeyError, AttributeError, TypeError, ValueError) as exc:
        raise SystemExit(f"检查未通过，{exc if isinstance(exc, RuntimeError) else type(exc).__name__}") from None
