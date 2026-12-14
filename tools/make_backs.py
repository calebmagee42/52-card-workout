#!/usr/bin/env python3
"""Builds every card back with its difficulty marks into cards/backs/.

Run from the repo root:  python3 tools/make_backs.py
Bases are the hand-made cards/back-<mode>[-<look>].svg files; this script only adds marks on top.
  - Rank badge (top center): black shield, 1/2/3 gold chevrons = 0.5x/1x/1.5x reps (75/100/125% before 2x existed).
    Rim matches the border metal. 2x = 3 chevrons on a face in the card back's own color (Deck green, Classic red,
    Pyramid sandstone, Galaxy starry violet) inside a gold double rim; Blackout flips to a gold face with black chevrons.
  - Beat the Clock inner band: 45 min = left side, 30 = both sides, 15 = full loop into the plate, plate text lit.
    Small end caps light up with their segment. A cleared deck lights the plate's words at every level; a missed one
    (copper, titanium) uses the -x template: the app draws each arm (side, then bottom) as far as the workout got. Beat the Clock borders have the bottom plate raised onto the band.
  - Clean borders: one long CLEAN | DECK plate with the badge on top (on the band line for Beat the Clock borders).
  - Galaxy (secret): Blackout + 15 min + 2x reps, nebula back, ZENITH plate.
Output names: <mode>-<look>-<pct>[-<min>].svg, look = plain, fz, cu, ti, pt, dm, br, bo; and <mode>-gx.svg.
The Pyramid: the sandstone art (cards/back-pyramid.svg) is set inside each metal border; the clean plate reads
CLEAN | CLIMB. Its Blackout swaps the sandstone for carbon fiber and a solid gold pyramid. Monster backs are the same with a gold capstone on the tip.
"""
import os, re, random
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CARDS = os.path.join(ROOT, 'cards')
OUT = os.path.join(CARDS, 'backs')
MODES = ('deck', 'classic')
PCTS = {75: 1, 100: 2, 125: 3, 200: 4}
# The 2x badge face: the card back's own color (top, bottom of the gradient), or a fill from the back itself.
FACE = {'deck': ('#2a7a52', '#0c2d1f'), 'classic': ('#b5322a', '#4a0f0b'), 'pyramid': ('#d6ab70', '#6b4423'),
        'monster': ('#d6ab70', '#6b4423'), 'bo': ('#fff1b8', '#b8862a'), 'gx': 'url(#gxring)'}
BAND = {  # band, highlight, text glow, empty groove
    'cu': ('#e8935f', '#ffd7b5', '#ff9a4a', '#2a160b'), 'ti': ('#b9a6ff', '#f1ecff', '#9d7dff', '#1d1a24'),
    'br': ('#e6be4f', '#fff2c4', '#ffcf5a', '#2a2008'), 'bo': ('#e2c26a', '#fff3c8', '#ffd36a', '#141414'),
    'gx': ('#b48cff', '#f3ecff', '#b89bff', '#0d0824')}
D = '''<defs><linearGradient id="g5" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#d9a93e"/><stop offset="1" stop-color="#7a5212"/></linearGradient>
<linearGradient id="badge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#23262b"/><stop offset="1" stop-color="#0b0c0e"/></linearGradient>
<filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-opacity=".55"/></filter></defs>'''
I, R_ = 37, 14
L, R, T, B = I, 600 - I, I, 840 - I

def rank(n, rim, face=None):
    cx, top, w, h = 300, 4, 76, 92
    d = f'M{cx-w/2} {top} H{cx+w/2} V{top+h*.55} Q{cx+w/2} {top+h*.85} {cx} {top+h} Q{cx-w/2} {top+h*.85} {cx-w/2} {top+h*.55}Z'
    if n < 4:
        s = f'<g filter="url(#sh)"><path d="{d}" fill="url(#badge)" stroke="{rim}" stroke-width="5"/></g>'
    else:  # 2x: face in the back's color, gold double rim, all 3 chevrons lit
        f = FACE[face]
        s = ''
        if isinstance(f, tuple):
            s, f = (f'<defs><linearGradient id="face2x" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{f[0]}"/>'
                    f'<stop offset="1" stop-color="{f[1]}"/></linearGradient></defs>'), 'url(#face2x)'
        s += f'<g filter="url(#sh)"><path d="{d}" fill="{f}" stroke="url(#g5)" stroke-width="8"/></g>'
        if face == 'gx': s += f'<path d="{d}" fill="url(#gxstp)"/>'
        s += f'<path d="{d}" fill="none" stroke="url(#g5)" stroke-width="1.6" transform="translate(300 50) scale(.8) translate(-300 -50)"/>'
    for i in range(3):
        y, on = 62.5 - i * 17, i < n
        if n >= 4 and face == 'bo':  # Blackout's 2x: gold face, black chevrons
            s += (f'<path d="M{cx-22} {y} L{cx} {y-13} L{cx+22} {y} L{cx+22} {y+7} L{cx} {y-6} L{cx-22} {y+7}Z" fill="#141414" stroke="#5a3a0a" stroke-width="1.5"/>')
            continue
        s += (f'<path d="M{cx-22} {y} L{cx} {y-13} L{cx+22} {y} L{cx+22} {y+7} L{cx} {y-6} L{cx-22} {y+7}Z" '
              f'fill="{"url(#g5)" if on else "#33363b"}" stroke="{"#5a3a0a" if on else "#1a1c1f"}" stroke-width="1.5"/>')
    return s

