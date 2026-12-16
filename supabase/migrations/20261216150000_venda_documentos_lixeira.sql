-- Lixeira dos documentos das vendas (vistoria de 16/12/2026).
-- Excluir na tela passa a só marcar excluido_em; o arquivo continua guardado e pode ser restaurado.
-- O sistema deixa de poder apagar de vez: sem permissão de DELETE na tabela nem na pasta de arquivos.
-- Backup antes: public.backup_venda_documentos_20261216_vistoria.
alter table public.venda_documentos add column if not exists excluido_em timestamptz;

drop policy if exists venda_documentos_dono_apagar on public.venda_documentos;
revoke delete on public.venda_documentos from authenticated;
drop policy if exists venda_documentos_apagar on storage.objects;
