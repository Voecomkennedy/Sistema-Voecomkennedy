const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('../cotador/node_modules/jsdom');
const Tipos = require('../js/venda-tipos.js');
const Entradas = require('../js/entradas-claude.js');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const person = { id: 'client-tipos', tipo: 'cliente', nome: 'Cliente Sintético Tipos' };

test('tipos: venda antiga sem tipo continua passagem com voo; pacote sem aéreo não tem voo', () => {
    assert.equal(Tipos.tipoDaVenda({}), 'aereo');
    assert.equal(Tipos.tipoDaVenda({ isPacote: true }), 'pacote');
    assert.equal(Tipos.tipoDaVenda({ tipoVenda: 'qualquer' }), 'aereo');
    assert.equal(Tipos.temVoo({}), true);
    assert.equal(Tipos.temVoo({ tipoVenda: 'pacote' }), true, 'pacote antigo sem itens conta como com aéreo');
    assert.equal(Tipos.temVoo({ tipoVenda: 'pacote', itensPacote: { aereo: false, hotel: true } }), false);
    for (const t of ['hotel', 'veiculo', 'servico']) assert.equal(Tipos.temVoo({ tipoVenda: t }), false);
});

test('pagamento misto precisa somar o valor da venda', () => {
    const partes = [
        { forma: 'pix', valor: 309.95 },
        { forma: 'credito_parcelado', valor: 2272.99, parcelas: 10, juros: 'sem_juros', por: 'operadora' }
    ];
    assert.equal(Tipos.validarPagamentoMisto(partes, 2582.94), '');
    assert.match(Tipos.validarPagamentoMisto(partes, 2600), /precisa ser igual/);
    assert.match(Tipos.validarPagamentoMisto([partes[0]], 309.95), /duas partes/);
    assert.match(Tipos.validarPagamentoMisto([{ forma: 'pix', valor: 0 }, partes[1]], 2272.99), /valor da parte 1/);
    assert.equal(
        Tipos.descreverPagamento({ formaPagamento: 'misto', pagamentos: partes }).replace(/\s/g, ' '),
        'PIX: R$ 309,95 + Crédito parcelado em 10x sem juros pela operadora: R$ 2.272,99'
    );
    assert.equal(Tipos.descreverPagamento({ formaPagamento: 'credito_parcelado', parcelas: 6 }), 'Crédito parcelado em 6x', 'venda antiga sem juros/quem não inventa nada');
});

test('resumo sem voo mostra hotel, veículo ou serviço; com voo devolve null', () => {
    assert.equal(Tipos.resumoSemVoo({ tipoVenda: 'aereo', origem: 'GYN' }), null);
    const h = Tipos.resumoSemVoo({ tipoVenda: 'hotel', nomeHotel: 'Hotel Sintético', hotel: { cidade: 'Cidade X', checkin: '2027-01-10', checkout: '2027-01-12' } });
    assert.equal(h.titulo, 'Hotel Sintético · Cidade X');
    assert.equal(h.detalhe, '10/01/2027 a 12/01/2027');
    assert.equal(Tipos.resumoSemVoo({ tipoVenda: 'servico', servico: { descricao: 'Taxa de alteração', data: '2026-12-16', referencia: 'SINT1' } }).titulo, 'Taxa de alteração');
});

test('caixa do Claude entende hotel, pagamento misto estruturado e parcelado sem juros', () => {
    const f = Entradas.mapearParaFormulario({
        tipo: 'hotel', localizador: '123456789', nome_hotel: 'Hotel Sintético', cidade: 'Cidade X',
        checkin: '2027-01-10', checkout: '2027-01-12', vendido: 1000, custo: 900, recebido: 1000,
        pagamentos: [{ forma: 'pix', valor: 100 }, { forma: 'credito_parcelado', valor: 900, parcelas: 10, juros: 'sem_juros', por: 'operadora' }]
    }, { clientes: [], fornecedores: [], companhias: [] });
    assert.equal(f.tipoVenda, 'hotel');
    assert.equal(f.nomeHotel, 'Hotel Sintético');
    assert.deepEqual(f.hotel, { cidade: 'Cidade X', checkin: '2027-01-10', checkout: '2027-01-12' });
    assert.equal(f.formaPagamento, 'misto');
    assert.equal(f.pagamentos.length, 2);
    const p = Entradas.mapearParaFormulario({ pagamento: 'Cartão 10x sem juros pela operadora' }, {});
    assert.equal(p.formaPagamento, 'credito_parcelado');
    assert.equal(p.parcelas, 10);
    assert.equal(p.parcelamentoJuros, 'sem_juros');
    assert.equal(p.parcelamentoPor, 'operadora');
    // Entrada antiga de passagem continua igual.
    assert.equal(Entradas.mapearParaFormulario({ tipo: 'passagem' }, {}).tipoVenda, 'aereo');
});

