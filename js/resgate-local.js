// ============================================
// Resgate de dados antigos deste navegador (SÓ LEITURA)
// ============================================
// Procura vendas, pacotes e pessoas que ficaram guardados no navegador
// (localStorage e IndexedDB) e nunca chegaram à nuvem. Esta página não grava
// nada: não usa setItem, não abre banco novo e não conversa com o Supabase.
(function(root) {
    'use strict';

    function tentarJSON(texto) {
        if (typeof texto !== 'string') return texto;
        const t = texto.trim();
        if (!t || (t[0] !== '[' && t[0] !== '{')) return undefined;
        try { return JSON.parse(t); } catch (e) { return undefined; }
    }

    function tipoRegistro(item) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
        if (item.numeroVoucher || (item.hotel && item.acomodacao)) return 'pacote';
        if (item.dataVenda || item.localizadores || item.localizador || item.valorVenda !== undefined) return 'venda';
        if (item.nome && (item.tipo === 'cliente' || item.tipo === 'passageiro' || item.tipo === 'fornecedor' || item.cpf !== undefined)) return 'pessoa';
        return '';
    }

    // Percorre qualquer estrutura (cópias de recuperação, conflitos, filas)
    // e junta os registros que parecem venda, pacote ou pessoa.
    function coletar(valor, origem, saida, profundidade = 0, vistos = new Set()) {
        if (profundidade > 8 || valor === null || typeof valor !== 'object') {
            const json = tentarJSON(valor);
            if (json !== undefined && json !== valor && profundidade <= 8) coletar(json, origem, saida, profundidade + 1, vistos);
            return;
        }
        if (vistos.has(valor)) return;
        vistos.add(valor);
        const tipo = tipoRegistro(valor);
        if (tipo) saida.push({ tipo, origem, registro: valor });
        const filhos = Array.isArray(valor) ? valor : Object.values(valor);
        for (const filho of filhos) coletar(filho, origem, saida, profundidade + 1, vistos);
    }

    function chaveRegistro(r) {
        const x = r.registro;
        return r.tipo + ':' + (x.id || x.numeroVoucher || JSON.stringify(x));
    }

    // Junta registros repetidos (o mesmo pode estar em várias cópias).
    function analisar(fontes) {
        const achados = [];
        for (const fonte of fontes) coletar(fonte.valor, fonte.nome, achados);
        const unicos = new Map();
        for (const r of achados) {
            const k = chaveRegistro(r);
            if (!unicos.has(k)) unicos.set(k, { ...r, origens: [r.origem] });
            else if (!unicos.get(k).origens.includes(r.origem)) unicos.get(k).origens.push(r.origem);
        }
        const lista = [...unicos.values()];
        const contar = tipo => lista.filter(r => r.tipo === tipo).length;
        return {
            registros: lista,
            totais: { vendas: contar('venda'), pacotes: contar('pacote'), pessoas: contar('pessoa') }
        };
    }

    // Login e senhas de sessão nunca entram no arquivo de resgate.
    function chaveSensivel(nome) {
        return /^sb-|auth|token|session|senha|password/i.test(String(nome || ''));
    }

    function lerLocalStorage(storage) {
        const fontes = [];
        if (!storage) return fontes;
        for (let i = 0; i < storage.length; i++) {
            const nome = storage.key(i);
            if (chaveSensivel(nome)) continue;
            const texto = storage.getItem(nome);
            fontes.push({ nome: 'localStorage:' + nome, bruto: texto, tamanho: (texto || '').length, valor: tentarJSON(texto) ?? texto });
        }
        return fontes;
    }

    // Só abre bancos que já existem (indexedDB.databases); nunca cria banco novo.
    async function lerIndexedDB(idb) {
        const fontes = [];
        if (!idb || typeof idb.databases !== 'function') return fontes;
        const bancos = await idb.databases();
        for (const banco of bancos) {
            if (!banco.name || chaveSensivel(banco.name)) continue;
            const db = await new Promise((resolve) => {
                const req = idb.open(banco.name);
                req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (e) { /* nada */ } };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
            });
            if (!db) continue;
            for (const loja of Array.from(db.objectStoreNames)) {
                const valores = await new Promise((resolve) => {
                    try {
                        const req = db.transaction(loja, 'readonly').objectStore(loja).getAll();
                        req.onsuccess = () => resolve(req.result || []);
                        req.onerror = () => resolve([]);
                    } catch (e) { resolve([]); }
                });
                fontes.push({ nome: 'indexedDB:' + banco.name + '/' + loja, tamanho: JSON.stringify(valores).length, valor: valores });
            }
            db.close();
        }
        return fontes;
    }

    function resumoRegistro(r) {
        const x = r.registro;
        if (r.tipo === 'pacote') {
            return {
                tipo: 'Pacote', codigo: x.numeroVoucher || '',
                nome: (x.passageiros && x.passageiros[0] && x.passageiros[0].nome) || x.nomeCliente || '',
                detalhe: [x.hotel && x.hotel.nome, x.acomodacao && x.acomodacao.dataCheckin].filter(Boolean).join(' · '),
                data: x.dataVenda || x.dataCadastro || ''
            };
        }
        if (r.tipo === 'venda') {
            const locs = Array.isArray(x.localizadores) ? x.localizadores.join(', ') : (x.localizador || '');
            return {
                tipo: 'Venda', codigo: locs, nome: x.nomeCliente || '',
                detalhe: [x.origem, x.destino].filter(Boolean).join(' → ') + (x.valorVenda ? ' · R$ ' + x.valorVenda : ''),
                data: x.dataVenda || x.dataCadastro || ''
            };
        }
        return { tipo: 'Pessoa', codigo: x.cpf || '', nome: x.nome || '', detalhe: x.telefone || '', data: x.dataCadastro || '' };
    }

    const api = { tentarJSON, tipoRegistro, chaveSensivel, analisar, lerLocalStorage, lerIndexedDB, resumoRegistro };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.ResgateLocal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
