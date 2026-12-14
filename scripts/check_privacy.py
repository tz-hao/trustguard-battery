"""Read Git objects, never worktree files. Report categories without matching data."""
from __future__ import annotations

import argparse
import io
import ipaddress
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
BLOCKED = re.compile(
    r"(?:^|/)(?:docs/(?:reports|sources|design|reviews)|\.aws|\.ssh|\.codex|"
    r"playwright-report|test-results|coverage|keystore|peerOrganizations|ordererOrganizations|"
    r"infrastructure/runtime|artifacts|screenshots|backups?|\.idea|\.vscode)(?:/|$)"
    r"|(?:^|/)(?:[^/]*\.env(?:\..*)?|\.envrc|\.npmrc|\.netrc|id_(?:rsa|ed25519)|identities\.json|"
    r"lab-history\.json|credentials(?:\.(?:json|xml|ini|yml|yaml|txt))?|.*_sk|.*\.(?:pem|key|pfx|p12|crt|cer|csr|jks|"
    r"kdbx|p8|der|ppk|ovpn|log|har|trace|tgz|db|sqlite3?(?:-wal|-shm)?|bak|dump|bundle|zip|tar|gz|7z|rar|docx?|pptx?|xlsx?|pdf|webm|mp4))$"
    r"|(?:^|/)(?:业务演示|演示文档|答辩|前端效果图|验收报告|比赛效果图|设计图册|个人简历)"
    r"|(?:^|/)(?:demo[-_]slides|demo[-_]script|competition[-_](?:mockups|style-sets)|acceptance[-_](?:report|evidence))(?:[./_-]|$)"
    r"|^docs/implementation\.md$|^infrastructure/scripts/(?:configure_server_deepseek|windows_ssh_tunnel|check-preservation)\.py$"
    r"|^apps/web/public/visuals/(?:battery-exploded\.jpg|login-hero\.jpg|login-logo-3d\.(?:jpg|webp)|org-[a-z]+\.jpg)$", re.I
)
MEDIA = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2"}
EMAIL = re.compile(r"(?<![\w.+-])[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}\b", re.I)
IP = re.compile(r"(?<![\w.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![\w.])")
SAFE_NETS = tuple(ipaddress.ip_network(net) for net in
                  ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24"))
RULES = {
    "personal directory": re.compile(
        r"(?<![\w/])/(?:home|Users|mnt/[a-z]/Users)/[\w.-]+(?:/|$)|"
        r"\b[a-z]:[\\/]+users[\\/]+[\w.-]+|[\\/]{2,}wsl(?:\.localhost|\$)[\\/]+[\w.-]+|"
        r"/(?:root|opt|srv)/[\w.-]+/|/etc/systemd/system/[\w.-]+", re.I | re.M),
    "personal identifier": re.compile(
        r"(?<![\w])(?:\+?86[- ]?)?1[3-9]\d{9}(?!\w)|"
        r"(?<!\w)[1-8]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dxX](?!\w)"),
    "key material": re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|"
                               r"\b(?:gh[pousr]_[\w-]{25,}|github_pat_[\w-]{25,}|sk-(?:proj-)?[\w-]{20,}|"
                               r"(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35}|xox[baprs]-[\w-]{20,})"),
    "embedded credential": re.compile(
        r"(?:\b(?:api[_-]?key|secret[_-]?key|private[_-]?key|password|passwd|access[_-]?token|client[_-]?secret|"
        r"mnemonic|seed[_-]?phrase)\b[\"']?\s*[:=]\s*[\"'][^\"'\s$\n]{8,}[\"']|"
        r"\b(?:https?|postgres(?:ql)?|redis|mongodb)://[^/\s:@$]+:(?!\{[a-zA-Z_]\w*\}@)[^/\s@$]+@|"
        r"[?&](?:access_token|api_key|signature|token)=[A-Za-z0-9_.%-]{10,}|"
        r"(?i:authorization)[\"']?\s*:\s*[\"']?(?:Bearer|Basic)\s+[\w.+/=-]{12,})", re.I),
    "embedded document": re.compile(r"data:(?:image/[\w+.-]+|application/pdf);base64,[A-Za-z0-9+/]{1500}"),
}


