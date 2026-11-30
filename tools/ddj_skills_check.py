#!/usr/bin/env python3.12
"""
ddj_skills_check.py — 技能根健康检查（只读）

检查 DSH / Codex / Claude / Agents 常见技能根：
- 目录型技能是否含 SKILL.md
- 符号链接是否断链（断链会表现为“缺少 SKILL.md”）
- SKILL.md 是否含 frontmatter 的 name/description
用法: python3.12 ~/ddj/tools/ddj_skills_check.py
"""
import os
import re
import sys

ROOTS = [
    os.path.expanduser("~/ddj/skills"),
    os.path.expanduser("~/.codex/skills"),
    os.path.expanduser("~/.claude/skills"),
    os.path.expanduser("~/.agents/skills"),
    os.path.expanduser("~/.dsh/skills"),
]


def check_root(root):
    problems, count = [], 0
    if not os.path.isdir(root):
        return count, problems
    for name in sorted(os.listdir(root)):
        if name.startswith("."):
            continue
        path = os.path.join(root, name)
        if os.path.islink(path) and not os.path.exists(path):
            problems.append(("BROKEN-LINK", name, os.readlink(path)))
            continue
        if os.path.isdir(path):
            skill_md = os.path.join(path, "SKILL.md")
            if not os.path.exists(skill_md):
                problems.append(("MISSING-SKILL", name, path))
                continue
            try:
                head = open(skill_md, encoding="utf-8", errors="replace").read(4000)
            except OSError as exc:
                problems.append(("UNREADABLE", name, str(exc)))
                continue
            fm = re.match(r"^---\s*\n([\s\S]*?)\n---", head)
            if not fm:
                problems.append(("NO-FRONTMATTER", name, skill_md))
            else:
                body = fm.group(1)
                if not re.search(r"^\s*name\s*:\s*\S", body, re.M):
                    problems.append(("NO-NAME", name, skill_md))
                if not re.search(r"^\s*description\s*:\s*\S", body, re.M):
                    problems.append(("NO-DESCRIPTION", name, skill_md))
            count += 1
        elif name.endswith(".md"):
            count += 1
    return count, problems


def main():
    total, issues = 0, 0
    for root in ROOTS:
        count, problems = check_root(root)
        total += count
        print(f"{'OK ' if not problems else 'WARN'} {root} | skills={count} | problems={len(problems)}")
        for kind, name, detail in problems:
            issues += 1
            print(f"  - {kind}: {name} ({detail})")
    print("-" * 60)
    print(f"技能总数 {total}，问题 {issues}")
    return 0 if issues == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