def cap(x, y, ang, on, band, rim):
    s = (f'<g transform="translate({x:.1f} {y:.1f}) rotate({ang}) scale(1.6)" filter="url(#sh)"><rect x="-12" y="-6" width="24" height="12" rx="3" fill="url(#badge)" stroke="{rim}" stroke-width="2.2"/>'
         f'<rect x="-8" y="-2.5" width="16" height="5" rx="1.5" fill="{band if on else "#2b2733"}"{" filter=\"url(#glow)\"" if on else ""}/>'
         f'<path d="M0 -5 L3 0 L0 5 L-3 0Z" fill="{"#fff" if on else "#4a4552"}"/>'
         f'<rect x="-15" y="-2" width="3.5" height="4" rx="1" fill="{rim}"/><rect x="11.5" y="-2" width="3.5" height="4" rx="1" fill="{rim}"/></g>')
    return s

TOP_PLATE = re.compile(r'<g transform="translate\(300 26\)">.*?</g>', re.S)
def long_plate(m, y, word):
    pf = re.search(r'fill="(url\(#[a-z]+\))"', m).group(1)
    col = re.search(r'stroke="(#[0-9a-f]{6})" stroke-width="3"', m).group(1)
    t = lambda x, s: f'<text x="{x}" y="8" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="21" letter-spacing="3" fill="{col}">{s}</text>'
    return (f'<g transform="translate(300 {y})"><rect x="-170" y="-20" width="340" height="40" rx="8" fill="{pf}" stroke="{col}" stroke-width="3"/>'
            f'<circle cx="-157" cy="0" r="4.5" fill="url(#fzriv)"/><circle cx="157" cy="0" r="4.5" fill="url(#fzriv)"/>{t(-100, "CLEAN")}{t(100, word)}</g>')

def glow_defs(color):
    return ('<defs><filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
            f'<filter id="txtglow" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="3" result="b"/><feFlood flood-color="{color}"/><feComposite in2="b" operator="in" result="c"/>'
            '<feMerge><feMergeNode in="c"/><feMergeNode in="c"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>')

def badge_only(base, n, rim, word, face=None):
    """Borders without Beat the Clock: badge on top; clean borders swap the top plate for the long one (plate stays put)."""
    m = TOP_PLATE.search(base)
    extra = ''
    if m: base, extra = base.replace(m.group(0), ''), long_plate(m.group(0), 26, word)
    return base.replace('</svg>', D + extra + rank(n, rim, face) + '</svg>')

