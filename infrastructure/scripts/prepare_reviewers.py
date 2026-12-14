#!/usr/bin/env python3
"""Prepare independent reviewer logins for the web service without printing them."""
import argparse
import os
from pathlib import Path
import secrets
import stat


ORGS = ("CELL", "PACK", "LAB", "RECYCLE")
SETTINGS = tuple(f"TRUSTGUARD_{org}_AUDITOR_PASSWORD" for org in ORGS)


def create(path: Path) -> None:
    parent = path.parent.resolve(strict=True)
    if parent.is_relative_to(Path(__file__).resolve().parents[2]):
        raise ValueError("选择代码仓库外的私有目录")
    info = parent.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise ValueError("目标目录须由当前用户持有，且仅限本人访问")
    if any(os.environ.get(name) for name in SETTINGS):
        raise ValueError("已有复核员配置，未生成或覆盖凭证")
    values = {key: secrets.token_urlsafe(32) for key in SETTINGS}
    if len(set(values.values())) != len(SETTINGS):
        raise ValueError("生成未完成")
    # Exclusive creation protects an existing configuration, including symlinks.
    fd = os.open(parent / path.name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as output:
        output.write("".join(f"{key}={value}\n" for key, value in values.items()))


def configured(path: Path) -> bool:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        return False
    lines = path.read_text(encoding="ascii").splitlines()
    if len(lines) != len(SETTINGS):
        return False
    values = dict(line.split("=", 1) for line in lines)
    return (set(values) == set(SETTINGS) and len(set(values.values())) == len(SETTINGS)
            and all(len(value) == 43 and all(c.isalnum() or c in "_-" for c in value)
                    for value in values.values()))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="Web 服务专用的独立复核配置路径")
    parser.add_argument("--create", action="store_true", help="仅在文件不存在时创建，默认只检查")
    args = parser.parse_args()
    try:
        if args.create:
            create(args.file)
        ready = configured(args.file)
    except FileExistsError:
        parser.error("目标已存在，未覆盖")
    except (OSError, ValueError):
        parser.error("请检查独立复核配置路径、文件权限与已有设置")
    if not ready:
        parser.error("复核配置不完整、存在重复或文件权限不符合要求")
    print("四家独立复核配置文件检查通过。服务是否已加载需另行核验。")


if __name__ == "__main__":
    main()
