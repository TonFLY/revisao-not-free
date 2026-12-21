# Fase 4 — assinaturas mensais Mercado Pago (branch comercial)

Esta entrega acrescenta o backend e a área de assinatura ao catálogo comercial sem
alterar main nem aplicar nada ao banco pessoal. **Desabilitado por padrão, sem preços
reais cadastrados, sem transações externas realizadas durante o desenvolvimento.**

## Fluxo

- Assinatura mensal por certificação ou assinatura global para todas as certificações
  ativas. Aproveita billing_plans; somente planos explicitamente marcados
  recurring_monthly=true, ativos, em BRL e sem duration_days fixo são oferecidos.
- Usuário autenticado confirma preço exibido. O servidor reserva assinatura no banco
  usando seu próprio user_id, e-mail da conta e preço do plano (em centavos).
  O navegador nunca define um valor arbitrário, papel, grant ou destinatário.
- A reserva serializa por usuário, evita dois contratos de mesma certificação e
  impede plano global coexistir com assinatura individual não cancelada. Sem troca
  automática, rateio ou reembolso automático. Se o cliente quiser mudar de plano,
  primeiro cancela a renovação existente e aguarda o período pago, para evitar gastos
  sobrepostos. O banco impede nova contratação sobreposta durante o período pago.
- API POST /preapproval cria assinatura sem plano associado, status pending,
  recorrência 1 mês, external_reference UUID local, payer_email e back_url fixos.
  Cartão e método de pagamento são registrados exclusivamente no checkout hospedado.
  O navegador é redirecionado somente a URL HTTPS do Mercado Pago Brasil com ID
  correspondente. Retornar do checkout não libera acesso.
- Um timeout de criação não gera outra POST nem outra reserva: estado unknown.
  Atualizar status busca external_reference na API. Se não encontrada, mantém estado
  incerto; suporte deve verificar manualmente antes de remover reserva. Isso sacrifica
  disponibilidade em favor de evitar assinaturas duplicadas.
- Webhook POST /api/billing/webhook é a única exceção ao Origin de navegador.
  Valida HMAC-SHA256 em tempo constante, query data.id/type únicos, x-request-id,
  ts (segundos/milissegundos, janela 15 minutos), corpo coerente. Não confia no
  payload para conceder acesso. Busca preapproval e authorized_payments no provedor;
  para invoice com payment_id, consulta /v1/payments/{id}. Confere referência local,
  vínculo de cobrança, vendedor, aplicação da assinatura, moeda, valor, frequência,
  modo de pagamento, data e ausência de reembolso. Uma cobrança de verificação do
  cartão ou mera autorização não cria grant. Pagamentos desconhecidos sem invoice
  correspondente são ignorados; reconciliação faz recuperação eventual.
- Acesso é por fatura mensal efetivamente aprovada: expirará um mês de calendário
  UTC após debit_date; inicia no maior valor entre debit_date e date_approved.
  Pagamento tardio não desloca o próximo ciclo. Fatura duplicada não acrescenta tempo.
  chargeback/disputa, reembolso total ou parcial, ou pagamento não aprovado revogam
  exclusivamente o grant daquela fatura. Uma revogação manual não é reativada por
  replay; uma revogação automática pode ser revertida se o provedor confirmar que
  a mesma cobrança voltou a estar paga. Cancelar/pausar interrompe cobranças futuras;
  conserva período já pago. A RLS 008 continua verificando acesso a cada consulta.
- Processamento por linha bloqueada e consultas atuais ao provedor evitam que
  eventos concorrentes ou antigos revertam estado recente; recibo de webhook guarda
  somente digest, tópico e ID. O ledger usa invoice_id e payment_id únicos e
  payment_ref mp-sub:<invoice_id> único. Nunca armazena payload, cartão ou segredo.
- A UI lista planos, valores, estado da assinatura, validade e 12 cobranças recentes, atualizar, continuar
  checkout pendente e cancelar a renovação. Mutações são autenticadas, Origin exato,
  proteção de mudança de sessão, e refresh/cancel limitados a 10s por assinatura.
  Teste é rotulado na interface.

## Banco e provisionamento (somente ambiente comercial descartável inicialmente)

Crie o papel abaixo antes de migration 011, com senha própria em cofre. Nenhum
membership entre papéis, proprietário/superuser ou acesso a tabelas de estudo:

```sql
CREATE ROLE revisao_billing LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
-- Configure senha e CONNECT ao banco comercial pelo mecanismo seguro de provisionamento.
```

