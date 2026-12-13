'use strict';
// Champions Arena browser client: renders the offline sim's protocol stream with
// real Showdown sprites + move animations, and lets you choose moves by clicking.

let SPRITES = {};                 // species name -> sprite filename id
let battleId = null;
const $ = s => document.querySelector(s);
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const toId = s => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// slot state: { name, details, hp, maxhp, fainted }
const slots = { p1a: {}, p1b: {}, p2a: {}, p2b: {} };
let myPokemon = [];               // from request.side.pokemon (your 4)
const roster = { p1: [], p2: [] }; // full six per side, revealed by Open Team Sheets (|poke| lines)

function spriteFile(details) {
	// details like "Gardevoir-Mega, L50, F" -> filename id
	const species = details.split(',')[0].trim();
	if (SPRITES[species]) return SPRITES[species];
	return toId(species);           // fallback; onerror will retry base forme
}
function baseId(details) { return toId(details.split(',')[0].split('-')[0]); }

function setSprite(slotId, details) {
	const side = slotId[1] === '1' ? 'ani-back' : 'ani';
	const img = $('#' + slotId + ' img');
	// try, in order: the engine's sprite map, Showdown's "base-forme" file name (indeedee-f, charizard-megax),
	// the plain id (porygonz), then the base species (new Champions Megas without their own sprite)
	const species = details.split(',')[0].trim(); const [b, ...f] = species.split('-');
	const cands = [...new Set([spriteFile(details), toId(b) + (f.length ? '-' + toId(f.join('')) : ''), toId(species), baseId(details)])];
	let k = 0;
	img.style.opacity = '';
	img.onerror = () => { k++; if (k < cands.length) img.src = `sprites/${side}/${cands[k]}.gif`; else { img.onerror = null; img.style.opacity = 0; } };
	img.src = `sprites/${side}/${cands[0]}.gif`;
	$('#' + slotId).classList.remove('empty', 'fainted');
}

// ---------- HP / name plates ----------
function renderPlate(slotId) {
	const s = slots[slotId], plate = $('#plate-' + slotId);
	if (!s.details || s.fainted) { plate.classList.add('hidden'); return; }
	plate.classList.remove('hidden');
	const pct = Math.max(0, Math.round(100 * s.hp / s.maxhp));
	const cls = pct <= 20 ? 'low' : pct <= 50 ? 'mid' : '';
	const nm = s.details.split(',')[0];
	const lv = (s.details.match(/L(\d+)/) || [, '50'])[1];
	plate.innerHTML = `<div class="nm"><span>${nm}${s.status ? ` <span class="tag">${s.status.toUpperCase()}</span>` : ''}</span><span class="lv">L${lv}</span></div>`
		+ `<div class="hpbar"><i class="${cls}" style="width:${pct}%"></i></div>`
		+ `<div class="st">${pct}%</div>`;
}

// ---------- animation queue ----------
const q = [];
let busy = false;
let SPEED = 1;   // Watch-mode playback speed (1 = normal Arena)
const sleep = ms => new Promise(r => setTimeout(r, ms / SPEED));
function enqueue(line) { q.push(line); pump(); }
async function pump() {
	if (busy) return; busy = true;
	while (q.length) {
		const line = q.shift();
		const stop = await apply(line);
		if (stop) { busy = false; return; }
	}
	busy = false;
}

function slotOf(ref) { // "p1a: Gardevoir" -> "p1a"
	const m = ref.match(/^(p[12][ab])/); return m ? m[1] : null;
}
function logLine(html, big) { const d = el('div', big ? 'big' : '', html); $('#log').appendChild(d); $('#log').scrollTop = 1e9; }

