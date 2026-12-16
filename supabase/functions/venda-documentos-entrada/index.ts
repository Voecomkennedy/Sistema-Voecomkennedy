// Documentos das vendas enviados pelo Claude.
// O Claude grava o arquivo (base64) em venda_documentos_entrada; esta função move cada um
// para a pasta privada venda-documentos, registra em venda_documentos e apaga o conteúdo da entrada.
// Proteção: só executa com o cabeçalho x-chave igual ao valor salvo em venda_documentos_config.
import { createClient } from "npm:@supabase/supabase-js@2";

const LIMITE = 10 * 1024 * 1024;
const TIPOS = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const limpar = (s: string) =>
  String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 80) || "arquivo";

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg } = await db.from("venda_documentos_config").select("chave").eq("id", 1).single();
  if (!cfg || req.headers.get("x-chave") !== String(cfg.chave)) return new Response("negado", { status: 401 });

  const { data: fila, error } = await db.from("venda_documentos_entrada")
    .select("id,user_id,localizador,venda_id,tipo,nome,mime,conteudo_base64")
    .eq("status", "pendente").order("criado_em").limit(10);
  if (error) return new Response(JSON.stringify({ erro: error.message }), { status: 500 });

  const resultado: Record<string, string> = {};
  for (const e of fila || []) {
    const falhar = async (msg: string) => {
      await db.from("venda_documentos_entrada").update({ status: "erro", erro: msg, processado_em: new Date().toISOString() }).eq("id", e.id);
      resultado[e.id] = "erro: " + msg;
    };
    try {
      if (!TIPOS.has(e.mime)) { await falhar("tipo de arquivo não aceito"); continue; }
      const bytes = Uint8Array.from(atob(String(e.conteudo_base64 || "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
      if (!bytes.length || bytes.length > LIMITE) { await falhar("arquivo vazio ou maior que 10 MB"); continue; }
      const caminho = `${e.user_id}/${limpar(e.localizador)}/${e.id}-${limpar(e.nome)}`;
      const up = await db.storage.from("venda-documentos").upload(caminho, bytes, { contentType: e.mime, upsert: true });
      if (up.error) { await falhar("falha ao guardar: " + up.error.message); continue; }
      const { data: doc, error: insErr } = await db.from("venda_documentos").upsert({
        user_id: e.user_id, venda_id: e.venda_id, localizador: String(e.localizador).trim().toUpperCase(),
        tipo: e.tipo, nome: e.nome, mime: e.mime, tamanho: bytes.length, caminho, origem: "claude",
      }, { onConflict: "caminho" }).select("id").single();
      if (insErr || !doc) { await falhar("falha ao registrar: " + (insErr?.message || "")); continue; }
      await db.from("venda_documentos_entrada").update({
        status: "arquivado", erro: null, documento_id: doc.id, conteudo_base64: null, processado_em: new Date().toISOString(),
      }).eq("id", e.id);
      resultado[e.id] = "arquivado";
    } catch (err) {
      await falhar(String((err as Error)?.message || err));
    }
  }
  return new Response(JSON.stringify({ processados: resultado }), { headers: { "Content-Type": "application/json" } });
});
