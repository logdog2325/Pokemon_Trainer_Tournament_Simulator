'use strict';
// Coach page: per-matchup game plans from champions-sim/evolve/coach-report.mjs (coach/<id>.json),
// with links into the Arena's Watch mode for the recorded games.
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const toId = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// sprite file candidates, same order the Arena tries: base-forme, plain id, base species
function spriteImg(species, cls) {
	const [b, ...f] = species.split('-');
	const c = [...new Set([toId(b) + (f.length ? '-' + toId(f.join('')) : ''), toId(species), toId(b)])];
	return `<span class="mon ${cls || ''}" title="${esc(species)}"><img alt="${esc(species)}" src="../arena/sprites/ani/${c[0]}.gif" data-c="${c.join('|')}" data-k="0" onerror="nextSprite(this)"></span>`;
}
window.nextSprite = img => { const c = img.dataset.c.split('|'); const k = +img.dataset.k + 1; if (k < c.length) { img.dataset.k = k; img.src = `../arena/sprites/ani/${c[k]}.gif`; } else { img.onerror = null; img.style.opacity = 0; } };
const wrCls = w => w == null ? '' : w >= 60 ? 'g' : w >= 45 ? 'm' : 'b';
const wrTag = w => w == null ? '<span class="wr">–</span>' : `<span class="wr ${wrCls(w)}">${w}%</span>`;
const planHtml = p => `<div class="plan"><span class="lbl">Lead</span>${p.lead.map(s => spriteImg(s, 'sm')).join('')}<span>${esc(p.lead.join(' + '))}</span>`
	+ `<span class="lbl">Back</span>${p.back.map(s => spriteImg(s, 'sm')).join('')}<span>${esc(p.back.join(' + '))}</span></div>`;

let REPORT = null;
async function boot() {
	const qs = new URLSearchParams(location.search);
	let idx = [];
	try { idx = await (await fetch('index.json', { cache: 'no-cache' })).json(); } catch (e) {}
	if (!idx.length) { $('#main').innerHTML = '<div class="card"><span class="muted">No coaching reports yet.</span></div>'; return; }
	const id = qs.get('r') && idx.find(x => x.id === qs.get('r')) ? qs.get('r') : idx[idx.length - 1].id;
	await load(id, idx);
}
async function load(id, idx) {
	REPORT = await (await fetch(id + '.json', { cache: 'no-cache' })).json();
	render(idx);
}
function render(idx) {
	const R = REPORT; const m = $('#main');
	let h = '';
	if (idx.length > 1) h += `<select class="rep" id="rep">${idx.map(x => `<option value="${esc(x.id)}"${x.id === R.id ? ' selected' : ''}>${esc(x.title)}</option>`).join('')}</select>`;
	// team + headline
	h += `<div class="card"><h2>${esc(R.title)}</h2><div class="mons">${R.team.map(s => spriteImg(s)).join('')}</div>
		<div style="margin-top:8px"><span class="big">${R.overall.withBestPlans}%</span> <span class="muted">vs the field with the recommended plans · ${R.overall.natural}% when the bot picks its own</span></div>`;
	if (R.defaults && R.defaults.length) h += `<div style="margin-top:10px"><div class="muted">When you're unsure (best across the whole field)</div>${planHtml(R.defaults[0])}</div>`;
	if (R.status) h += `<div class="wr m" style="display:inline-block;margin-top:8px">⏳ ${esc(R.status)}</div>`;
	h += `<div class="muted" style="margin-top:4px">Built ${esc(R.built)} · tap a matchup for its game plan</div></div>`;
	// matchups
	for (const [i, u] of R.matchups.entries()) {
		const top = u.plans[0];
		const w = top ? top.wr : u.natural;
		h += `<div class="card mu" data-i="${i}"><div class="top"><div><div class="nm">vs ${esc(u.opp)}</div>
			<div class="muted">${(100 * u.w).toFixed(1)}% of top-8s</div></div>${wrTag(w)}</div>
			<div class="mons" style="margin-top:6px">${u.mons.map(s => spriteImg(s, 'sm')).join('')}</div>
			<div class="body">${matchupBody(u)}</div></div>`;
	}
	h += `<div class="card note"><b>How this was made.</b> ${esc(R.method)}</div>`;
	m.innerHTML = h;
	m.querySelectorAll('.mu').forEach(c => c.onclick = e => { if (e.target.closest('a,button')) return; c.classList.toggle('open'); });
	const rep = $('#rep'); if (rep) rep.onchange = () => load(rep.value, idx);
}
function matchupBody(u) {
	let h = '';
	const top = u.plans[0];
	if (top) {
		h += `<div class="lbl" style="font-size:11px;color:#8a90b0">RECOMMENDED · ${top.wr}% over ${top.n} games</div>${planHtml(top)}`;
		h += howHtml(top.how);
		for (const p of u.plans.slice(1)) h += `<div class="alt">${wrTag(p.wr)} ${esc(p.lead.join(' + '))} lead · ${esc(p.back.join(' + '))} back <span class="muted">(${p.n} games${p.finalist ? ', finalist' : ''})</span></div>`;
	} else if (u.screenTop.length) {
		h += `<div class="muted">Smart-bot confirmation still running — fast-bot screen leaders:</div>`;
		for (const p of u.screenTop) h += `<div class="alt">${wrTag(p.wr)} ${esc(p.lead.join(' + '))} lead · ${esc(p.back.join(' + '))} back</div>`;
	}
	if (u.natural != null) h += `<div class="alt" style="margin-top:6px">Bot's own picks: ${wrTag(u.natural)}</div>`;
	if (u.from) h += `<div class="muted" style="margin-top:6px">Their team: ${esc(u.from)}</div>`;
	if (u.replays.length && REPORT.replays) {
		h += u.replays.map(r => `<div class="row"><a class="btn${r.won === 1 ? ' p' : ''}" style="text-decoration:none" href="../arena/arena.html?watch=${esc(REPORT.replays)}&game=${r.index}">${r.won === 1 ? '✅ Watch a win' : '❌ Watch a loss'} · ${r.turns} turns ▶</a>`
			+ `<a class="btn" style="text-decoration:none" href="replays/${esc(REPORT.id)}/${r.index}.html" target="_blank">📼 Showdown replay</a></div>`).join('');
	}
	return h;
}
function howHtml(w) {
	if (!w || !w.wins) return '<div class="how muted">No wins with this plan in the sample.</div>';
	let h = '<div class="how">';
	if (w.mega.length) h += `<div>⭐ <b>Mega:</b> ${w.mega.map(x => `${esc(x.what)} — ${x.n} of ${w.wins} wins`).join(' · ')}</div>`;
	if (w.turn1.length) h += `<div>1️⃣ <b>Turn 1 in wins:</b> ${esc(w.turn1[0].what)}${w.turn1[0].n > 1 ? ` (${w.turn1[0].n}×)` : ''}</div>`;
	if (w.keyMoves.length) h += `<div>🔑 <b>Key moves:</b> ${w.keyMoves.map(k => `${esc(k.move)} in ${k.inWins}% of wins${k.inLosses != null ? ` / ${k.inLosses}% of losses` : ''}`).join(' · ')}</div>`;
	if (w.oppLeads.length) h += `<div>👀 <b>They usually lead:</b> ${esc(w.oppLeads[0].what)}</div>`;
	if (w.avgTurnsWin) h += `<div>⏱ <b>Wins take</b> ~${w.avgTurnsWin} turns</div>`;
	return h + '</div>';
}
boot();