async function apply(line) {
	if (!line.startsWith('|')) return false;
	const p = line.split('|'); const tag = p[1];
	switch (tag) {
		// Stop the pump ONLY when the request actually needs your input. A `wait`
		// request (the opponent is switching/acting — e.g. after you KO their mon)
		// must NOT stop the pump: the switch/turn lines that follow were already
		// enqueued in this same chunk, so nothing would ever restart it → freeze.
		case 'request': return handleRequest(JSON.parse(p.slice(2).join('|')));
		case 'clearpoke': roster.p1 = []; roster.p2 = []; break;
		case 'poke': { if (roster[p[2]]) roster[p[2]].push(p[3]); break; }   // OTS reveal: "|poke|p2|Kingambit, F|"
		case 'turn': logLine(`<span class="t">— Turn ${p[2]} —</span>`); clearControls(); break;
		case 'switch': case 'drag': {
			const sl = slotOf(p[2]); if (!sl) break;
			slots[sl] = { details: p[3], hp: 100, maxhp: 100, fainted: false, status: '' };
			const hp = (p[4] || '100/100').split(' ')[0].split('/'); slots[sl].hp = +hp[0]; slots[sl].maxhp = +hp[1] || 100;
			setSprite(sl, p[3]); renderPlate(sl);
			logLine(`${sl[1] === '1' ? 'Go! ' : 'Foe sent out '}<b>${p[3].split(',')[0]}</b>!`);
			await sleep(250); break;
		}
		case 'move': {
			const sl = slotOf(p[2]); logLine(`${p[2].split(': ')[1] || p[2]} used <b>${p[3]}</b>`);
			if (sl) { const up = sl[1] === '1'; $('#' + sl).classList.add(up ? 'lungeUp' : 'lungeDown');
				await sleep(220); $('#' + sl).classList.remove('lungeUp', 'lungeDown'); }
			break;
		}
		case '-damage': case '-sethp': {
			const sl = slotOf(p[2]); if (!sl) break;
			const hp = (p[3] || '0/100').split(' ')[0].split('/');
			if (p[3].includes('fnt') || +hp[0] === 0) slots[sl].hp = 0; else { slots[sl].hp = +hp[0]; slots[sl].maxhp = +hp[1] || slots[sl].maxhp; }
			$('#' + sl).classList.add('hit'); const fl = $('#' + sl + ' .flash'); fl.classList.add('go');
			renderPlate(sl); await sleep(340);
			$('#' + sl).classList.remove('hit'); fl.classList.remove('go'); break;
		}
		case '-heal': { const sl = slotOf(p[2]); if (!sl) break; const hp = (p[3] || '').split(' ')[0].split('/'); slots[sl].hp = +hp[0]; slots[sl].maxhp = +hp[1] || slots[sl].maxhp; renderPlate(sl); await sleep(200); break; }
		case 'faint': { const sl = slotOf(p[2]); if (!sl) break; slots[sl].fainted = true; $('#' + sl).classList.add('fainted'); renderPlate(sl); logLine(`<b>${p[2].split(': ')[1]}</b> fainted!`); await sleep(450); break; }
		case 'detailschange': case '-formechange': { const sl = slotOf(p[2]); if (!sl) break; slots[sl].details = p[3]; setSprite(sl, p[3]); renderPlate(sl); break; }
		case '-mega': { const sl = slotOf(p[2]); if (sl) { $('#' + sl).classList.add('megaglow'); logLine(`★ <b>${p[2].split(': ')[1]}</b> Mega Evolved!`, true); await sleep(700); $('#' + sl).classList.remove('megaglow'); } break; }
		case '-status': { const sl = slotOf(p[2]); if (sl) { slots[sl].status = p[3]; renderPlate(sl); } break; }
		case '-curestatus': { const sl = slotOf(p[2]); if (sl) { slots[sl].status = ''; renderPlate(sl); } break; }
		case '-fieldstart': { if (/Trick Room/i.test(p[2])) { $('#field').classList.add('tr'); logLine('Trick Room twisted the dimensions!', true); } await sleep(200); break; }
		case '-fieldend': { if (/Trick Room/i.test(p[2])) $('#field').classList.remove('tr'); break; }
		case '-weather': { setWeather(p[2], line.includes('[upkeep]')); break; }
		case '-sidestart': { logLine(`<span class="t">${p[3].replace('move: ', '')} — ${p[2]}</span>`); break; }
		case '-supereffective': logLine(`<span class="t">It's super effective!</span>`); break;
		case '-crit': logLine(`<span class="t">Critical hit!</span>`); break;
		case '-activate': if (/move:/.test(p[3] || '')) logLine(`<span class="t">${p[2].split(': ')[1] || ''} — ${(p[3] || '').replace('move: ', '')}</span>`); break;
		case 'win': logLine(`🏁 <b>${p[2]} won!</b>`, true); showRematch(p[2]); break;
		case 'error': logLine(`<span class="t">⚠ ${p.slice(2).join('|')}</span>`); return true;
		default: break;
	}
	return false;
}

