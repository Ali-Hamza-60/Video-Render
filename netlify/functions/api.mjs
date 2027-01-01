const env = (k) => process.env[k];
const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${env('GH_REPO')}${path}`, {
  ...opt, headers: { Authorization: `Bearer ${env('GH_TOKEN')}`, Accept: 'application/vnd.github+json', 'User-Agent': 'video-maker' },
});
const json = (d, status = 200) => Response.json(d, { status });
const must = async (r) => {
  if (!r.ok) throw new Error(`GitHub error ${r.status}: ${(await r.text()).slice(0, 150)}`);
  return r.status === 204 ? {} : r.json();
};

export default async (req) => {
  if (!env('APP_PASSWORD') || decodeURIComponent(req.headers.get('x-pass') || '') !== env('APP_PASSWORD'))
    return json({ error: 'Password ghalat hai' }, 401);
  const q = new URL(req.url).searchParams, action = q.get('action'), job = q.get('job') || '';
  try {
    if (action === 'library') {
      const list = await must(await gh('/releases?per_page=100'));
      return json(list.filter((r) => /^[vpb]-job-/.test(r.tag_name)).map((r) => ({
        id: r.id, tag: r.tag_name, kind: r.tag_name[0], title: r.name, notes: r.body || '', date: r.created_at, url: r.assets[0]?.browser_download_url,
      })));
    }
    if (action === 'delete') {
      const r = await must(await gh(`/releases/${Number(q.get('id'))}`));
      await must(await gh(`/releases/${r.id}`, { method: 'DELETE' }));
      await gh(`/git/refs/tags/${r.tag_name}`, { method: 'DELETE' });
      return json({ ok: true });
    }
    if (!/^job-\d+$/.test(job)) return json({ error: 'Ghalat job' }, 400);
    if (action === 'create') {
      const main = await must(await gh('/git/ref/heads/main'));
      await must(await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${job}`, sha: main.object.sha }) }));
    } else if (action === 'upload') {
      const name = q.get('name');
      if (!/^(video\.html|mode\.txt|title\.txt|voice\.(mp3|wav|m4a|ogg))$/.test(name || '')) return json({ error: 'Ghalat file' }, 400);
      const content = Buffer.from(await req.arrayBuffer()).toString('base64');
      await must(await gh(`/contents/input/${name}`, { method: 'PUT', body: JSON.stringify({ message: 'upload', content, branch: job }) }));
    } else if (action === 'start') {
      await must(await gh('/actions/workflows/render.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { job } }) }));
    } else if (action === 'status') {
      const runs = await must(await gh('/actions/workflows/render.yml/runs?per_page=50'));
      const run = runs.workflow_runs.find((r) => r.display_title === job);
      const s = await gh(`/commits/${job}/statuses?per_page=1`);
      const progress = s.ok ? (await s.json())[0]?.description : '';
      return json({ progress, done: run?.conclusion === 'success', failed: run?.status === 'completed' && run.conclusion !== 'success' });
    }
    return json({ ok: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
};

export const config = { path: '/api' };
