// Builds The Classic's card faces (cards/classic/<suit><n>.webp) from the Firefly art in ./art.
// Every Classic card in a suit is the suit benchmark, so all 10 share one picture; only the number changes.
// The app draws the reps pill (85%) and the math/points line (92.6%) on top, so that band stays empty.
// Run: node tools/classic_faces/make.js   (needs Playwright + Python Pillow for the webp step)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');

const SUITS = {
  U: { label: 'UPPER BODY', title: 'Standard Push-Up', cue: 'Hands under shoulders,<br>body in a straight plank', art: 'pushup', color: '#c4512c', sym: 'tri' },
  C: { label: 'CORE', title: 'Sit-Up', cue: 'Knees bent, feet flat, sit all<br>the way up, lower slowly', art: 'situp', color: '#c9a227', sym: 'dot' },
  L: { label: 'LOWER BODY', title: 'Glute Bridge', cue: 'On your back, knees bent,<br>squeeze and lift your hips', art: 'bridge', color: '#3f7d4e', sym: 'dia' },
  G: { label: 'LEGS', title: 'Bodyweight Squat', cue: 'Sit hips back and down to<br>parallel, then stand tall', art: 'squat', color: '#6b4aa0', sym: 'sq' },
  A: { label: 'ARMS', title: 'Dumbbell Curl', cue: 'Palms up, elbows still,<br>curl to your shoulders', art: 'curl', color: '#3a5fb0', sym: 'plus' },
};

const css = `
*{box-sizing:border-box;margin:0}
html,body{width:1200px;height:1680px;background:#e9e5e1}
.card{position:absolute;inset:0;background:#f0e1c4;border-radius:4%;overflow:hidden;font-family:'Liberation Serif',serif;
  box-shadow:inset 0 0 0 4px #1f1c1a}
.in{position:absolute;inset:24px;border:3px solid var(--c);border-radius:44px}
.in2{position:absolute;inset:36px;border:1.5px solid var(--c);opacity:.55;border-radius:36px}
.idx{position:absolute;display:flex;flex-direction:column;align-items:center;gap:8px}
.idx .n{font-weight:bold;font-size:124px;line-height:.9;color:#1f1c1a}
.br{flex-direction:column-reverse;right:92px;bottom:92px}
.tl{left:92px;top:92px}
.tri{width:0;height:0;border-left:31px solid transparent;border-right:31px solid transparent;border-bottom:54px solid var(--c)}
.dot{width:54px;height:54px;border-radius:50%;background:var(--c)}
.dia{width:48px;height:48px;transform:rotate(45deg);margin:6px;background:var(--c)}
.sq{width:50px;height:50px;background:var(--c)}
.plus{width:58px;height:58px;position:relative}
.plus:before,.plus:after{content:"";position:absolute;background:var(--c)}
.plus:before{left:20px;top:0;width:18px;height:58px}.plus:after{top:20px;left:0;height:18px;width:58px}
.suit{position:absolute;top:156px;width:100%;text-align:center;letter-spacing:15px;font-size:40px;color:#8a6a4e;font-family:'DejaVu Sans',sans-serif}
.art{position:absolute;left:42px;right:42px;top:282px;height:762px;background-position:center;background-size:1116px 762px;background-repeat:no-repeat}
.title{position:absolute;top:1040px;width:100%;text-align:center;font-weight:bold;font-size:100px;color:#1f1c1a}
.rule{position:absolute;top:1170px;left:50%;width:188px;margin-left:-94px;height:5px;border-radius:3px;background:var(--c)}
.cue{position:absolute;top:1205px;width:100%;text-align:center;font-size:42px;line-height:1.35;color:#5c4a3a;font-family:'DejaVu Sans',sans-serif}
`;

function page(s, n, artUrl) {
  return `<!doctype html><html><head><style>${css}</style></head><body>
<div class="card" style="--c:${s.color}"><div class="in"></div><div class="in2"></div>
<div class="idx tl"><div class="n">${n}</div><div class="${s.sym}"></div></div>
<div class="suit">${s.label}</div><div class="art" style="background-image:url(${artUrl})"></div>
<div class="title">${s.title}</div><div class="rule"></div><div class="cue">${s.cue}</div>
<div class="idx br"><div class="n">${n}</div><div class="${s.sym}"></div></div></div></body></html>`;
}

(async () => {
  const root = path.resolve(__dirname, '../..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'classic-'));
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 1680 } });
  const pngs = [];
  for (const [k, s] of Object.entries(SUITS)) {
    const artUrl = 'file://' + path.join(__dirname, 'art', s.art + '.png');
    for (let n = 1; n <= 10; n++) {
      const html = path.join(tmp, `${k}${n}.html`);
      fs.writeFileSync(html, page(s, n, artUrl));
      await p.goto('file://' + html);
      await p.waitForLoadState('networkidle');
      const png = path.join(tmp, `${k}${n}.png`);
      await p.screenshot({ path: png });
      pngs.push([png, path.join(root, 'cards/classic', `${k}${n}.webp`)]);
    }
  }
  await b.close();
  // Downscale to the app's 600x840 template size and save as webp.
  const py = `import sys\nfrom PIL import Image\nfor a,b in zip(sys.argv[1::2],sys.argv[2::2]):\n  Image.open(a).convert('RGB').resize((600,840),Image.LANCZOS).save(b,'WEBP',quality=88,method=6)`;
  execFileSync('python3', ['-c', py, ...pngs.flat()]);
  console.log('wrote', pngs.length, 'cards');
})();
