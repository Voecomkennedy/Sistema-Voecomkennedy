const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('../cotador/node_modules/jsdom');
const Docs = require('../js/venda-documentos.js');

// Dados 100% sintéticos: nenhum teste acessa a conta real nem o Supabase.
const venda = { id: 'v1', localizadores: ['aaa111', 'BBB222'], localizadorVolta: 'ccc333', numeroCompra: '9876543', clienteId: 'p1', origem: 'GYN', destino: 'IGU' };

test('códigos da venda juntam localizadores, volta e número da compra', () => {
    assert.deepEqual(Docs.codigosDaVenda(venda), ['AAA111', 'BBB222', 'CCC333', '9876543']);
    assert.deepEqual(Docs.codigosDoTexto('LA9574297OCLM / HOWEVW'), ['LA9574297OCLM', 'HOWEVW']);
});

test('documento do Claude entra pela venda que tem o mesmo localizador', () => {
    assert.equal(Docs.pertenceAVenda({ localizador: 'XYZ999 / BBB222' }, venda), true);
    assert.equal(Docs.pertenceAVenda({ localizador: 'ZZZ000' }, venda), false);
    assert.equal(Docs.pertenceAVenda({ venda_id: 'v1', localizador: 'ZZZ000' }, venda), true);
    // documento ligado a outra venda não aparece mesmo com localizador igual
    assert.equal(Docs.pertenceAVenda({ venda_id: 'v2', localizador: 'AAA111' }, venda), false);
    // código curto não liga por engano
    assert.equal(Docs.pertenceAVenda({ localizador: 'AB' }, { id: 'v3', localizadores: ['AB'] }), false);
});

test('lista mostra os documentos mais novos primeiro', () => {
    const lista = Docs.documentosDaVenda([
        { id: 'a', venda_id: 'v1', criado_em: '2026-12-01T10:00:00Z' },
        { id: 'b', localizador: 'AAA111', criado_em: '2026-12-02T10:00:00Z' },
        { id: 'c', localizador: 'OUTRO1', criado_em: '2026-12-03T10:00:00Z' }
    ], venda);
    assert.deepEqual(lista.map(d => d.id), ['b', 'a']);
});

test('arquivo aceito: PDF ou imagem até 10 MB', () => {
    assert.equal(Docs.validarArquivo({ type: 'application/pdf', size: 1000 }), '');
    assert.equal(Docs.validarArquivo({ type: 'image/jpeg', size: 1000 }), '');
    assert.match(Docs.validarArquivo({ type: 'application/zip', size: 1000 }), /Formato/);
    assert.match(Docs.validarArquivo({ type: 'application/pdf', size: 11 * 1024 * 1024 }), /10 MB/);
    assert.match(Docs.validarArquivo(null), /Escolha/);
    assert.equal(Docs.nomeSeguro('Cartão Embarque (1).pdf'), 'Cartao-Embarque-1-.pdf');
});

test('linha do documento escapa texto vindo do banco', () => {
    const html = Docs.linhaHTML({ id: '1', tipo: 'cartao', nome: '<img src=x onerror=alert(1)>.pdf', mime: 'application/pdf', tamanho: 2048, criado_em: '2026-12-16T12:00:00Z' }, true);
    assert.ok(!html.includes('<img'));
    assert.match(html, /Cartão de embarque/);
});

test('painel pede para salvar antes quando a venda é nova', async () => {
    const dom = new JSDOM('<div id="alvo"></div>');
    const alvo = dom.window.document.getElementById('alvo');
    await Docs.montarPainel(alvo, null);
    assert.match(alvo.textContent, /Salve a venda primeiro/);
    dom.window.close();
});

test('vendas.html carrega o painel de documentos', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'vendas.html'), 'utf8');
    assert.match(html, /id="documentosVenda"/);
    assert.match(html, /js\/venda-documentos\.js/);
    assert.match(html, /mostrarDocumentosVenda\(vendaId \? StorageManager\.getVendaById\(vendaId\) : null\)/);
});

test('conversa liga ao cliente pelo telefone e só mostra vendas dele', async () => {
    const { vendasDoTelefone, rotuloVenda } = await import('../js/conversa-documentos.mjs');
    const pessoas = [
        { id: 'p1', telefone: '(62) 99999-0001' },
        { id: 'p2', telefone: '62 99999-0002' },
        { id: 'p3', telefone: '62999990001', excluidaEm: '2026-01-01' }
    ];
    const vendas = [venda, { id: 'v2', clienteId: 'p2' }, { id: 'v4', clienteId: 'p1', excluidaEm: '2026-01-01' }];
    assert.deepEqual(vendasDoTelefone('5562999990001', pessoas, vendas).map(v => v.id), ['v1']);
    assert.deepEqual(vendasDoTelefone('', pessoas, vendas), []);
    assert.equal(rotuloVenda(venda, Docs.codigosDaVenda(venda)), 'AAA111 / BBB222 / CCC333 / 9876543 · GYN → IGU');
});

