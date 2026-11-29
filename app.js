/* =========================================================
   Accounting Management System
   Pages: Dashboard · Chart of Accounts · Transactions · Journal Entries ·
          Adjusting Entries · Trial Balance · Adjusted Trial Balance ·
          Income Statement · Owner's Equity · Financial Position · Cash Flow
   Data is saved in Supabase (Postgres). Until a database is connected
   (use the "Set up database" button) it is kept in this browser.
   ========================================================= */
(() => {
  'use strict';

  /* ---------- Constants & helpers ---------- */
  const STORE_KEY = 'ams-v1';              // browser-only mode: everything
  const SETTINGS_KEY = 'ams-settings-v1';  // database mode: only the year settings
  const GUIDE_KEY = 'ams-guide-hidden';
  const CFG_KEY = 'ams-supabase-config';   // keys pasted into the setup wizard
  const CUR = '₱';
  const NORMAL = { Asset: 'Debit', Liability: 'Credit', Equity: 'Credit', Revenue: 'Credit', Expense: 'Debit' };
  const TYPE_HELP = {
    Asset: 'Things the business owns, like cash or equipment.',
    Liability: 'Money the business owes to others.',
    Equity: "The owner's share: money put in or taken out.",
    Revenue: 'Money the business earns.',
    Expense: 'Money spent to run the business.'
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const money = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtCur = n => (n < 0 ? '−' : '') + CUR + money(Math.abs(n));
  const parseAmt = s => {
    const t = String(s || '').replace(/,/g, '').trim();
    if (t === '') return 0;
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  };
  // Entry ids are UUIDs because the database column is of type uuid
  const uid = () => (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 3 | 8)).toString(16);
      });
  const fmtDate = iso => {
    const [y, m, d] = iso.split('-').map(Number);
    return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`;
  };
  const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const addDays = (iso, n) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n));
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  };
  const byCode = (a, b) => a.code.localeCompare(b.code, undefined, { numeric: true });

  let toastTimer;
  function toast(msg, isError = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), 3800);
  }

  /* ---------- Database connection (Supabase) ---------- */
  function readCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(CFG_KEY));
      if (c && c.url && c.key) return c;
    } catch (e) { /* ignore */ }
    const u = window.SUPABASE_URL, k = window.SUPABASE_ANON_KEY;
    if (u && k && !/YOUR-/i.test(u + k)) return { url: u, key: k };
    return null;
  }
  const cfg = readCfg();
  const hasSdk = !!(window.supabase && window.supabase.createClient);
  const mkClient = c => window.supabase.createClient(c.url, c.key);
  const sb = cfg && hasSdk ? mkClient(cfg) : null;
  const useDB = !!sb;

  // Turns a technical database error into a plain-language message
  function explainErr(err) {
    const m = String((err && (err.message || err.details)) || err || '');
    const code = err && err.code;
    if (code === 'PGRST204' || code === '42703' || /column .*status.* does not exist|'status' column/i.test(m))
      return { kind: 'migrate', msg: 'Your database needs a small update (a new "status" column). Run the SQL in step 3 again. It is safe to run twice.' };
    if (code === 'PGRST205' || code === '42P01' || /could not find the table|relation .* does not exist/i.test(m))
      return { kind: 'tables', msg: "Connected, but the tables don't exist yet. Do step 3 (copy and run the SQL)." };
    if (code === '42501' || /permission denied|row-level security/i.test(m))
      return { kind: 'perm', msg: 'Supabase blocked access. Run the SQL in step 3 again. It sets the access rules.' };
    if (/invalid api key|jwt|apikey/i.test(m) || (err && err.status === 401))
      return { kind: 'key', msg: 'Supabase did not accept that key. Copy the public "anon" or "publishable" key again.' };
    if (/failed to fetch|networkerror|load failed|fetch/i.test(m))
      return { kind: 'network', msg: "Couldn't reach Supabase. Check your internet and that the Project URL is exactly right." };
    return { kind: 'other', msg: m || 'Something went wrong.' };
  }

  // Checks that the three tables (and the status column) are usable
  async function probe(client) {
    try {
      for (const [t, cols] of [['accounts', 'code'], ['entries', 'id,status'], ['entry_lines', 'id']]) {
        const r = await client.from(t).select(cols).limit(1);
        if (r.error) return { ok: false, ...explainErr(r.error) };
      }
      return { ok: true };
    } catch (e) { return { ok: false, ...explainErr(e) }; }
  }

  /* ---------- State ---------- */
  const defaultAccounts = () => [
    ['1000', 'Cash', 'Asset'], ['1100', 'Accounts Receivable', 'Asset'], ['1200', 'Supplies', 'Asset'],
    ['1300', 'Prepaid Insurance', 'Asset'], ['1500', 'Equipment', 'Asset'],
    ['1590', 'Accumulated Depreciation', 'Asset', 'Credit'],
    ['2000', 'Accounts Payable', 'Liability'], ['2100', 'Salaries Payable', 'Liability'], ['2200', 'Unearned Revenue', 'Liability'],
    ['3000', "Owner's Capital", 'Equity'], ['3100', "Owner's Drawings", 'Equity', 'Debit'],
    ['4000', 'Service Revenue', 'Revenue'],
    ['5000', 'Salaries Expense', 'Expense'], ['5100', 'Rent Expense', 'Expense'], ['5200', 'Utilities Expense', 'Expense'],
    ['5300', 'Supplies Expense', 'Expense'], ['5400', 'Insurance Expense', 'Expense'], ['5500', 'Depreciation Expense', 'Expense']
  ].map(([code, name, type, normal]) => ({ code, name, type, normal: normal || NORMAL[type] }));

  const freshState = () => ({
    settings: { mode: 'calendar', fyStart: 4, year: new Date().getFullYear(), biz: 'My Business' },
    accounts: defaultAccounts(),
    // { id, kind: 'transaction'|'adjustment', status: 'recorded'|'pending', date, desc, comment, lines: [{acct, debit, credit}] }
    entries: []
  });

  let state = loadState();

  function readLocalData() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY));
      if (raw && raw.settings && Array.isArray(raw.accounts) && Array.isArray(raw.entries)) return raw;
    } catch (e) { /* ignore */ }
    return null;
  }
  function loadState() {
    const s = freshState();
    try {
      if (useDB) {
        const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY));
        if (raw && raw.mode && raw.year) s.settings = { ...s.settings, ...raw };
      } else {
        const raw = readLocalData();
        if (raw) { raw.entries.forEach(e => { if (!e.status) e.status = 'recorded'; }); raw.settings = { ...s.settings, ...raw.settings }; return raw; }
      }
    } catch (e) { /* ignore */ }
    return s;
  }
  function save() {
    try { localStorage.setItem(useDB ? SETTINGS_KEY : STORE_KEY, JSON.stringify(useDB ? state.settings : state)); }
    catch (e) { toast('Could not save in this browser (storage is full or blocked).', true); }
  }

  /* ---------- Data layer ----------
     Every method does nothing in browser-only mode, so the rest of the
     app does not need to care which mode it is running in. */
  const unwrap = r => { if (r.error) throw r.error; return r.data; };
  const entryRow = e => ({ id: e.id, kind: e.kind, status: e.status || 'recorded', entry_date: e.date, description: e.desc, comment: e.comment || '' });
  const lineRows = e => e.lines.map((l, i) => ({ entry_id: e.id, line_no: i, acct_code: l.acct, debit: l.debit, credit: l.credit }));

  function makeStore(client) {
    return {
      async load() {
        const accounts = unwrap(await client.from('accounts').select('code,name,type,normal').order('code'));
        const rows = unwrap(await client.from('entries')
          .select('id,kind,status,entry_date,description,comment,entry_lines(line_no,acct_code,debit,credit)')
          .order('entry_date'));
        return {
          accounts,
          entries: rows.map(r => ({
            id: r.id, kind: r.kind, status: r.status || 'recorded', date: r.entry_date, desc: r.description, comment: r.comment || '',
            lines: (r.entry_lines || []).slice().sort((a, b) => a.line_no - b.line_no)
              .map(l => ({ acct: l.acct_code, debit: Number(l.debit), credit: Number(l.credit) }))
          }))
        };
      },
      async addAccount(a) { if (client) unwrap(await client.from('accounts').insert(a)); },
      async updateAccount(oldCode, a) { if (client) unwrap(await client.from('accounts').update(a).eq('code', oldCode)); }, // lines follow a code change (on update cascade)
      async removeAccount(code) { if (client) unwrap(await client.from('accounts').delete().eq('code', code)); },
      async addEntry(e) {
        if (!client) return;
        unwrap(await client.from('entries').insert(entryRow(e)));
        const res = await client.from('entry_lines').insert(lineRows(e));
        if (res.error) {
          await client.from('entries').delete().eq('id', e.id); // undo the half-saved entry
          throw res.error;
        }
      },
      async updateEntry(e, prev) {
        if (!client) return;
        const oldIds = unwrap(await client.from('entry_lines').select('id').eq('entry_id', e.id)).map(r => r.id);
        unwrap(await client.from('entries').update(entryRow(e)).eq('id', e.id));
        const ins = await client.from('entry_lines').insert(lineRows(e)).select('id');
        if (ins.error) { await client.from('entries').update(entryRow(prev)).eq('id', e.id); throw ins.error; }
        if (oldIds.length) {
          const del = await client.from('entry_lines').delete().in('id', oldIds);
          if (del.error) {
            await client.from('entry_lines').delete().in('id', ins.data.map(r => r.id));
            await client.from('entries').update(entryRow(prev)).eq('id', e.id);
            throw del.error;
          }
        }
      },
      async setStatus(id, status) { if (client) unwrap(await client.from('entries').update({ status }).eq('id', id)); },
      async removeEntry(id) { if (client) unwrap(await client.from('entries').delete().eq('id', id)); }, // lines go by cascade
      async replaceAll(accounts, entries) {
        if (!client) return;
        unwrap(await client.from('entries').delete().not('id', 'is', null));
        unwrap(await client.from('accounts').delete().not('code', 'is', null));
        unwrap(await client.from('accounts').insert(accounts));
        if (entries.length) {
          unwrap(await client.from('entries').insert(entries.map(entryRow)));
          unwrap(await client.from('entry_lines').insert(entries.flatMap(lineRows)));
        }
      }
    };
  }
  const store = makeStore(sb);

  const fail = err => { console.error(err); toast(explainErr(err).msg, true); };

  // Runs a database action with the button disabled; returns true on success.
  async function guarded(btn, fn) {
    if (btn) btn.disabled = true;
    try { await fn(); return true; }
    catch (err) { fail(err); return false; }
    finally { if (btn) btn.disabled = false; }
  }

  function setDbStatus(kind, detail) {
    const el = $('#dbStatus');
    if (!el) return;
    const map = {
      loading: ['Connecting…', 'loading'],
      ok: ['Database connected', 'ok'],
      local: ['Set up database', 'local'],
      error: ['Fix database', 'error']
    };
    el.textContent = map[kind][0];
    el.className = 'db-pill ' + map[kind][1];
    el.title = detail || (kind === 'local' ? 'Your data is only saved in this browser. Click to save it online with Supabase.' : 'Database settings');
  }

  /* ---------- Database setup wizard ---------- */
  function checkKeyShape(url, key) {
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return 'The Project URL should look like https://abcdxyz.supabase.co';
    if (key.length < 20) return 'That key looks too short. Copy the whole thing.';
    if (/^sb_secret_/i.test(key)) return 'That is a SECRET key. Please use the public one (called "anon" or "publishable").';
    const parts = key.split('.');
    if (parts.length === 3) {
      try {
        const p = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (p.role === 'service_role') return 'That is the secret "service_role" key. Please use the public "anon" key instead.';
      } catch (e) { /* not decodable: let Supabase decide */ }
    }
    return '';
  }
  const cleanUrl = u => u.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');
  const showMsg = (el, kind, text) => { el.hidden = false; el.className = 'alert ' + kind; el.textContent = text; };

  function openDbWizard(reason) {
    const dlg = $('#dbDialog');
    if (!dlg || !dlg.showModal) { toast('Your browser cannot show the setup window. Please update it.', true); return; }
    const saved = (() => { try { return JSON.parse(localStorage.getItem(CFG_KEY)); } catch (e) { return null; } })();
    const cur = readCfg() || {};
    const sql = window.AMS_SCHEMA_SQL || '-- Open the file supabase-schema.sql in your project folder and paste its contents here.';

    dlg.innerHTML = `<div class="dlg-in">
      <div class="dlg-head">
        <div><h2>Save your data online</h2>
        <p class="muted">Supabase is a free online database. You only set it up once (about 5 minutes). Until then your data stays in this browser only.</p></div>
        <button class="dlg-x" type="button" data-close aria-label="Close">✕</button>
      </div>
      <div class="alert bad" id="wzReason" hidden></div>
      <ol class="wiz">
        <li class="wstep" id="wz1"><span class="wnum">1</span><div class="wbody">
          <h3>Make a free Supabase project</h3>
          <ol class="mini-steps">
            <li>Open Supabase and sign up (Google or GitHub is quickest).</li>
            <li>Press <b>New project</b>. Name it <i>accounting</i>, make up a database password (write it down), and pick the region closest to you.</li>
            <li>Press <b>Create new project</b> and wait about 2 minutes.</li>
          </ol>
          <a class="btn primary" href="https://supabase.com/dashboard" target="_blank" rel="noopener">Open Supabase ↗</a>
        </div></li>
        <li class="wstep" id="wz2"><span class="wnum">2</span><div class="wbody">
          <h3>Paste your two keys</h3>
          <p>Inside your project press the <b>Connect</b> button at the top (or go to <b>Project Settings → API</b>). Copy these two things:</p>
          <div class="field"><label for="wzUrl">Project URL</label><input id="wzUrl" placeholder="https://abcdxyz.supabase.co" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label for="wzKey">Public key (named "anon" or "publishable")</label><input id="wzKey" placeholder="eyJhbGciOi…  or  sb_publishable_…" autocomplete="off" spellcheck="false">
            <small class="hint">Never paste the secret or "service_role" key.</small></div>
          <button class="btn secondary" id="wzTest" type="button">Test connection</button>
          <div class="alert" id="wzMsg2" hidden></div>
        </div></li>
        <li class="wstep" id="wz3"><span class="wnum">3</span><div class="wbody">
          <h3>Create the tables (one copy and paste)</h3>
          <p>In Supabase open <b>SQL Editor</b> (left menu) → <b>New query</b>. Paste the SQL below and press <b>Run</b>. You should see "Success".</p>
          <textarea class="sql" id="wzSql" readonly spellcheck="false"></textarea>
          <div class="row">
            <button class="btn soft" id="wzCopy" type="button">Copy the SQL</button>
            <a class="btn ghost" id="wzSqlLink" href="https://supabase.com/dashboard" target="_blank" rel="noopener">Open SQL Editor ↗</a>
            <button class="btn secondary" id="wzCheck" type="button">Check my database</button>
          </div>
          <div class="alert" id="wzMsg3" hidden></div>
          <div class="row" id="wzAfter" hidden>
            <button class="btn primary" id="wzStart" type="button">Start using my database</button>
            <button class="btn ghost" id="wzUpload" type="button" hidden>Copy my current browser data into the database</button>
          </div>
        </div></li>
      </ol>
      <div class="dlg-foot">
        <button class="btn ghost" type="button" data-close>Not now, keep using this browser only</button>
        ${saved ? '<button class="link-danger" type="button" id="wzOff">Disconnect database</button>' : ''}
      </div></div>`;

    const url = $('#wzUrl', dlg), key = $('#wzKey', dlg), sqlBox = $('#wzSql', dlg);
    url.value = cur.url || ''; key.value = cur.key || ''; sqlBox.value = sql;
    if (reason) showMsg($('#wzReason', dlg), 'bad', reason);

    const syncLink = () => {
      const m = cleanUrl(url.value).match(/^https:\/\/([a-z0-9]+)\.supabase\.co/i);
      $('#wzSqlLink', dlg).href = m ? `https://supabase.com/dashboard/project/${m[1]}/sql/new` : 'https://supabase.com/dashboard';
    };
    url.addEventListener('input', syncLink); syncLink();

    const clientFromForm = () => {
      const u = cleanUrl(url.value), k = key.value.trim();
      const bad = checkKeyShape(u, k);
      if (bad) { showMsg($('#wzMsg2', dlg), 'bad', bad); return null; }
      if (!hasSdk) { showMsg($('#wzMsg2', dlg), 'bad', "The Supabase helper didn't load. Check your internet connection and refresh the page."); return null; }
      return { c: { url: u, key: k }, client: mkClient({ url: u, key: k }) };
    };

    $('#wzTest', dlg).addEventListener('click', async e => {
      const made = clientFromForm(); if (!made) return;
      const btn = e.currentTarget; btn.disabled = true;
      const r = await probe(made.client); btn.disabled = false;
      if (r.ok || ['tables', 'migrate', 'perm'].includes(r.kind)) {
        try { localStorage.setItem(CFG_KEY, JSON.stringify(made.c)); } catch (err) { /* ignore */ }
        $('#wz2', dlg).classList.add('done');
        showMsg($('#wzMsg2', dlg), 'ok', r.ok ? 'Connected! Your tables are ready too. Press "Check my database" in step 3.' : 'Connected! Now do step 3 to create the tables.');
      } else showMsg($('#wzMsg2', dlg), 'bad', r.msg);
    });

    $('#wzCopy', dlg).addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(sqlBox.value); toast('Copied! Now paste it in the Supabase SQL Editor.'); }
      catch (e) { sqlBox.select(); document.execCommand && document.execCommand('copy'); toast('Copied! Now paste it in the Supabase SQL Editor.'); }
    });

    $('#wzCheck', dlg).addEventListener('click', async e => {
      const made = clientFromForm();
      if (!made) { showMsg($('#wzMsg3', dlg), 'bad', 'Fill in step 2 first.'); return; }
      const btn = e.currentTarget; btn.disabled = true;
      const r = await probe(made.client); btn.disabled = false;
      const msg = $('#wzMsg3', dlg);
      if (!r.ok) { showMsg(msg, 'bad', r.msg + (r.kind === 'tables' || r.kind === 'migrate' ? ' (If you just ran it, wait 10 seconds and press Check again.)' : '')); return; }
      try { localStorage.setItem(CFG_KEY, JSON.stringify(made.c)); } catch (err) { /* ignore */ }
      $('#wz2', dlg).classList.add('done'); $('#wz3', dlg).classList.add('done');
      showMsg(msg, 'ok', 'All set! Your database is ready.');
      $('#wzAfter', dlg).hidden = false;
      const local = readLocalData();
      if (!useDB && local && local.entries.length) $('#wzUpload', dlg).hidden = false;
      $('#wzUpload', dlg).onclick = async ev => {
        const b = ev.currentTarget; b.disabled = true;
        try { await makeStore(made.client).replaceAll(local.accounts, local.entries); toast(' Your data is now in the database.'); b.hidden = true; }
        catch (err) { fail(err); b.disabled = false; }
      };
    });

    $('#wzStart', dlg).addEventListener('click', () => location.reload());
    const off = $('#wzOff', dlg);
    if (off) off.addEventListener('click', () => {
      if (!confirm('Stop using the database and go back to saving only in this browser?')) return;
      try { localStorage.removeItem(CFG_KEY); } catch (e) { /* ignore */ }
      location.reload();
    });
    dlg.onclick = e => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); };
    dlg.showModal();
  }

  /* ---------- Accounting period (calendar or fiscal year) ---------- */
  function period() {
    const s = state.settings;
    const sm = s.mode === 'fiscal' ? Number(s.fyStart) : 1;
    const start = `${s.year}-${pad(sm)}-01`;
    const ey = s.year + (sm === 1 ? 0 : 1);
    const em = sm === 1 ? 12 : sm - 1;
    const last = new Date(Date.UTC(ey, em, 0)).getUTCDate();
    const end = `${ey}-${pad(em)}-${pad(last)}`;
    const label = s.mode === 'fiscal'
      ? `Fiscal year: ${fmtDate(start)} – ${fmtDate(end)}`
      : `Calendar year ${s.year}: ${fmtDate(start)} – ${fmtDate(end)}`;
    return { start, end, label };
  }
  const inPeriod = d => { const p = period(); return d >= p.start && d <= p.end; };
  const accountByCode = code => state.accounts.find(a => a.code === code);
  const usageCount = code => state.entries.reduce((n, e) => n + e.lines.filter(l => l.acct === code).length, 0);
  const isRec = e => e.status !== 'pending';

  function setupPeriodBar() {
    $('#pstart').innerHTML = MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    const changed = () => { cancelEdits(); save(); renderAll(); };
    $('#pmode').addEventListener('change', e => { state.settings.mode = e.target.value; changed(); });
    $('#pstart').addEventListener('change', e => { state.settings.fyStart = Number(e.target.value); changed(); });
    $('#pyear').addEventListener('change', e => {
      const y = Number(e.target.value);
      if (!Number.isInteger(y) || y < 2000 || y > 2100) {
        toast('Please type a year between 2000 and 2100.', true);
        e.target.value = state.settings.year;
        return;
      }
      state.settings.year = y; changed();
    });
    $('#bizName').addEventListener('input', e => { state.settings.biz = e.target.value.slice(0, 60); save(); fillDocHeads(); });
    $('#periodToggle').addEventListener('click', e => {
      const box = $('#periodEdit'); box.hidden = !box.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
      e.currentTarget.textContent = box.hidden ? 'Change year or business name' : 'Done';
    });
  }
  function renderPeriodBar() {
    const s = state.settings;
    $('#pmode').value = s.mode; $('#pstart').value = s.fyStart; $('#pyear').value = s.year;
    if (document.activeElement !== $('#bizName')) $('#bizName').value = s.biz || '';
    $('#pstartWrap').hidden = s.mode !== 'fiscal';
    $('#pyearLabel').textContent = s.mode === 'fiscal' ? 'Year the fiscal year begins' : 'Year';
    $('#plabel').textContent = 'Working on: ' + period().label;
  }

  // Business name and dates at the top of every report
  const longDate = iso => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
  function fillDocHeads() {
    const p = period();
    const biz = (state.settings.biz || '').trim() || 'Your Business';
    $$('[data-biz]').forEach(el => { el.textContent = biz; });
    $$('[data-period]').forEach(el => {
      el.textContent = el.dataset.period === 'asof' ? `As at ${longDate(p.end)}` : `For the year ended ${longDate(p.end)}`;
    });
  }

  /* ---------- Navigation ---------- */
  function openMenu() {
    document.body.classList.add('nav-open');
    $('#scrim').hidden = false;
    $('#menuBtn').setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    document.body.classList.remove('nav-open');
    $('#scrim').hidden = true;
    $('#menuBtn').setAttribute('aria-expanded', 'false');
  }
  function showTab(name) {
    if (!$('#tab-' + name)) return;
    $$('.navbtn').forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
    document.body.dataset.tab = name;
    closeMenu();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function setupTabs() {
    $$('.navbtn').forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-goto]');
      if (g) showTab(g.dataset.goto);
    });
  }

  /* =========================================================
     1. CHART OF ACCOUNTS
     ========================================================= */
  let accFilter = '';

  function suggestCode(type) {
    const base = { Asset: 1000, Liability: 2000, Equity: 3000, Revenue: 4000, Expense: 5000 }[type];
    const used = state.accounts.map(a => Number(a.code)).filter(n => n >= base && n < base + 1000);
    let next = used.length ? Math.max(...used) + 10 : base;
    while (accountByCode(String(next))) next += 10;
    return String(next);
  }

  const typeOptions = selected => Object.keys(NORMAL).map(t => `<option${t === selected ? ' selected' : ''}>${t}</option>`).join('');

  // Shared checks for the "add" form and the "edit" window.
  // selfCode is the account being edited (null when adding a new one).
  function validateAccount(form, selfCode) {
    $$('.invalid', form).forEach(x => x.classList.remove('invalid'));
    $$('.err', form).forEach(x => (x.textContent = ''));
    const code = form.code.value.trim();
    const name = form.name.value.trim().replace(/\s+/g, ' ');
    let ok = true;
    const bad = (el, msg) => { el.classList.add('invalid'); el.parentElement.querySelector('.err').textContent = msg; ok = false; };
    const clash = accountByCode(code);
    if (!/^\d{3,6}$/.test(code)) bad(form.code, 'Type 3 to 6 digits, like 1010.');
    else if (clash && clash.code !== selfCode) bad(form.code, `Code ${code} is already used by "${clash.name}".`);
    if (name.length < 2) bad(form.name, 'Give it a name with at least 2 letters.');
    else if (state.accounts.some(a => a.code !== selfCode && a.name.toLowerCase() === name.toLowerCase())) bad(form.name, 'You already have an account with this name.');
    return { ok, code, name };
  }

  function setupAccounts() {
    const form = $('#accountForm');
    const syncType = () => {
      form.normal.value = NORMAL[form.type.value];
      $('#accTypeHelp').textContent = TYPE_HELP[form.type.value];
      if (!form.code.dataset.touched) form.code.value = suggestCode(form.type.value);
    };
    form.type.addEventListener('change', syncType);
    form.code.addEventListener('input', () => { form.code.dataset.touched = '1'; form.code.value = form.code.value.replace(/\D/g, ''); });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const { ok, code, name } = validateAccount(form, null);
      if (!ok) { (form.querySelector('.invalid') || form.code).focus(); return; }
      const acc = { code, name, type: form.type.value, normal: form.normal.value };
      if (!(await guarded(form.querySelector('[type=submit]'), () => store.addAccount(acc)))) return;
      state.accounts.push(acc);
      save();
      delete form.code.dataset.touched; form.name.value = ''; syncType();
      renderAll(); toast(`Added ${code} · ${name}`);
      form.name.focus();
    });

    $('#accFilter').addEventListener('click', e => {
      const c = e.target.closest('.chip'); if (!c) return;
      accFilter = c.dataset.type;
      $$('#accFilter .chip').forEach(x => x.classList.toggle('active', x === c));
      renderAccounts();
    });

    $('#accBody').addEventListener('click', async e => {
      const edit = e.target.closest('[data-edit-acct]');
      if (edit) { openAccountEditor(edit.dataset.editAcct); return; }
      const btn = e.target.closest('[data-del-acct]');
      if (!btn) return;
      const code = btn.dataset.delAcct;
      const acc = accountByCode(code);
      if (usageCount(code) > 0) {
        toast(`"${acc.name}" is already used in ${usageCount(code)} entr${usageCount(code) > 1 ? 'ies' : 'y'}. Delete those entries first.`, true);
        return;
      }
      if (!confirm(`Remove the account ${code} · ${acc.name}?`)) return;
      if (!(await guarded(btn, () => store.removeAccount(code)))) return;
      state.accounts = state.accounts.filter(a => a.code !== code);
      save(); renderAll(); toast('Account removed.');
    });
    syncType();
  }

  // The "Edit" window for one account
  function openAccountEditor(code) {
    const acc = accountByCode(code), dlg = $('#accDialog');
    if (!acc || !dlg || !dlg.showModal) return;
    const used = usageCount(code);
    dlg.innerHTML = `<div class="dlg-in">
      <div class="dlg-head">
        <div><h2>Edit account</h2>
          <p class="muted small">${used
            ? `Used in ${used} entr${used > 1 ? 'ies' : 'y'}. Changes here carry through to those entries and to your reports.`
            : 'Not used in any entry yet, so you can change anything.'}</p></div>
        <button class="dlg-x" type="button" data-close aria-label="Close">✕</button>
      </div>
      <form class="dlg-form" novalidate>
        <div class="field"><label for="eaType">Type</label>
          <select id="eaType" name="type">${typeOptions(acc.type)}</select>
          <small class="hint" data-typehelp>${esc(TYPE_HELP[acc.type])}</small></div>
        <div class="field"><label for="eaCode">Code</label>
          <input id="eaCode" name="code" inputmode="numeric" maxlength="6" value="${esc(acc.code)}" autocomplete="off">
          <small class="hint">3 to 6 digits. If you change it, every entry using this account follows.</small>
          <small class="err"></small></div>
        <div class="field"><label for="eaName">Name</label>
          <input id="eaName" name="name" maxlength="50" value="${esc(acc.name)}" autocomplete="off">
          <small class="err"></small></div>
        <div class="field"><label for="eaNormal">Normal balance</label>
          <select id="eaNormal" name="normal"><option${acc.normal === 'Debit' ? ' selected' : ''}>Debit</option><option${acc.normal === 'Credit' ? ' selected' : ''}>Credit</option></select>
          <small class="hint">Change this only for special “contra” accounts, such as Accumulated Depreciation.</small></div>
        <div class="dlg-actions">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn primary">Save changes</button>
        </div>
      </form></div>`;
    const form = $('.dlg-form', dlg);
    form.type.addEventListener('change', () => {
      form.normal.value = NORMAL[form.type.value];
      $('[data-typehelp]', form).textContent = TYPE_HELP[form.type.value];
    });
    form.code.addEventListener('input', () => { form.code.value = form.code.value.replace(/\D/g, ''); });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const { ok, code: newCode, name } = validateAccount(form, acc.code);
      if (!ok) { (form.querySelector('.invalid') || form.name).focus(); return; }
      const next = { code: newCode, name, type: form.type.value, normal: form.normal.value };
      if (next.code === acc.code && next.name === acc.name && next.type === acc.type && next.normal === acc.normal) { dlg.close(); return; }
      if (used && (next.type !== acc.type || next.normal !== acc.normal) &&
          !confirm(`"${acc.name}" is used in ${used} entr${used > 1 ? 'ies' : 'y'}. Changing its type or normal balance changes your reports. Continue?`)) return;
      if (!(await guarded(form.querySelector('[type=submit]'), () => store.updateAccount(acc.code, next)))) return;
      const i = state.accounts.findIndex(a => a.code === acc.code);
      state.accounts[i] = next;
      if (next.code !== acc.code) state.entries.forEach(en => en.lines.forEach(l => { if (l.acct === acc.code) l.acct = next.code; }));
      save(); dlg.close(); renderAll(); toast('Account updated.');
    });
    dlg.onclick = e => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); };
    dlg.showModal();
    form.name.focus(); form.name.select();
  }

  function renderAccounts() {
    const list = state.accounts.filter(a => !accFilter || a.type === accFilter).sort(byCode);
    $('#accCount').textContent = `${list.length} of ${state.accounts.length}`;
    $('#accBody').innerHTML = list.length ? list.map(a => {
      const n = usageCount(a.code);
      return `<tr>
        <td><strong>${esc(a.code)}</strong></td>
        <td>${esc(a.name)}</td>
        <td><span class="pill ${a.type}">${a.type}</span></td>
        <td>${a.normal}</td>
        <td class="num">${n ? n + ' time' + (n > 1 ? 's' : '') : '—'}</td>
        <td class="actions"><button class="link-edit" data-edit-acct="${esc(a.code)}">Edit</button><button class="link-danger" data-del-acct="${esc(a.code)}" title="${n ? 'Already used, cannot remove' : 'Remove this account'}">Remove</button></td>
      </tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">Nothing here yet. Add your first account above.</td></tr>`;
  }

  /* =========================================================
     2. BUSINESS TRANSACTIONS and 4. ADJUSTING ENTRIES (forms, with edit)
     ========================================================= */
  const KINDS = {
    transaction: { host: '#txFormHost', list: '#txList', count: '#txCount', noun: 'transaction', save: 'Save transaction', tab: 'transactions' },
    adjustment: { host: '#adjFormHost', list: '#adjList', count: '#adjCount', noun: 'adjusting entry', save: 'Save adjusting entry', tab: 'adjustments' }
  };

  // One-tap examples: dr = the account that gets the debit, cr = the account that gets the credit
  const TEMPLATES = {
    transaction: [
      { id: 'sale', label: 'A customer paid me', desc: 'Customer paid cash for our service', dr: '1000', cr: '4000' },
      { id: 'bill', label: 'I billed a customer (pays later)', desc: 'Billed a customer on account', dr: '1100', cr: '4000' },
      { id: 'collect', label: 'A customer paid what they owed', desc: 'Customer paid the amount billed earlier', dr: '1000', cr: '1100' },
      { id: 'rent', label: 'I paid rent', desc: 'Paid monthly rent', dr: '5100', cr: '1000' },
      { id: 'util', label: 'I paid electric, water or internet', desc: 'Paid utilities', dr: '5200', cr: '1000' },
      { id: 'salary', label: 'I paid salaries', desc: 'Paid staff salaries', dr: '5000', cr: '1000' },
      { id: 'supplies', label: 'I bought supplies (cash)', desc: 'Bought supplies for cash', dr: '1200', cr: '1000' },
      { id: 'equip', label: 'I bought equipment (cash)', desc: 'Bought equipment for cash', dr: '1500', cr: '1000' },
      { id: 'invest', label: 'The owner put in money', desc: 'Owner invested cash in the business', dr: '1000', cr: '3000' },
      { id: 'draw', label: 'The owner took money out', desc: 'Owner withdrew cash', dr: '3100', cr: '1000' }
    ],
    adjustment: [
      { id: 'sup', label: 'Supplies were used up', desc: 'Supplies used', dr: '5300', cr: '1200', why: 'A count shows some supplies were used up during the period.' },
      { id: 'dep', label: 'Equipment lost value (depreciation)', desc: 'Record depreciation on equipment', dr: '5500', cr: '1590', why: 'Equipment loses value a little every period. This is that amount.' },
      { id: 'ins', label: 'Insurance was used up', desc: 'Insurance used up', dr: '5400', cr: '1300', why: 'Part of the prepaid insurance has expired, so it is now an expense.' },
      { id: 'sal', label: 'Salaries earned but not paid yet', desc: 'Accrued salaries', dr: '5000', cr: '2100', why: 'Employees already worked but have not been paid, so we owe them.' },
      { id: 'adv', label: 'An advance payment is now earned', desc: 'Earned revenue received in advance', dr: '2200', cr: '4000', why: 'A customer paid us earlier and we have now done the work.' }
    ]
  };

  function acctOptions() {
    return `<option value="">Choose an account…</option>` + [...state.accounts].sort(byCode)
      .map(a => `<option value="${esc(a.code)}">${esc(a.code)} · ${esc(a.name)}</option>`).join('');
  }

  function lineHTML() {
    return `<div class="line-row">
      <select name="acct" aria-label="Account">${acctOptions()}</select>
      <input name="debit" class="amt" inputmode="decimal" placeholder="Debit 0.00" aria-label="Debit amount" autocomplete="off">
      <input name="credit" class="amt" inputmode="decimal" placeholder="Credit 0.00" aria-label="Credit amount" autocomplete="off">
      <button type="button" class="icon-btn" data-act="remove-line" title="Remove this line" aria-label="Remove line">✕</button>
    </div>`;
  }

  function formHTML(kind) {
    const adj = kind === 'adjustment';
    return `<form class="entry-form" data-kind="${kind}" novalidate>
      <div class="edit-banner" data-edit-banner hidden>
        <span>Editing <b data-edit-title></b>. Change what you need, then press Save changes.</span>
        <button type="button" class="btn tiny" data-act="cancel-edit">Cancel editing</button>
      </div>
      <div data-tplwrap>
        <div class="step">${adj ? 'What needs fixing?' : 'What happened?'}
          <small>Pick one and we fill most of the form for you.</small></div>
        <div class="tpls" data-tpls></div>
      </div>

      <div class="step">The details</div>
      <div class="grid-2">
        <div class="field">
          <label for="${kind}-date">Date <span class="req">*</span></label>
          <input type="date" id="${kind}-date" name="date">
          <small class="hint">Must be inside your working year.</small>
        </div>
        <div class="field">
          <label for="${kind}-desc">${adj ? 'Short title' : 'Short description'} <span class="req">*</span></label>
          <input type="text" id="${kind}-desc" name="desc" maxlength="80" autocomplete="off"
            placeholder="${adj ? 'e.g. Supplies used this month' : 'e.g. Paid office rent for October'}">
          <small class="hint">${adj ? 'A name for this adjusting entry.' : 'Say what happened in a few words.'}</small>
        </div>
      </div>

      <div class="step">The amount <small>Type the amount once and we copy it to the other side.</small></div>
      <p class="rule"><b>Debit</b> = where the money goes · <b>Credit</b> = where it comes from. Both sides must add up to the same total.</p>
      <div class="lines">
        <div class="line-head"><span>Account</span><span>Debit</span><span>Credit</span><span></span></div>
        <div class="line-rows"></div>
      </div>
      <div class="preview" data-preview hidden></div>
      <div class="line-actions">
        <div class="left">
          <button type="button" class="btn ghost tiny" data-act="add-line">+ Add another line</button>
          <button type="button" class="btn ghost tiny" data-act="balance">Balance it for me</button>
        </div>
        <div class="totals">
          <span>Debit total: <strong data-tot="d">0.00</strong></span>
          <span>Credit total: <strong data-tot="c">0.00</strong></span>
          <span class="badge" data-tot="status"></span>
        </div>
      </div>

      <div class="field">
        <label for="${kind}-comment">${adj ? 'Why is this needed?' : 'Note (optional)'} ${adj ? '<span class="req">*</span>' : ''}</label>
        <textarea id="${kind}-comment" name="comment" rows="2" maxlength="300"
          placeholder="${adj ? 'e.g. A count shows ₱500 of supplies were used.' : 'A receipt number or any reminder you like.'}"></textarea>
      </div>

      <div class="record-row">
        <input type="checkbox" id="${kind}-record" name="record" checked>
        <label for="${kind}-record">Count it in my books right away
          <small>Untick to save it as <b>Pending</b>. Pending entries wait on the side and are not added to your totals or reports until you press "Record now".</small></label>
      </div>

      <ul class="form-errors" role="alert" hidden></ul>
      <div class="form-actions">
        <button type="submit" class="btn primary" data-submit>${KINDS[kind].save}</button>
        <button type="button" class="btn ghost" data-act="clear">Start over</button>
      </div>
    </form>`;
  }

  function renderTemplates() {
    Object.keys(KINDS).forEach(kind => {
      const form = getForm(kind); if (!form) return;
      const have = TEMPLATES[kind].filter(t => accountByCode(t.dr) && accountByCode(t.cr));
      $('[data-tpls]', form).innerHTML = have.map(t =>
        `<button type="button" class="tpl${form.dataset.tpl === t.id ? ' on' : ''}" data-tpl="${t.id}">${esc(t.label)}</button>`).join('')
        + `<button type="button" class="tpl other${form.dataset.tpl ? '' : ' on'}" data-tpl="">Something else</button>`;
    });
  }

  function applyTemplate(form, tpl) {
    resetForm(form, true);
    form.desc.value = tpl.desc;
    const rows = $$('.line-row', form);
    rows[0].querySelector('[name=acct]').value = tpl.dr;
    rows[1].querySelector('[name=acct]').value = tpl.cr;
    if (tpl.why) form.comment.value = tpl.why;
    form.dataset.tpl = tpl.id;
    renderTemplates();
    rows[0].querySelector('[name=debit]').focus();
    updateTotals(form);
  }

  function balanceIt(form) {
    const rows = $$('.line-row', form);
    let d = 0, c = 0;
    rows.forEach(r => { d += Math.max(0, parseAmt(r.querySelector('[name=debit]').value) || 0); c += Math.max(0, parseAmt(r.querySelector('[name=credit]').value) || 0); });
    const diff = round2(d - c);
    if (!d && !c) { toast('Type an amount on one line first.', true); return; }
    if (!diff) { toast('Already balanced.'); return; }
    let row = rows.find(r => !parseAmt(r.querySelector('[name=debit]').value) && !parseAmt(r.querySelector('[name=credit]').value));
    if (!row) {
      form.querySelector('.line-rows').insertAdjacentHTML('beforeend', lineHTML());
      row = $$('.line-row', form).pop();
    }
    row.querySelector(diff > 0 ? '[name=credit]' : '[name=debit]').value = money(Math.abs(diff));
    updateTotals(form);
    const sel = row.querySelector('[name=acct]');
    if (!sel.value) { sel.focus(); toast('Now choose which account this line is for.'); }
  }

  /* ----- edit mode: the same form is reused to change an existing entry ----- */
  function setEditUI(form, entry) {
    const kind = form.dataset.kind;
    $('[data-edit-banner]', form).hidden = !entry;
    if (entry) $('[data-edit-title]', form).textContent = `“${entry.desc}”`;
    $('[data-tplwrap]', form).hidden = !!entry;
    $('[data-act=clear]', form).hidden = !!entry;
    $('[data-submit]', form).textContent = entry ? 'Save changes' : KINDS[kind].save;
    form.classList.toggle('editing', !!entry);
  }

  function cancelEdits() {
    $$('.entry-form').forEach(form => {
      if (!form.dataset.editId) return;
      delete form.dataset.editId;
      resetForm(form); setEditUI(form, null); renderTemplates();
    });
  }

  function beginEdit(id) {
    const en = state.entries.find(x => x.id === id);
    if (!en) return;
    cancelEdits();
    const form = getForm(en.kind);
    showTab(KINDS[en.kind].tab);
    resetForm(form);
    form.dataset.editId = en.id;
    form.date.value = en.date;
    form.desc.value = en.desc;
    form.comment.value = en.comment || '';
    form.record.checked = isRec(en);
    form.querySelector('.line-rows').innerHTML = en.lines.map(lineHTML).join('');
    $$('.line-row', form).forEach((row, i) => {
      const l = en.lines[i];
      row.querySelector('[name=acct]').value = l.acct;
      row.querySelector('[name=debit]').value = l.debit ? money(l.debit) : '';
      row.querySelector('[name=credit]').value = l.credit ? money(l.credit) : '';
    });
    setEditUI(form, en);
    updateTotals(form);
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.desc.focus();
  }

  function setupEntryForms() {
    Object.keys(KINDS).forEach(kind => {
      $(KINDS[kind].host).innerHTML = formHTML(kind);
      resetForm(getForm(kind));
    });

    document.addEventListener('input', e => {
      const el = e.target, form = el.closest('.entry-form');
      if (!form) return;
      if (el.matches('.amt')) {
        // only digits, commas and one decimal point (max 2 decimals)
        let v = el.value.replace(/[^\d.,]/g, '');
        const parts = v.split('.');
        if (parts.length > 1) v = parts[0] + '.' + parts.slice(1).join('').slice(0, 2);
        el.value = v;
        const row = el.closest('.line-row');
        // a line is either a debit or a credit, not both
        if (v) {
          const other = row.querySelector(el.name === 'debit' ? '[name=credit]' : '[name=debit]');
          if (other.value) { other.value = ''; other.classList.add('flash'); setTimeout(() => other.classList.remove('flash'), 600); }
        }
        // with an example chosen, copy the first debit to the second line's credit
        const rows = $$('.line-row', form);
        if (form.dataset.tpl) {
          if (el === rows[0].querySelector('[name=debit]')) rows[1].querySelector('[name=credit]').value = v;
          else if (el === rows[1].querySelector('[name=credit]')) { delete form.dataset.tpl; renderTemplates(); }
        }
      }
      el.classList.remove('invalid');
      updateTotals(form);
    });

    // Tidy amounts when leaving a field (1500 -> 1,500.00)
    document.addEventListener('focusout', e => {
      const form = e.target.closest && e.target.closest('.entry-form');
      if (!form || !e.target.matches('.amt')) return;
      $$('.amt', form).forEach(el => {
        if (!el.value) return;
        const n = parseAmt(el.value);
        el.value = Number.isNaN(n) || n <= 0 ? '' : money(n);
      });
      updateTotals(form);
    });

    document.addEventListener('change', e => { const f = e.target.closest('.entry-form'); if (f) updateTotals(f); });

    document.addEventListener('click', e => {
      const tplBtn = e.target.closest('.entry-form .tpl');
      if (tplBtn) {
        const form = tplBtn.closest('.entry-form');
        const tpl = TEMPLATES[form.dataset.kind].find(t => t.id === tplBtn.dataset.tpl);
        if (tpl) applyTemplate(form, tpl); else { resetForm(form, true); renderTemplates(); }
        return;
      }
      const btn = e.target.closest('.entry-form [data-act]');
      if (!btn) return;
      const form = btn.closest('.entry-form');
      const act = btn.dataset.act;
      if (act === 'add-line') {
        form.querySelector('.line-rows').insertAdjacentHTML('beforeend', lineHTML());
        form.querySelector('.line-rows .line-row:last-child select').focus();
      } else if (act === 'remove-line') {
        if ($$('.line-row', form).length <= 2) { toast('An entry needs at least two lines.', true); return; }
        btn.closest('.line-row').remove();
        updateTotals(form);
      } else if (act === 'balance') {
        balanceIt(form);
      } else if (act === 'clear') {
        resetForm(form); renderTemplates();
      } else if (act === 'cancel-edit') {
        cancelEdits();
      }
    });

    document.addEventListener('submit', e => {
      const form = e.target.closest('.entry-form');
      if (!form) return;
      e.preventDefault();
      submitEntry(form);
    });
  }

  const getForm = kind => $(`.entry-form[data-kind="${kind}"]`);

  function resetForm(form, keepDate) {
    const date = form.date.value;
    form.reset();
    delete form.dataset.tpl;
    $$('.invalid', form).forEach(x => x.classList.remove('invalid'));
    form.querySelector('.line-rows').innerHTML = lineHTML() + lineHTML();
    const errs = form.querySelector('.form-errors'); errs.hidden = true; errs.innerHTML = '';
    setFormDate(form, keepDate ? date : '');
    updateTotals(form);
  }

  function setFormDate(form, preferred) {
    const p = period();
    form.date.min = p.start; form.date.max = p.end;
    let v = preferred || form.date.value;
    if (!v || v < p.start || v > p.end) { const t = todayISO(); v = t >= p.start && t <= p.end ? t : p.start; }
    form.date.value = v;
  }

  function updateTotals(form) {
    let d = 0, c = 0;
    const eff = [];
    $$('.line-row', form).forEach(r => {
      const code = r.querySelector('[name=acct]').value;
      const dv = parseAmt(r.querySelector('[name=debit]').value);
      const cv = parseAmt(r.querySelector('[name=credit]').value);
      if (dv > 0) d += dv;
      if (cv > 0) c += cv;
      const a = code && accountByCode(code);
      if (a && ((dv > 0) !== (cv > 0))) {
        const amt = dv > 0 ? dv : cv;
        const natural = NORMAL[a.type] === 'Debit' ? dv > 0 : cv > 0;
        const up = a.normal === NORMAL[a.type] ? natural : !natural;
        eff.push(`<span class="${up ? 'up' : 'down'}">${esc(a.name)} goes ${up ? 'up ▲' : 'down ▼'} by ${CUR}${money(amt)}</span>`);
      }
    });
    d = round2(d); c = round2(c);
    $('[data-tot=d]', form).textContent = money(d);
    $('[data-tot=c]', form).textContent = money(c);
    const s = $('[data-tot=status]', form);
    if (!d && !c) { s.textContent = 'Type an amount to begin'; s.style.color = 'var(--muted)'; }
    else if (d === c) { s.textContent = '✓ Balanced'; s.style.color = 'var(--good)'; }
    else { s.textContent = `✕ Off by ${money(Math.abs(d - c))}`; s.style.color = 'var(--bad)'; }
    const pv = $('[data-preview]', form);
    pv.hidden = !eff.length;
    pv.innerHTML = eff.length ? '<b>In plain words:</b> ' + eff.join(' · ') : '';
  }

  async function submitEntry(form) {
    const kind = form.dataset.kind;
    const adj = kind === 'adjustment';
    const editId = form.dataset.editId || null;
    const prev = editId ? state.entries.find(x => x.id === editId) : null;
    if (editId && !prev) { cancelEdits(); toast('That entry no longer exists, so nothing was changed.', true); return; }
    const errors = [];
    $$('.invalid', form).forEach(x => x.classList.remove('invalid'));
    const bad = (el, msg) => { if (el) el.classList.add('invalid'); errors.push({ el, msg }); };

    const date = form.date.value;
    const p = period();
    if (!date) bad(form.date, 'Choose a date.');
    else if (date < p.start || date > p.end) bad(form.date, `The date must be between ${fmtDate(p.start)} and ${fmtDate(p.end)}. That is your working year.`);

    const desc = form.desc.value.trim().replace(/\s+/g, ' ');
    const comment = form.comment.value.trim();
    if (desc.length < 3) bad(form.desc, adj ? 'Give it a short title (at least 3 letters).' : 'Say what happened (at least 3 letters).');
    if (adj && comment.length < 5) bad(form.comment, 'Please write why this adjusting entry is needed (at least 5 letters).');

    const lines = [];
    $$('.line-row', form).forEach((row, i) => {
      const sel = row.querySelector('[name=acct]');
      const dEl = row.querySelector('[name=debit]');
      const cEl = row.querySelector('[name=credit]');
      if (!(sel.value || dEl.value.trim() || cEl.value.trim())) return; // ignore blank lines
      const n = i + 1;
      const d = parseAmt(dEl.value), c = parseAmt(cEl.value);
      if (!sel.value) bad(sel, `Line ${n}: choose an account.`);
      if (Number.isNaN(d) || Number.isNaN(c)) { bad(Number.isNaN(d) ? dEl : cEl, `Line ${n}: that amount is not a number.`); return; }
      if (d > 0 && c > 0) bad(dEl, `Line ${n}: use Debit or Credit, not both.`);
      else if (d <= 0 && c <= 0) bad(dEl, `Line ${n}: type an amount bigger than zero.`);
      else if (Math.max(d, c) > 999999999999) bad(dEl, `Line ${n}: that amount is too big.`);
      lines.push({ acct: sel.value, debit: round2(Math.max(d, 0)), credit: round2(Math.max(c, 0)) });
    });

    if (lines.length < 2) bad(null, 'Use at least two lines (for example one debit and one credit).');
    const totalD = round2(lines.reduce((s, l) => s + l.debit, 0));
    const totalC = round2(lines.reduce((s, l) => s + l.credit, 0));
    if (lines.length >= 2) {
      if (totalD === 0 || totalC === 0) bad(null, 'You need at least one debit and one credit.');
      else if (totalD !== totalC) bad(null, `Debits (${money(totalD)}) and credits (${money(totalC)}) must be equal. They are off by ${money(Math.abs(totalD - totalC))}. Tip: press "Balance it for me".`);
    }

    const box = form.querySelector('.form-errors');
    if (errors.length) {
      box.innerHTML = errors.map(x => `<li>${esc(x.msg)}</li>`).join('');
      box.hidden = false;
      const first = errors.find(x => x.el);
      (first ? first.el : box).focus && (first ? first.el : box).focus();
      return;
    }
    box.hidden = true;

    const status = form.record.checked ? 'recorded' : 'pending';
    const noun = adj ? 'Adjusting entry' : 'Transaction';
    if (prev) {
      const entry = { ...prev, status, date, desc, comment, lines };
      if (!(await guarded(form.querySelector('[type=submit]'), () => store.updateEntry(entry, prev)))) return;
      state.entries[state.entries.indexOf(prev)] = entry;
      save();
      cancelEdits();
      renderAll();
      toast(`${noun} updated.`);
      return;
    }
    const entry = { id: uid(), kind, status, date, desc, comment, lines };
    if (!(await guarded(form.querySelector('[type=submit]'), () => store.addEntry(entry)))) return;
    state.entries.push(entry);
    save();
    resetForm(form, true); renderTemplates();
    renderAll();
    toast(status === 'pending'
      ? 'Saved as pending. Press "Record now" when you are ready to count it.'
      : `${noun} recorded. Your totals are updated.`);
  }

  /* ---------- Entry lists (Transactions and Adjusting Entries pages) ---------- */
  function renderEntryList(kind) {
    const cfgK = KINDS[kind];
    const all = state.entries.filter(e => e.kind === kind);
    const inP = all.map((e, i) => ({ e, i })).filter(x => inPeriod(x.e.date))
      .sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i).map(x => x.e);
    const outside = all.length - inP.length;
    $(cfgK.count).textContent = inP.length;

    let html = inP.length ? inP.map(e => {
      const rows = [...e.lines].sort((a, b) => (b.debit > 0) - (a.debit > 0)).map(l => {
        const a = accountByCode(l.acct);
        const nm = a ? `${esc(a.code)} · ${esc(a.name)}` : `${esc(l.acct)} (removed account)`;
        return `<tr><td class="${l.credit > 0 ? 'indent' : ''}">${nm}</td><td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td></tr>`;
      }).join('');
      const total = money(e.lines.reduce((s, l) => s + l.debit, 0));
      const rec = isRec(e);
      return `<div class="entry${rec ? '' : ' pending'}">
        <div class="entry-top">
          <div><div class="entry-title">${esc(e.desc)}</div>
            <div class="entry-date"><span>${fmtDate(e.date)}</span><span>${CUR}${total}</span>
              <span class="sbadge ${rec ? 'rec' : 'pen'}">${rec ? 'Recorded' : 'Pending'}</span></div></div>
          <div class="entry-actions">
            ${rec ? '' : `<button class="btn primary tiny" data-record-entry="${e.id}">Record now</button>`}
            <button class="link-edit" data-edit-entry="${e.id}">Edit</button>
            <button class="link-danger" data-del-entry="${e.id}">Delete</button>
          </div>
        </div>
        <table><thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${rows}</tbody></table>
        ${e.comment ? `<div class="entry-comment"><strong>${kind === 'adjustment' ? 'Why' : 'Note'}:</strong> ${esc(e.comment)}</div>` : ''}
      </div>`;
    }).join('') : `<div class="empty">No ${cfgK.noun}s in this year yet. Use the form above to add your first one.</div>`;

    if (outside) html += `<div class="outside-note">${outside} ${cfgK.noun}${outside > 1 ? 's are' : ' is'} in a different year and hidden. Change the year to see ${outside > 1 ? 'them' : 'it'}.</div>`;
    $(cfgK.list).innerHTML = html;
  }

  function setupEntryLists() {
    document.addEventListener('click', async e => {
      const ed = e.target.closest('[data-edit-entry]');
      if (ed) { beginEdit(ed.dataset.editEntry); return; }
      const del = e.target.closest('[data-del-entry]');
      if (del) {
        const entry = state.entries.find(x => x.id === del.dataset.delEntry);
        if (!entry || !confirm(`Delete "${entry.desc}"? This cannot be undone.`)) return;
        if (!(await guarded(del, () => store.removeEntry(entry.id)))) return;
        $$('.entry-form').forEach(f => { if (f.dataset.editId === entry.id) cancelEdits(); });
        state.entries = state.entries.filter(x => x.id !== entry.id);
        save(); renderAll(); toast('Deleted.');
        return;
      }
      const rec = e.target.closest('[data-record-entry]');
      if (rec) {
        const entry = state.entries.find(x => x.id === rec.dataset.recordEntry);
        if (!entry) return;
        if (!(await guarded(rec, () => store.setStatus(entry.id, 'recorded')))) return;
        entry.status = 'recorded';
        save(); renderAll(); toast('Recorded. It now counts in your totals and reports.');
      }
    });
  }

  /* =========================================================
     3. TRIAL BALANCE and ADJUSTED TRIAL BALANCE
     (recorded entries only; they update by themselves)
     ========================================================= */
  function computeTrial() {
    const rows = new Map(state.accounts.map(a => [a.code, { a, ud: 0, uc: 0, ad: 0, ac: 0, used: false }]));
    state.entries.filter(e => inPeriod(e.date) && isRec(e)).forEach(e => {
      e.lines.forEach(l => {
        const r = rows.get(l.acct);
        if (!r) return;
        r.used = true;
        if (e.kind === 'adjustment') { r.ad += l.debit; r.ac += l.credit; }
        else { r.ud += l.debit; r.uc += l.credit; }
      });
    });
    return [...rows.values()].sort((a, b) => byCode(a.a, b.a));
  }

  const side = net => ({ d: net > 0 ? round2(net) : 0, c: net < 0 ? round2(-net) : 0 });
  const cell = n => (n ? money(n) : '');
  // balance after adjustments, debit-positive
  const adjNet = r => round2(r.ud + r.ad - r.uc - r.ac);

  function trialSummary(showAll) {
    const t = { ud: 0, uc: 0, ad: 0, ac: 0, jd: 0, jc: 0 };
    const rows = [];
    computeTrial().forEach(r => {
      if (!showAll && !r.used) return;
      const u = side(round2(r.ud - r.uc));
      const j = side(adjNet(r));
      t.ud += u.d; t.uc += u.c; t.ad += r.ad; t.ac += r.ac; t.jd += j.d; t.jc += j.c;
      rows.push({ r, u, j });
    });
    Object.keys(t).forEach(k => (t[k] = round2(t[k])));
    return { rows, t, any: rows.some(x => x.r.used), balanced: t.jd === t.jc && t.ud === t.uc };
  }

  const pendingInPeriod = () => state.entries.filter(e => inPeriod(e.date) && !isRec(e)).length;

  function renderTrial() {
    const { rows, t, any } = trialSummary($('#tbAll').checked);
    $('#tbBody').innerHTML = rows.length ? rows.map(({ r, u }) => `<tr>
        <td>${esc(r.a.code)}</td><td>${esc(r.a.name)}</td>
        <td class="num">${cell(u.d)}</td><td class="num">${cell(u.c)}</td></tr>`).join('')
      : `<tr><td colspan="4" class="empty">Nothing to add up yet. Record a transaction and it shows up here by itself.</td></tr>`;
    $('#tbFoot').innerHTML = rows.length ? `<tr><td colspan="2">TOTAL</td><td class="num">${money(t.ud)}</td><td class="num">${money(t.uc)}</td></tr>` : '';

    const s = $('#tbStatus');
    if (!any) { s.className = 'tb-status neutral'; s.textContent = 'No recorded activity in this year yet.'; }
    else if (t.ud === t.uc) { s.className = 'tb-status ok'; s.textContent = `Balanced. Both sides add up to ${CUR}${money(t.ud)}.`; }
    else { s.className = 'tb-status bad'; s.textContent = `Not balanced. Debits and credits differ by ${CUR}${money(Math.abs(t.ud - t.uc))}. Check your entries.`; }

    const pend = pendingInPeriod();
    const pn = $('#tbPending');
    pn.hidden = !pend;
    pn.textContent = pend ? `${pend} pending ${pend === 1 ? 'entry is' : 'entries are'} not counted yet. Record ${pend === 1 ? 'it' : 'them'} to include ${pend === 1 ? 'it' : 'them'}.` : '';
  }

  function renderAdjTrial() {
    const { rows, t, any, balanced } = trialSummary($('#atbAll').checked);
    $('#atbBody').innerHTML = rows.length ? rows.map(({ r, u, j }) => `<tr>
        <td>${esc(r.a.code)}</td><td>${esc(r.a.name)}</td>
        <td class="num">${cell(u.d)}</td><td class="num">${cell(u.c)}</td>
        <td class="num">${cell(round2(r.ad))}</td><td class="num">${cell(round2(r.ac))}</td>
        <td class="num">${cell(j.d)}</td><td class="num">${cell(j.c)}</td></tr>`).join('')
      : `<tr><td colspan="8" class="empty">Nothing to show yet.</td></tr>`;
    $('#atbFoot').innerHTML = rows.length ? `<tr><td colspan="2">TOTAL</td>
      <td class="num">${money(t.ud)}</td><td class="num">${money(t.uc)}</td>
      <td class="num">${money(t.ad)}</td><td class="num">${money(t.ac)}</td>
      <td class="num">${money(t.jd)}</td><td class="num">${money(t.jc)}</td></tr>` : '';

    const s = $('#atbStatus');
    if (!any) { s.className = 'tb-status neutral'; s.textContent = 'No recorded activity in this year yet.'; }
    else if (balanced) { s.className = 'tb-status ok'; s.textContent = `Balanced before and after adjustments. After adjustments both sides add up to ${CUR}${money(t.jd)}.`; }
    else { s.className = 'tb-status bad'; s.textContent = `Not balanced. Before adjustments the difference is ${CUR}${money(Math.abs(t.ud - t.uc))}; after adjustments ${CUR}${money(Math.abs(t.jd - t.jc))}.`; }

    const adjs = state.entries.filter(e => e.kind === 'adjustment' && isRec(e) && inPeriod(e.date)).sort((a, b) => a.date.localeCompare(b.date));
    $('#atbComments').innerHTML = adjs.length ? adjs.map(e => `<div class="comment-item">
        <strong>${esc(e.desc)}</strong> <span class="muted">· ${fmtDate(e.date)} · ${CUR}${money(e.lines.reduce((s2, l) => s2 + l.debit, 0))}</span>
        <div>${esc(e.comment)}</div></div>`).join('')
      : `<p class="muted">No adjusting entries recorded in this year.</p>`;
  }

  /* =========================================================
     JOURNAL ENTRIES (recorded entries in date order)
     ========================================================= */
  function renderJournal() {
    const kind = $('#jrKind').value;
    const list = state.entries.map((e, i) => ({ e, i }))
      .filter(x => inPeriod(x.e.date) && isRec(x.e) && (!kind || x.e.kind === kind))
      .sort((a, b) => a.e.date.localeCompare(b.e.date) || a.i - b.i).map(x => x.e);
    let td = 0, tc = 0;
    const body = list.map(e => {
      const sorted = [...e.lines].sort((a, b) => (b.debit > 0) - (a.debit > 0));
      const rows = sorted.map((l, i) => {
        const a = accountByCode(l.acct);
        td += l.debit; tc += l.credit;
        return `<tr class="${i === 0 ? 'first' : ''}">
          <td class="date">${i === 0 ? fmtDate(e.date) : ''}</td>
          <td class="${l.credit > 0 ? 'indent' : ''}">${a ? esc(a.name) : esc(l.acct)}</td>
          <td class="ref">${esc(l.acct)}</td>
          <td class="num">${l.debit ? money(l.debit) : ''}</td><td class="num">${l.credit ? money(l.credit) : ''}</td>
          <td class="actions no-print">${i === 0 ? `<button class="link-edit" data-edit-entry="${e.id}">Edit</button>` : ''}</td></tr>`;
      }).join('');
      const why = e.comment ? ` — ${esc(e.comment)}` : '';
      return rows + `<tr class="expl"><td></td><td colspan="5">${e.kind === 'adjustment' ? 'Adjusting entry: ' : ''}${esc(e.desc)}${why}</td></tr>`;
    }).join('');
    const pend = pendingInPeriod();
    $('#jrRoot').innerHTML = list.length
      ? `<div class="table-wrap"><table class="stmt jr"><thead><tr><th>Date</th><th>Account and explanation</th><th>Ref</th><th class="num">Debit</th><th class="num">Credit</th><th class="no-print"></th></tr></thead>
         <tbody>${body}</tbody>
         <tfoot><tr><td colspan="3">TOTAL</td><td class="num">${money(round2(td))}</td><td class="num">${money(round2(tc))}</td><td class="no-print"></td></tr></tfoot></table></div>`
      : `<div class="empty">No recorded entries to show for this year yet.</div>`;
    if (pend) $('#jrRoot').insertAdjacentHTML('beforeend', `<p class="muted small">${pend} pending ${pend === 1 ? 'entry is' : 'entries are'} not shown. Record ${pend === 1 ? 'it' : 'them'} on the Transactions or Adjusting Entries page.</p>`);
  }

  /* =========================================================
     FINANCIAL STATEMENTS (period activity, after adjustments)
     Beginning balances are not carried over from earlier years.
     ========================================================= */
  function statementData() {
    const rows = computeTrial().filter(r => r.used).map(r => ({ a: r.a, net: adjNet(r), r })).filter(x => x.net !== 0);
    const of = type => rows.filter(x => x.a.type === type);
    const revenue = of('Revenue').map(x => ({ a: x.a, amt: round2(-x.net) }));
    const expenses = of('Expense').map(x => ({ a: x.a, amt: x.net }));
    const totRev = round2(revenue.reduce((s, x) => s + x.amt, 0));
    const totExp = round2(expenses.reduce((s, x) => s + x.amt, 0));
    const equity = of('Equity').map(x => ({ a: x.a, net: x.net }));
    return { rows, of, revenue, expenses, totRev, totExp, net: round2(totRev - totExp), equity };
  }

  const R = {
    sec: t => `<tr class="sec"><td class="l" colspan="2">${esc(t)}</td></tr>`,
    item: (t, n, cls = 'item') => `<tr class="${cls}"><td class="l">${esc(t)}</td><td class="n">${fmtCur(n)}</td></tr>`,
    sub: (t, n) => `<tr class="sub"><td class="l">${esc(t)}</td><td class="n">${fmtCur(n)}</td></tr>`,
    grand: (t, n) => `<tr class="grand"><td class="l">${esc(t)}</td><td class="n">${fmtCur(n)}</td></tr>`,
    note: t => `<tr class="note"><td class="l" colspan="2">${esc(t)}</td></tr>`,
    wrap: body => `<div class="table-wrap"><table class="stmt rep"><tbody>${body}</tbody></table></div>`,
    empty: msg => `<div class="empty">${esc(msg)}</div>`,
    check: (ok, text) => `<div class="rep-check ${ok ? 'ok' : 'bad'}">${esc(text)}</div>`
  };
  const NOTE_BEGIN = 'This report covers the selected year only. Balances from earlier years are not carried in.';

  function renderIncome() {
    const s = statementData();
    if (!s.revenue.length && !s.expenses.length) { $('#incRoot').innerHTML = R.empty('Nothing to report yet. Record some revenue or expenses first.'); return; }
    let h = R.sec('Revenue');
    s.revenue.forEach(x => { h += R.item(x.a.name, x.amt); });
    h += R.sub('Total revenue', s.totRev);
    h += R.sec('Expenses');
    s.expenses.forEach(x => { h += R.item(x.a.name, x.amt); });
    h += R.sub('Total expenses', s.totExp);
    h += R.grand(s.net >= 0 ? 'Net income' : 'Net loss', s.net);
    $('#incRoot').innerHTML = R.wrap(h);
  }

  function equityParts(s) {
    const inv = s.equity.filter(x => x.a.normal === 'Credit').map(x => ({ a: x.a, amt: round2(-x.net) }));
    const draw = s.equity.filter(x => x.a.normal === 'Debit').map(x => ({ a: x.a, amt: x.net }));
    const totInv = round2(inv.reduce((t, x) => t + x.amt, 0));
    const totDraw = round2(draw.reduce((t, x) => t + x.amt, 0));
    return { inv, draw, totInv, totDraw, ending: round2(totInv + s.net - totDraw) };
  }

  function renderEquity() {
    const s = statementData(), q = equityParts(s);
    if (!s.equity.length && !s.revenue.length && !s.expenses.length) { $('#eqRoot').innerHTML = R.empty('Nothing to report yet.'); return; }
    let h = R.item('Owner’s equity, beginning of year', 0, 'sec');
    h += R.sec('Add');
    q.inv.forEach(x => { h += R.item(x.a.name, x.amt); });
    h += R.item(s.net >= 0 ? 'Net income for the year' : 'Net loss for the year', s.net);
    h += R.sub('Total additions', round2(q.totInv + s.net));
    if (q.draw.length) {
      h += R.sec('Less');
      q.draw.forEach(x => { h += R.item(x.a.name, x.amt); });
      h += R.sub('Total deductions', q.totDraw);
    }
    h += R.grand('Owner’s equity, end of year', q.ending);
    h += R.note(NOTE_BEGIN);
    $('#eqRoot').innerHTML = R.wrap(h);
  }

  function renderPosition() {
    const s = statementData(), q = equityParts(s);
    const assets = s.of('Asset').map(x => ({ a: x.a, amt: x.net }));
    const liabs = s.of('Liability').map(x => ({ a: x.a, amt: round2(-x.net) }));
    if (!s.rows.length) { $('#posRoot').innerHTML = R.empty('Nothing to report yet.'); return; }
    const tA = round2(assets.reduce((t, x) => t + x.amt, 0));
    const tL = round2(liabs.reduce((t, x) => t + x.amt, 0));
    let h = R.sec('Assets');
    assets.forEach(x => { h += R.item(x.a.normal === 'Credit' ? 'Less: ' + x.a.name : x.a.name, x.amt); });
    h += R.grand('Total assets', tA);
    h += R.sec('Liabilities');
    liabs.forEach(x => { h += R.item(x.a.name, x.amt); });
    h += R.sub('Total liabilities', tL);
    h += R.sec('Owner’s equity');
    h += R.item('Owner’s equity, end of year', q.ending);
    h += R.grand('Total liabilities and owner’s equity', round2(tL + q.ending));
    $('#posRoot').innerHTML = R.wrap(h) + (tA === round2(tL + q.ending)
      ? R.check(true, 'Balanced: assets equal liabilities plus owner’s equity.')
      : R.check(false, `Not balanced: assets are ${fmtCur(tA)} but liabilities plus equity are ${fmtCur(round2(tL + q.ending))}. Check your entries.`));
  }

  function renderCashFlow() {
    const s = statementData(), q = equityParts(s);
    if (!s.rows.length) { $('#cfRoot').innerHTML = R.empty('Nothing to report yet.'); return; }
    const isCash = a => a.type === 'Asset' && /\bcash\b/i.test(a.name);
    const isAccum = a => a.type === 'Asset' && /accumulated/i.test(a.name);
    const isFixed = a => a.type === 'Asset' && !isAccum(a) && !isCash(a) &&
      (/equipment|building|vehicle|land|furniture|machinery|property|computer|software|patent|investment|fixture|tools/i.test(a.name) || Number(a.code) >= 1500);
    const isLoan = a => a.type === 'Liability' && /loan|note|mortgage|bond|borrow/i.test(a.name);
    const change = (x, label) => ({ t: label, v: x });

    const cashNet = round2(s.rows.filter(x => isCash(x.a)).reduce((t, x) => t + x.net, 0));
    const op = [], inv = [], fin = [];
    s.rows.forEach(({ a, net }) => {
      if (isCash(a)) return;
      if (isAccum(a)) { op.push(change(round2(-net), `Add back: ${a.name} (non-cash)`)); return; }
      if (isFixed(a)) { inv.push(change(round2(-net), `${net > 0 ? 'Purchase of' : 'Sale of'} ${a.name}`)); return; }
      if (a.type === 'Asset') { op.push(change(round2(-net), `${a.name}: ${net > 0 ? 'increase' : 'decrease'}`)); return; }
      if (isLoan(a)) { fin.push(change(round2(-net), `${net < 0 ? 'Borrowed' : 'Repaid'}: ${a.name}`)); return; }
      if (a.type === 'Liability') { op.push(change(round2(-net), `${a.name}: ${net < 0 ? 'increase' : 'decrease'}`)); return; }
    });
    s.equity.forEach(x => fin.push(change(round2(-x.net), x.a.normal === 'Debit' ? `${x.a.name} (cash taken out)` : `${x.a.name} (cash put in)`)));
    const sum = arr => round2(arr.reduce((t, x) => t + x.v, 0));
    const tOp = round2(s.net + sum(op)), tInv = sum(inv), tFin = sum(fin);
    const total = round2(tOp + tInv + tFin);

    let h = R.sec('Cash flows from operating activities');
    h += R.item(s.net >= 0 ? 'Net income' : 'Net loss', s.net);
    op.filter(x => x.v !== 0).forEach(x => { h += R.item(x.t, x.v); });
    h += R.sub('Net cash from operating activities', tOp);
    h += R.sec('Cash flows from investing activities');
    inv.filter(x => x.v !== 0).forEach(x => { h += R.item(x.t, x.v); });
    if (!inv.some(x => x.v !== 0)) h += R.item('No investing activity', 0);
    h += R.sub('Net cash from investing activities', tInv);
    h += R.sec('Cash flows from financing activities');
    fin.filter(x => x.v !== 0).forEach(x => { h += R.item(x.t, x.v); });
    if (!fin.some(x => x.v !== 0)) h += R.item('No financing activity', 0);
    h += R.sub('Net cash from financing activities', tFin);
    h += R.grand('Net change in cash', total);
    h += R.item('Cash, beginning of year', 0);
    h += R.grand('Cash, end of year', total);
    h += R.note(NOTE_BEGIN + ' Prepared with the indirect method.');
    $('#cfRoot').innerHTML = R.wrap(h) + (total === cashNet
      ? R.check(true, `Matches your cash accounts: ${fmtCur(cashNet)}.`)
      : R.check(false, `Does not match your cash accounts (${fmtCur(cashNet)}). Check that your cash account name includes the word “Cash”.`));
  }

  /* =========================================================
     0. DASHBOARD (the overall picture, nothing more)
     ========================================================= */
  function dashData() {
    const inP = state.entries.filter(e => inPeriod(e.date));
    const rec = inP.filter(isRec).length;
    const { t, any, balanced } = trialSummary(false);
    const s = statementData();
    return {
      total: inP.length, rec, pen: inP.length - rec,
      orig: inP.filter(e => e.kind === 'transaction').length,
      adj: inP.filter(e => e.kind === 'adjustment').length,
      tb: { any, balanced, diff: round2(Math.abs(t.jd - t.jc) + Math.abs(t.ud - t.uc)) },
      revenue: s.totRev, expenses: s.totExp, net: s.net,
      pendingKinds: new Set(inP.filter(e => !isRec(e)).map(e => e.kind))
    };
  }

  function nextStep(d) {
    if (!state.accounts.length) return ['Start by adding the accounts your business uses.', 'accounts', 'Open Chart of Accounts'];
    if (!d.total) return ['Record your first transaction. It takes about 20 seconds.', 'transactions', 'Add a transaction'];
    if (d.pen) return [`You have ${d.pen} pending ${d.pen === 1 ? 'entry' : 'entries'}. Record ${d.pen === 1 ? 'it' : 'them'} so ${d.pen === 1 ? 'it counts' : 'they count'}.`, d.pendingKinds.has('transaction') ? 'transactions' : 'adjustments', 'Review pending'];
    if (!d.adj) return ['End of the period? Add adjusting entries such as supplies used or depreciation.', 'adjustments', 'Add an adjusting entry'];
    if (!d.tb.balanced) return ['Your trial balance is not balanced. Let us find out why.', 'trial', 'Open Trial Balance'];
    return ['Everything is recorded and balanced.', 'income', 'See the Income Statement'];
  }

  function donutSVG(rec, pen) {
    const r = 70, C = 2 * Math.PI * r, total = rec + pen;
    const seg = (len, off, color) => `<circle cx="95" cy="95" r="${r}" fill="none" stroke="${color}" stroke-width="24" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 95 95)"/>`;
    let s = `<svg viewBox="0 0 190 190" aria-hidden="true"><circle cx="95" cy="95" r="${r}" fill="none" stroke="#E3DDD8" stroke-width="24"/>`;
    if (total) {
      const gap = rec && pen ? 3 : 0;
      const recLen = Math.max(0, C * rec / total - gap), penLen = Math.max(0, C * pen / total - gap);
      if (rec) s += seg(recLen, 0, '#892C46');
      if (pen) s += seg(penLen, C * rec / total, '#B59E8D');
    }
    return s + '</svg>';
  }

  function renderDashboard() {
    $('#dashPeriod').textContent = period().label;
    const d = dashData();
    const [text, goto, cta] = nextStep(d);
    const profit = d.net >= 0;
    const pct = d.total ? Math.round(d.rec / d.total * 100) : 0;
    const tile = (label, value, hint, cls = '') => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value ${cls}">${value}</div><div class="tile-hint">${hint}</div></div>`;
    const tbV = !d.tb.any ? 'Nothing yet' : d.tb.balanced ? 'Balanced' : 'Not balanced';
    const stampCls = !d.tb.any ? '' : d.tb.balanced ? 'ok' : 'bad';
    $('#dashRoot').innerHTML = `
      <div class="dash-grid">
        <div class="hero-net${profit ? '' : ' loss'}">
          <div class="hero-label">Net income</div>
          <div class="hero-value">${fmtCur(d.net)}</div>
          <div class="hero-sub"><span class="hero-chip">${profit ? 'Profit' : 'Loss'}</span>Revenue ${fmtCur(d.revenue)} − Expenses ${fmtCur(d.expenses)}</div>
        </div>

        <aside class="piso-card">
          <div class="bubble">
            <div class="bubble-name">Piso says</div>
            <p class="bubble-t">${esc(text)}</p>
            <button class="btn primary tiny" data-goto="${goto}">${esc(cta)}</button>
          </div>
          <svg class="piso" role="img" aria-label="Piso, the squirrel mascot, holding a calculator"><use href="#piso"/></svg>
        </aside>

        <div class="ticker">
          ${tile('Total transactions', d.total, 'Everything you entered')}
          ${tile('Recorded', d.rec, 'Counted in your books', 'rec')}
          ${tile('Pending', d.pen, 'Saved, not counted yet', 'pend')}
          ${tile('Original journal entries', d.orig, 'Everyday money activity')}
          ${tile('Adjusting entries', d.adj, 'End-of-period fix-ups')}
        </div>

        <div class="card donut-card">
          <div class="donut" role="img" aria-label="${d.rec} recorded and ${d.pen} pending out of ${d.total} entries">
            ${donutSVG(d.rec, d.pen)}
            <div class="center-t"><b>${d.total ? pct + '%' : '—'}</b><span>${d.total ? 'recorded' : 'no entries'}</span></div>
          </div>
          <div>
            <h3>Recorded vs. pending</h3>
            <p class="muted">How many of your entries are already counted in your books.</p>
            <div class="legend">
              <div><i class="sw-rec"></i>Recorded: ${d.rec} (${pct}%)</div>
              <div><i class="sw-pen"></i>Pending: ${d.pen} (${d.total ? 100 - pct : 0}%)</div>
            </div>
          </div>
        </div>

        <div class="tb-stamp ${stampCls}">
          <div class="tile-label">Trial balance status</div>
          <div class="v">${tbV}</div>
          <div class="tile-hint">${d.tb.any ? (d.tb.balanced ? 'Debits equal credits' : 'Off by ' + CUR + money(d.tb.diff)) : 'Record something to see it'}</div>
        </div>
      </div>`;
  }

  /* =========================================================
     Sample data, reset, header buttons, guide
     ========================================================= */
  async function loadSample() {
    if (state.entries.length && !confirm('This replaces your current accounts and entries with example data. Continue?')) return;
    cancelEdits();
    const next = freshState();
    next.settings = state.settings;
    const p = period();
    const T = (n, desc, lines, kind = 'transaction', comment = '', status = 'recorded') =>
      next.entries.push({ id: uid(), kind, status, date: addDays(p.start, n), desc, comment, lines: lines.map(([acct, debit, credit]) => ({ acct, debit, credit })) });
    T(1, 'Owner invested cash to start the business', [['1000', 50000, 0], ['3000', 0, 50000]]);
    T(3, 'Bought equipment for cash', [['1500', 12000, 0], ['1000', 0, 12000]]);
    T(5, 'Bought supplies on account', [['1200', 800, 0], ['2000', 0, 800]]);
    T(12, 'Earned service revenue (cash)', [['1000', 9500, 0], ['4000', 0, 9500]]);
    T(14, 'Paid monthly rent', [['5100', 2000, 0], ['1000', 0, 2000]]);
    T(33, 'Billed a customer on account', [['1100', 3200, 0], ['4000', 0, 3200]]);
    T(40, 'Paid monthly rent', [['5100', 2000, 0], ['1000', 0, 2000]]);
    T(45, 'Earned service revenue (cash)', [['1000', 7200, 0], ['4000', 0, 7200]]);
    T(55, 'Paid utilities', [['5200', 650, 0], ['1000', 0, 650]]);
    T(64, 'Paid staff salaries', [['5000', 4500, 0], ['1000', 0, 4500]]);
    T(75, 'Earned service revenue (cash)', [['1000', 11800, 0], ['4000', 0, 11800]]);
    T(80, 'Paid monthly rent', [['5100', 2000, 0], ['1000', 0, 2000]]);
    T(92, 'Customer paid the amount billed earlier', [['1000', 3200, 0], ['1100', 0, 3200]]);
    T(105, 'Earned service revenue (cash)', [['1000', 8900, 0], ['4000', 0, 8900]]);
    T(110, 'Paid insurance in advance', [['1300', 2400, 0], ['1000', 0, 2400]]);
    T(120, 'Paid staff salaries', [['5000', 4500, 0], ['1000', 0, 4500]]);
    T(135, 'Earned service revenue (cash)', [['1000', 13500, 0], ['4000', 0, 13500]]);
    T(140, 'Paid utilities', [['5200', 720, 0], ['1000', 0, 720]], 'transaction', 'Waiting for the receipt before counting it.', 'pending');
    T(150, 'Paid monthly rent', [['5100', 2000, 0], ['1000', 0, 2000]]);
    T(150, 'Supplies used', [['5300', 500, 0], ['1200', 0, 500]], 'adjustment', 'A count shows 500 of supplies were used up during the period.');
    T(150, 'Record depreciation on equipment', [['5500', 200, 0], ['1590', 0, 200]], 'adjustment', 'Equipment loses value a little every period. This is that amount.');
    T(150, 'Insurance used up', [['5400', 400, 0], ['1300', 0, 400]], 'adjustment', 'Part of the prepaid insurance has expired, so it is now an expense.');
    if (!(await guarded($('#btnSample'), () => store.replaceAll(next.accounts, next.entries)))) return;
    state = next;
    save(); renderAll(); showTab('dashboard');
    toast('Example data loaded. This is what a finished set of books looks like.');
  }

  function setupHeader() {
    $('#btnSample').addEventListener('click', loadSample);
    $('#btnReset').addEventListener('click', async () => {
      if (!confirm('Delete ALL accounts, transactions and adjusting entries and start over?')) return;
      cancelEdits();
      const fresh = freshState();
      fresh.settings = state.settings;
      if (!(await guarded($('#btnReset'), () => store.replaceAll(fresh.accounts, [])))) return;
      state = fresh; save(); renderAll(); toast('Fresh start.');
    });
    $$('[data-print]').forEach(b => b.addEventListener('click', () => window.print()));
    $('#tbAll').addEventListener('change', renderTrial);
    $('#atbAll').addEventListener('change', renderAdjTrial);
    $('#jrKind').addEventListener('change', renderJournal);
    $('#dbStatus').addEventListener('click', () => openDbWizard());
    $('#menuBtn').addEventListener('click', () => (document.body.classList.contains('nav-open') ? closeMenu() : openMenu()));
    $('#scrim').addEventListener('click', closeMenu);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

    const guide = $('#guide');
    try { if (localStorage.getItem(GUIDE_KEY)) guide.hidden = true; } catch (e) { /* ignore */ }
    $('#guideClose').addEventListener('click', () => {
      guide.hidden = true;
      try { localStorage.setItem(GUIDE_KEY, '1'); } catch (e) { /* ignore */ }
    });
  }

  /* ---------- Render everything ---------- */
  function refreshAccountSelects() {
    $$('select[name=acct]').forEach(sel => {
      const v = sel.value;
      sel.innerHTML = acctOptions();
      if ([...sel.options].some(o => o.value === v)) sel.value = v;
    });
  }

  function renderAll() {
    renderPeriodBar();
    fillDocHeads();
    $$('.entry-form').forEach(f => setFormDate(f));
    refreshAccountSelects();
    renderTemplates();
    renderAccounts();
    renderEntryList('transaction');
    renderEntryList('adjustment');
    renderJournal();
    renderTrial();
    renderAdjTrial();
    renderIncome();
    renderEquity();
    renderPosition();
    renderCashFlow();
    renderDashboard();
    $$('.entry-form').forEach(updateTotals);
  }

  /* ---------- Start ---------- */
  document.addEventListener('DOMContentLoaded', async () => {
    setupPeriodBar();
    setupTabs();
    setupAccounts();
    setupEntryForms();
    setupEntryLists();
    setupHeader();

    if (useDB) {
      setDbStatus('loading');
      try {
        let data = await store.load();
        if (!data.accounts.length && !data.entries.length) {
          // Brand-new database with no starter accounts: add the common ones so the app is usable straight away
          await store.replaceAll(defaultAccounts(), []);
          data = await store.load();
          toast('We added the starter accounts to your new database.');
        }
        state.accounts = data.accounts;
        state.entries = data.entries;
        setDbStatus('ok');
      } catch (err) {
        state.accounts = []; state.entries = [];
        const why = explainErr(err);
        setDbStatus('error', why.msg);
        renderAll();
        openDbWizard(why.msg);
        return;
      }
    } else {
      setDbStatus('local');
      if (cfg && !hasSdk) toast("The online database helper didn't load. Check your internet connection, then refresh.", true);
    }
    $('#accountForm').normal.value = NORMAL[$('#accountForm').type.value];
    renderAll();
  });
})();