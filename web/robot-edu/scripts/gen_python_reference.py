#!/usr/bin/env python3
"""Regenerates web/robot-edu/src/data/lerobotReference.json and stdlibReference.json for the Python Lab editor.

LeRobot is read with `ast` straight from the installed package's source: NOTHING from it is imported or executed, nothing is invented.
Every class/method below is verified to exist in that source, otherwise the script fails.
The standard library part is read with `inspect` on the host Python (stdlib only, never student code).

usage: gen_python_reference.py <site-packages-containing-lerobot>
"""
import ast, inspect, importlib, json, re, sys
from pathlib import Path

LEROBOT = [  # (import path shown to the student, source file relative to lerobot/, classes or aliases)
    ('lerobot.robots.so_follower', 'robots/so_follower/so_follower.py', ['SOFollower'], {'SO100Follower': 'SOFollower', 'SO101Follower': 'SOFollower'}),
    ('lerobot.robots.so_follower', 'robots/so_follower/config_so_follower.py', ['SOFollowerRobotConfig', 'SOFollowerConfig'], {'SO101FollowerConfig': 'SOFollowerRobotConfig', 'SO100FollowerConfig': 'SOFollowerRobotConfig'}),
    ('lerobot.robots', 'robots/robot.py', ['Robot'], {}),
    ('lerobot.teleoperators.so_leader', 'teleoperators/so_leader/so_leader.py', ['SOLeader'], {}),
    ('lerobot.teleoperators', 'teleoperators/teleoperator.py', ['Teleoperator'], {}),
    ('lerobot.cameras.opencv', 'cameras/opencv/camera_opencv.py', ['OpenCVCamera'], {}),
    ('lerobot.datasets', 'datasets/lerobot_dataset.py', ['LeRobotDataset'], {}),
]
STDLIB = ['math', 'time', 'random', 'itertools', 'collections', 'functools', 'statistics', 'string', 'json', 're', 'datetime', 'operator', 'typing', 'dataclasses', 'enum', 'copy', 'heapq', 'bisect', 'fractions', 'decimal', 'textwrap']

def first_line(doc):
    return (doc or '').strip().split('\n\n')[0].replace('\n', ' ').strip()[:240]

def sig(fn):
    a = fn.args
    parts = []
    pos = a.posonlyargs + a.args
    defaults = [None] * (len(pos) - len(a.defaults)) + list(a.defaults)
    for arg, d in zip(pos, defaults):
        if arg.arg in ('self', 'cls'): continue
        t = f': {ast.unparse(arg.annotation)}' if arg.annotation else ''
        parts.append(f'{arg.arg}{t}' + (f' = {ast.unparse(d)}' if d is not None else ''))
    if a.vararg: parts.append('*' + a.vararg.arg)
    elif a.kwonlyargs: parts.append('*')
    for arg, d in zip(a.kwonlyargs, a.kw_defaults):
        t = f': {ast.unparse(arg.annotation)}' if arg.annotation else ''
        parts.append(f'{arg.arg}{t}' + (f' = {ast.unparse(d)}' if d is not None else ''))
    if a.kwarg: parts.append('**' + a.kwarg.arg)
    ret = f' -> {ast.unparse(fn.returns)}' if fn.returns else ''
    return f'({", ".join(parts)}){ret}'

def lerobot(site):
    root = Path(site) / 'lerobot'
    version = re.search(r'^Version: (.+)$', next(Path(site).glob('lerobot-*.dist-info')).joinpath('METADATA').read_text(), re.M).group(1)
    out = {'package': 'lerobot', 'version': version, 'source': 'https://github.com/huggingface/lerobot', 'docs': 'https://huggingface.co/docs/lerobot',
           'executable': False, 'note': 'Reference only. LeRobot is NOT installed in the Student sandbox: nothing here can run in Python Lab.', 'classes': []}
    for module, rel, names, aliases in LEROBOT:
        tree = ast.parse((root / rel).read_text())
        classes = {n.name: n for n in tree.body if isinstance(n, ast.ClassDef)}
        for name in names:
            if name not in classes: sys.exit(f'{name} not found in {rel}: refusing to invent it')
            c = classes[name]
            methods = []
            for n in c.body:
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and (not n.name.startswith('_') or n.name == '__init__'):
                    props = any(isinstance(d, ast.Name) and d.id == 'property' for d in n.decorator_list)
                    methods.append({'name': n.name, 'signature': sig(n), 'doc': first_line(ast.get_docstring(n)), 'property': props})
            fields = [{'name': n.target.id, 'type': ast.unparse(n.annotation)} for n in c.body if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and not n.target.id.startswith('_')]
            out['classes'].append({'module': module, 'name': name, 'aliases': [a for a, t in aliases.items() if t == name], 'bases': [ast.unparse(b) for b in c.bases],
                                   'doc': first_line(ast.get_docstring(c)), 'methods': methods, 'fields': fields})
    return out

def stdlib():
    mods = []
    for name in STDLIB:
        m = importlib.import_module(name)
        members = []
        for n in sorted(dir(m)):
            if n.startswith('_'): continue
            o = getattr(m, n)
            kind = 'class' if inspect.isclass(o) else 'function' if callable(o) else 'constant'
            try: s = str(inspect.signature(o)) if kind != 'constant' else ''
            except (TypeError, ValueError): s = '(...)'
            if kind == 'constant' and not isinstance(o, (int, float, str)): continue
            members.append({'name': n, 'kind': kind, 'signature': s, 'doc': first_line(inspect.getdoc(o)) if kind != 'constant' else repr(o)[:40]})
        mods.append({'name': name, 'doc': first_line(inspect.getdoc(m)), 'members': members})
    import builtins
    bi = []
    for n in sorted(dir(builtins)):
        if n.startswith('_') or n in ('copyright', 'credits', 'exit', 'help', 'license', 'quit'): continue
        o = getattr(builtins, n)
        if inspect.isclass(o) and issubclass(o, BaseException): continue
        kind = 'class' if inspect.isclass(o) else 'function' if callable(o) else 'constant'
        try: sg = str(inspect.signature(o)) if kind != 'constant' else ''
        except (TypeError, ValueError): sg = '(...)'
        bi.append({'name': n, 'kind': kind, 'signature': sg, 'doc': first_line(inspect.getdoc(o)) if kind != 'constant' else ''})
    def msig(o):
        try: return str(inspect.signature(o))
        except (TypeError, ValueError): return '(...)'
    types = {t.__name__: [{'name': n, 'signature': msig(getattr(t, n)), 'doc': first_line(inspect.getdoc(getattr(t, n)))}
                          for n in sorted(dir(t)) if not n.startswith('_') and callable(getattr(t, n))] for t in (str, list, dict, set, tuple, int, float)}
    return {'python': '.'.join(map(str, sys.version_info[:2])), 'modules': mods, 'builtins': bi, 'types': types, 'stdlibNames': sorted(n for n in sys.stdlib_module_names if not n.startswith('_'))}

if __name__ == '__main__':
    data = Path(__file__).resolve().parents[1] / 'src' / 'data'
    (data / 'lerobotReference.json').write_text(json.dumps(lerobot(sys.argv[1]), indent=1, ensure_ascii=False) + '\n')
    (data / 'stdlibReference.json').write_text(json.dumps(stdlib(), separators=(',', ':'), ensure_ascii=False) + '\n')