test('anexar, abrir e excluir usam a pasta privada e o registro do usuário', async () => {
    const uid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const chamadas = [];
    const linhas = [{ id: 'd0', venda_id: null, localizador: 'BBB222', tipo: 'cartao', nome: 'cartao.pdf', mime: 'application/pdf', tamanho: 100, caminho: `${uid}/BBB222/x-cartao.pdf`, origem: 'claude', criado_em: '2026-12-15T10:00:00Z' }];
    const consulta = () => { const q = { select: () => q, eq: (k, v) => { chamadas.push(['eq', k, v]); return q; }, order: () => q, range: () => q, single: () => q,
        insert: row => { chamadas.push(['insert', row]); q.novo = { id: 'd1', criado_em: '2026-12-16T10:00:00Z', ...row }; return q; },
        delete: () => { chamadas.push(['delete']); return q; },
        update: row => { chamadas.push(['update', row]); return q; },
        then: r => r({ data: q.novo || linhas, error: null }) }; return q; };
    const storage = { from: b => { chamadas.push(['bucket', b]); return {
        upload: async (c) => { chamadas.push(['upload', c]); return { error: null }; },
        remove: async (c) => { chamadas.push(['remove', c]); return { error: null }; },
        createSignedUrl: async (c, s) => ({ data: { signedUrl: 'https://exemplo.invalid/' + s }, error: null }) }; } };
    const dom = new JSDOM('<div id="alvo"></div>');
    global.getSupabaseClient = () => ({ from: () => consulta(), storage });
    global.Auth = { getUserId: async () => uid };
    try {
        const docs = await Docs.listarTodos();
        assert.equal(Docs.documentosDaVenda(docs, venda).length, 1);
        const novo = await Docs.enviar(venda, { name: 'Comprovante Pix.png', type: 'image/png', size: 500 }, 'comprovante');
        const up = chamadas.find(c => c[0] === 'upload');
        assert.match(up[1], new RegExp('^' + uid + '/V1/.+-Comprovante-Pix\\.png$'));
        assert.ok(chamadas.some(c => c[0] === 'bucket' && c[1] === 'venda-documentos'));
        const ins = chamadas.find(c => c[0] === 'insert')[1];
        assert.equal(ins.venda_id, 'v1'); assert.equal(ins.tipo, 'comprovante'); assert.equal(ins.origem, 'manual'); assert.equal(ins.user_id, uid);
        assert.equal(novo.id, 'd1');
        await Docs.excluir(novo);
        // Excluir só manda para a lixeira: nada é apagado do armazenamento nem da tabela.
        assert.ok(chamadas.some(c => c[0] === 'update' && typeof c[1].excluido_em === 'string'));
        assert.ok(!chamadas.some(c => c[0] === 'remove' || c[0] === 'delete'));
        await Docs.restaurar(novo);
        assert.ok(chamadas.some(c => c[0] === 'update' && c[1].excluido_em === null));
        const comLixeira = [{ ...linhas[0] }, { ...linhas[0], id: 'd9', excluido_em: '2026-12-16T12:00:00Z' }];
        assert.deepEqual(Docs.documentosDaVenda(comLixeira, venda).map(d => d.id), ['d0']);
        assert.deepEqual(Docs.lixeiraDaVenda(comLixeira, venda).map(d => d.id), ['d9']);
        await assert.rejects(Docs.enviar({ id: 'v1' }, { name: 'a.zip', type: 'application/zip', size: 5 }, 'outro'), /Formato/);
    } finally { delete global.getSupabaseClient; delete global.Auth; dom.window.close(); }
});

test('painel de outra venda não fica com os cliques nem com a lista da venda anterior', async () => {
    const dom = new JSDOM('<div id="alvo"></div>');
    const alvo = dom.window.document.getElementById('alvo');
    let liberar;
    const espera = new Promise(r => { liberar = r; });
    const antes = { Auth: globalThis.Auth, getSupabaseClient: globalThis.getSupabaseClient };
    globalThis.Auth = { getUserId: async () => 'u1' };
    globalThis.getSupabaseClient = () => ({
        from: () => ({ select: () => ({ eq: () => ({ order: () => ({ range: async () => { await espera; return { data: [{ id: 'd1', venda_id: 'v1', tipo: 'cartao', nome: 'da-venda-1.pdf', mime: 'application/pdf', criado_em: '2026-12-16T12:00:00Z' }], error: null }; } }) }) }) })
    });
    try {
        const carregandoV1 = Docs.montarPainel(alvo, venda);
        // Antes de a venda 1 terminar de carregar, o formulário passa para uma venda nova.
        await Docs.montarPainel(alvo, null);
        liberar();
        await carregandoV1;
        assert.match(alvo.textContent, /Salve a venda primeiro/);
        assert.ok(!alvo.textContent.includes('da-venda-1.pdf'));
        assert.equal(alvo.onclick, null);
        assert.equal(alvo.onchange, null);
    } finally {
        globalThis.Auth = antes.Auth;
        globalThis.getSupabaseClient = antes.getSupabaseClient;
        dom.window.close();
    }
});
