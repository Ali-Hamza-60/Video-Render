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
