const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Dados 100% sintéticos. Bloqueio aéreo: um localizador, emissões separadas.
const base = {
    dataVenda: '2026-01-01', statusVenda: 'emitida', statusPagamento: 'pendente',
    valorVenda: 1, valorCusto: 1, valorRecebido: 0,
    clienteId: 'cli', clienteViaja: false, localizadores: ['SINT01']
};
const pessoas = [
    { id: 'cli', tipo: 'cliente', nome: 'Cliente Sintético', cpf: '111.111.111-11' },
    { id: 'cli-2', tipo: 'cliente', nome: 'Outro Cliente', cpf: '222.222.222-22' }
];
const pax = (nome, extra = {}) => ({ id: '', nome, cpf: '', localizador: '', ...extra });
const venda = (id, passageiros, extra = {}) =>
    ({ ...base, id, passageiros, quantidadePassageiros: passageiros.length, ...extra });

function duplicidades(vendas, cadastro = pessoas) {
    const dados = { emissao_vendas: vendas, emissao_pessoas: cadastro };
    const localStorage = { getItem: k => (dados[k] ? JSON.stringify(dados[k]) : null), setItem() {} };
    const window = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/storage.js'), 'utf8'), { window, localStorage });
    return Array.from(window.StorageManager.analisarIntegridadeVendas())
        .filter(p => p.tipo === 'localizador_duplicado').map(p => p.vendaId).sort();
}

test('bloqueio com passageiros diferentes em cada venda não vira pendência', () => {
    assert.deepEqual(duplicidades([
        venda('a', [pax('Pessoa Um')], { clienteViaja: true, quantidadePassageiros: 2 }),
        venda('b', [pax('Pessoa Dois'), pax('Pessoa Três')])
    ]), []);
});

test('a mesma venda lançada duas vezes continua virando pendência', () => {
    assert.deepEqual(duplicidades([
        venda('a', [pax('Pessoa Um'), pax('Pessoa Dois')]),
        venda('b', [pax('Pessoa Um'), pax('Pessoa Dois')])
    ]), ['a', 'b']);
});

test('passageiro repetido é reconhecido pelo nome sem acento, pelo CPF ou pelo cadastro', () => {
    const repetidos = [
        [pax('José  da Silva'), pax('jose da silva')],
        [pax('Pessoa Um', { cpf: '333.333.333-33' }), pax('Pessoa U.', { cpf: '33333333333' })],
        [pax('Pessoa Um', { id: 'p1' }), pax('Pessoa Nome Corrigido', { id: 'p1' })]
    ];
    for (const [um, outro] of repetidos) {
        assert.deepEqual(duplicidades([venda('a', [um]), venda('b', [outro])]), ['a', 'b'], um.nome);
    }
});

test('faltando nome ou quantidade de passageiro, continua pedindo conferência', () => {
    const completa = venda('a', [pax('Pessoa Um')]);
    const incompletas = {
        'menos nomes que passageiros': venda('b', [pax('Pessoa Dois')], { quantidadePassageiros: 2 }),
        'nome vazio': venda('b', [pax(' ')]),
        'sem lista de passageiros': venda('b', [], { passageiros: undefined, quantidadePassageiros: 1 }),
        'sem quantidade': venda('b', [], { quantidadePassageiros: 0 }),
        'cliente que viaja sem cadastro': venda('b', [], { clienteViaja: true, clienteId: 'sumiu', quantidadePassageiros: 1 })
    };
    for (const [motivo, incompleta] of Object.entries(incompletas)) {
        assert.deepEqual(duplicidades([completa, incompleta]), ['a', 'b'], motivo);
    }
});

test('cliente que viaja conta como passageiro da venda', () => {
    const soCliente = { clienteViaja: true, quantidadePassageiros: 1 };
    assert.deepEqual(duplicidades([venda('a', [], soCliente), venda('b', [], soCliente)]), ['a', 'b'], 'viaja nas duas');
    assert.deepEqual(duplicidades([venda('a', [], soCliente), venda('b', [pax('Cliente Sintético')])]), ['a', 'b'], 'cliente numa, passageiro na outra');
    assert.deepEqual(duplicidades([venda('a', [], soCliente), venda('b', [], { ...soCliente, clienteId: 'cli-2' })]), [], 'clientes diferentes');
});

test('com três vendas no localizador, uma repetição mantém todas em conferência', () => {
    assert.deepEqual(duplicidades([
        venda('a', [pax('Pessoa Um')]), venda('b', [pax('Pessoa Dois')]), venda('c', [pax('Pessoa Um')])
    ]), ['a', 'b', 'c']);
});

test('número da compra repetido segue como antes', () => {
    const vendas = [
        venda('a', [pax('Pessoa Um')], { localizadores: [], numeroCompra: 'LA111' }),
        venda('b', [pax('Pessoa Dois')], { localizadores: ['SINT02'], numeroCompra: 'la-111' }),
        venda('c', [pax('Pessoa Três')], { localizadores: ['SINT03'], numeroCompra: 'LA222' }),
        venda('d', [pax('Pessoa Quatro')], { localizadores: ['SINT04'], numeroCompra: 'LA222' })
    ];
    assert.deepEqual(duplicidades(vendas), ['a', 'b']);
});