def with_band(base, n, mins, look, rim, word, face=None, tpl=False):
    band, hi, glow, groove = BAND[look]
    m = TOP_PLATE.search(base)
    if m: base, lp, topw = base.replace(m.group(0), ''), long_plate(m.group(0), T, word), 182
    else: lp, topw = '', 52
    hw = float(re.search(r'translate\(300 814\)"><rect x="-(\d+)"', base).group(1))
    pl, pr, sl, sr = 300 - hw - 12, 300 + hw + 12, 300 - topw, 300 + topw
    left = f'M{sl} {T} H{L+R_} Q{L} {T} {L} {T+R_} V{B-R_}'
    right = f'M{sr} {T} H{R-R_} Q{R} {T} {R} {T+R_} V{B-R_}'
    botl = f'M{L} {B-R_} Q{L} {B} {L+R_} {B} H{pl}'
    botr = f'M{R} {B-R_} Q{R} {B} {R-R_} {B} H{pr}'
    full = [left, right, botl, botr]
    segs = {45: [left], 30: [left, right], 15: full}[mins]
    lit = {45: {'sl', 'cl'}, 30: {'sl', 'sr', 'cl', 'cr'}, 15: {'sl', 'sr', 'cl', 'cr', 'pl', 'pr'}}[mins]
    path = lambda p, c, w, x='': f'<path d="{p}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round"{x}/>'
    t = ''.join(path(p, '#0a1f15', 14) for p in full) + ''.join(path(p, groove, 10) for p in full)
    cx, cy = L + R_ * .3, B - R_ * .3
    if tpl:  # a missed deck: each arm (side, then bottom) is one line the app draws out as far as the workout got
        q = R_ * 1.55   # length of a rounded corner
        side, arm = (sl - L - R_) + (B - T - 2 * R_) + q, (sl - L - R_) + (B - T - 2 * R_) + q + q + (pl - L - R_)
        arms = {'L': left + botl.replace('M', ' L', 1), 'R': right + botr.replace('M', ' L', 1)}
        dash = lambda k: f' data-arm="{k}" pathLength="{arm:.1f}" stroke-dasharray="0 9999" opacity="0"'
        t += '<g filter="url(#glow)">' + ''.join(path(d, band, 10, dash(k)) for k, d in arms.items()) + '</g>' + ''.join(path(d, hi, 2.5, dash(k + 'h')) for k, d in arms.items())
        lit = set()
        on = lambda k, x, y, a: cap(x, y, a, False, band, rim) + f'<g data-cap="{k}" opacity="0">' + cap(x, y, a, True, band, rim) + '</g>'
        caps = on('cl', cx, cy, -45) + on('cr', 600 - cx, cy, 45) + on('pl', pl, B, 90) + on('pr', pr, B, 90)
        base = base.replace('<svg ', f'<svg data-side="{side:.1f}" data-arm="{arm:.1f}" ', 1)
    else:
        t += '<g filter="url(#glow)">' + ''.join(path(p, band, 10) for p in segs) + '</g>' + ''.join(path(p, hi, 2.5, ' opacity=".9"') for p in segs)
        caps = (cap(cx, cy, -45, 'cl' in lit, band, rim) + cap(600 - cx, cy, 45, 'cr' in lit, band, rim)
                + cap(pl, B, 90, 'pl' in lit, band, rim) + cap(pr, B, 90, 'pr' in lit, band, rim))
    if mins == 15: lp = re.sub(r'fill="#[0-9a-f]{6}">(CLEAN|DECK|CLIMB)<', r'fill="#ffffff" filter="url(#txtglow)">\1<', lp)
    tops = (cap(sl, T, 90, False, band, rim) + f'<g data-cap="sl" opacity="0">' + cap(sl, T, 90, True, band, rim) + '</g>'
            + cap(sr, T, 90, False, band, rim) + f'<g data-cap="sr" opacity="0">' + cap(sr, T, 90, True, band, rim) + '</g>') if tpl else \
           cap(sl, T, 90, 'sl' in lit, band, rim) + cap(sr, T, 90, 'sr' in lit, band, rim)
    PL = '<g transform="translate(300 814)">'
    out = base.replace(PL, D + glow_defs(glow) + t + PL, 1).replace('</svg>', caps + lp + tops + rank(n, rim, face) + '</svg>')
    if not tpl:  # a cleared deck lights up the bottom plate's words at every level
        out = re.sub(r'(<g transform="translate\(300 814\)">.*?<text[^>]*?)fill="#[0-9a-fA-F]{6}"([^>]*>)',
                     lambda mm: mm.group(1) + 'fill="#ffffff" filter="url(#txtglow)"' + mm.group(2), out, count=1, flags=re.S)
    return out.replace(PL, f'<g transform="translate(300 {B})">')

