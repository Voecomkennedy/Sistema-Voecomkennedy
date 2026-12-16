// Recuperação seletiva de venda e de cliente pela tela de histórico (vistoria de 16/12/2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function carregarStore(body) {
    const memoria = { emissao_cloud_sync_usuario_local: 'dono' };
    const contas = new Map();
    const window = {
        localStorage: { getItem: k => memoria[k] ?? null, setItem: (k, v) => { memoria[k] = String(v); } },
        document: { dispatchEvent() {} }
    };
    window.window = window;
    // IndexedDB mínimo: uma transação lê a conta, grava e termina.
    const db = {
        transaction() {
            const tx = { objectStore: nome => nome === 'accounts' ? {
                get(owner) { const req = {}; setTimeout(() => { req.result = JSON.parse(JSON.stringify(contas.get(owner) || null)); req.onsuccess(); fecharDepois(); }); return req; },
                put(valor) { tx._put = valor; }
            } : { add() {} }, abort() { tx._abortada = true; } };
            const fecharDepois = () => setTimeout(() => {
                if (tx._abortada) return tx.onabort?.();
                if (tx._put) contas.set(tx._put.owner, JSON.parse(JSON.stringify(tx._put)));
                tx.oncomplete?.();
            });
            return tx;
        }
    };
    const ctx = vm.createContext({ window, globalThis: window, localStorage: window.localStorage, CustomEvent: class {}, crypto: { randomUUID: () => 'id-' + Math.random() }, JSON, Object, Array, String, Number, Math, Date, Error, Promise, Set, setTimeout });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'integrity-store.js'), 'utf8'), ctx);
    const store = window.IntegrityStore;
    const estado = { owner: 'dono', revision: 1, body, pending: false };
    contas.set('dono', JSON.parse(JSON.stringify(estado)));
    Object.assign(store, { ready: true, owner: 'dono', generation: 0, db, state: JSON.parse(JSON.stringify(estado)),
        refresh: async function () { this.state = JSON.parse(JSON.stringify(contas.get('dono'))); }, _project: async () => {} });
    return { store, conta: () => contas.get('dono') };
}

const vazio = () => ({ emissao_vendas: [], emissao_pessoas: [], emissao_pacotes: [], emissao_cotacoes: [] });

test('venda apagada volta sem mexer nas outras vendas e registra a recuperação', async () => {
    const antes = { ...vazio(), emissao_pessoas: [{ id: 'c1', nome: 'Cliente' }],
        emissao_vendas: [{ id: 'v1', clienteId: 'c1', valorVenda: 1000, historicoAlteracoes: [{ acao: 'criacao' }] }, { id: 'v2', clienteId: 'c1', valorVenda: 500 }] };
    const atual = { ...antes, emissao_vendas: [{ id: 'v2', clienteId: 'c1', valorVenda: 700 }] };
    const { store, conta } = carregarStore(atual);
    const previa = await store.previewRecord(antes, 'emissao_vendas', 'v1');
    assert.equal(previa.before, null);
    assert.equal(conta().revision, 1, 'a prévia não altera nada');
    await store.restoreRecord(previa);
    const vendas = conta().body.emissao_vendas;
    assert.deepEqual(vendas.map(v => v.id), ['v2', 'v1']);
    assert.equal(vendas.find(v => v.id === 'v2').valorVenda, 700, 'a outra venda fica como estava');
    assert.equal(vendas.find(v => v.id === 'v1').historicoAlteracoes.at(-1).acao, 'recuperacao');
    assert.equal(conta().revision, 2);
});

test('venda alterada volta ao valor antigo; prévia vencida não sobrescreve edição nova', async () => {
    const antiga = { ...vazio(), emissao_pessoas: [{ id: 'c1' }], emissao_vendas: [{ id: 'v1', clienteId: 'c1', valorVenda: 1000 }] };
    const { store, conta } = carregarStore({ ...antiga, emissao_vendas: [{ id: 'v1', clienteId: 'c1', valorVenda: 10 }] });
    const previa = await store.previewRecord(antiga, 'emissao_vendas', 'v1');
    // Outra aba edita depois da prévia.
    await store.transact(body => { body.emissao_vendas[0].valorVenda = 20; });
    await assert.rejects(store.restoreRecord(previa), e => e.code === 'INTEGRITY_CONFLICT');
    assert.equal(conta().body.emissao_vendas[0].valorVenda, 20);
    await store.restoreRecord(await store.previewRecord(antiga, 'emissao_vendas', 'v1'));
    assert.equal(conta().body.emissao_vendas[0].valorVenda, 1000);
});

test('venda sem o cliente atual pede para recuperar o cliente primeiro', async () => {
    const antiga = { ...vazio(), emissao_pessoas: [{ id: 'c1', nome: 'Apagado' }], emissao_vendas: [{ id: 'v1', clienteId: 'c1' }] };
    const { store, conta } = carregarStore(vazio());
    await assert.rejects(store.previewRecord(antiga, 'emissao_vendas', 'v1'), e => e.code === 'RECOVERY_CONTACT');
    await store.restoreRecord(await store.previewRecord(antiga, 'emissao_pessoas', 'c1'));
    assert.equal(conta().body.emissao_pessoas[0].nome, 'Apagado');
    await store.restoreRecord(await store.previewRecord(antiga, 'emissao_vendas', 'v1'));
    assert.equal(conta().body.emissao_vendas.length, 1);
});

test('tipo de registro fora da lista é recusado', async () => {
    const { store } = carregarStore(vazio());
    await assert.rejects(store.previewRecord(vazio(), 'emissao_pacotes', 'x'), e => e.code === 'RECOVERY_KIND');
});
