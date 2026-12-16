const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('../cotador/node_modules/jsdom');
const Entradas = require('../js/entradas-claude.js');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const companhias = [
    { codigo: 'LA', nome: 'LATAM Airlines' },
    { codigo: 'G3', nome: 'Gol Linhas Aéreas' },
    { codigo: 'AD', nome: 'Azul Linhas Aéreas' }
];
const origensVenda = { nao_informado: 'Não informado', alerta_grupo: 'Alerta do grupo', atendimento_direto: 'Atendimento direto', indicacao: 'Indicação' };

test('mapping fills only what the Claude entry states and never guesses ambiguous data', () => {
    const f = Entradas.mapearParaFormulario({
        localizador: 'AAA111 / BBB222', cliente: 'Pessoa Sintética', comprador: 'Pessoa Sintética',
        passageiros: 2, companhia: 'LATAM (ida) + GOL (volta)', origem: 'gru', destino: 'nvt',
        data_ida: '2027-02-11', data_volta: '2027-02-15', data_venda: '2026-12-13', tipo: 'pacote',
        nome_hotel: 'Hotel Sintético', origem_venda: 'Alerta do grupo', pagamento: 'Cartão em 10x',
        fornecedor: 'Fornecedor Teste, milheiro 20', vendido: 1000, custo: 900, recebido: 900, saldo: 100,
        pdf: 'https://exemplo.invalid/cartao'
    }, {
        companhias, origensVenda,
        clientes: [{ id: 'c1', nome: 'Pessoa Sintetica' }, { id: 'c2', nome: 'Outra Pessoa' }],
        fornecedores: [{ id: 'f1', nome: 'Fornecedor Teste' }, { id: 'f2', nome: 'Outro' }]
    });
    assert.deepEqual(f.localizadores, ['AAA111', 'BBB222']);
    assert.equal(f.companhiaAerea, 'LA');
    assert.equal(f.tipoVenda, 'pacote');
    assert.equal(f.nomeHotel, 'Hotel Sintético');
    assert.equal(f.origem, 'GRU');
    assert.equal(f.clienteId, 'c1');
    assert.equal(f.clienteViaja, true);
    assert.equal(f.fornecedorId, 'f1');
    assert.equal(f.origemVenda, 'alerta_grupo');
    assert.equal(f.formaPagamento, 'credito_parcelado');
    assert.equal(f.parcelas, 10);
    assert.equal(f.statusPagamento, 'parcial');
    assert.equal(f.quantidadePassageiros, 2);
    assert.match(f.observacoes, /exemplo\.invalid\/cartao/);
});

test('ambiguous names and unknown carriers stay blank; mixed payment opens empty parts for the seller', () => {
    const f = Entradas.mapearParaFormulario({
        localizador: 'CCC333', comprador: 'Nome Repetido', companhia: 'Companhia Desconhecida',
        pagamento: 'Cartão 4x + Pix', fornecedor: 'Ninguém cadastrado', vendido: 500, custo: 450, recebido: 500
    }, {
        companhias, origensVenda,
        clientes: [{ id: 'x', nome: 'Nome Repetido' }, { id: 'y', nome: 'Nome Repetido' }],
        fornecedores: [{ id: 'f1', nome: 'Fornecedor Teste' }]
    });
    assert.equal(f.clienteId, '');
    assert.equal(f.nomeBuscaCliente, 'Nome Repetido');
    assert.equal(f.companhiaAerea, '');
    assert.equal(f.formaPagamento, 'misto');
    assert.deepEqual(f.pagamentos, []);
    assert.equal(f.fornecedorId, '');
    assert.equal(f.statusPagamento, 'recebido');
    assert.equal(f.origemVenda, 'nao_informado');
    assert.equal(Entradas.formaPagamento('Pix').forma, 'pix');
    assert.equal(Entradas.codigoCompanhia('GOL', companhias), 'G3');
});

const person = { id: 'client-claude', tipo: 'cliente', nome: 'Cliente Sintético Claude' };
const entrada = {
    id: 'entrada-1', chave: 'SINT77', status: 'pendente', criado_em: '2026-12-14T00:00:00Z',
    dados: {
        localizador: 'SINT77', cliente: person.nome, comprador: person.nome, passageiros: 1,
        companhia: 'LATAM', origem: 'BSB', destino: 'POA', data_ida: '2027-10-27', data_volta: null,
        data_venda: '2026-12-10', tipo: 'passagem', origem_venda: 'Atendimento direto',
        pagamento: 'Pix', vendido: 1500, custo: 1400, recebido: 1500
    }
};