Migrations 001–011 devem ser executadas como migrator/owner, guardando seus checksums.
011 não muda grants históricos nem registros de pagamento legados. Grants de runtime
são aplicados a roles existentes. revisao_app pode ler assinaturas/faturas próprias
com RLS e catálogo de planos, mas não escrever ou executar funções de billing.
revisao_billing tem somente read/write do ledger e funções restritas de reserva e
sincronização de grant; sem acesso direto a perfis, sessões, questões, roles ou
user_certifications. O serviço de billing é uma fronteira confiável: mantenha suas
credenciais e o token do Mercado Pago apenas no backend.

Configure os preços depois de decidir estratégia (exemplo parametrizado psql; não
executar antes de definir os valores). Para preços novos, crie versões de planos com
código novo e desative a versão antiga; os contratos existentes mantêm o preço
snapshot. Não altere assinaturas diretamente no painel sem reconciliação.

```sql
-- :preco_dp300 e :preco_global são variáveis inteiras em centavos no psql.
INSERT INTO billing_plans(code,name,kind,certification_id,price_cents,recurring_monthly)
SELECT 'dp300-mensal-v1','DP-300 mensal','single_certification',id,:preco_dp300,true
FROM certifications WHERE code='DP-300' AND status='active';
INSERT INTO billing_plans(code,name,kind,price_cents,recurring_monthly)
VALUES('global-mensal-v1','Todas as certificações','all_access_subscription',:preco_global,true);
```

Não misturar staging e produção. Use banco, domínio, vendedor/credenciais e aplicação
de teste distintos. Um ambiente que possui registros de teste não pode inicializar
billing em modo live. Nunca copie grants de staging ao banco de lançamento.

Variáveis adicionais além de SAAS_GOOGLE_AUTH.md:
```dotenv
BILLING_PGPASSWORD=<segredo revisao_billing>
MP_ENABLED=false
MP_MODE=test
MP_ACCESS_TOKEN=<credencial da conta/aplicação de teste>
MP_WEBHOOK_SECRET=<segredo do webhook>
MP_COLLECTOR_ID=<ID do vendedor de teste>
MP_APPLICATION_ID=<ID da aplicação que criou as assinaturas>
# MP_LIVE_CONFIRMED=true somente após aprovação explícita e homologação.
```

Para homologar: cadastrar a URL HTTPS `https://<dominio-comercial>/api/billing/webhook`
em Suas integrações, eventos subscription_preapproval, subscription_authorized_payment
e payment. Fazer contratação exclusivamente conta/comprador/cartão de teste,
confirmar primeiras cobranças reais do ambiente de teste e renovação/cancelamento.
Não usar o link manual de planos criados no painel. A validação de assinatura e
payment.live_mode é estrita; conferir o payload da conta de teste no piloto. Requisitos
de conta do vendedor e meios de pagamento disponíveis dependem do Mercado Pago.

## Reconciliação e operação

Execute periodicamente `node scripts/reconcile-billing.js` (ex.: cron a cada 5 minutos
com trava de instância única e logs/alerta de exit code diferente de zero).
Este processo verifica até 20 assinaturas por execução, alternando por last_checked_at,
incluindo canceladas para detectar reembolsos tardios; consulta até 180 cobranças
paginadas por assinatura e reconcilia individualmente. A atualização manual consulta
apenas uma página de 15 cobranças para limitar chamadas. Falhas são retomadas em
próximos ciclos; nenhum novo POST de assinatura é feito pelo reconciliador. Antes
de grande escala, migrar reconciliação/webhooks a fila durável, monitorar atraso,
rate limits, capacidade, retenção e paginação. O script não é agendado automaticamente
nesta entrega. O webhook síncrono pode receber retry do provedor; operações
idempotentes e reconciliação devem ficar habilitadas antes de cobrar. Nenhum webhook
é registrado remotamente por esta implementação.

## Validações e pendências

- Native PostgreSQL 17: RLS, credenciais separadas, prevenção de duplicidade,
  autorização sem pagamento, valor/modo divergente, renovação, cancelamento,
  reembolso, chargeback, isolamento, criação remota incerta e HTTP webhook.
- Testes unitários da assinatura HMAC, timestamp, URL, contrato de preapproval,
  vínculo de cobrança, valor, reembolso e chamadas do cliente REST.
- Testes usam apenas provider sintético e banco descartável: não substituem a
  homologação do contrato com conta Mercado Pago e Google reais de staging.
- Para lançamento: preços, termos de assinatura, política de cancelamento e
  reembolso, suporte, consentimento, LGPD, carga, alertas, reconciliação agendada,
  monitoramento e homologação E2E na conta de teste. Nenhuma cobrança ou deploy real.

## Referências oficiais consultadas

- https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments
- https://www.mercadopago.com.br/developers/pt/docs/subscriptions/subscription-notifications
- https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/get-preapproval/get
- https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/get-authorized-payment/get
- https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/authorized-payment-search/get
- https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/payment-notifications
- https://www.mercadopago.com.br/developers/pt/docs/subscriptions/subscription-management
- https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-test/payment-approval
