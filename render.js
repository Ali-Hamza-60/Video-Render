const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const FPS_PREVIEW = 10;
const repo = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}`;
const read = (f, d = '') => (fs.existsSync('input/' + f) ? fs.readFileSync('input/' + f, 'utf8').trim() : d);
const mode = read('mode.txt', 'full');
const sha = execSync('git rev-parse HEAD').toString().trim();
const call = async (url, body, type = 'application/json') => {
  const r = await fetch(url, { method: 'POST', body, headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, 'Content-Type': type } });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);
  return r.json();
};
const report = (d) => call(`${repo}/statuses/${sha}`, JSON.stringify({ state: 'pending', description: d.slice(0, 140) })).catch(() => {});
const sh = (c) => execSync(c, { stdio: 'inherit' });

async function finish() {
  await report('Hissay jor kar video save ho rahi hai');
  const files = fs.readdirSync('out');
  let out = 'out/board.jpg';
  if (mode !== 'board') {
    sh('which ffmpeg || (sudo apt-get update && sudo apt-get install -y ffmpeg)');
    out = 'video.mp4';
    const voice = 'input/' + fs.readdirSync('input').find((f) => f.startsWith('voice.'));
    if (mode === 'preview') {
      sh(`ffmpeg -y -framerate ${FPS_PREVIEW} -pattern_type glob -i 'out/*.jpg' -i ${voice} -c:v libx264 -crf 30 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart ${out}`);
    } else {
      const parts = files.filter((f) => f.endsWith('.mp4')).sort();
      fs.writeFileSync('list.txt', parts.map((f) => `file 'out/${f}'`).join('\n'));
      const len = (f) => execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=duration -of csv=p=0 out/${f}`).toString().trim();
      const filter = parts.map((f, i) => `[${i + 1}:a]atrim=0:${len(f)},asetpts=PTS-STARTPTS[a${i}]`).join(';') + ';' +
        parts.map((_, i) => `[a${i}]`).join('') + `concat=n=${parts.length}:v=0:a=1[a]`;
      sh(`ffmpeg -y -f concat -safe 0 -i list.txt ${parts.map((f) => '-i out/' + f).join(' ')} -filter_complex "${filter}" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -movflags +faststart ${out}`);
    }
  }
  const kind = { full: 'v', preview: 'p', board: 'b' }[mode];
  const rel = await call(`${repo}/releases`, JSON.stringify({
    tag_name: `${kind}-${process.env.JOB}`, target_commitish: 'main', name: read('title.txt', 'Video'),
    body: fs.existsSync('out/notes.txt') ? fs.readFileSync('out/notes.txt', 'utf8') : '',
  }));
  const name = mode === 'board' ? 'board.jpg' : 'video.mp4';
  await call(rel.upload_url.split('{')[0] + '?name=' + name, fs.readFileSync(out), mode === 'board' ? 'image/jpeg' : 'video/mp4');
}

async function work() {
  const { chromium } = require('playwright-core');
  const part = +process.env.PART, parts = +process.env.PARTS;
  const voice = fs.readdirSync('input').find((f) => f.startsWith('voice.'));
  fs.mkdirSync('out');
  if (mode === 'preview') {
    const src = fs.readFileSync('input/video.html', 'utf8')
      .replace('mapSize.set(4096, 4096)', 'mapSize.set(1024, 1024)')
      .replace('composer.addPass(new OutputPass());', '$&\ncomposer.passes.slice(1, -1).forEach((p) => (p.enabled = false));');
    fs.writeFileSync('input/video.html', src);
  }
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ acceptDownloads: true });
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  if (part === 0) await report('Animation load ho rahi hai');
  await page.goto('file://' + path.resolve('input/video.html'), { timeout: 0 });
  await page.waitForFunction(() => window.ENGINE, null, { timeout: 600000 });
  if (voice) {
    await page.setInputFiles('#file', path.resolve('input', voice));
    await page.waitForFunction(() => document.getElementById('msg').textContent.startsWith('Voice added'), null, { timeout: 600000 });
  }
  const total = await page.evaluate(() => window.ENGINE.times().total);

  if (mode === 'board') {
    await report('Storyboard aur ghaltiyan check ho rahi hain');
    const r = await page.evaluate(() => {
      const E = window.ENGINE;
      let sheet;
      if (E.storyboard) sheet = E.storyboard();
      else {
        sheet = Object.assign(document.createElement('canvas'), { width: 1000, height: 1335 });
        const t = E.times().total;
        for (let i = 0; i < 12; i++) {
          E.frame((t * (i + 0.5)) / 12);
          sheet.getContext('2d').drawImage(document.getElementById('out'), (i % 4) * 250, Math.floor(i / 4) * 445, 250, 445);
        }
      }
      return { img: sheet.toDataURL('image/jpeg', 0.9).split(',')[1], bad: E.check ? E.check() : null };
    });
    fs.writeFileSync('out/board.jpg', r.img, 'base64');
    fs.writeFileSync('out/notes.txt', r.bad ? r.bad.join('\n') : 'NOCHECK');
  } else if (mode === 'preview') {
    const n = Math.floor(total * FPS_PREVIEW);
    for (let i = part; i < n; i += parts) {
      const data = await page.evaluate((t) => {
        window.ENGINE.frame(t);
        const c = Object.assign(document.createElement('canvas'), { width: 360, height: 640 });
        c.getContext('2d').drawImage(document.getElementById('out'), 0, 0, 360, 640);
        return c.toDataURL('image/jpeg', 0.75).split(',')[1];
      }, i / FPS_PREVIEW);
      fs.writeFileSync(`out/${String(i).padStart(5, '0')}.jpg`, data, 'base64');
      if (part === 0 && i % 80 === 0) await report(`Preview ban raha hai ${Math.round((100 * i) / n)}%`);
    }
  } else {
    // 30 = engine frame rate
    const frames = Math.round(total * 30);
    const from = Math.floor((frames * part) / parts) / 30, to = Math.floor((frames * (part + 1)) / parts) / 30;
    const timer = setInterval(async () => {
      const m = await page.textContent('#msg').catch(() => '');
      console.log(m);
      if (part === 0) await report(m);
    }, 30000);
    const download = page.waitForEvent('download', { timeout: 0 });
    await page.evaluate(([a, b]) => {
      window.ENGINE.exportMp4(a, b).then((blob) => {
        Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'x.mp4' }).click();
      }).catch((e) => setTimeout(() => { throw e; }));
    }, [from, to]);
    const failed = new Promise((_, no) => page.on('pageerror', no));
    await (await Promise.race([download, failed])).saveAs(`out/part${part}.mp4`);
    clearInterval(timer);
  }
  await browser.close();
}

(process.argv[2] === 'finish' ? finish() : work()).catch(async (e) => {
  console.error(e);
  await report('Ghalti: ' + e.message);
  process.exit(1);
});