const fakeSupabase = `
window.__updates = [];
window.getSupabaseClient = () => ({
  from(table) {
    const builder = {
      _op: 'select', _payload: null, _filters: [],
      select() { return builder; },
      order() { return builder; },
      eq(col, val) { builder._filters.push([col, val]); return builder; },
      update(payload) { builder._op = 'update'; builder._payload = payload; return builder; },
      then(resolve) {
        if (builder._op === 'update') {
          window.__updates.push({ table, payload: builder._payload, filters: builder._filters });
          return resolve({ error: null });
        }
        return resolve({ data: window.__entradas || [], error: null });
      }
    };
    return builder;
  }
});`;

class LocalResources extends ResourceLoader {
    fetch(url) {
        const parsed = new URL(url);
        const root = path.resolve(__dirname, '..');
        if (parsed.hostname === 'qa.local') {
            const stubs = {
                '/js/auth.js': 'window.Auth={proteger:async()=>true,logout(){}};',
                '/js/cloud-sync.js': 'window.CloudSync={init:async()=>true,agendarBackup(){}};',
                '/js/supabase-config.js': fakeSupabase
            };
            if (stubs[parsed.pathname]) return Promise.resolve(Buffer.from(stubs[parsed.pathname]));
            const file = path.join(root, decodeURIComponent(parsed.pathname));
            return Promise.resolve(fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : Buffer.alloc(0));
        }
        if (parsed.pathname.includes('bootstrap.bundle')) {
            return Promise.resolve(Buffer.from('window.bootstrap={Modal:class{constructor(el){this.el=el;}show(){}hide(){this.el.dispatchEvent(new Event("hidden.bs.modal"));}}};'));
        }
        return Promise.resolve(Buffer.alloc(0));
    }
}

async function fixture(entradas, pessoas = [person]) {
    const root = path.resolve(__dirname, '..');
    const dom = new JSDOM(fs.readFileSync(path.join(root, 'vendas.html'), 'utf8'), {
        url: 'https://qa.local/vendas.html',
        runScripts: 'dangerously', resources: new LocalResources(), virtualConsole: new VirtualConsole(),
        beforeParse(w) {
            w.fetch = () => { throw new Error('NETWORK FORBIDDEN'); };
            w.confirm = () => true;
            w.alert = () => {};
            w.HTMLElement.prototype.scrollIntoView = () => {};
            w.__entradas = entradas;
            w.localStorage.setItem('emissao_pessoas', JSON.stringify(pessoas));
            w.localStorage.setItem('emissao_vendas', JSON.stringify([]));
        }
    });
    const w = dom.window;
    const waitFor = async predicate => {
        const deadline = Date.now() + 10000;
        while (!predicate()) {
            if (Date.now() > deadline) throw new Error('Sales page did not reach expected state');
            await new Promise(resolve => setTimeout(resolve, 15));
        }
    };
    await waitFor(() => w.document.documentElement.dataset.appAutenticado === 'true');
    w.__errors = [];
    w.Utils.showError = message => w.__errors.push(message);
    return { dom, w, waitFor };
}

