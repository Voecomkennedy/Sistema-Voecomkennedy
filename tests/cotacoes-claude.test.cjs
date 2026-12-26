const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/cotacoes-claude.js');

const opcao = (extra = {}) => ({ origem: 'gyn', destino: 'EZE', data_ida: '2027-08-03', data_volta: '2027-08-10',
    companhia: 'GOL', fonte: 'HotelDO', adultos: 2, pix: 9000, cartao: '10x de R$ 900,00', ...extra });
const entrada = (id, dados = {}, extra = {}) => ({ id, chave: `pedido-${id}`, criado_em: '2027-01-05T14:00:00Z',
    dados: { pedido: 'pedido-teste', cliente: 'Teste Sintético Silva', origem_cotacao: 'Alerta do grupo', cotado_em: '2027-01-05', opcoes: [opcao()], ...dados }, ...extra });
const aplicar = (cotacoes, entradas, clientes = []) => C.aplicar(cotacoes, entradas, clientes, '2027-01-06T10:00:00Z');

test('um pedido com três opções vira uma cotação só, com a origem e o menor valor', () => {
    const { cotacoes, resultado } = aplicar([], [entrada('e1', { opcoes: [opcao(), opcao({ companhia: 'LATAM', pix: 7500 }), opcao({ destino: 'MAD', pix: 8200 })] })]);
    assert.equal(cotacoes.length, 1);
    assert.deepEqual([resultado.novas, resultado.atualizadas, resultado.problemas.length], [1, 0, 0]);
    const q = cotacoes[0];
    assert.equal(q.id, 'claude-e1');
    assert.equal(q.origemCotacao, 'alerta_grupo');
    assert.equal(q.opcoes.length, 3);
    assert.equal(q.valorTotalPix, 7500);
    assert.equal(q.valorPorPessoa, 3750);
    assert.equal(q.companhiaAerea, 'LATAM');
    assert.equal(q.origem, 'GYN');
    assert.equal(q.status, 'aberta');
    assert.equal(q.dataCriacao, '2027-01-05T15:00:00.000Z');
    assert.equal(q.clienteId, undefined);
});

test('aplicar a mesma entrada de novo não duplica nem altera nada', () => {
    const primeira = aplicar([], [entrada('e1')]).cotacoes;
    const segunda = aplicar(primeira, [entrada('e1')]);
    assert.deepEqual(segunda.cotacoes, primeira);
    assert.equal(segunda.resultado.novas + segunda.resultado.atualizadas, 0);
});

test('opção enviada outro dia entra no mesmo pedido, sem repetir as antigas', () => {
    const base = aplicar([], [entrada('e1')]).cotacoes;
    const { cotacoes, resultado } = aplicar(base, [entrada('e2', { cotado_em: '2027-02-02', opcoes: [opcao(), opcao({ pix: 8000 })], origem_cotacao: '' })]);
    assert.equal(cotacoes.length, 1);
    assert.equal(resultado.atualizadas, 1);
    assert.equal(cotacoes[0].opcoes.length, 2);
    assert.equal(cotacoes[0].valorTotalPix, 8000);
    assert.equal(cotacoes[0].origemCotacao, 'alerta_grupo');
    assert.equal(cotacoes[0].dataCriacao, base[0].dataCriacao);
    assert.deepEqual(cotacoes[0].entradasClaude, ['e1', 'e2']);
});

test('aviso de perdida fecha a cotação; opção nova reabre; convertida nunca é mexida', () => {
    const base = aplicar([], [entrada('e1')]).cotacoes;
    const perdida = aplicar(base, [entrada('e2', { situacao: 'perdida', opcoes: [] })]).cotacoes;
    assert.equal(perdida[0].status, 'perdida');
    assert.equal(perdida[0].valorTotalPix, 9000);
    assert.equal(aplicar(perdida, [entrada('e3', { opcoes: [opcao({ pix: 7000 })] })]).cotacoes[0].status, 'aberta');
    const convertida = [{ ...base[0], status: 'convertida', vendaId: 'v1' }];
    const depois = aplicar(convertida, [entrada('e4', { opcoes: [opcao({ pix: 6000 })] })]).cotacoes;
    assert.equal(depois.length, 2);
    assert.deepEqual(depois[0], convertida[0]);
});

test('uma entrada com defeito não impede as outras e continua na caixa de entrada', () => {
    const { cotacoes, resultado } = aplicar([{ id: 'antiga', status: 'aberta' }], [
        entrada('ruim', { pedido: 'x', opcoes: [] }), entrada('ruim2', { pedido: 'y', cotado_em: '' }, { criado_em: 'nada' }), entrada('boa', { pedido: 'z' })]);
    assert.deepEqual(cotacoes.map(c => c.id), ['antiga', 'claude-boa']);
    assert.deepEqual(resultado.problemas.map(p => p.id), ['ruim', 'ruim2']);
});