let curWeather = '';
function setWeather(w, upkeep) {
	const map = { SunnyDay: 'sun', Sun: 'sun', DesolateLand: 'sun', RainDance: 'rain', Rain: 'rain', PrimordialSea: 'rain', Sandstorm: 'sand', Snow: 'snow', Hail: 'hail', none: '' };
	const cls = map[w] !== undefined ? map[w] : '';
	if (upkeep && w === curWeather) return;
	curWeather = w; $('#wx').className = 'wx ' + (cls || '');
	if (w && w !== 'none' && !upkeep) logLine(`<span class="t">Weather: ${w}</span>`);
}

// ---------- controls ----------
function clearControls() { $('#controls').innerHTML = ''; $('#field').classList.remove('targeting'); document.querySelectorAll('.slot.pick').forEach(s => s.classList.remove('pick')); }
function submit(choice) { clearControls(); clearAnalysis(); SIM.choose(battleId, choice); }

// "Analyze turn": run the one-turn search in the worker and show your best lines.
// Practice / prep only — using this during a real tournament would be ghosting.
async function analyzeTurn(btn) {
	btn.disabled = true; btn.textContent = '💡 Thinking…';
	let box = document.getElementById('analysis');
	if (!box) { box = el('div', 'analysis'); box.id = 'analysis'; $('#controls').before(box); }
	box.innerHTML = '<div class="muted">Playing out every line pair a few times…</div>';
	let r; try { r = await SIM.analyze(battleId); } catch (e) { r = { error: e.message }; }
	btn.disabled = false; btn.textContent = '💡 Analyze turn';
	if (r.error) { box.innerHTML = `<div class="muted">${r.error}</div>`; return; }
	const pc = v => v == null ? '–' : Math.round(100 * v) + '%';
	box.innerHTML = `<div class="ctrlhead">Turn ${r.turn} — your lines <small class="muted">(win chance vs best play · vs humans · worst)</small></div>`
		+ r.lines.map(l => `<div class="aline${l.recommended ? ' best' : ''}"><span>${l.recommended ? '★ ' : ''}${l.line}</span><b>${pc(l.vsBestPlay)}</b><b>${pc(l.vsHumans)}</b><small>${pc(l.worst)}</small>${l.recommended ? ` <button class="btn p" data-ch="${encodeURIComponent(l.choice)}">Play ★</button>` : ''}</div>`).join('')
		+ `<div class="muted" style="font-size:11px;margin-top:4px">their likely moves: ${r.theirLikely.map(t => `${t.line} (${pc(t.weight)})`).join(' · ')}</div>`;
	const pb = box.querySelector('[data-ch]');
	if (pb) pb.onclick = () => { box.remove(); submit(decodeURIComponent(pb.dataset.ch)); };
}
function clearAnalysis() { const b = document.getElementById('analysis'); if (b) b.remove(); }

// returns true if this request rendered controls and the pump should pause for
// your input; false for a `wait` request (keep the stream flowing).
function handleRequest(req) {
	if (req.wait) return false;
	if (req.teamPreview) { teamPreviewUI(req); return true; }
	if (req.forceSwitch) { forceSwitchUI(req); return true; }
	if (req.active) { moveUI(req); return true; }
	return false;
}