class LocalResources extends ResourceLoader {
    fetch(url) {
        const parsed = new URL(url);
        const root = path.resolve(__dirname, '..');
        if (parsed.hostname === 'qa.local') {
            const stubs = {
                '/js/auth.js': 'window.Auth={proteger:async()=>true,logout(){}};',
                '/js/cloud-sync.js': 'window.CloudSync={init:async()=>true,agendarBackup(){}};',
                '/js/supabase-config.js': 'window.getSupabaseClient=()=>({});'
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

function preencher(d, valores) {
    for (const [id, valor] of Object.entries(valores)) d.getElementById(id).value = valor;
}

function invalidos(d) {
    return [...d.getElementById('formVenda').elements]
        .filter(el => el.willValidate && !el.checkValidity()).map(el => el.id + ':' + el.validationMessage);
}

test('venda só de hotel salva sem companhia, voo nem passageiros e fica fora do check-in', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    w.definirClientePorId(person.id);
    d.getElementById('tipoVendaHotel').checked = true;
    w.toggleTipoVenda();
    assert.equal(d.getElementById('secaoVoo').style.display, 'none');
    assert.equal(d.getElementById('colCompanhiaAerea').style.display, 'none');
    assert.equal(d.getElementById('companhiaAerea').required, false);
    assert.equal(d.getElementById('quantidadePassageiros').required, false);
    assert.equal(d.getElementById('tituloSecaoReserva').textContent, 'Reserva');
    preencher(d, {
        numeroCompra: '491999367600', nomeHotelPacote: 'Hotel Sintético', hotelCidade: 'Cidade X',
        hotelCheckin: '2027-01-10', hotelCheckout: '2027-01-12',
        valorVenda: 'R$ 2.582,94', valorCusto: 'R$ 2.400,00',
        formaPagamento: 'misto', statusPagamento: 'recebido'
    });
    w.toggleParcelas();
    const partes = d.querySelectorAll('#partesPagamentoMisto .parte-pagamento');
    assert.equal(partes.length, 2, 'misto abre com duas partes');
    partes[0].querySelector('.parte-valor').value = '309,95';
    partes[1].querySelector('.parte-valor').value = '2.272,99';
    partes[1].querySelector('.parte-parcelas').value = '10';
    w.calcularMargem(); w.toggleValorRecebido(); w.validarDatasVenda(); w.validarLocalizadorOuCompra(); w.validarPagamentoMistoFormulario();
    assert.deepEqual(invalidos(d), []);
    const venda = await w.salvarVenda();
    assert.ok(venda, 'venda salva: ' + w.__errors.join(' | '));
    const salva = JSON.parse(w.localStorage.getItem('emissao_vendas'))[0];
    assert.equal(salva.tipoVenda, 'hotel');
    assert.equal(salva.companhiaAerea, '');
    assert.equal(salva.dataEmbarque, '', 'sem data de voo: não entra no check-in nem no pós-venda de voo');
    assert.equal(salva.nomeHotel, 'Hotel Sintético');
    assert.deepEqual(salva.hotel, { cidade: 'Cidade X', checkin: '2027-01-10', checkout: '2027-01-12' });
    assert.equal(salva.quantidadePassageiros, 0);
    assert.equal(salva.formaPagamento, 'misto');
    assert.deepEqual(salva.pagamentos, [
        { forma: 'pix', valor: 309.95 },
        { forma: 'credito_parcelado', valor: 2272.99, parcelas: 10, juros: 'sem_juros', por: 'operadora' }
    ]);
    dom.window.close();
});

test('misto que não soma o valor da venda não deixa salvar', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    d.getElementById('valorVenda').value = 'R$ 1.000,00';
    d.getElementById('formaPagamento').value = 'misto';
    w.toggleParcelas();
    const partes = d.querySelectorAll('#partesPagamentoMisto .parte-valor');
    partes[0].value = '100,00';
    partes[1].value = '800,00';
    assert.equal(w.validarPagamentoMistoFormulario(), false);
    assert.match(d.getElementById('somaPagamentoMisto').textContent, /R\$\s900,00 de R\$\s1\.000,00/);
    dom.window.close();
});

test('serviço avulso não exige localizador nem passageiros e guarda a referência à parte', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    w.definirClientePorId(person.id);
    d.getElementById('tipoVendaServico').checked = true;
    w.toggleTipoVenda();
    assert.equal(d.getElementById('secaoPassageiros').style.display, 'none');
    preencher(d, {
        servicoDescricao: 'Taxa de alteração de voo', servicoData: '2026-12-16', servicoReferencia: 'sint99',
        valorVenda: 'R$ 150,00', valorCusto: 'R$ 0,00', formaPagamento: 'pix', statusPagamento: 'recebido'
    });
    w.calcularMargem(); w.toggleValorRecebido(); w.validarDatasVenda(); w.validarLocalizadorOuCompra();
    assert.deepEqual(invalidos(d), []);
    assert.ok(await w.salvarVenda(), w.__errors.join(' | '));
    const salva = JSON.parse(w.localStorage.getItem('emissao_vendas'))[0];
    assert.equal(salva.tipoVenda, 'servico');
    assert.deepEqual(salva.localizadores, []);
    assert.deepEqual(salva.servico, { descricao: 'Taxa de alteração de voo', data: '2026-12-16', referencia: 'SINT99' });
    assert.equal(Object.hasOwn(salva, 'pagamentos'), false, 'campos novos só entram quando usados');
    dom.window.close();
});

test('parcelado pela operadora libera mais de 5x abaixo de R$ 1.500 e guarda juros e quem parcelou', async () => {
    const { dom, w, d } = await fixture();
    w.abrirModalVenda();
    d.getElementById('valorVenda').value = 'R$ 1.000,00';
    d.getElementById('formaPagamento').value = 'credito_parcelado';
    w.toggleParcelas();
    assert.equal(d.getElementById('parcelamentoJuros').required, true, 'venda nova pede juros');
    assert.equal(d.querySelector('#parcelas option[value="10"]').disabled, true, 'agência segue a trava de 5x');
    d.getElementById('parcelamentoPor').value = 'operadora';
    w.aplicarRegrasParcelas();
    assert.equal(d.querySelector('#parcelas option[value="10"]').disabled, false);
    dom.window.close();
});

test('editar uma venda antiga não acrescenta campos novos nem muda o sentido dela', async () => {
    const antiga = {
        id: 'antiga-1', tipoVenda: 'aereo', clienteId: person.id, clienteViaja: true, quantidadePassageiros: 1, passageiros: [],
        localizadores: ['SINTOLD'], numeroCompra: '', companhiaAerea: 'LA', origem: 'BSB', destino: 'POA',
        dataEmbarque: '2027-10-27', horaEmbarque: '10:10', dataVolta: '', horaVolta: '',
        valorVenda: 1500, valorCusto: 1400, valorLucro: 100, formaPagamento: 'credito_parcelado', parcelas: 6,
        statusPagamento: 'recebido', valorRecebido: 1500, dataPagamento: '2026-10-01', statusVenda: 'emitida',
        dataVenda: '2026-10-01', horaVenda: '12:00', origemVenda: 'nao_informado'
    };
    const { dom, w, d } = await fixture([antiga]);
    w.abrirModalVenda('antiga-1');
    assert.equal(d.getElementById('tipoVendaAereo').checked, true);
    assert.equal(d.getElementById('secaoVoo').style.display, '');
    assert.equal(d.getElementById('parcelamentoJuros').required, false, 'venda antiga não é obrigada a informar juros');
    d.getElementById('observacoes').value = 'Ajuste sintético';
    w.calcularMargem(); w.validarValoresFinanceiros(); w.validarDatasVenda(); w.validarLocalizadorOuCompra();
    // jsdom não repassa a companhia pela busca; marcamos a opção direto, como nos outros testes.
    d.querySelector('#companhiaAerea option[value="LA"]').selected = true;
    assert.deepEqual(invalidos(d), []);
    assert.ok(await w.salvarVenda(), w.__errors.join(' | '));
    const salva = JSON.parse(w.localStorage.getItem('emissao_vendas'))[0];
    for (const campo of ['hotel', 'veiculo', 'servico', 'pagamentos', 'parcelamentoJuros', 'parcelamentoPor']) {
        assert.equal(Object.hasOwn(salva, campo), false, campo);
    }
    assert.equal(salva.companhiaAerea, 'LA');
    assert.equal(salva.dataEmbarque, '2027-10-27');
    assert.equal(salva.parcelas, 6);
    dom.window.close();
});