test('inbox lists pending Claude sales, fills the normal form and marks the entry only after saving', async () => {
    const { dom, w, waitFor } = await fixture([entrada]);
    const d = w.document;
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'block');
    assert.match(d.getElementById('entradasClaudeLista').textContent, /SINT77/);
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_vendas')).length, 0, 'listing writes nothing');

    // Simula o quadro de documentos de uma venda aberta antes (ex.: Bruno).
    d.getElementById('documentosVenda').innerHTML = '<ul><li data-doc-id="x">documento-da-venda-anterior.pdf</li></ul>';
    w.lancarEntradaClaude('entrada-1');
    assert.ok(!d.getElementById('documentosVenda').textContent.includes('documento-da-venda-anterior'), 'documents of the previous sale are cleared');
    assert.match(d.getElementById('documentosVenda').textContent, /Salve a venda primeiro/);
    assert.equal(d.getElementById('clienteId').value, person.id);
    assert.equal(d.getElementById('origem').value, 'BSB');
    assert.equal(d.getElementById('localizador_1').value, 'SINT77');
    assert.equal(d.getElementById('formaPagamento').value, 'pix');
    assert.equal(d.getElementById('dataVendaManual').value, '2026-12-10');
    assert.equal(w.__updates.length, 0, 'opening the form does not mark the entry');
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_vendas')).length, 0, 'opening the form writes no sale');

    // O vendedor completa o que o sistema exige e salva.
    // (No jsdom, o campo de busca de companhia não repassa select.value; marcamos a opção direto.)
    d.querySelector('#companhiaAerea option[value="LA"]').selected = true;
    d.getElementById('horaEmbarque').value = '10:10';
    w.calcularMargem(); w.validarValoresFinanceiros(); w.validarDatasVenda();
    const invalidos = [...d.getElementById('formVenda').elements].filter(el => el.willValidate && !el.checkValidity()).map(el => el.id + ':' + el.validationMessage);
    assert.deepEqual(invalidos, []);
    w.__entradas = []; // depois de lançada, a entrada sai da lista de pendentes
    const venda = await w.salvarVenda();
    assert.ok(venda, 'sale saved: ' + w.__errors.join(' | '));
    const vendas = JSON.parse(w.localStorage.getItem('emissao_vendas'));
    assert.equal(vendas.length, 1);
    assert.equal(vendas[0].valorVenda, 1500);
    assert.equal(vendas[0].dataVenda, '2026-12-10');
    await waitFor(() => w.__updates.length === 1);
    assert.equal(w.__updates[0].table, 'entradas_claude');
    assert.equal(w.__updates[0].payload.status, 'lancada');
    assert.equal(w.__updates[0].payload.venda_id, String(venda.id));
    assert.deepEqual(JSON.parse(JSON.stringify(w.__updates[0].filters)), [['id', 'entrada-1'], ['status', 'pendente']]);
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'none');
    dom.window.close();
});

test('closing the form and starting an unrelated sale never marks the Claude entry', async () => {
    const { dom, w, waitFor } = await fixture([entrada]);
    const d = w.document;
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'block');
    w.lancarEntradaClaude('entrada-1');
    w.abrirModalVenda();
    assert.equal(d.getElementById('localizador_1').value, '');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(w.__updates.length, 0);
    dom.window.close();
});

test('empty inbox keeps the card hidden', async () => {
    const { dom, w } = await fixture([]);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(w.document.getElementById('entradasClaudeCard').style.display, 'none');
    dom.window.close();
});

test('search finds people by words in any order, CPF digits or phone', () => {
    const p = { nome: 'Pessoa Sintética de Teste', cpf: '123.456.789-09', telefone: '(51) 99999-1234' };
    assert.equal(Entradas.pessoaCombinaBusca(p, 'pessoa teste'), true);
    assert.equal(Entradas.pessoaCombinaBusca(p, 'teste pessoa'), true);
    assert.equal(Entradas.pessoaCombinaBusca(p, 'pes sint'), true);
    assert.equal(Entradas.pessoaCombinaBusca(p, 'sintetica'), true, 'accent-insensitive');
    assert.equal(Entradas.pessoaCombinaBusca(p, '12345678909'), true);
    assert.equal(Entradas.pessoaCombinaBusca(p, '+55 51 99999-1234'), true, 'phone with country code');
    assert.equal(Entradas.pessoaCombinaBusca(p, 'pessoa outra'), false);
    assert.equal(Entradas.pessoaCombinaBusca(p, '9999'), false, 'too few digits does not match phone');
});

test('similar people are only suggested, never chosen, and same first name ranks by shared surnames', () => {
    const pessoas = [
        { id: 'a', nome: 'Fulana Teste' },
        { id: 'b', nome: 'Fulana Sobrenome Teste' },
        { id: 'c', nome: 'Outra Pessoa', telefone: '11 98888-7777' },
        { id: 'd', nome: 'Beltrano Teste' }
    ];
    const sug = Entradas.pessoasParecidas({ comprador: 'Fulána Sobrenome Teste Completo' }, pessoas);
    assert.deepEqual(sug.map(s => s.id), ['b', 'a']);
    const porTelefone = Entradas.pessoasParecidas({ comprador: 'Nome Diferente', telefone: '+55 (11) 98888-7777' }, pessoas);
    assert.deepEqual(porTelefone.map(s => s.id), ['c']);
    assert.equal(porTelefone[0].motivo, 'mesmo telefone');

    const f = Entradas.mapearParaFormulario({ comprador: 'Fulana Nome Completo', vendido: 1 }, { clientes: pessoas });
    assert.equal(f.clienteId, '', 'no automatic choice');
    assert.deepEqual(f.sugestoesCliente.map(s => s.id), ['b', 'a'], 'tie keeps alphabetical order');
    const exato = Entradas.mapearParaFormulario({ comprador: 'Fulana Teste', vendido: 1 }, { clientes: pessoas });
    assert.equal(exato.clienteId, 'a');
    assert.deepEqual(exato.sugestoesCliente, []);
});