const TYPECOLOR = {}; // (kept simple; could color by move type)
function moveUI(req) {
	clearControls();
	myPokemon = req.side.pokemon;
	const picks = [];
	let megaLeft = true;
	const actives = req.active.map((a, i) => ({ a, i })).filter(x => {
		const pm = req.side.pokemon[x.i]; return !(pm.condition.endsWith(' fnt') || pm.commanding);
	});
	let step = 0;
	const foeSlots = () => ['p2a', 'p2b'].map((s, k) => ({ s, n: k + 1 })).filter(x => slots[x.s].details && !slots[x.s].fainted);

	function renderStep() {
		clearControls();
		if (step >= actives.length) { submit(picks.join(', ')); return; }
		const { a, i } = actives[step];
		const pm = req.side.pokemon[i];
		const c = $('#controls');
		c.appendChild(el('div', 'ctrlhead', `Choose for <b>${pm.details.split(',')[0]}</b> ${actives.length > 1 ? `(${step + 1}/${actives.length})` : ''}`));
		const grid = el('div', 'moves');
		a.moves.forEach((mv, j) => {
			if (mv.disabled) return;
			const b = el('button', 'mv' + (a.canMegaEvo && megaLeft ? '' : ''), `${mv.move} <small>${mv.pp != null ? mv.pp + '/' + mv.maxpp : ''}</small>`);
			b.onclick = () => pickMove(a, i, j + 1, mv);
			grid.appendChild(b);
		});
		c.appendChild(grid);
		const row = el('div', 'row');
		if (step === 0) {
			// search the live position: best lines vs best play and vs how ladder humans play
			const ab = el('button', 'btn', '💡 Analyze turn');
			ab.onclick = () => analyzeTurn(ab);
			row.appendChild(ab);
		}
		if (a.canMegaEvo && megaLeft) {
			const mb = el('button', 'btn' + (megaOn ? ' p' : ''), megaOn ? '★ Mega: ON' : '☆ Mega Evolve');
			mb.onclick = () => { megaOn = !megaOn; renderStep(); };
			row.appendChild(mb);
		}
		// switch option
		const bench = pm.canSwitch !== false ? req.side.pokemon.map((pp, k) => ({ pp, n: k + 1 })).filter(x => x.pp && !x.pp.active && !x.pp.condition.endsWith(' fnt')) : [];
		if (bench.length && !req.side.pokemon[i].trapped) {
			const sb = el('button', 'btn', '⇄ Switch');
			sb.onclick = () => switchMenu(bench, n => { picks.push(`switch ${n}`); step++; megaOn = false; renderStep(); });
			row.appendChild(sb);
		}
		c.appendChild(row);
	}
	let megaOn = false;
	function pickMove(a, i, slot, mv) {
		const single = ['normal', 'any', 'adjacentFoe'].includes(mv.target);
		const finalize = suffix => {
			let ch = `move ${slot}${suffix}`;
			if (megaOn && a.canMegaEvo && megaLeft) { ch += ' mega'; megaLeft = false; }
			picks.push(ch); step++; megaOn = false; renderStep();
		};
		if (mv.target === 'adjacentAlly') return finalize(` -${(i ^ 1) + 1}`);
		if (mv.target === 'adjacentAllyOrSelf') return finalize(` -${i + 1}`);
		if (!single) return finalize('');
		// choose a foe target by clicking
		const fs = foeSlots();
		if (fs.length <= 1) return finalize(fs.length ? ` ${fs[0].n}` : ' 1');
		$('#controls').innerHTML = '<div class="ctrlhead">Tap the target ↑</div>';
		$('#field').classList.add('targeting');
		fs.forEach(f => { const sd = $('#' + f.s); sd.classList.add('pick'); sd.onclick = () => { document.querySelectorAll('.slot.pick').forEach(s => { s.classList.remove('pick'); s.onclick = null; }); $('#field').classList.remove('targeting'); finalize(` ${f.n}`); }; });
	}
	renderStep();
}

