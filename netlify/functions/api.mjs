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
  const q = new URL(req.url).searchParams, action = q.get('action'), job = q.get('job');
  if (action !== 'download' && !/^job-\d+$/.test(job || '')) return json({ error: 'Ghalat job' }, 400);
  try {
    if (action === 'create') {
      const main = await must(await gh('/git/ref/heads/main'));
      await must(await gh('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${job}`, sha: main.object.sha }) }));
    } else if (action === 'upload') {
      const name = q.get('name');
      if (!/^(video\.html|preview\.txt|voice\.(mp3|wav|m4a|ogg))$/.test(name || '')) return json({ error: 'Ghalat file' }, 400);
      const content = Buffer.from(await req.arrayBuffer()).toString('base64');
      await must(await gh(`/contents/input/${name}`, { method: 'PUT', body: JSON.stringify({ message: 'upload', content, branch: job }) }));
    } else if (action === 'start') {
      await must(await gh('/actions/workflows/render.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { job } }) }));
    } else if (action === 'status') {
      const runs = await must(await gh('/actions/workflows/render.yml/runs?per_page=50'));
      const run = runs.workflow_runs.find((r) => r.display_title === job);
      const s = await gh(`/commits/${job}/statuses?per_page=1`);
      const progress = s.ok ? (await s.json())[0]?.description : '';
      if (run?.status !== 'completed') return json({ progress });
      const a = await must(await gh(`/actions/runs/${run.id}/artifacts`));
      return json(a.artifacts[0] ? { artifact: a.artifacts[0].id } : { failed: true, progress });
    } else if (action === 'video') {
      const r = await fetch(`https://api.github.com/repos/${env('GH_REPO')}/contents/preview.mp4?ref=prev-${job}`, {
        headers: { Authorization: `Bearer ${env('GH_TOKEN')}`, Accept: 'application/vnd.github.raw+json', 'User-Agent': 'video-maker' },
      });
      if (!r.ok) return json({ error: 'Preview nahi mila, dobara banayein' }, 404);
      const data = await r.blob();
      await gh(`/git/refs/heads/prev-${job}`, { method: 'DELETE' });
      return new Response(data.stream(), { headers: { 'content-type': 'video/mp4' } });
    } else if (action === 'download') {
      const r = await gh(`/actions/artifacts/${Number(q.get('id'))}/zip`, { redirect: 'manual' });
      const url = r.headers.get('location');
      return url ? json({ url }) : json({ error: 'Video ab mojood nahi (3 din baad delete hoti hai)' }, 404);
    }
    return json({ ok: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
};

export const config = { path: '/api' };
