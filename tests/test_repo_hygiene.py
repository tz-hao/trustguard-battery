"""Regression tests use synthetic markers only, never local configuration values."""
from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("check_privacy", Path(__file__).resolve().parents[1] / "scripts/check_privacy.py")
assert spec and spec.loader
privacy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(privacy)


def test_public_index() -> None:
    assert not privacy.index_issues(staged=False)


@pytest.mark.parametrize("name", [
    "docs/reports/output.json", "docs/design/round1/index.html", "docs/sources/source.pdf",
    "artifacts/image.png", "server.log", "server.env", "server.env.prod", "docs/demo-slides.md", ".env.local", "backup.bundle", "id_ed25519",
    "infrastructure/runtime/account.json", "presentation.pptx", "apps/web/src/app/manage/lab-history.json",
])
def test_block_generated_and_private_files(name: str) -> None:
    assert "excluded file" in privacy.file_issues(name, b"{}")


def test_privacy_markers() -> None:
    for marker in ["/home/" + "fixture/file", "C:" + r"\Users" + r"\fixture\file",
                   r"\\wsl$" + r"\fixture\dir", "dev" + "@" + "mail.tld",
                   "203.1" + ".2.3", "-----BEGIN " + "PRIVATE KEY-----",
                   "ghp_" + "A" * 29, "password" + '="synthetic-value"']:
        assert privacy.text_issues(marker)
    assert privacy.file_issues("long.html", b" " * 2100000 + b"ghp_" + b"B" * 32)
    assert not privacy.file_issues(".env.example", b"API_KEY=\n")
    assert not privacy.text_issues("http://127.0.0.1:3100 user@example.org")


def test_author_and_staged_data(monkeypatch: pytest.MonkeyPatch) -> None:
    assert privacy.identity_ok("alias <42+alias@users.noreply.github.com> 123 +0000")
    assert not privacy.identity_ok("test <user@example.org> 123 +0000")
    value = b"dev" + b"@" + b"mail.tld"
    def fake_git(*args: str, data: bytes | None = None) -> bytes:
        return {"ls-files": b"100644 ab 0\tREADME.md\0", "diff": b"README.md\0",
                "cat-file": b"ab blob %d\n" % len(value) + value + b"\n"}[args[0]]
    monkeypatch.setattr(privacy, "git", fake_git)
    result = privacy.index_issues(staged=True)
    assert len(result) == 1 and "email" in result[0] and value.decode() not in result[0]
