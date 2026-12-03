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

  /* ---------- tema claro / escuro ---------- */
  const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const effectiveTheme = () => document.documentElement.dataset.theme || (darkMQ && darkMQ.matches ? 'dark' : 'light');
  function paintThemeButtons() {
    const dark = effectiveTheme() === 'dark';
    document.querySelectorAll('.theme-toggle').forEach((b) => {
      b.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
      b.setAttribute('aria-label', dark ? 'Mudar para tema claro' : 'Mudar para tema escuro');
      b.title = dark ? 'Tema claro' : 'Tema escuro';
    });
  }
  document.querySelectorAll('.theme-toggle').forEach((b) => b.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; store.set('lc.theme', next); paintThemeButtons();
  }));
  if (darkMQ && darkMQ.addEventListener) darkMQ.addEventListener('change', paintThemeButtons);
  paintThemeButtons();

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
    const sel = $('contaSel'), f = $('fConta'), ec = $('eConta');
    sel.textContent = ''; f.textContent = ''; ec.textContent = '';
    sel.add(new Option('Todas as contas (consolidado)', 'all'));
    for (const b of S.banks) {
      const g = document.createElement('optgroup'); g.label = b.code + ' · ' + b.name;
      const g2 = document.createElement('optgroup'); g2.label = b.name;
      for (const id of b.ids) {
        const a = S.ACC[id], txt = id + ' · ' + a.num + ' — ' + a.name;
        g.appendChild(new Option(txt, String(id))); g2.appendChild(new Option(txt, String(id)));
      }
      sel.appendChild(g); f.appendChild(g2); ec.appendChild(g2.cloneNode(true));
    }
  }

  function netClass(n) { return n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero'; }
  function netText(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n)); }

  function accButton(id, code, name, list) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'acc';
    btn.setAttribute('aria-current', String(S.conta === id));
    const t = totals(list);
    const c = document.createElement('span'); c.className = 'code'; c.textContent = code;
    const n = document.createElement('span'); n.className = 'name';
    if (typeof name === 'string') n.textContent = name;
    else { const b = document.createElement('b'); b.textContent = name.num; n.append(b, document.createTextNode(name.name)); }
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
        list.appendChild(accButton(id, String(id), a, monthEntries(id)));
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
      const tr = document.createElement('tr'); tr.className = 'row';
      tr.tabIndex = 0;
      tr.setAttribute('aria-label', brDate(e.data) + ', ' + e.hist + ', ' + (e.tipo === 'E' ? 'entrada' : 'saída') + ' de R$ ' + money(e.valor) + '. Enter para editar.');
      const hist = document.createElement('td'); hist.className = 'hist';
      if (all) {
        const t = document.createElement('span'); t.className = 'acc-tag'; t.textContent = e.conta;
        t.title = S.ACC[e.conta] ? S.ACC[e.conta].num + ' — ' + S.ACC[e.conta].name : ''; hist.appendChild(t);
      }
      hist.appendChild(document.createTextNode(e.hist));
      const act = document.createElement('td'); act.className = 'act';
      const ed = iconButton('i-edit', 'row-btn', 'Editar lançamento');
      ed.addEventListener('click', (ev) => { ev.stopPropagation(); openEdit(e); });
      const conf = S.confirmId === e.id;
      const del = conf ? document.createElement('button') : iconButton('i-trash', 'row-btn del', 'Excluir lançamento');
      if (conf) { del.type = 'button'; del.className = 'row-btn confirm'; del.textContent = 'Confirmar exclusão'; }
      del.addEventListener('click', (ev) => { ev.stopPropagation(); askDelete(e); });
      act.append(ed, del);
      tr.addEventListener('click', () => openEdit(e));
      tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === tr) openEdit(e); });
      tr.append(
        td('day', e.data.slice(8, 10) + '/' + e.data.slice(5, 7)),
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
    if (t.dif < 0) T.lastChild.querySelector('.n').classList.add('neg');

    const tf = $('tfoot'); tf.textContent = '';
    if (ents.length) {
      const tr = document.createElement('tr');
      const c = td('', 'Totais do mês'); c.colSpan = 2;
      tr.append(c, td('r in', money(t.tin)), td('r out', money(t.tout)), td('act', ''));
      tf.appendChild(tr);
    }
  }
  function iconButton(icon, cls, label) {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls;
    b.setAttribute('aria-label', label); b.title = label;
    b.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#' + icon + '"/></svg>';
    return b;
  }

  function render() { renderSide(); renderSheet(); }

  /* ---------- formulário ---------- */
  function defaultDate() { const t = todayISO(); return t.slice(0, 7) === S.ym ? t : S.ym + '-01'; }
  function resetForm(keepDate) {
    S.editId = null;
    if (!keepDate || $('fData').value.slice(0, 7) !== S.ym) $('fData').value = defaultDate();
    $('fHist').value = ''; $('fValor').value = '';
    ['fData', 'fHist', 'fValor'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    if (S.conta !== 'all') $('fConta').value = String(S.conta);
    else if (!$('fConta').value && S.contas.length) $('fConta').value = String(S.contas[0].id);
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
      const { error } = await sb.from('lc_lancamentos').insert(body);
      if (error) throw error;
      toast(data.slice(0, 7) !== S.ym ? 'Lançado em ' + ymLabel(data.slice(0, 7)) + '.' : (tipo === 'E' ? 'Entrada' : 'Saída') + ' de R$ ' + money(valor) + ' lançada.');
      resetForm(true);
      await loadMonth();
      $('fHist').focus();
    } catch (e) {
      toast('Não foi possível salvar: ' + errMsg(e), true);
    } finally { $('saveBtn').disabled = false; }
  });

  /* ---------- editar lançamento (janela) ---------- */
  function editMsg(msg) { $('editErr').textContent = msg || ''; $('editErr').hidden = !msg; }
  function resetDelBtn() {
    const b = $('eDel'); b.classList.remove('confirm'); b.querySelector('span').textContent = 'Excluir'; b.dataset.armed = '';
  }
  function openEdit(e) {
    S.editId = e.id; S.confirmId = null;
    $('eData').value = e.data; $('eHist').value = e.hist; $('eValor').value = fmt.format(e.valor / 100);
    $(e.tipo === 'E' ? 'eTE' : 'eTS').checked = true;
    $('eConta').value = String(e.conta);
    const a = S.ACC[e.conta];
    $('editSub').textContent = 'Lançado em ' + brDate(e.data) + (a ? ' · conta ' + a.id + ' (' + a.num + ')' : '');
    ['eData', 'eHist', 'eValor'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    editMsg(''); resetDelBtn(); $('eSave').disabled = false;
    $('editDlg').showModal(); $('eHist').focus(); $('eHist').select();
  }
  function closeEdit() { if ($('editDlg').open) $('editDlg').close(); }
  $('editDlg').addEventListener('close', () => { S.editId = null; renderSheet(); });
  $('editClose').addEventListener('click', closeEdit);
  $('eCancel').addEventListener('click', closeEdit);
  function eInvalid(id, msg) { $(id).setAttribute('aria-invalid', 'true'); $(id).focus(); editMsg(msg); }
  $('editForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ['eData', 'eHist', 'eValor'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    const data = $('eData').value, hist = $('eHist').value.trim(), valor = parseValor($('eValor').value);
    const tipo = document.querySelector('input[name="etipo"]:checked').value, conta = +$('eConta').value;
    if (!data) return eInvalid('eData', 'Informe a data.');
    if (!hist) return eInvalid('eHist', 'Informe o histórico.');
    if (isNaN(valor) || valor <= 0) return eInvalid('eValor', 'Valor inválido. Use o formato 1.234,56.');
    if (!S.ACC[conta]) return editMsg('Escolha a conta do lançamento.');
    $('eSave').disabled = true;
    const { error } = await sb.from('lc_lancamentos').update({ conta_id: conta, data, historico: hist, tipo, valor: valor / 100 }).eq('id', S.editId);
    $('eSave').disabled = false;
    if (error) return editMsg('Não foi possível salvar: ' + errMsg(error));
    closeEdit();
    toast(data.slice(0, 7) !== S.ym ? 'Lançamento alterado e movido para ' + ymLabel(data.slice(0, 7)) + '.' : 'Lançamento alterado.');
    await loadMonth();
  });
  $('eDel').addEventListener('click', async () => {
    const b = $('eDel');
    if (!b.dataset.armed) {
      b.dataset.armed = '1'; b.classList.add('confirm'); b.querySelector('span').textContent = 'Confirmar exclusão';
      clearTimeout(b._t); b._t = setTimeout(resetDelBtn, 4000);
      return;
    }
    clearTimeout(b._t); b.disabled = true;
    const id = S.editId;
    const { error } = await sb.from('lc_lancamentos').delete().eq('id', id);
    b.disabled = false;
    if (error) { resetDelBtn(); return editMsg('Não foi possível excluir: ' + errMsg(error)); }
    S.lanc = S.lanc.filter((x) => x.id !== id);
    closeEdit(); toast('Lançamento excluído.'); render();
  });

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

  /* ---------- imprimir / PDF ---------- */
  $('printBtn').addEventListener('click', () => {
    const d = new Date();
    $('printMeta').textContent = 'Emitido em ' + d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) +
      (S.user ? ' por ' + (S.user.nome || S.user.email) : '') + ' · Livro Caixa CONSONORTE';
    const old = document.title;
    document.title = 'Movimento do Caixa - ' + (S.conta === 'all' ? 'Todas as contas' : 'Conta ' + S.conta) + ' - ' + ymLabel(S.ym);
    window.print();
    setTimeout(() => { document.title = old; }, 500);
  });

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
    const { data: perfil, error } = await sb.from('lc_perfis').select('id,nome,email,ativo,papel').eq('id', session.user.id).maybeSingle();
    if (error) { showLogin(errMsg(error)); return; }
    let p = perfil;
    if (!p) {
      // Primeiro acesso do sistema: se ainda não há perfis, este usuário vira o administrador.
      const { data: virou } = await sb.rpc('lc_primeiro_acesso');
      if (virou) {
        const r = await sb.from('lc_perfis').select('id,nome,email,ativo,papel').eq('id', session.user.id).maybeSingle();
        p = r.data;
      }
    }
    if (!p || p.ativo === false) {
      await sb.auth.signOut();
      showLogin('Seu usuário não tem acesso ao Livro Caixa. Peça ao administrador para liberar.');
      return;
    }
    S.user = p;
    const nome = p.nome || p.email || session.user.email || '';
    $('whoami').textContent = nome;
    $('whoami').title = p.email || session.user.email || '';
    $('whorole').textContent = p.papel === 'admin' ? 'Administrador' : 'Usuário';
    $('avatar').textContent = nome.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    $('usersBtn').hidden = p.papel !== 'admin';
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
    if ($('usersDlg').open) $('usersDlg').close();
    closeEdit();
    $('usersBtn').hidden = true;
    showLogin('');
  });

  /* ---------- usuários (só administrador; o RLS garante) ---------- */
  function userMsg(msg, ok) {
    const e = $('userErr'); e.textContent = msg || ''; e.hidden = !msg; e.classList.toggle('ok', !!ok);
  }
  const papelTxt = (p) => (p === 'admin' ? 'Administrador' : 'Usuário');
  // Mensagens das funções do banco já vêm em português; o resto passa pelo errMsg.
  const dbMsg = (e, prefix) => {
    const m = (e && e.message) || '';
    if (/^(Já existe|Informe|A senha|Só administradores|Papel inválido|Usuário não encontrado|Você não pode|O sistema precisa)/.test(m)) return m;
    if (/function .*lc_(criar_usuario|redefinir_senha).* does not exist|Could not find the function/i.test(m)) return 'Falta atualizar o banco: rode o supabase/schema.sql novo no SQL Editor.';
    return prefix + errMsg(e);
  };
  async function loadUsers() {
    const { data, error } = await sb.from('lc_perfis').select('id,nome,email,papel,ativo').order('nome');
    const tb = $('usersRows'); tb.textContent = '';
    if (error) { userMsg('Não foi possível carregar os usuários: ' + errMsg(error)); return; }
    for (const u of data) {
      const me = S.user && u.id === S.user.id;
      const tr = document.createElement('tr');
      const n = document.createElement('td'); n.textContent = u.nome || '—';
      if (me) { const y = document.createElement('span'); y.className = 'you'; y.textContent = '(você)'; n.appendChild(y); }
      const e = document.createElement('td'); e.className = 'email'; e.textContent = u.email || '';
      const pa = document.createElement('td'); const ps = document.createElement('span');
      ps.className = 'pill' + (u.papel === 'admin' ? ' admin' : ''); ps.textContent = papelTxt(u.papel); pa.appendChild(ps);
      const st = document.createElement('td'); const ss = document.createElement('span');
      ss.className = 'pill ' + (u.ativo ? 'on' : 'off'); ss.textContent = u.ativo ? 'Ativo' : 'Desativado'; st.appendChild(ss);
      const act = document.createElement('td'); act.className = 'act';
      if (!me) {
        const b1 = document.createElement('button'); b1.type = 'button';
        b1.textContent = u.papel === 'admin' ? 'Tornar usuário' : 'Tornar admin';
        b1.addEventListener('click', () => updUser(u.id, { papel: u.papel === 'admin' ? 'usuario' : 'admin' }, b1));
        const b2 = document.createElement('button'); b2.type = 'button';
        b2.textContent = u.ativo ? 'Desativar' : 'Reativar';
        b2.addEventListener('click', () => updUser(u.id, { ativo: !u.ativo }, b2));
        const b3 = document.createElement('button'); b3.type = 'button'; b3.textContent = 'Nova senha';
        b3.addEventListener('click', () => askPassword(u, act));
        act.append(b3, b1, b2);
      }
      tr.append(n, e, pa, st, act); tb.appendChild(tr);
    }
  }
  function askPassword(u, cell) {
    cell.textContent = '';
    const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = 'nova senha (mín. 6)'; inp.className = 'pw-inp';
    inp.setAttribute('aria-label', 'Nova senha para ' + (u.nome || u.email)); inp.autocomplete = 'new-password';
    const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'primary'; ok.textContent = 'Salvar';
    const no = document.createElement('button'); no.type = 'button'; no.textContent = 'Cancelar';
    cell.append(inp, ok, no); inp.focus();
    const save = async () => {
      if (inp.value.length < 6) { userMsg('A senha precisa ter pelo menos 6 caracteres.'); inp.focus(); return; }
      ok.disabled = true; userMsg('');
      const { error } = await sb.rpc('lc_redefinir_senha', { p_id: u.id, p_senha: inp.value });
      if (error) { ok.disabled = false; userMsg(dbMsg(error, 'Não foi possível trocar a senha: ')); return; }
      userMsg('Senha de ' + (u.nome || u.email) + ' alterada. Passe a nova senha para a pessoa.', true);
      loadUsers();
    };
    ok.addEventListener('click', save);
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); loadUsers(); } });
    no.addEventListener('click', loadUsers);
  }
  async function updUser(id, patch, btn) {
    btn.disabled = true; userMsg('');
    const { data, error } = await sb.from('lc_perfis').update(patch).eq('id', id).select('id');
    if (error) userMsg(errMsg(error).replace(/^.*?(Você não pode|O sistema precisa)/, '$1'));
    else if (!data || !data.length) userMsg('Sem permissão para alterar este usuário.');
    else userMsg('Usuário atualizado.', true);
    await loadUsers();
  }
  $('usersBtn').addEventListener('click', () => {
    userMsg(''); $('usersDlg').showModal(); loadUsers(); $('uNome').focus();
  });
  $('usersClose').addEventListener('click', () => $('usersDlg').close());
  $('userForm').addEventListener('submit', async (ev) => {
    ev.preventDefault(); userMsg('');
    const nome = $('uNome').value.trim(), email = $('uEmail').value.trim().toLowerCase(), senha = $('uSenha').value, papel = $('uPapel').value;
    if (!nome) { userMsg('Informe o nome.'); $('uNome').focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { userMsg('Informe um e-mail válido.'); $('uEmail').focus(); return; }
    if (senha.length < 6) { userMsg('A senha precisa ter pelo menos 6 caracteres.'); $('uSenha').focus(); return; }
    $('uSave').disabled = true;
    try {
      // Cria o login direto no banco (já confirmado, sem e-mail de confirmação).
      const { error } = await sb.rpc('lc_criar_usuario', { p_nome: nome, p_email: email, p_senha: senha, p_papel: papel });
      if (error) throw error;
      $('userForm').reset();
      userMsg(nome + ' foi criado(a) e já pode entrar com o e-mail ' + email + ' e a senha definida.', true);
      await loadUsers();
    } catch (e) {
      userMsg(dbMsg(e, 'Não foi possível criar: '));
    } finally { $('uSave').disabled = false; }
  });

  (async () => {
    const { data: { session }, error } = await sb.auth.getSession();
    if (error || !session) { showLogin(error ? errMsg(error) : ''); return; }
    await enterApp(session);
  })();
})();
