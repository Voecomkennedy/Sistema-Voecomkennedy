// Cópia completa do sistema para guardar fora do Supabase (vistoria de 16/12/2026).
// Chamada uma vez por semana pelo script do Google Drive do Kennedy (docs/BACKUP_SEMANAL_DRIVE.md).
// Entrega um JSON com vendas, clientes, cotações, caixa de entrada, documentos (arquivos em base64),
// conversas do atendimento e o histórico de versões. Só lê: não altera nada.
// Proteção: só responde com o cabeçalho x-chave igual ao valor salvo em backup_config.
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg } = await db.from("backup_config").select("chave").eq("id", 1).single();
  if (!cfg || req.headers.get("x-chave") !== String(cfg.chave)) return new Response("negado", { status: 401 });

  const { data: banco, error } = await db.rpc("backup_exportar_banco");
  if (error || !banco) return new Response(JSON.stringify({ erro: error?.message || "sem dados" }), { status: 500 });

  const falhas: string[] = [];
  const arquivos = [];
  for (const arq of banco.arquivos || []) {
    const { data, error: errDown } = await db.storage.from(arq.pasta).download(arq.caminho);
    if (errDown || !data) { falhas.push(arq.caminho); arquivos.push({ ...arq, base64: null }); continue; }
    arquivos.push({ ...arq, base64: encodeBase64(new Uint8Array(await data.arrayBuffer())) });
  }
  const resumo = {
    versao_dados: banco.dados_app?.[0]?.versao ?? null,
    vendas: banco.dados_app?.[0]?.conteudo?.emissao_vendas?.length ?? 0,
    pessoas: banco.dados_app?.[0]?.conteudo?.emissao_pessoas?.length ?? 0,
    cotacoes: banco.dados_app?.[0]?.conteudo?.emissao_cotacoes?.length ?? 0,
    arquivos: arquivos.length,
    arquivos_com_falha: falhas,
  };
  return new Response(JSON.stringify({ formato: 1, resumo, ...banco, arquivos }), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
});
