/* Livro Caixa CONSONORTE — front estático; dados no Supabase (supabase/schema.sql). */
(() => {
  'use strict';
  const cfg = window.LC_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  /* ---------- utilidades ---------- */
  const fmt = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (c) => fmt.format(c / 100);
  const MONTHS = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
  const pad = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const ymLabel = (ym) => { const [y, m] = ym.split('-'); return MONTHS[+m - 1] + ' de ' + y; };
  const shiftYM = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + pad(m); };
  const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const brDate = (iso) => iso.split('-').reverse().join('/');

  function parseValor(s) {
    s = String(s || '').trim().replace(/\s|R\$/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
    const n = Number(s);
    return isFinite(n) ? Math.round(n * 100) : NaN;
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } },
  };
  function toast(msg, isErr) {
    const t = $('toast'); t.textContent = msg; t.classList.toggle('err', !!isErr); t.classList.add('on');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), isErr ? 4200 : 2600);
  }
  function banner(msg, isErr) {
    const b = $('banner'); if (!msg) { b.hidden = true; return; }
    b.textContent = msg; b.classList.toggle('err', !!isErr); b.hidden = false;
  }
  const errMsg = (e) => {
    const m = (e && (e.message || e.error_description)) || String(e || '');
    if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/Email not confirmed/i.test(m)) return 'E-mail ainda não confirmado. Peça ao administrador para confirmar o usuário.';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
    if (/row-level security|permission denied/i.test(m)) return 'Seu usuário não tem permissão para esta operação.';
    return m || 'Erro inesperado.';
  };

  /* ---------- estado ---------- */
  const S = {
    contas: [], ACC: {}, banks: [],
    lanc: [], loaded: false, loading: false,
    conta: (() => { const v = store.get('lc.conta'); return v === 'all' ? 'all' : (v ? +v : 5); })(),
    ym: todayISO().slice(0, 7),
    editId: null, confirmId: null, user: null,
  };

  if (!cfg.url || !cfg.anonKey || !window.supabase) {
    $('boot').hidden = true;
    $('login').hidden = false;
    $('loginErr').textContent = !window.supabase
      ? 'Não foi possível carregar a biblioteca do Supabase. Verifique a conexão e recarregue a página.'
      : 'Sistema ainda não configurado: preencha a URL e a anon key do Supabase em js/config.js.';
    $('loginErr').hidden = false;
    $('loginBtn').disabled = true;
    return;
  }
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey);

  /* ---------- dados ---------- */
  async function loadContas() {
    const { data, error } = await sb.from('lc_contas').select('id,banco_codigo,banco_nome,numero,descricao,ordem').eq('ativo', true).order('ordem');
    if (error) throw error;
    S.contas = data.map((c) => ({ id: c.id, num: c.numero, name: c.descricao, bank: c.banco_codigo, bankName: c.banco_nome }));
    S.ACC = Object.fromEntries(S.contas.map((a) => [a.id, a]));
    S.banks = [];
    for (const a of S.contas) {
      let b = S.banks.find((x) => x.code === a.bank);
      if (!b) { b = { code: a.bank, name: a.bankName, ids: [] }; S.banks.push(b); }
      b.ids.push(a.id);
    }
    if (S.conta !== 'all' && !S.ACC[S.conta]) S.conta = S.contas.length ? S.contas[0].id : 'all';
    buildSelects();
  }

  let loadSeq = 0;
  async function loadMonth() {
    const seq = ++loadSeq;
    S.loading = true;
    if (!S.loaded) renderSheet();
    const ym = S.ym;
    const { data, error } = await sb.from('lc_lancamentos')
      .select('id,conta_id,data,historico,tipo,valor,criado_em')
      .gte('data', ym + '-01').lte('data', ym + '-' + pad(lastDay(ym)))
      .order('data').order('criado_em');
    if (seq !== loadSeq) return;
    S.loading = false;
    if (error) { S.loaded = true; banner('Não foi possível carregar os lançamentos: ' + errMsg(error), true); render(); return; }
    S.lanc = data.map((x) => ({
      id: x.id, conta: +x.conta_id, data: String(x.data).slice(0, 10), hist: x.historico || '',
      tipo: x.tipo === 'S' ? 'S' : 'E', valor: Math.round(Number(x.valor) * 100), criadoEm: x.criado_em,
    }));
    S.loaded = true;
    if (!$('banner').classList.contains('err') || /carregar os lançamentos/.test($('banner').textContent)) banner('');
    render();
  }

  let rtChannel = null, rtTimer = null;
  function subscribeRealtime() {
    if (rtChannel) return;
    rtChannel = sb.channel('lc-lancamentos')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lc_lancamentos' }, () => {
        clearTimeout(rtTimer); rtTimer = setTimeout(loadMonth, 400);
      })
      .subscribe();
  }

  /* ---------- cálculos do mês ---------- */
  function monthEntries(code) {
    return S.lanc.filter((e) => code === 'all' || e.conta === code);
  }
  function totals(list) {
    let tin = 0, tout = 0;
    for (const e of list) { if (e.tipo === 'E') tin += e.valor; else tout += e.valor; }
    return { tin, tout, dif: tin - tout };
  }

  /* ---------- render ---------- */
  function buildSelects() {
    const sel = $('contaSel'), f = $('fConta');
    sel.textContent = ''; f.textContent = '';
    sel.add(new Option('Todas as contas (consolidado)', 'all'));
    for (const b of S.banks) {
      const g = document.createElement('optgroup'); g.label = b.code + ' · ' + b.name;
      const g2 = document.createElement('optgroup'); g2.label = b.name;
      for (const id of b.ids) {
        const a = S.ACC[id], txt = id + ' · ' + a.num + ' — ' + a.name;
        g.appendChild(new Option(txt, String(id))); g2.appendChild(new Option(txt, String(id)));
      }
      sel.appendChild(g); f.appendChild(g2);
    }
  }

  function netClass(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero'; }
  function netText(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n)); }

  function accButton(id, code, name, list) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'acc';
    btn.setAttribute('aria-current', String(S.conta === id));
    const t = totals(list);
    const c = document.createElement('span'); c.className = 'code'; c.textContent = code;
    const n = document.createElement('span'); n.className = 'name'; n.textContent = name;
    const m = document.createElement('span'); m.className = 'meta';
    const cnt = document.createElement('span');
    cnt.textContent = list.length ? list.length + (list.length === 1 ? ' lançamento' : ' lançamentos') : 'sem lançamentos';
    const net = document.createElement('span'); net.className = 'net ' + netClass(t.dif);
    net.textContent = list.length ? netText(t.dif) : '—';
    m.append(cnt, net); btn.append(c, n, m);
    btn.addEventListener('click', () => selectConta(id));
    return btn;
  }

  function renderSide() {
    const list = $('accList'); list.textContent = '';
    list.appendChild(accButton('all', 'Σ', 'Todas as contas (consolidado)', S.lanc));
    for (const b of S.banks) {
      const h = document.createElement('div'); h.className = 'bank'; h.textContent = b.code + ' · ' + b.name;
      list.appendChild(h);
      for (const id of b.ids) {
        const a = S.ACC[id];
        list.appendChild(accButton(id, String(id), a.num + ' — ' + a.name, monthEntries(id)));
      }
    }
    $('contaSel').value = String(S.conta);
  }

  function td(cls, txt) { const c = document.createElement('td'); c.className = cls; c.textContent = txt; return c; }
  function stateRow(title, text) {
    const tr = document.createElement('tr'); tr.className = 'state';
    const c = document.createElement('td'); c.colSpan = 5;
    if (title) { const s = document.createElement('strong'); s.textContent = title; c.appendChild(s); }
    c.appendChild(document.createTextNode(text)); tr.appendChild(c); return tr;
  }

  function renderSheet() {
    const all = S.conta === 'all';
    const a = all ? null : S.ACC[S.conta];
    const h = $('hAcct'); h.textContent = '';
    if (all) h.textContent = 'Todas as contas';
    else if (a) {
      h.appendChild(document.createTextNode('Conta ' + a.id));
      const s = document.createElement('span'); s.className = 'acc-num'; s.textContent = a.num; h.appendChild(s);
    }
    $('hSub').textContent = all ? 'Consolidado das ' + S.contas.length + ' contas bancárias' : a ? a.name + ' · ' + a.bank + ' ' + a.bankName : '';
    $('hMonth').textContent = ymLabel(S.ym).replace(/^./, (c) => c.toUpperCase());
    $('ymInput').value = S.ym;
    $('fContaWrap').hidden = !all;
    $('entryForm').classList.toggle('with-acc', all);

    const tb = $('rows'); tb.textContent = '';
    const ents = monthEntries(S.conta);
    if (!S.loaded) tb.appendChild(stateRow('', 'Carregando lançamentos…'));
    else if (!ents.length) tb.appendChild(stateRow('Nenhum lançamento em ' + ymLabel(S.ym), 'Preencha data, histórico, tipo e valor acima e pressione Enter para lançar.'));

    for (const e of ents) {
      const tr = document.createElement('tr'); tr.className = 'row' + (S.editId === e.id ? ' is-editing' : '');
      const hist = document.createElement('td'); hist.className = 'hist';
      if (all) {
        const t = document.createElement('span'); t.className = 'acc-tag'; t.textContent = e.conta;
        t.title = S.ACC[e.conta] ? S.ACC[e.conta].num + ' — ' + S.ACC[e.conta].name : ''; hist.appendChild(t);
      }
      hist.appendChild(document.createTextNode(e.hist));
      const act = document.createElement('td'); act.className = 'act';
      const ed = document.createElement('button'); ed.type = 'button'; ed.textContent = 'Editar';
      ed.setAttribute('aria-label', 'Editar lançamento ' + e.hist);
      ed.addEventListener('click', () => startEdit(e));
      const del = document.createElement('button'); del.type = 'button';
      const conf = S.confirmId === e.id;
      del.className = conf ? 'confirm' : 'danger'; del.textContent = conf ? 'Confirmar exclusão' : 'Excluir';
      del.setAttribute('aria-label', (conf ? 'Confirmar exclusão de ' : 'Excluir lançamento ') + e.hist);
      del.addEventListener('click', () => askDelete(e));
      act.append(ed, del);
      tr.append(
        td('day', e.data.slice(8, 10)),
        hist,
        td('r in', e.tipo === 'E' ? money(e.valor) : ''),
        td('r out', e.tipo === 'S' ? money(e.valor) : ''),
        act
      );
      tb.appendChild(tr);
    }

    const t = totals(ents);
    const nE = ents.filter((e) => e.tipo === 'E').length, nS = ents.length - nE;
    const T = $('totals'); T.textContent = '';
    const tot = (cls, l, n, hint) => {
      const d = document.createElement('div'); d.className = 'tot ' + cls;
      const a1 = document.createElement('div'); a1.className = 'l'; a1.textContent = l;
      const a2 = document.createElement('div'); a2.className = 'n'; a2.textContent = n;
      const a3 = document.createElement('div'); a3.className = 'h'; a3.textContent = hint;
      d.append(a1, a2, a3); T.appendChild(d);
    };
    tot('in', 'Total de entradas', money(t.tin), nE + (nE === 1 ? ' lançamento' : ' lançamentos'));
    tot('out', 'Total de saídas', money(t.tout), nS + (nS === 1 ? ' lançamento' : ' lançamentos'));
    tot('dif', 'Entradas − saídas', netText(t.dif), 'Resultado de ' + ymLabel(S.ym));
  }

  function render() { renderSide(); renderSheet(); }

  /* ---------- formulário ---------- */
  function defaultDate() { const t = todayISO(); return t.slice(0, 7) === S.ym ? t : S.ym + '-01'; }
  function resetForm(keepDate) {
    S.editId = null;
    if (!keepDate || $('fData').value.slice(0, 7) !== S.ym) $('fData').value = defaultDate();
    $('fHist').value = ''; $('fValor').value = '';
    ['fData', 'fHist', 'fValor'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    $('saveBtn').textContent = 'Lançar'; $('cancelBtn').hidden = true; $('editNote').hidden = true;
    if (S.conta !== 'all') $('fConta').value = String(S.conta);
    else if (!$('fConta').value && S.contas.length) $('fConta').value = String(S.contas[0].id);
  }
  function startEdit(e) {
    S.editId = e.id; S.confirmId = null;
    $('fData').value = e.data; $('fHist').value = e.hist;
    $('fValor').value = fmt.format(e.valor / 100); $(e.tipo === 'E' ? 'tE' : 'tS').checked = true;
    $('fConta').value = String(e.conta);
    $('saveBtn').textContent = 'Salvar alteração'; $('cancelBtn').hidden = false;
    $('editNote').textContent = 'Editando lançamento de ' + brDate(e.data);
    $('editNote').hidden = false;
    renderSheet(); $('fHist').focus();
  }
  async function askDelete(e) {
    if (S.confirmId !== e.id) {
      S.confirmId = e.id; renderSheet();
      clearTimeout(askDelete._t);
      askDelete._t = setTimeout(() => { if (S.confirmId === e.id) { S.confirmId = null; renderSheet(); } }, 4000);
      return;
    }
    S.confirmId = null;
    const { error } = await sb.from('lc_lancamentos').delete().eq('id', e.id);
    if (error) { toast('Não foi possível excluir: ' + errMsg(error), true); renderSheet(); return; }
    S.lanc = S.lanc.filter((x) => x.id !== e.id);
    if (S.editId === e.id) resetForm(true);
    toast('Lançamento excluído.'); render();
  }

  function invalid(id, msg) { $(id).setAttribute('aria-invalid', 'true'); $(id).focus(); toast(msg, true); }

  $('entryForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ['fData', 'fHist', 'fValor'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    const data = $('fData').value, hist = $('fHist').value.trim(), valor = parseValor($('fValor').value);
    const tipo = document.querySelector('input[name="tipo"]:checked').value;
    const conta = S.conta === 'all' ? +$('fConta').value : S.conta;
    if (!data) return invalid('fData', 'Informe a data.');
    if (!hist) return invalid('fHist', 'Informe o histórico.');
    if (isNaN(valor) || valor <= 0) return invalid('fValor', 'Valor inválido. Use o formato 1.234,56.');
    if (!S.ACC[conta]) return toast('Escolha a conta do lançamento.', true);
    const body = { conta_id: conta, data, historico: hist, tipo, valor: valor / 100 };
    $('saveBtn').disabled = true;
    try {
      if (S.editId) {
        const { error } = await sb.from('lc_lancamentos').update(body).eq('id', S.editId);
        if (error) throw error;
        toast('Lançamento alterado.');
      } else {
        const { error } = await sb.from('lc_lancamentos').insert(body);
        if (error) throw error;
        toast(data.slice(0, 7) !== S.ym ? 'Lançado em ' + ymLabel(data.slice(0, 7)) + '.' : (tipo === 'E' ? 'Entrada' : 'Saída') + ' de R$ ' + money(valor) + ' lançada.');
      }
      resetForm(true);
      await loadMonth();
      $('fHist').focus();
    } catch (e) {
      toast('Não foi possível salvar: ' + errMsg(e), true);
    } finally { $('saveBtn').disabled = false; }
  });
  $('cancelBtn').addEventListener('click', () => { resetForm(true); renderSheet(); });

  /* ---------- navegação ---------- */
  function selectConta(id) { S.conta = id; store.set('lc.conta', String(id)); S.confirmId = null; if (!S.editId) resetForm(true); render(); }
  function setYM(ym) {
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    S.ym = ym; S.confirmId = null; S.loaded = false; S.lanc = [];
    if (!S.editId) resetForm(false);
    render(); loadMonth();
  }
  $('prevM').addEventListener('click', () => setYM(shiftYM(S.ym, -1)));
  $('nextM').addEventListener('click', () => setYM(shiftYM(S.ym, 1)));
  $('ymInput').addEventListener('change', (e) => setYM(e.target.value));
  $('contaSel').addEventListener('change', (e) => selectConta(e.target.value === 'all' ? 'all' : +e.target.value));

  /* ---------- exportar ---------- */
  $('exportBtn').addEventListener('click', () => {
    const ents = monthEntries(S.conta);
    const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const n = (c) => (c ? fmt.format(c / 100) : '');
    const lines = [['Data', 'Conta', 'Número', 'Histórico', 'Entrada', 'Saída'].map(q).join(';')];
    for (const e of ents) {
      const a = S.ACC[e.conta] || {};
      lines.push([brDate(e.data), e.conta, a.num || '', e.hist, e.tipo === 'E' ? n(e.valor) : '', e.tipo === 'S' ? n(e.valor) : ''].map(q).join(';'));
    }
    const t = totals(ents);
    lines.push(['', '', '', 'Totais', fmt.format(t.tin / 100), fmt.format(t.tout / 100)].map(q).join(';'));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'livro-caixa_' + (S.conta === 'all' ? 'todas' : 'conta-' + S.conta) + '_' + S.ym + '.csv';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  /* ---------- login / sessão ---------- */
  function showLogin(msg) {
    $('boot').hidden = true; $('app').hidden = true; $('login').hidden = false;
    $('loginErr').hidden = !msg; $('loginErr').textContent = msg || '';
    $('loginBtn').disabled = false;
  }
  async function enterApp(session) {
    const { data: perfil, error } = await sb.from('lc_perfis').select('id,nome,email,ativo').eq('id', session.user.id).maybeSingle();
    if (error) { showLogin(errMsg(error)); return; }
    if (!perfil || perfil.ativo === false) {
      await sb.auth.signOut();
      showLogin('Seu usuário não tem acesso ao Livro Caixa. Peça ao administrador para liberar.');
      return;
    }
    S.user = perfil;
    $('whoami').textContent = perfil.nome || perfil.email || session.user.email || '';
    $('whoami').title = perfil.email || session.user.email || '';
    $('boot').hidden = true; $('login').hidden = true; $('app').hidden = false;
    resetForm(false); render();
    try { await loadContas(); } catch (e) { banner('Não foi possível carregar as contas: ' + errMsg(e), true); }
    resetForm(false); render();
    await loadMonth();
    subscribeRealtime();
  }

  $('loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = $('lEmail').value.trim(), senha = $('lSenha').value;
    if (!email || !senha) { $('loginErr').textContent = 'Informe e-mail e senha.'; $('loginErr').hidden = false; return; }
    $('loginBtn').disabled = true; $('loginBtn').textContent = 'Entrando…'; $('loginErr').hidden = true;
    const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
    $('loginBtn').textContent = 'Entrar';
    if (error) { showLogin(errMsg(error)); return; }
    $('lSenha').value = '';
    await enterApp(data.session);
  });
  $('logout').addEventListener('click', async () => {
    if (rtChannel) { sb.removeChannel(rtChannel); rtChannel = null; }
    await sb.auth.signOut();
    S.lanc = []; S.loaded = false; S.user = null;
    showLogin('');
  });

  (async () => {
    const { data: { session }, error } = await sb.auth.getSession();
    if (error || !session) { showLogin(error ? errMsg(error) : ''); return; }
    await enterApp(session);
  })();
})();