test('Claude entry with a fuller name suggests the short existing record and can complete it without a duplicate', async () => {
    const curto = { id: 'cliente-curto', tipo: 'cliente', nome: 'Fulana Sintetica', telefone: '(51) 90000-0000' };
    const entradaNomeLongo = { ...entrada, id: 'entrada-2', chave: 'SINT88',
        dados: { ...entrada.dados, localizador: 'SINT88', cliente: 'Fulana Sobrenome Longo', comprador: 'Fulana Sobrenome Longo' } };
    const { dom, w, waitFor } = await fixture([entradaNomeLongo], [curto]);
    const d = w.document;
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'block');
    w.lancarEntradaClaude('entrada-2');
    assert.equal(d.getElementById('clienteId').value, '');
    const caixa = d.getElementById('sugestoesClienteClaude');
    assert.equal(caixa.style.display, 'block');
    assert.match(caixa.textContent, /Fulana Sintetica/);

    w.usarSugestaoCliente('cliente-curto');
    assert.equal(d.getElementById('clienteId').value, 'cliente-curto');
    assert.equal(caixa.style.display, 'none');

    w.completarSugestaoCliente('cliente-curto', 'Fulana Sobrenome Longo');
    assert.equal(d.getElementById('novoClienteNome').value, 'Fulana Sobrenome Longo');
    assert.equal(d.getElementById('novoClienteTelefone').value, '(51) 90000-0000', 'keeps existing data');
    await w.salvarCadastroClienteRapido();
    const pessoas = JSON.parse(w.localStorage.getItem('emissao_pessoas'));
    assert.equal(pessoas.length, 1, 'no duplicate person');
    assert.equal(pessoas[0].id, 'cliente-curto');
    assert.equal(pessoas[0].nome, 'Fulana Sobrenome Longo');
    assert.equal(d.getElementById('clienteId').value, 'cliente-curto');
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_vendas')).length, 0, 'no sale saved yet');
    dom.window.close();
});

test('the client search field finds a person typed with surname first', async () => {
    const { dom, w } = await fixture([], [{ id: 'p1', tipo: 'cliente', nome: 'Fulana Sobrenome Teste' }]);
    w.carregarClientes();
    w.filtrarClientes('teste fulana');
    assert.match(w.document.getElementById('listaClientesResultado').textContent, /Fulana Sobrenome Teste/);
    dom.window.close();
});

test('creating a client warns about a likely duplicate and, on cancel, offers the existing record instead', async () => {
    const curto = { id: 'cliente-curto', tipo: 'cliente', nome: 'Fulana Sintetica', telefone: '(51) 90000-0000' };
    const { dom, w } = await fixture([], [curto]);
    const d = w.document;
    const avisos = [];
    w.confirm = texto => { avisos.push(texto); return false; };
    w.abrirModalVenda();
    w.abrirCadastroClienteRapido();
    d.getElementById('novoClienteNome').value = 'Fulana Sobrenome Longo';
    await w.salvarCadastroClienteRapido();
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /Fulana Sintetica/);
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_pessoas')).length, 1, 'nothing created');
    assert.match(d.getElementById('sugestoesClienteClaude').textContent, /Fulana Sintetica/);

    w.confirm = () => true;
    w.abrirCadastroClienteRapido();
    d.getElementById('novoClienteNome').value = 'Fulana Sobrenome Longo';
    await w.salvarCadastroClienteRapido();
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_pessoas')).length, 2, 'seller can still create a new one');
    dom.window.close();
});

