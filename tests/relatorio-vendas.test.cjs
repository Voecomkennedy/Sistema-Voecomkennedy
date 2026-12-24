const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/venda-tipos.js');
const Relatorio = require('../js/relatorio-vendas.js');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const pessoas = {
    c1: { nome: 'Cliente Sintético' },
    f1: { nome: 'Fornecedor A' },
    f2: { nome: 'Fornecedor B' }
};
const ctx = {
    pessoa: id => pessoas[id] || null,
    financeiro: v => ({
        statusVenda: v.statusVenda || 'nao_informado',
        statusPagamento: v.statusPagamento || 'nao_informado',
        receitaProjetada: v.valorVenda,
        custoLiquido: v.valorCusto,
        lucroProjetado: v.valorVenda - v.valorCusto,
        receitaRealizada: v.statusPagamento === 'recebido' ? v.valorVenda : null
    }),
    codigos: v => v.localizadores || [],
    companhias: v => [v.companhiaAerea, v.companhiaAereaVolta].filter(Boolean),
    nomeCompanhia: c => ({ LA: 'LATAM', G3: 'GOL' }[c] || ''),
    nomeAeroporto: c => ({ GYN: 'Goiânia', LIS: 'Lisboa' }[c] || ''),
    origemVenda: v => (v === 'alerta_grupo' ? 'Alerta do grupo' : 'Não informado')
};
const col = nome => Relatorio.CABECALHO.indexOf(nome);

test('passagem ida e volta: itinerário, datas, companhias, fornecedores e valores', () => {
    const [cab, l] = Relatorio.montar([{
        dataVenda: '2026-12-10', clienteId: 'c1', tipoVenda: 'aereo', localizadores: ['ABC123'],
        origem: 'gyn', destino: 'LIS', dataEmbarque: '2027-05-10', horaEmbarque: '08:00',
        dataVolta: '2027-05-21', horaVolta: '22:10', companhiaAerea: 'LA', companhiaAereaVolta: 'G3',
        numeroVoo: 'LA8084', quantidadePassageiros: 2, passageiros: [{ nome: 'P1', cpf: '99988877766' }, { nome: 'P2' }],
        fornecedorId: 'f1', fornecedorId2: 'f2', statusVenda: 'emitida', statusPagamento: 'recebido',
        formaPagamento: 'pix', valorVenda: 5000.5, valorCusto: 4500, origemVenda: 'alerta_grupo'
    }], ctx);
    assert.equal(cab.length, l.length);
    assert.equal(l[col('Data da venda')], '10/12/2026');
    assert.equal(l[col('Itinerário')], 'Goiânia (GYN) → Lisboa (LIS) → Goiânia (GYN)');
    assert.equal(l[col('Ida / início')], '10/05/2027 08:00');
    assert.equal(l[col('Volta / fim')], '21/05/2027 22:10');
    assert.equal(l[col('Companhia')], 'LATAM + GOL');
    assert.equal(l[col('Nomes dos passageiros')], 'P1, P2');
    assert.ok(!l.join(' ').includes('99988877766'), 'CPF não vai para o relatório');
    assert.equal(l[col('Fornecedor')], 'Fornecedor A + Fornecedor B');
    assert.equal(l[col('Vendido')], '5000,50');
    assert.equal(l[col('Lucro')], '500,50');
    assert.equal(l[col('Recebido')], '5000,50');
    assert.equal(l[col('Origem da venda')], 'Alerta do grupo');
});

test('só ida, hotel e arquivada', () => {
    const [, ida, hotel] = Relatorio.montar([
        { dataVenda: '2026-12-01', tipoVenda: 'aereo', origem: 'GYN', destino: 'XXX', dataEmbarque: '2027-01-02', valorVenda: 100, valorCusto: 90 },
        { dataVenda: '2026-12-02', tipoVenda: 'hotel', nomeHotel: 'Hotel Sintético', hotel: { cidade: 'Cidade', checkin: '2027-01-10', checkout: '2027-01-12' },
          companhiaAerea: 'LA', excluidaEm: '2026-12-03', statusVenda: 'emitida', valorVenda: 300, valorCusto: 250 }
    ], ctx);
    assert.equal(ida[col('Itinerário')], 'Goiânia (GYN) → XXX');
    assert.equal(ida[col('Volta / fim')], 'Só ida');
    assert.equal(ida[col('Recebido')], '', 'pagamento não informado fica em branco, não zero');
    assert.equal(hotel[col('Itinerário')], 'Hotel Sintético · Cidade');
    assert.equal(hotel[col('Ida / início')], '10/01/2027');
    assert.equal(hotel[col('Companhia')], '', 'venda sem voo não mostra companhia');
    assert.equal(hotel[col('Hotel')], 'Hotel Sintético');
    assert.equal(hotel[col('Situação')], 'Emitida (arquivada)');
});

test('CSV: ponto e vírgula, BOM e célula que começa com = não vira fórmula', () => {
    const csv = Relatorio.paraCsv([['a;b', '=SOMA(1)', 'x"y']]);
    assert.equal(csv, '\ufeff"a;b";"\'=SOMA(1)";"x""y"');
});