function switchMenu(bench, cb) {
	clearControls();
	const c = $('#controls');
	c.appendChild(el('div', 'ctrlhead', 'Switch to:'));
	const row = el('div', 'row');
	bench.forEach(x => { const b = el('button', 'btn', x.pp.details.split(',')[0]); b.onclick = () => cb(x.n); row.appendChild(b); });
	const back = el('button', 'btn', '‹ back'); back.onclick = () => handleRequest(window._lastReq);
	row.appendChild(back); c.appendChild(row);
}

function forceSwitchUI(req) {
	window._lastReq = req; clearControls();
	const chosen = [];
	const steps = req.forceSwitch.map((f, i) => f ? i : -1).filter(i => i >= 0);
	let k = 0;
	function next() {
		clearControls();
		if (k >= steps.length) { const arr = req.forceSwitch.map((f, i) => f ? `switch ${chosen[steps.indexOf(i)]}` : 'pass'); submit(arr.join(', ')); return; }
		const c = $('#controls');
		c.appendChild(el('div', 'ctrlhead', `Send in a Pokémon (${k + 1}/${steps.length})`));
		const row = el('div', 'row');
		req.side.pokemon.map((pp, n) => ({ pp, n: n + 1 })).filter(x => x.pp && !x.pp.active && !x.pp.condition.endsWith(' fnt') && !chosen.includes(x.n))
			.forEach(x => { const b = el('button', 'btn', x.pp.details.split(',')[0]); b.onclick = () => { chosen.push(x.n); k++; next(); }; row.appendChild(b); });
		c.appendChild(row);
	}
	next();
}

function tpSprite(details) { const nm = details.split(',')[0]; const id = SPRITES[nm] || toId(nm); return { id, base: toId(nm.split('-')[0]), nm }; }

function teamPreviewUI(req) {
	window._lastReq = req; clearControls();
	const c = $('#controls');
	// opponent's full six (Open Team Sheets) — scout before you pick
	if (roster.p2.length) {
		c.appendChild(el('div', 'ctrlhead', `Opponent's six <span class="muted">(Open Team Sheets)</span>:`));
		const opp = el('div', 'opprow');
		roster.p2.forEach(d => { const s = tpSprite(d); opp.appendChild(el('div', 'oppmon', `<img src="sprites/ani/${s.id}.gif" onerror="this.onerror=null;this.src='sprites/ani/${s.base}.gif'"><span>${s.nm}</span>`)); });
		c.appendChild(opp);
	}
	c.appendChild(el('div', 'ctrlhead', 'Choose 4 to bring — tap in order, first two are your leads:'));
	const grid = el('div', 'teamgrid');
	const order = [];
	req.side.pokemon.forEach((pm, i) => {
		const id = SPRITES[pm.details.split(',')[0]] || toId(pm.details.split(',')[0]);
		const tp = el('div', 'tp');
		tp.innerHTML = `<span class="pos"></span><img src="sprites/ani/${id}.gif" onerror="this.src='sprites/ani/${toId(pm.details.split(',')[0].split('-')[0])}.gif'"><div class="nm2">${pm.details.split(',')[0]}</div><div class="mv2">${(pm.moves || []).slice(0, 4).join(', ')}</div>`;
		tp.onclick = () => {
			const idx = order.indexOf(i);
			if (idx >= 0) { order.splice(idx, 1); } else if (order.length < 4) { order.push(i); }
			redraw();
		};
		tp._i = i; grid.appendChild(tp);
	});
	c.appendChild(grid);
	const row = el('div', 'row');
	const go = el('button', 'btn p', 'Battle! ▶'); row.appendChild(go);
	const hint = el('span', 'muted', ''); row.appendChild(hint);
	c.appendChild(row);
	function redraw() {
		[...grid.children].forEach(tp => { const o = order.indexOf(tp._i); tp.classList.toggle('sel', o >= 0); tp.querySelector('.pos').textContent = o >= 0 ? o + 1 : ''; });
		hint.textContent = order.length < 4 ? `pick ${4 - order.length} more` : 'ready';
	}
	go.onclick = () => { if (order.length !== 4) return; submit('team ' + order.map(i => i + 1).join('')); };
	redraw();
}

