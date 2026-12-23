#!/usr/bin/env python3
"""Checks the links between VS Code Mobile's docs: every relative link in the
Markdown files (and llms.txt) must point at a file that exists, and every
#anchor at a heading in that file.  Used by CI; run it after editing docs:

    python3 scripts/check-docs.py
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = {'node_modules', 'vendor', 'dist', '.git'}
LINK = re.compile(r'(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)')
FENCE = re.compile(r'^\s*(```|~~~)')
GITHUB_BLOB = re.compile(r'^https://github\.com/Anirban-dev/vs-code-mobile/(?:blob|tree)/main/(.+)$')


def slug(heading):
    s = heading.strip().lower()
    s = re.sub(r'[`*_~]|<[^>]+>', '', s)
    s = re.sub(r'[^\w\- ]', '', s)
    return s.replace(' ', '-')


def anchors(path, cache={}):
    if path not in cache:
        seen, out, fenced = {}, set(), False
        for line in open(path, encoding='utf-8'):
            if FENCE.match(line):
                fenced = not fenced
            if fenced:
                continue
            m = re.match(r'^#{1,6}\s+(.*?)\s*#*\s*$', line)
            if m:
                a = slug(m.group(1))
                n = seen.get(a, 0)
                seen[a] = n + 1
                out.add(a if n == 0 else f'{a}-{n}')
        cache[path] = out
    return cache[path]


def files():
    for d, dirs, names in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in SKIP and not x.startswith('.') or x == '.github']
        for n in names:
            if n.endswith('.md') or n == 'llms.txt':
                yield os.path.join(d, n)


def main():
    bad = 0
    for f in sorted(files()):
        fenced = False
        for no, line in enumerate(open(f, encoding='utf-8'), 1):
            if FENCE.match(line):
                fenced = not fenced
            if fenced:
                continue
            for target in LINK.findall(line):
                m = GITHUB_BLOB.match(target)
                if m:
                    target = os.path.relpath(os.path.join(ROOT, m.group(1)), os.path.dirname(f))
                elif re.match(r'^[a-z]+:', target):
                    continue  # external (http:, mailto:, ...)
                path, _, frag = target.partition('#')
                dest = os.path.normpath(os.path.join(os.path.dirname(f), path)) if path else f
                where = f'{os.path.relpath(f, ROOT)}:{no}'
                if not os.path.exists(dest):
                    print(f'{where}: missing file {target}')
                    bad += 1
                elif frag and dest.endswith('.md') and frag not in anchors(dest):
                    print(f'{where}: no heading #{frag} in {os.path.relpath(dest, ROOT)}')
                    bad += 1
    print(f'{bad} broken link(s)' if bad else 'docs links OK')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
