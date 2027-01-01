const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

(async () => {
  const files = fs.readdirSync('input').map((f) => 'input/' + f);
  const html = files.find((f) => /\.html?$/i.test(f));
  const voice = files.find((f) => /\.(mp3|wav|m4a|ogg)$/i.test(f));
  if (!html) throw new Error('HTML file repo mein nahi mili');
  if (!voice) throw new Error('Voiceover file repo mein nahi mili');
  console.log('HTML:', html, '| Voice:', voice);

  const report = (d) => fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/statuses/${process.env.JOB_SHA}`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
    body: JSON.stringify({ state: 'pending', description: d.slice(0, 140) }),
  }).catch(() => {});
  await report('Animation load ho rahi hai');

  const preview = fs.existsSync('input/preview.txt');
  if (preview) {
    const src = fs.readFileSync(html, 'utf8')
      .replace('mapSize.set(4096, 4096)', 'mapSize.set(1024, 1024)')
      .replace('composer.addPass(new OutputPass());', '$&\ncomposer.passes.slice(1, -1).forEach((p) => (p.enabled = false));');
    fs.writeFileSync(html, src);
  }

  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
           '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ acceptDownloads: true });
  page.on('console', (m) => console.log('[page]', m.text()));
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  await page.goto('file://' + path.resolve(html), { timeout: 0 });
  await page.waitForFunction(() => window.ENGINE, null, { timeout: 900000 });
  await page.setInputFiles('#file', path.resolve(voice));
  await page.waitForFunction(
    () => document.getElementById('msg').textContent.startsWith('Voice added'),
    null, { timeout: 900000 });

  if (preview) {
    const { execSync } = require('child_process');
    const total = await page.evaluate(() => window.ENGINE.times().total);
    const n = Math.floor(total * 10);
    fs.mkdirSync('frames');
    for (let i = 0; i < n; i++) {
      const data = await page.evaluate((t) => {
        window.ENGINE.frame(t);
        const c = (window.small ??= Object.assign(document.createElement('canvas'), { width: 360, height: 640 }));
        c.getContext('2d').drawImage(document.getElementById('out'), 0, 0, 360, 640);
        return c.toDataURL('image/jpeg', 0.75).split(',')[1];
      }, i / 10);
      fs.writeFileSync(`frames/${String(i).padStart(5, '0')}.jpg`, data, 'base64');
      if (i % 20 === 0) await report(`Preview ban raha hai ${Math.round((100 * i) / n)}%`);
    }
    await browser.close();
    execSync('which ffmpeg || (sudo apt-get update && sudo apt-get install -y ffmpeg)', { stdio: 'inherit' });
    execSync(`ffmpeg -y -framerate 10 -i frames/%05d.jpg -i "${voice}" -c:v libx264 -crf 30 -pix_fmt yuv420p -c:a aac -b:a 64k -shortest -movflags +faststart my-short.mp4`, { stdio: 'inherit' });

    const api = async (p, method, body) => {
      const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${p}`, {
        method, headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` }, body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error('Preview save nahi hua: ' + r.status);
    };
    const prev = 'prev-' + JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH)).inputs.job;
    await api('/git/refs', 'POST', { ref: 'refs/heads/' + prev, sha: process.env.JOB_SHA });
    await api('/contents/preview.mp4', 'PUT', { message: 'preview', branch: prev, content: fs.readFileSync('my-short.mp4').toString('base64') });
    return;
  }

  const download = page.waitForEvent('download', { timeout: 0 });
  const timer = setInterval(async () => {
    const msg = await page.textContent('#msg').catch(() => '');
    console.log(msg);
    await report(msg);
    if (/could not be made/.test(msg)) process.exit(1);
  }, 30000);
  await page.click('#save', { timeout: 0, noWaitAfter: true });
  await (await download).saveAs('my-short.mp4');
  clearInterval(timer);
  await browser.close();
  console.log('Video tayyar hai');
})().catch(async (e) => {
  console.error(e);
  await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/statuses/${process.env.JOB_SHA}`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
    body: JSON.stringify({ state: 'failure', description: String(e.message).slice(0, 140) }),
  }).catch(() => {});
  process.exit(1);
});