def git(*args: str, data: bytes | None = None) -> bytes:
    return subprocess.run(["git", *args], cwd=ROOT, input=data, check=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout


def text_issues(text: str) -> set[str]:
    found = {label for label, pattern in RULES.items() if pattern.search(text)}
    for address in EMAIL.findall(text):
        domain = address.lower().rsplit("@", 1)[1]
        if not (domain in {"users.noreply.github.com", "example.org", "example.com", "example.net"}
                or domain.endswith((".test", ".example", ".invalid", ".localhost"))):
            found.add("email")
    for match in IP.finditer(text):
        try:
            ip = ipaddress.ip_address(match.group())
        except ValueError:
            continue
        if not (ip.is_loopback or ip.is_unspecified or ip.is_multicast or
                any(ip in network for network in SAFE_NETS)):
            found.add("network address")
    return found


def file_issues(name: str, data: bytes) -> set[str]:
    path = PurePosixPath(name)
    issues = text_issues(name)
    if BLOCKED.search(name) and not (path.name == ".env.example" and not BLOCKED.search(str(path.parent) + "/")):
        issues.add("excluded file")
    if path.suffix.lower() in MEDIA:
        if re.search(rb"(?i)GPSLatitude|GPSLongitude|(?:exif:|tiff:)Artist|dc:creator|/home/[\w.-]+/|"
                     rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----", data):
            issues.add("media metadata")
        return issues
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return issues | {"unreviewed binary"}
    if "\0" in text:
        issues.add("unreviewed binary")
    return issues | text_issues(text)


def index_issues(staged: bool) -> list[str]:
    # Use the index even if an unstaged edit has removed the same sensitive value.
    changed = set(git("diff", "--cached", "--no-renames", "--name-only", "--diff-filter=ACMT", "-z").split(b"\0")) if staged else None
    files = []
    problems = []
    for item in git("ls-files", "--stage", "-z").split(b"\0"):
        if not item:
            continue
        meta, raw = item.split(b"\t", 1)
        if changed is not None and raw not in changed:
            continue
        name = raw.decode("utf-8")
        mode, oid, level = meta.split()
        if mode not in (b"100644", b"100755") or level != b"0":
            problems.append("unreviewed index entry")
        elif not name.startswith("chaincode/vendor/") or staged:
            files.append((name, oid))
    if files:
        batch = io.BytesIO(git("cat-file", "--batch", data=b"".join(oid+b"\n" for _, oid in files)))
        for number, (name, oid) in enumerate(files, start=1):
            actual, kind, size = batch.readline().split()
            if actual != oid or kind != b"blob":
                raise ValueError("missing blob")
            issues = file_issues(name, batch.read(int(size)))
            if batch.read(1) != b"\n":
                raise ValueError("short read")
            if issues:
                label = "entry " + str(number) if text_issues(name) else ascii(name)
                problems.append(label + ": " + ", ".join(sorted(issues)))
    return problems


def identity_ok(value: str) -> bool:
    match = re.fullmatch(r"([^<>\n]+) <([^<>]+)> \d+ [+-]\d{4}", value.strip())
    return bool(match and not text_issues(match[1]) and re.fullmatch(
        r"[a-zA-Z0-9_.+-]+@users\.noreply\.github\.com|source@trustguard\.invalid", match[2], re.I))


def main() -> int:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--staged", action="store_true")
    group.add_argument("--message", type=Path)
    args = parser.parse_args()
    errors = []
    if args.message:
        if text_issues(args.message.read_text(encoding="utf-8")):
            errors.append("private data in commit message")
    else:
        if args.staged:
            for key in ("GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"):
                if not identity_ok(git("var", key).decode()):
                    errors.append(key + " must use a public alias and GitHub noreply address")
        errors.extend(index_issues(args.staged))
    for line in errors[:20]:
        print("Privacy check:", line, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.CalledProcessError):
        sys.exit("Privacy check could not inspect Git data. Commit blocked.")
