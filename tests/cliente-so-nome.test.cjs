const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, ResourceLoader, VirtualConsole } = require('../cotador/node_modules/jsdom');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const person = { id: 'client-existente', tipo: 'cliente', nome: 'Maria Sintética Souza', cpf: '' };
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


function vooSemCliente(w, d, nomeDigitado) {
    d.getElementById('buscaCliente').value = nomeDigitado;
    d.getElementById('clienteId').value = '';
    for (const [id, valor] of Object.entries({
        origem: 'SDU', destino: 'CGH', dataEmbarque: '2027-03-10', horaEmbarque: '10:10',
        dataVolta: '2027-03-15', horaVolta: '18:00',
        quantidadePassageiros: '1', valorVenda: 'R$ 578,61', valorCusto: 'R$ 521,65',
        formaPagamento: 'pix', statusPagamento: 'pendente', valorRecebido: 'R$ 0,00'
    })) d.getElementById(id).value = valor;
    d.getElementById('companhiaAerea').value = 'LA';
    d.getElementById('clienteViaja').checked = false;
    w.gerarCamposPassageiros();
    d.getElementById('passageiroNome_1').value = 'Passageiro Sintético Alves';
    d.getElementById('localizador_1').value = 'SINTAA';
    w.calcularMargem(); w.toggleValorRecebido(); w.validarDatasVenda(); w.validarLocalizadorOuCompra();
}

test('salva a venda só com o nome do cliente e cria o cadastro sem CPF', async () => {
    const { dom, w, d } = await fixture();
    vooSemCliente(w, d, 'joão sintético dutra');
    const venda = await w.salvarVenda();
    assert.ok(venda, w.__errors.join(' | '));
    const pessoas = w.StorageManager.getPessoas();
    const novo = pessoas.find(p => String(p.id) === String(venda.clienteId));
    assert.ok(novo, 'venda aponta para o cadastro criado');
    assert.equal(novo.tipo, 'cliente');
    assert.equal(novo.nome, 'João Sintético Dutra');
    assert.equal(novo.cpf, '');
    assert.equal(novo.dataNascimento, '');
    assert.equal(pessoas.length, 2, 'cadastro existente intacto, só um novo');
    assert.ok(pessoas.some(p => p.id === person.id && p.nome === person.nome));
    dom.window.close();
});

test('sem nome digitado continua sem salvar', async () => {
    const { dom, w, d } = await fixture();
    vooSemCliente(w, d, '');
    assert.ok(!(await w.salvarVenda()));
    assert.equal(w.StorageManager.getVendas().length, 0);
    assert.equal(w.StorageManager.getPessoas().length, 1);
    dom.window.close();
});

test('nome parecido com cadastro existente: Cancelar não cria nada e mostra o cadastro', async () => {
    const { dom, w, d } = await fixture();
    w.confirm = () => false;
    vooSemCliente(w, d, 'Maria Sintética Souza');
    assert.ok(!(await w.salvarVenda()));
    assert.equal(w.StorageManager.getVendas().length, 0);
    assert.equal(w.StorageManager.getPessoas().length, 1);
    assert.match(d.getElementById('sugestoesClienteClaude').textContent, /Maria Sintética Souza/);
    dom.window.close();
});

test('cliente já selecionado da lista: nada novo é criado', async () => {
    const { dom, w, d } = await fixture();
    vooSemCliente(w, d, '');
    w.definirClientePorId(person.id);
    const venda = await w.salvarVenda();
    assert.ok(venda, w.__errors.join(' | '));
    assert.equal(venda.clienteId, person.id);
    assert.equal(w.StorageManager.getPessoas().length, 1);
    dom.window.close();
});