# ---- Galaxy: the Blackout back with a nebula field and a starry band
def galaxy_base(s, mode):
    rnd = random.Random(7)
    def stars(n, x0, y0, x1, y1):
        o = ''
        for _ in range(n):
            x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
            o += (f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{rnd.choice([.6,.7,.8,1,1.1,1.4,1.8])}" '
                  f'fill="{rnd.choice(["#ffffff","#ffffff","#dfe6ff","#ffe9c7","#d9c8ff"])}" opacity="{rnd.uniform(.35,1):.2f}"/>')
        return o
    sparkle = lambda x, y, k: (f'<g transform="translate({x} {y}) scale({k})" opacity=".95"><path d="M0 -10 L1.6 -1.6 L10 0 L1.6 1.6 L0 10 L-1.6 1.6 L-10 0 L-1.6 -1.6Z" fill="#fff"/>'
                               '<circle r="2.4" fill="#fff" filter="url(#gxblur)"/></g>')
    rg = lambda i, cx, cy, r, c, o: f'<radialGradient id="gx{i}" cx="{cx}" cy="{cy}" r="{r}"><stop offset="0" stop-color="{c}" stop-opacity="{o}"/><stop offset="1" stop-color="{c}" stop-opacity="0"/></radialGradient>'
    defs = ('<defs><linearGradient id="gxbase" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d0828"/><stop offset=".5" stop-color="#1a0d44"/><stop offset="1" stop-color="#05030f"/></linearGradient>'
            + rg('a', .3, .28, .55, '#9b4dff', .8) + rg('b', .74, .68, .55, '#ff3fa4', .55) + rg('c', .62, .22, .4, '#2fd3e6', .45) + rg('d', .25, .85, .4, '#4d6bff', .5)
            + '<linearGradient id="gxring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a1260"/><stop offset=".5" stop-color="#0c0726"/><stop offset="1" stop-color="#3a0f4f"/></linearGradient>'
            + '<pattern id="gxstp" width="70" height="70" patternUnits="userSpaceOnUse">' + stars(9, 0, 0, 70, 70) + '</pattern>'
            + '<filter id="gxblur" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3"/></filter>'
            + '<filter id="gxmw" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter>'
            + '<clipPath id="gxclip"><rect x="22" y="22" width="556" height="796" rx="20"/></clipPath></defs>')
    field = ('<g clip-path="url(#gxclip)"><rect x="22" y="22" width="556" height="796" fill="url(#gxbase)"/>'
             '<ellipse cx="300" cy="420" rx="420" ry="70" transform="rotate(-58 300 420)" fill="#c9b8ff" opacity=".22" filter="url(#gxmw)"/>'
             + ''.join(f'<rect x="22" y="22" width="556" height="796" fill="url(#gx{c})"/>' for c in 'abcd') + stars(260, 24, 24, 576, 816)
             + ''.join(sparkle(*a) for a in ((118, 170, 1.1), (470, 250, .8), (140, 690, .9), (500, 600, 1.2), (380, 130, .6), (230, 760, .6))) + '</g>')
    if mode in ('pyramid', 'monster'):
        s = s.replace('<rect x="22" y="22" width="556" height="796" rx="20" fill="#6b4423"/>', defs + field, 1)
        s = s.replace('<rect x="40" y="40" width="520" height="760" rx="12" fill="url(#st)"/>', '<rect x="40" y="40" width="520" height="760" rx="12" fill="url(#st)" opacity=".22"/>')
        s = s.replace('fill="#6b4423"', 'fill="#140a38"').replace('fill="#3e2714"', 'fill="#0b0626"')
        ring = re.search(r'<path fill-rule="evenodd" d="([^"]+)" fill="url\(#cf\)"/>', s)
        s = s.replace(ring.group(0), f'<path fill-rule="evenodd" d="{ring.group(1)}" fill="url(#gxring)"/><path fill-rule="evenodd" d="{ring.group(1)}" fill="url(#gxstp)"/>', 1)
        return s.replace('>GAUNTLET<', '>ZENITH<')
    inner = '<rect x="22" y="22" width="556" height="796" rx="20" fill="#131316"/>' if mode == 'deck' else '<rect x="22" y="22" width="556" height="796" rx="20" fill="#0b0b0d"/>'
    assert inner in s, mode
    s = s.replace(inner, defs + field, 1)
    if mode == 'deck':
        s = s.replace('fill="#070708" stroke="#c8a24a"', 'fill="#07041a" fill-opacity=".82" stroke="#c8a24a"')
    else:
        s = s.replace('<path d="M15 0L30 15L15 30L0 15Z" fill="#1d1d21"/><path d="M15 6L24 15L15 24L6 15Z" fill="#7a6430"/>',
                      '<path d="M15 0L30 15L15 30L0 15Z" fill="#ffffff" fill-opacity=".03"/><path d="M15 6L24 15L15 24L6 15Z" fill="#c8a24a" fill-opacity=".35"/>')
        s = s.replace('fill="#0b0b0d" stroke="#c8a24a"', 'fill="#0a0620" stroke="#c8a24a"')
    ring = re.search(r'<path fill-rule="evenodd" d="([^"]+)" fill="url\(#cf\)"/>', s)
    s = s.replace(ring.group(0), f'<path fill-rule="evenodd" d="{ring.group(1)}" fill="url(#gxring)"/><path fill-rule="evenodd" d="{ring.group(1)}" fill="url(#gxstp)"/>', 1)
    return s.replace('>GAUNTLET<', '>ZENITH<')

