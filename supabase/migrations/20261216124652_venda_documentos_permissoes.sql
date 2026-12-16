-- Permissões das tabelas de documentos (o projeto não dá permissão automática a tabelas novas).
-- APLICADA em 16/12/2026.
grant select on public.venda_documentos_config to service_role;
grant select, update on public.venda_documentos_entrada to service_role;
grant select, insert, update, delete on public.venda_documentos to service_role;
grant select, insert, update, delete on public.venda_documentos to authenticated;