test('duplicate check matches CPF, phone, same name and incomplete records, and ignores unrelated people', async () => {
    const pessoas = [
        { id: '1', tipo: 'cliente', nome: 'Alfa Beta Gama', cpf: '123.456.789-09' },
        { id: '2', tipo: 'cliente', nome: 'Delta Teste', telefone: '(11) 98888-7777', cpf: '987.654.321-00' },
        { id: '3', tipo: 'cliente', nome: 'Curta Pessoa' },
        { id: '4', tipo: 'passageiro', nome: 'Alfa Beta Gama' },
        { id: '5', tipo: 'cliente', nome: 'Sem Relacao Nenhuma', cpf: '111.444.777-35' }
    ];
    const { dom, w } = await fixture([], pessoas);
    const S = w.StorageManager;
    const ids = dados => JSON.parse(JSON.stringify(S.cadastrosParecidos(dados, { tipo: 'cliente' }).map(a => a.pessoa.id)));
    assert.deepEqual(ids({ nome: 'Outro Nome', cpf: '12345678909' }), ['1']);
    assert.deepEqual(ids({ nome: 'Outro Nome', telefone: '+55 11 98888-7777' }), ['2']);
    assert.deepEqual(ids({ nome: 'alfa beta gama' }), ['1']);
    assert.deepEqual(ids({ nome: 'Alfa de Souza Gama' }), ['1']);
    assert.deepEqual(ids({ nome: 'Curta Silva Completa' }), ['3']);
    assert.deepEqual(ids({ nome: 'Delta Outro' }), [], 'complete record with same first name only is not flagged');
    assert.deepEqual(ids({ nome: 'Ninguem Parecido' }), []);
    dom.window.close();
});

test('a sale can be saved with only the purchase number, but not with neither code', async () => {
    const { dom, w, waitFor } = await fixture([entrada]);
    const d = w.document;
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'block');
    w.lancarEntradaClaude('entrada-1');
    d.querySelector('#companhiaAerea option[value="LA"]').selected = true;
    d.getElementById('horaEmbarque').value = '10:10';
    d.getElementById('localizador_1').value = '';
    d.getElementById('numeroCompra').value = '';
    assert.equal(w.validarLocalizadorOuCompra(), false);
    assert.match(d.getElementById('localizador_1').validationMessage, /número da compra/);
    assert.equal(await w.salvarVenda(), undefined, 'blocked without any code');
    assert.equal(JSON.parse(w.localStorage.getItem('emissao_vendas')).length, 0);

    d.getElementById('numeroCompra').value = 'LA9999999TESTE';
    assert.equal(w.validarLocalizadorOuCompra(), true);
    w.__entradas = [];
    const venda = await w.salvarVenda();
    assert.ok(venda, 'saved with purchase number only: ' + w.__errors.join(' | '));
    const vendas = JSON.parse(w.localStorage.getItem('emissao_vendas'));
    assert.equal(vendas.length, 1);
    assert.deepEqual(vendas[0].localizadores, []);
    assert.equal(vendas[0].numeroCompra, 'LA9999999TESTE');
    await waitFor(() => w.__updates.length === 1);
    await waitFor(() => d.getElementById('entradasClaudeCard').style.display === 'none');
    dom.window.close();
});

test('integrity check flags a repeated purchase number only when a sale has no locator', async () => {
    const base = { dataVenda: '2026-01-01', statusVenda: 'emitida', statusPagamento: 'pendente', valorVenda: 1, valorCusto: 1, valorRecebido: 0 };
    const vendas = [
        { ...base, id: 'a', localizadores: [], numeroCompra: 'LA111' },
        { ...base, id: 'b', localizadores: ['XYZ123'], numeroCompra: 'la-111' },
        { ...base, id: 'c', localizadores: ['AAA111'], numeroCompra: 'LA222' },
        { ...base, id: 'd', localizadores: ['BBB222'], numeroCompra: 'LA222' }
    ];
    const { dom, w } = await fixture([]);
    w.localStorage.setItem('emissao_vendas', JSON.stringify(vendas));
    const dup = JSON.parse(JSON.stringify(w.StorageManager.analisarIntegridadeVendas()))
        .filter(p => p.tipo === 'localizador_duplicado');
    assert.deepEqual(dup.map(p => p.vendaId).sort(), ['a', 'b']);
    assert.match(dup[0].descricao, /Número da compra/);
    dom.window.close();
});
