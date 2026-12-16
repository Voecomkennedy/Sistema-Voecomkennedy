const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('../cotador/node_modules/jsdom');
const Entradas = require('../js/entradas-claude.js');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const person = { id: 'client-cia', tipo: 'cliente', nome: 'Cliente Sintético Cia' };
const companhias = [
    { codigo: 'LA', nome: 'LATAM Airlines' }, { codigo: 'G3', nome: 'Gol Linhas Aéreas' }, { codigo: 'AD', nome: 'Azul Linhas Aéreas' }
];

class LocalResources extends ResourceLoader {
    fetch(url) {
        const parsed = new URL(url);
        const root = path.resolve(__dirname, '..');
        if (parsed.hostname === 'qa.local') {
            const stubs = {
                '/js/auth.js': 'window.Auth={proteger:async()=>true,logout(){}};',
                '/js/cloud-sync.js': 'window.CloudSync={init:async()=>true,agendarBackup(){}};',
                '/js/supabase-config.js': 'window.getSupabaseClient=()=>({});',
                // A busca visual das companhias não roda direito no jsdom; o select nativo basta aqui.
                '/js/select-busca.js': 'window.SelectBusca={aplicar(){},aplicarTodos(){}};'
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

async function fixture(vendas = []) {
    const root = path.resolve(__dirname, '..');
    const dom = new JSDOM(fs.readFileSync(path.join(root, 'vendas.html'), 'utf8'), {
        url: 'https://qa.local/vendas.html',
        runScripts: 'dangerously', resources: new LocalResources(), virtualConsole: new VirtualConsole(),
        beforeParse(w) {
            w.fetch = () => { throw new Error('NETWORK FORBIDDEN'); };
            w.confirm = () => true;
            w.alert = () => {};
            w.HTMLElement.prototype.scrollIntoView = () => {};
            w.localStorage.setItem('emissao_pessoas', JSON.stringify([person]));
            w.localStorage.setItem('emissao_vendas', JSON.stringify(vendas));
        }
    });
    const w = dom.window;
    const deadline = Date.now() + 10000;
    while (w.document.documentElement.dataset.appAutenticado !== 'true') {
        if (Date.now() > deadline) throw new Error('Sales page did not load');
        await new Promise(resolve => setTimeout(resolve, 15));
    }
    w.__errors = [];
    w.Utils.showError = message => w.__errors.push(message);
    return { dom, w, d: w.document };
}

function vooBasico(w, d) {
    w.definirClientePorId(person.id);
    for (const [id, valor] of Object.entries({
        origem: 'GYN', destino: 'FLN', dataEmbarque: '2027-03-10', horaEmbarque: '10:10',
        dataVolta: '2027-03-15', horaVolta: '18:00',
        quantidadePassageiros: '1', valorVenda: 'R$ 1.500,00', valorCusto: 'R$ 1.400,00',
        formaPagamento: 'pix', statusPagamento: 'pendente', valorRecebido: 'R$ 0,00'
    })) d.getElementById(id).value = valor;
    d.getElementById('companhiaAerea').value = 'LA';
    d.getElementById('clienteViaja').checked = true;
    w.gerarCamposPassageiros();
    d.getElementById('localizador_1').value = 'SINTLA';
    w.calcularMargem(); w.toggleValorRecebido(); w.validarDatasVenda(); w.validarLocalizadorOuCompra();
}

test('helper: venda antiga sem o campo usa a companhia da venda em todos os localizadores', () => {
    const { JSDOM: J } = require('../cotador/node_modules/jsdom');
    const w = new J('', { runScripts: 'outside-only' }).window;
    w.eval(fs.readFileSync(path.resolve(__dirname, '../js/storage.js'), 'utf8'));
    const S = w.StorageManager;
    assert.deepEqual(JSON.parse(JSON.stringify(S.getCompanhiasDaVenda({ companhiaAerea: 'G3', localizadores: ['AAA111', 'BBB222'] }))),
        [{ localizador: 'AAA111', companhia: 'G3' }, { localizador: 'BBB222', companhia: 'G3' }]);
    assert.deepEqual(JSON.parse(JSON.stringify(S.getCodigosCompanhiasVenda({ companhiaAerea: 'LA', localizadores: ['A1', 'B2'], companhiasLocalizadores: ['LA', 'G3'] }))), ['LA', 'G3']);
    assert.deepEqual(JSON.parse(JSON.stringify(S.getCodigosCompanhiasVenda({ companhiaAerea: 'LA', localizadores: ['A1', 'B2'], companhiasLocalizadores: ['LA', ''] }))), ['LA'], 'vazio = mesma da venda');
    assert.deepEqual(JSON.parse(JSON.stringify(S.getCodigosCompanhiasVenda({ companhiaAerea: 'LA', localizador: 'A1', companhiaAereaVolta: 'AD', localizadorVolta: 'C3' }))), ['LA', 'AD'], 'campo antigo da volta continua valendo');
    assert.equal(S.getCompanhiasDaVenda({ companhiaAerea: 'LA', localizadores: ['A1', 'B2'], companhiasLocalizadores: ['G3', 'AD'] })[0].companhia, 'LA', 'localizador 1 sempre segue a companhia da venda');
    w.close();
});

test('somente aéreo: localizador 2 com GOL é salvo e volta ao abrir a venda', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    vooBasico(w, d);
    w.adicionarLocalizador();
    const sel2 = d.getElementById('companhiaLocalizador_2');
    assert.ok(sel2, 'localizador 2 tem campo de companhia');
    assert.equal(sel2.options[0].textContent, 'Mesma do Localizador 1');
    d.getElementById('localizador_2').value = 'sintg3';
    sel2.value = 'G3';
    assert.ok(await w.salvarVenda(), w.__errors.join(' | '));
    const salva = JSON.parse(w.localStorage.getItem('emissao_vendas'))[0];
    assert.equal(salva.companhiaAerea, 'LA');
    assert.deepEqual(salva.localizadores, ['SINTLA', 'SINTG3']);
    assert.deepEqual(salva.companhiasLocalizadores, ['LA', 'G3']);

    w.editarVenda(salva.id);
    assert.equal(d.getElementById('localizador_2').value, 'SINTG3');
    assert.equal(d.getElementById('companhiaLocalizador_2').value, 'G3');
    dom.window.close();
});

test('pacote: mesma companhia nos dois localizadores não grava campo novo; venda antiga continua igual', async () => {
    const antiga = {
        id: 'venda-antiga', clienteId: person.id, tipoVenda: 'aereo', companhiaAerea: 'AD', localizadores: ['OLD111', 'OLD222'],
        origem: 'GYN', destino: 'REC', dataEmbarque: '2027-02-01', horaEmbarque: '08:00', quantidadePassageiros: 1,
        clienteViaja: true, passageiros: [], valorVenda: 1000, valorCusto: 900, valorLucro: 100, formaPagamento: 'pix',
        statusPagamento: 'pendente', dataVenda: '2026-12-01', horaVenda: '10:00', dataCadastro: '2026-12-01T10:00:00Z'
    };
    const { dom, w, d } = await fixture([antiga]);
    w.editarVenda('venda-antiga');
    assert.equal(d.getElementById('companhiaLocalizador_2').value, '', 'antiga abre como "Mesma do Localizador 1"');

    w.abrirModalVenda();
    vooBasico(w, d);
    d.getElementById('tipoVendaPacote').checked = true;
    w.toggleTipoVenda(true);
    w.adicionarLocalizador();
    d.getElementById('localizador_2').value = 'SINTB2';
    assert.notEqual(d.querySelector('.col-companhia-localizador').style.display, 'none', 'pacote com aéreo mostra a companhia');
    d.getElementById('nomeHotelPacote').value = 'Hotel Sintético';
    d.getElementById('hotelCheckin').value = '2027-03-10';
    d.getElementById('hotelCheckout').value = '2027-03-15';
    assert.ok(await w.salvarVenda(), w.__errors.join(' | '));
    const salva = JSON.parse(w.localStorage.getItem('emissao_vendas')).find(v => v.id !== 'venda-antiga');
    assert.equal(Object.hasOwn(salva, 'companhiasLocalizadores'), false);
    dom.window.close();
});

test('só hotel esconde a companhia dos localizadores extras', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    w.adicionarLocalizador();
    d.getElementById('tipoVendaHotel').checked = true;
    w.toggleTipoVenda();
    assert.equal(d.querySelector('.col-companhia-localizador').style.display, 'none');
    w.adicionarLocalizador();
    assert.equal(d.querySelectorAll('.col-companhia-localizador')[1].style.display, 'none');
    dom.window.close();
});

test('caixa do Claude: "LATAM (ida) + GOL (volta)" com dois localizadores vira uma companhia por localizador', () => {
    const f = Entradas.mapearParaFormulario({ localizador: 'LA9570000ABCD / HOWEVW', companhia: 'LATAM (ida) + GOL (volta)' }, { companhias });
    assert.equal(f.companhiaAerea, 'LA');
    assert.deepEqual(f.companhiasLocalizadores, ['LA', 'G3']);
    const lista = Entradas.mapearParaFormulario({ localizador: 'AAA / BBB', companhia: 'Azul', companhias_localizadores: ['Azul', 'LATAM'] }, { companhias });
    assert.deepEqual(lista.companhiasLocalizadores, ['AD', 'LA']);
    // Entrada antiga: uma companhia só, nada muda.
    assert.deepEqual(Entradas.mapearParaFormulario({ localizador: 'AAA / BBB', companhia: 'GOL' }, { companhias }).companhiasLocalizadores, []);
});

test('clique na linha abre a venda só para ver; Editar destrava; ícones de ação não abrem', async () => {
    const venda = {
        id: 'venda-ver', clienteId: person.id, tipoVenda: 'aereo', companhiaAerea: 'LA', localizadores: ['VER111'],
        origem: 'GYN', destino: 'REC', dataEmbarque: '2027-02-01', horaEmbarque: '08:00', quantidadePassageiros: 1,
        clienteViaja: true, passageiros: [], valorVenda: 1000, valorCusto: 900, valorLucro: 100, formaPagamento: 'pix',
        statusPagamento: 'pendente', dataVenda: '2026-12-01', horaVenda: '10:00', dataCadastro: '2026-12-01T10:00:00Z'
    };
    const { dom, w, d } = await fixture([venda]);
    w.carregarVendas();
    const linha = d.querySelector('tr.linha-venda');
    assert.ok(linha, 'linha da venda na lista');
    let abriu = 0;
    const original = w.verVenda;
    w.verVenda = id => { abriu++; return original(id); };
    linha.querySelector('td:last-child .action-icon').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert.equal(abriu, 0, 'clique nos ícones de ação não abre a venda');
    w.verVenda = original;

    linha.cells[1].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert.match(d.getElementById('tituloModal').textContent, /Ver Venda/);
    assert.equal(d.getElementById('localizador_1').value, 'VER111');
    assert.equal(d.getElementById('localizador_1').disabled, true);
    assert.equal(d.getElementById('btnSalvarVenda').style.display, 'none');
    assert.equal(d.getElementById('btnEditarVendaLeitura').style.display, '');

    w.sairModoLeituraVenda();
    assert.equal(d.getElementById('localizador_1').disabled, false);
    assert.match(d.getElementById('tituloModal').textContent, /Editar Venda/);
    assert.equal(d.getElementById('btnSalvarVenda').style.display, '');

    // Ver de novo e depois abrir "Nova venda": nada fica travado.
    w.verVenda('venda-ver');
    w.abrirModalVenda();
    assert.equal(d.getElementById('localizador_1').disabled, false);
    assert.equal(d.querySelectorAll('#formVenda [data-travado-leitura]').length, 0);
    assert.deepEqual(JSON.parse(w.localStorage.getItem('emissao_vendas')), [venda], 'só abrir não grava nada');
    dom.window.close();
});