def strip_meta(s): return re.sub(r'<metadata>.*?</metadata>', '', s, flags=re.S)

CREAM = '<rect width="600" height="840" rx="36" fill="#fbf7ec"/>'
CAPSTONE = ('<path d="M300 150 L366 185 L234 185 Z" fill="url(#capg)" stroke="#fff3c4" stroke-width="2.5"/>'
            '<path d="M300 150 L300 185 L234 185 Z" fill="#fff" opacity=".18"/>'
            '<defs><linearGradient id="capg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#e2b23f"/><stop offset="1" stop-color="#8a6416"/></linearGradient></defs>')

def pyramid_blackout(s):
    """The Pyramid's Blackout art: carbon fiber field, black stone, a solid gold stepped pyramid, gold title."""
    s = s.replace('fill="url(#st)"', 'fill="url(#cf)"')
    s = s.replace('fill="#3e2714" stroke="#e7c46a" stroke-width="4"', 'fill="url(#g5)" stroke="#5a3a0a" stroke-width="3"')
    return s.replace('fill="#6b4423"', 'fill="#0b0b0d"').replace('fill="#3e2714"', 'fill="#18181c"').replace('fill="#fbf1d8"', 'fill="#e7c46a"')

def pyramid_base(rd, mode, look):
    """The sandstone pyramid inside a metal border (borrowed from the Deck's metal backs). Monster adds the capstone."""
    sand = rd('back-pyramid.svg')
    art = re.search(r'<defs>.*?</defs>', sand, re.S).group(0) + sand[sand.index(CREAM) + len(CREAM):sand.rindex('</svg>')]
    if mode == 'monster':
        dot = '<circle cx="300" cy="320" r="9" fill="#e7c46a"/>'
        art = art.replace(dot, dot + CAPSTONE, 1)
    if not look: return sand[:sand.index(CREAM) + len(CREAM)].split('<defs>')[0] + CREAM + art + '</svg>'
    metal = rd(f'back-deck-{look}.svg')
    i = metal.index(CREAM) + len(CREAM); j = metal.index('<defs>', i)
    return metal[:i] + art + metal[j:]

def build(word='DECK', modes=MODES, src=CARDS, out=OUT, prefix=''):
    os.makedirs(out, exist_ok=True)
    _rd = lambda f: strip_meta(open(os.path.join(src, f)).read())
    def rd(f, gx=False):
        m = re.match(r'back-(pyramid|monster)(?:-([a-z]+))?\.svg$', f)
        if not m: return _rd(f)
        s = pyramid_base(_rd, m.group(1), m.group(2))
        return pyramid_blackout(s) if m.group(2) == 'bo' and not gx else s
    n_files = 0
    def put(name, svg):
        nonlocal n_files
        open(os.path.join(out, prefix + name + '.svg'), 'w').write(svg); n_files += 1
    for mode in modes:
        for pct, n in PCTS.items():
            put(f'{mode}-plain-{pct}', badge_only(rd(f'back-{mode}.svg'), n, 'url(#g5)', word, mode))
            for look in ('fz', 'pt', 'dm'):
                put(f'{mode}-{look}-{pct}', badge_only(rd(f'back-{mode}-{look}.svg'), n, 'url(#fzsteel)', word, mode))
            for look in ('cu', 'ti', 'br', 'bo'):
                rim = 'url(#custeel)' if look == 'cu' else 'url(#fzsteel)'
                for mins in (15, 30, 45):
                    put(f'{mode}-{look}-{pct}-{mins}', with_band(rd(f'back-{mode}-{look}.svg'), n, mins, look, rim, word, 'bo' if look == 'bo' else mode))
                    if look in ('cu', 'ti'):  # the deck wasn't cleared in time: the app fills the band to the cards done
                        put(f'{mode}-{look}-{pct}-{mins}-x', with_band(rd(f'back-{mode}-{look}.svg'), n, mins, look, rim, word, mode, tpl=True))
        put(f'{mode}-gx', with_band(galaxy_base(rd(f'back-{mode}-bo.svg', gx=True), mode), 4, 15, 'gx', 'url(#fzsteel)', word, 'gx'))
    return n_files

if __name__ == '__main__':
    n = build() + build('CLIMB', ('pyramid', 'monster'))
    print(n, 'card backs written to cards/backs/')
