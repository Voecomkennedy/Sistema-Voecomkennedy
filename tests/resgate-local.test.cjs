const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Resgate = require('../js/resgate-local.js');

// Dados sintéticos. Confere que o resgate só lê e nunca exporta login.
function fakeStorage(entries) {
    const keys = Object.keys(entries);
    return {
        get length() { return keys.length; },
        key: i => keys[i],
        getItem: k => entries[k],
        setItem() { throw new Error('rescue must not write'); },
        removeItem() { throw new Error('rescue must not write'); }
    };
}

test('rescue finds packages, sales and people, including inside recovery copies, without duplicates', () => {
    const pacote = { id: 'pk1', numeroVoucher: 'VCK-000001', hotel: { nome: 'Hotel Sintético' }, acomodacao: { dataCheckin: '2026-08-14' }, passageiros: [{ nome: 'Fulana' }] };
    const venda = { id: 'v1', dataVenda: '2026-04-22', localizadores: ['SINT01'], origem: 'POA', destino: 'GIG', valorVenda: 100 };
    const pessoa = { id: 'p1', nome: 'Fulana', tipo: 'cliente' };
    const storage = fakeStorage({
        emissao_pacotes: JSON.stringify([pacote]),
        emissao_vendas: JSON.stringify([venda]),
        emissao_pessoas: JSON.stringify([pessoa]),
        emissao_cache_recuperacao_v1: JSON.stringify([{ dados: { emissao_vendas: JSON.stringify([venda]) } }]),
        vck_voucher_seq: '19',
        'sb-projeto-auth-token': JSON.stringify({ access_token: 'segredo' })
    });
    const fontes = Resgate.lerLocalStorage(storage);
    assert.ok(!fontes.some(f => /auth-token/.test(f.nome)), 'login token is never read');
    const a = Resgate.analisar(fontes);
    assert.deepEqual(a.totais, { vendas: 1, pacotes: 1, pessoas: 1 });
    const v = a.registros.find(r => r.tipo === 'venda');
    assert.equal(v.origens.length, 2, 'records the two places it was found');
    assert.equal(Resgate.resumoRegistro(a.registros.find(r => r.tipo === 'pacote')).codigo, 'VCK-000001');
});

test('rescue page loads no login or cloud sync script', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '..', 'resgate.html'), 'utf8');
    const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(scripts, ['js/resgate-local.js?v=1']);
    const codigo = fs.readFileSync(path.resolve(__dirname, '..', 'js', 'resgate-local.js'), 'utf8');
    const semComentarios = codigo.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(semComentarios, /setItem|removeItem|\.clear\(|supabase|fetch\(/i);
});