test('cliente só é ligado sem dúvida: nome completo único ou telefone com o mesmo primeiro nome', () => {
    const clientes = [{ id: 'a', nome: 'Teste Sintético Silva' }, { id: 'b', nome: 'Ana' }, { id: 'c', nome: 'Ana Lima', telefone: '(62) 98888-7777' }];
    assert.equal(aplicar([], [entrada('1')], clientes).cotacoes[0].clienteId, 'a');
    assert.equal(aplicar([], [entrada('1', { cliente: 'Ana' })], clientes).cotacoes[0].clienteId, undefined);
    assert.equal(aplicar([], [entrada('1', { cliente: 'Ana', telefone: '5562988887777' })], clientes).cotacoes[0].clienteId, 'c');
    assert.equal(aplicar([], [entrada('1')], [clientes[0], { id: 'z', nome: 'Teste Sintetico Silva' }]).cotacoes[0].clienteId, undefined);
});

test('origem desconhecida vira não informado e link inseguro é descartado', () => {
    const q = aplicar([], [entrada('1', { origem_cotacao: 'inventada', opcoes: [opcao({ link: 'javascript:alert(1)', pdf: 'https://exemplo.test/a.pdf' })] })]).cotacoes[0];
    assert.equal(q.origemCotacao, 'nao_informado');
    assert.equal(q.opcoes[0].link, '');
    assert.equal(q.opcoes[0].pdf, 'https://exemplo.test/a.pdf');
    assert.equal(C.origem('atendimento_direto'), 'atendimento_direto');
});

test('a venda acha a cotação certa e nunca sugere cotação fechada ou de outro cadastro', () => {
    const pessoas = [{ id: 'a', nome: 'Teste Sintético Silva' }, { id: 'b', nome: 'Teste Outro Souza' }];
    const [q] = aplicar([], [entrada('1')], pessoas).cotacoes;
    const semCadastro = { ...q, id: 'q2', clienteId: undefined, nomeCliente: 'Teste' };
    const venda = { clienteId: 'a', destino: 'EZE', dataEmbarque: '2027-08-03' };
    assert.deepEqual(C.cotacoesParaVenda(venda, [q, semCadastro], pessoas).map(a => a.cotacao.id), ['claude-1', 'q2']);
    assert.deepEqual(C.cotacoesParaVenda({ ...venda, clienteId: 'b' }, [q], pessoas), []);
    assert.deepEqual(C.cotacoesParaVenda({ clienteId: 'b', destino: 'MIA' }, [semCadastro], pessoas), []);
    assert.deepEqual(C.cotacoesParaVenda(venda, [{ ...q, status: 'perdida' }, { ...q, status: 'convertida' }], pessoas), []);
    assert.equal(C.cotacoesParaVenda({ nome: 'Outro Nome', pedido: 'pedido-teste' }, [q], pessoas)[0].mesmoPedido, true);
});

// ===== Fluxo com a caixa de entrada simulada =====
function ambiente({ linhas, pendente = false, falhaMarcar = false }) {
    const guardadas = [];
    globalThis.getSupabaseClient = () => ({ from: () => {
        const filtros = {}; let mudanca = null;
        const consulta = {
            select: () => consulta, update: m => { mudanca = m; return consulta; }, eq: (k, v) => { filtros[k] = v; return consulta; },
            order: () => consulta,
            then: (ok) => {
                const alvo = linhas.filter(l => Object.entries(filtros).every(([k, v]) => l[k] === v));
                if (mudanca && falhaMarcar) return ok({ error: new Error('fora do ar') });
                if (mudanca) alvo.forEach(l => Object.assign(l, mudanca));
                return ok({ data: alvo.map(l => ({ ...l })), error: null });
            }
        };
        return consulta;
    } });
    globalThis.IntegrityStore = { ready: true, state: { pending: pendente } };
    globalThis.StorageManager = {
        getCotacoes: () => guardadas,
        gravar: async (_, [entradas]) => { const r = C.aplicar(guardadas, entradas, []); guardadas.splice(0, guardadas.length, ...r.cotacoes); return r.resultado; }
    };
    return guardadas;
}

test('a entrada só sai da caixa quando a cotação já está confirmada na nuvem', async () => {
    const linhas = [{ ...entrada('e1'), tipo: 'cotacao', status: 'pendente' }, { ...entrada('v1'), tipo: 'venda', status: 'pendente' }];
    const guardadas = ambiente({ linhas });
    assert.equal((await C.importar()).novas, 1);
    assert.equal(linhas[0].status, 'pendente');
    globalThis.IntegrityStore.state.pending = true;
    await C.importar();
    assert.equal(linhas[0].status, 'pendente');
    globalThis.IntegrityStore.state.pending = false;
    assert.equal((await C.importar()).novas, 0);
    assert.equal(linhas[0].status, 'lancada');
    assert.equal(linhas[1].status, 'pendente');
    assert.equal(guardadas.length, 1);
});

test('se a nuvem perder a cotação antes da confirmação, ela entra de novo; se ele excluir, não volta', async () => {
    const linhas = [{ ...entrada('e1'), tipo: 'cotacao', status: 'pendente' }];
    const guardadas = ambiente({ linhas });
    await C.importar();
    guardadas.length = 0;
    assert.equal((await C.importar()).novas, 1);
    await C.descartar(guardadas[0]);
    guardadas.length = 0;
    assert.equal((await C.importar()).novas, 0);
    assert.equal(linhas[0].status, 'descartada');
});