// ---------- lifecycle ----------
function showRematch(winner) {
	if (WATCH) return watchEnded();
	const c = $('#controls');
	const row = el('div', 'row');
	const r = el('button', 'btn p', '↻ New battle'); r.onclick = () => location.reload();
	row.appendChild(r); c.appendChild(row);
}

let OPPONENTS = [], TEAMS = {};
let MY_PASTE = null;    // the team you pilot (null = the engine's built-in default team)
const SIM = new SimClient('../sim/worker.js');   // the in-browser engine (no server)
async function boot() {
	await SIM.ready;
	const data = await SIM.meta();
	SPRITES = data.sprites || {};
	OPPONENTS = data.opponents || [];
	TEAMS = data.teams || {};
	// hand-off from the builder: ?opp=<name>&team=<base64 pokepaste>  (Battle Lab "Play ▶")
	const qs = new URLSearchParams(location.search);
	if (qs.get('watch')) return watchBoot(qs.get('watch'));   // play back recorded bot games
	let handoff = null;
	if (qs.get('team')) { try { handoff = decodeURIComponent(escape(atob(qs.get('team').replace(/-/g, '+').replace(/_/g, '/')))); } catch { handoff = null; } }
	const qOpp = qs.get('opp') && OPPONENTS.find(o => o === qs.get('opp') || o.toLowerCase().includes(qs.get('opp').toLowerCase()));
	if (qOpp && handoff) { MY_PASTE = handoff; startBattle(qOpp); return; }   // quick-play the requested matchup
	renderSetup(handoff, qOpp);
}
// ---------- saved teams (shared localStorage with the builder) ----------
// arena.js runs without the main engine, so decode the builder's compact team
// code here and rebuild a Showdown pokepaste the sim can parse (matches exportPaste).
function decodeSavedCode(code) {
	try { let b = code.replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; return JSON.parse(decodeURIComponent(escape(atob(b)))); }
	catch (e) { return null; }
}
const SP_LABELS = [['HP'], ['Atk'], ['Def'], ['SpA'], ['SpD'], ['Spe']];   // order matches the points array
function savedCodeToPaste(code) {
	const arr = decodeSavedCode(code); if (!arr || !arr.length) return null;
	return arr.map(a => {                                     // a = [name, formIndex, item, ability, nature, points[6], moves[]]
		const name = a[0], item = a[2] || '', ability = a[3] || '', nature = a[4] || 'Hardy', pts = a[5] || [], moves = (a[6] || []).filter(Boolean);
		const sp = SP_LABELS.map(([l], i) => [pts[i] || 0, l]).filter(x => x[0]).map(x => x[0] + ' ' + x[1]).join(' / ');
		return `${name} @ ${item}\nAbility: ${ability}\nLevel: 50\n${nature} Nature\nStat Points: ${sp || 'none'}\n${moves.map(m => '- ' + m).join('\n')}`;
	}).join('\n\n');
}
function loadSavedTeams() {
	let list; try { list = JSON.parse(localStorage.getItem('ctb_saved_v1') || '[]'); } catch (e) { return []; }
	return (Array.isArray(list) ? list : []).map(t => ({ name: t.name, paste: savedCodeToPaste(t.code) })).filter(t => t.paste);
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function renderSetup(handoff, preOpp) {
	const saved = loadSavedTeams();
	// default to your newest saved team when you have one (and didn't arrive from the builder)
	const defSaved = !handoff && saved.length ? 0 : -1;
	MY_PASTE = handoff || (defSaved >= 0 ? saved[defSaved].paste : null);
	const s = $('#start');
	const opts = [
		handoff ? `<option value="__handoff">Your team (from the builder)</option>` : '',
		saved.length ? `<optgroup label="My saved teams">` + saved.map((t, i) => `<option value="s:${i}"${i === defSaved ? ' selected' : ''}>💾 ${escapeHtml(t.name)}</option>`).join('') + `</optgroup>` : '',
		handoff ? '' : `<option value="__default"${defSaved < 0 ? ' selected' : ''}>Sample Trick Room team (built-in)</option>`,
		`<option value="__paste">Paste my own team…</option>`,
		`<optgroup label="Pilot a meta archetype">` + OPPONENTS.map(n => `<option value="t:${encodeURIComponent(n)}">${n}</option>`).join('') + `</optgroup>`,
	].join('');
	s.innerHTML = `<h2>Set up your battle</h2>
		<div class="setup"><label>You pilot</label>
			<select id="pilotSel">${opts}</select>
			<textarea id="pilotPaste" class="hidden" placeholder="paste a Showdown export / Champions team…"></textarea></div>
		<div class="setup" style="margin-top:10px"><label>AI strength</label>
			<select id="levelSel">
				<option value="rules">Game plan — fast, hand-written strategy</option>
				<option value="search">Search — thinks ahead each turn (~2s)</option>
				<option value="hybrid">Hybrid — search + neural net trained on Showdown replays (strongest)</option>
			</select></div>
		<h2 style="margin-top:14px">Opponent <span class="muted">(AI-piloted)</span></h2>
		<div id="oppList"></div>`;
	const lv = $('#levelSel');
	try { lv.value = localStorage.getItem('ctb_arena_level') || 'rules'; } catch (e) {}
	lv.onchange = () => { BOT_LEVEL = lv.value; try { localStorage.setItem('ctb_arena_level', lv.value); } catch (e) {} };
	BOT_LEVEL = lv.value;
	const sel = $('#pilotSel'), ta = $('#pilotPaste');
	sel.onchange = () => {
		const v = sel.value;
		if (v === '__paste') { ta.classList.remove('hidden'); MY_PASTE = ta.value.trim() || null; }
		else {
			ta.classList.add('hidden');
			MY_PASTE = v === '__handoff' ? handoff
				: v.startsWith('s:') ? (saved[+v.slice(2)] || {}).paste || null
				: v.startsWith('t:') ? TEAMS[decodeURIComponent(v.slice(2))]
				: null;
		}
	};
	ta.oninput = () => { MY_PASTE = ta.value.trim() || null; };
	const list = $('#oppList');
	const rnd = el('button', 'opp rnd', '🎲 &nbsp;Random opponent <span class="muted">— face a surprise team</span>');
	rnd.onclick = () => startBattle(OPPONENTS[Math.floor(Math.random() * OPPONENTS.length)]);
	list.appendChild(rnd);
	OPPONENTS.forEach(name => {
		const b = el('button', 'opp' + (name === preOpp ? ' rnd' : ''), name);
		b.onclick = () => startBattle(name);
		list.appendChild(b);
	});
}
let BOT_LEVEL = (() => { try { return localStorage.getItem('ctb_arena_level') || 'rules'; } catch (e) { return 'rules'; } })();
function startBattle(opponent) {
	battleId = SIM.startBattle(opponent, MY_PASTE, (line) => enqueue(line), BOT_LEVEL);
	$('#start').style.display = 'none'; $('#game').style.display = '';
}

// ---------- Watch mode: play back recorded bot games (arena.html?watch=replays/<file>.json) ----------
// Recordings come from champions-sim/evolve/record-games.mjs (smart bot on both sides, replay-trained net).
let WATCH = null, wIdx = -1, wPaused = false, wStop = false;
async function watchBoot(file) {
	const s = $('#start');
	s.innerHTML = '<span class="muted">Loading games…</span>';
	try { WATCH = await (await fetch(file, { cache: 'no-cache' })).json(); }
	catch (e) { s.innerHTML = '<span class="muted">Could not load ' + escapeHtml(file) + '</span>'; return; }
	const h = document.querySelector('h1');
	if (h) h.innerHTML = '🎬 Watch <span class="muted">— ' + escapeHtml(WATCH.title || 'recorded games') + '</span>';
	watchList();
	// &game=<n> (from the Coach page) jumps straight into that game
	const g = new URLSearchParams(location.search).get('game');
	if (g != null && WATCH.games[+g]) watchPlay(+g);
}
function watchList() {
	wStop = true; $('#game').style.display = 'none';
	const s = $('#start'); s.style.display = '';
	let html = '<p class="muted" style="margin:0 0 10px">' + escapeHtml((WATCH.team || []).join(' · ')) +
		'<br>Smart bot on both sides (search + net trained on human replays). Each matchup uses the best game plan the simulations found.</p>';
	let last = null;
	WATCH.games.forEach((g, i) => {
		if (g.opp !== last) {
			last = g.opp;
			html += '<h2 style="margin-top:14px">vs ' + escapeHtml(g.opp) + '</h2><p class="muted" style="margin:2px 0 6px">' +
				escapeHtml(g.plan) + ' · ' + g.planWr + '% in sims<br>' + escapeHtml(g.oppFrom || '') + '</p>';
		}
		const res = g.won === 1 ? '✅ Win' : g.won === 0 ? '❌ Loss' : '➖ Draw';
		html += '<div class="row" style="margin:4px 0"><button class="btn' + (g.won === 1 ? ' p' : '') + '" data-i="' + i + '">' + res + ' · ' + g.turns + ' turns ▶</button></div>';
	});
	s.innerHTML = html;
	s.querySelectorAll('button[data-i]').forEach(b => { b.onclick = () => watchPlay(+b.dataset.i); });
}
function watchReset() {
	q.length = 0; busy = false; curWeather = '';
	for (const k of Object.keys(slots)) {
		slots[k] = {}; const sl = $('#' + k); sl.className = 'slot empty';
		sl.querySelector('img').removeAttribute('src'); $('#plate-' + k).classList.add('hidden');
	}
	$('#log').innerHTML = ''; $('#wx').className = 'wx'; $('#field').classList.remove('tr'); clearControls();
}
function watchControls() {
	const c = $('#controls'); c.innerHTML = '';
	const row = el('div', 'row');
	const back = el('button', 'btn', '‹ Games'); back.onclick = watchList;
	const pause = el('button', 'btn', '⏸ Pause');
	pause.onclick = () => { wPaused = !wPaused; pause.innerHTML = wPaused ? '▶ Play' : '⏸ Pause'; };
	const sp = el('button', 'btn', SPEED + '×');
	sp.onclick = () => { SPEED = SPEED >= 4 ? 1 : SPEED * 2; sp.innerHTML = SPEED + '×'; };
	const next = el('button', 'btn', 'Next ⏭'); next.onclick = () => watchPlay(Math.min(WATCH.games.length - 1, wIdx + 1));
	row.append(back, pause, sp, next); c.appendChild(row);
}
async function watchPlay(i) {
	wStop = true; await sleep(30); wStop = false; wPaused = false; wIdx = i;
	const g = WATCH.games[i]; watchReset();
	$('#start').style.display = 'none'; $('#game').style.display = '';
	watchControls();
	logLine('<b>vs ' + escapeHtml(g.opp) + '</b> — ' + escapeHtml(g.plan), true);
	const run = i;
	for (const line of g.log) {
		if (wStop || wIdx !== run) return;
		while (wPaused && !wStop) await sleep(150);
		if (line.startsWith('|turn|')) await sleep(700);
		// the turn line clears the controls in the live Arena; keep the playback buttons
		await apply(line);
		if (line.startsWith('|turn|')) watchControls();
	}
}
function watchEnded() {
	const c = $('#controls'); c.innerHTML = '';
	const row = el('div', 'row');
	const again = el('button', 'btn', '↻ Replay'); again.onclick = () => watchPlay(wIdx);
	const back = el('button', 'btn', '‹ Games'); back.onclick = watchList;
	row.append(again, back);
	if (wIdx < WATCH.games.length - 1) { const nx = el('button', 'btn p', 'Next game ⏭'); nx.onclick = () => watchPlay(wIdx + 1); row.append(nx); }
	c.appendChild(row);
}
boot();
