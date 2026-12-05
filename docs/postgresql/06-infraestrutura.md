# 06 — Infraestrutura

## 1. Estado inicial da VPS (auditoria somente leitura, 05/12/2026 15:36 UTC)

Nenhuma alteração foi feita no servidor. O endereço da VPS é omitido neste documento.

| Item | Valor |
|---|---|
| SO | Ubuntu 24.04.5 LTS, kernel 6.8.0-139, OpenSSH 9.6p1 |
| CPU | **2 vCPU** Intel Xeon E5-2690 v2 (KVM). A especificação previa só a RAM, e o steal time ainda não foi medido. |
| RAM | 3.915 MB (≈3,9 GB), 3.499 MB disponíveis |
| Swap | 2 GB (`/swapfile`), sem uso |
| Disco | `/dev/vda1` ext4 38 GB, 3,9 GB usados (11%), 34 GB livres |
| Uptime | 23 min: servidor recém-provisionado |
| Serviços ativos | só os padrão do Ubuntu: `ssh`, `cron`, `rsyslog`, `systemd-*`, `unattended-upgrades`, `ModemManager`, `multipathd`, `udisks2`, `qemu-guest-agent` |
| Portas | só `22/tcp` (SSH) em IPv4 e IPv6. O resto é DNS local (`127.0.0.53` e `.54`). |
| Docker, nginx, PostgreSQL, MySQL, Redis, fail2ban | **não instalados** |
| Usuários | só `root` (uid 0) e `nobody`. Não há usuário não-root. |
| Fuso e relógio | UTC, sincronizado |
| Atualizações pendentes | 148 pacotes, sem reinício pendente |
| Tentativas de login SSH falhas (24 h) | 0 registradas no journal. A VPS é nova e os logs são curtos. |

A VPS está **vazia**. Não há serviços de terceiros a preservar.

## 2. Riscos encontrados

| # | Risco | Gravidade | Ação planejada |
|---|---|---|---|
| 1 | `PermitRootLogin yes` e `PasswordAuthentication yes` em SSH exposto na internet | Alta | Criar usuário administrador com chave SSH. Testar o login em uma segunda sessão e só depois desativar root e senha. A sessão root atual fica aberta durante a mudança. |
| 2 | Firewall inativo (`ufw inactive`, `iptables` ACCEPT) | Alta | Habilitar `ufw` com política negar entrada. Liberar `22`, e `80` e `443` se houver proxy. Liberar `22` **antes** de ativar. |
| 3 | A senha de root foi enviada no chat | Alta | Trocar a senha. Depois do hardening, o root deixa de aceitar senha. |
| 4 | 148 atualizações pendentes | Média | `apt upgrade` após criar o acesso de manutenção. O `unattended-upgrades` já está ativo. |
| 5 | Serviços desnecessários (`ModemManager`, `udisks2`, `multipathd`) consomem RAM | Baixa | Desativar `ModemManager` e `udisks2` depois, com baixo risco. Manter `multipathd` desativado só se não houver SAN, a confirmar. |
| 6 | Sem fail2ban, sem monitoramento, sem backup | Média | Instalar `fail2ban` e configurar backup e monitoramento (fases seguintes). |

## 3. Chave do host SSH
Fingerprint ED25519 obtido na primeira conexão (TOFU, a confirmar pelo console da VPS):
`SHA256:jp04ocUI61k3EaHIjtqSLp1wLupvY/0yy3wA4QBLQBc`
Confirme com `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` no console do provedor.

## 4. Decisão pendente: PostgreSQL nativo ou Docker
Rascunho, a validar com benchmark:
- **Nativo (recomendado):** a VPS tem 2 vCPU e ≈3,9 GB. Sem Docker economiza RAM (daemon e camada de rede), simplifica o ajuste de memória, o `pg_hba.conf` e o backup, e usa o repositório PGDG com atualizações de segurança pelo `apt`.
- **Docker:** melhor isolamento e reprodutibilidade, mas custa RAM e adiciona uma camada extra de rede e armazenamento, sem benefício claro para um único banco.
- Versão: PostgreSQL 17 (estável e suportada, disponível no PGDG para Ubuntu 24.04).

## 5. Próximas etapas
1. Criar usuário administrador com chave, sem tocar em root.
2. Atualizar pacotes e ativar firewall (liberando `22` primeiro).
3. Instalar PostgreSQL, `pgbouncer` (se justificado), `fail2ban`.
4. Criar papéis `app`, `migrator` e `admin`, SCRAM, TLS, `pg_hba` restrito.
5. Backup criptografado e externo, teste de restauração.

## 6. Execução (05/12/2026)
Resumo do que foi aplicado. O registro completo e o inventário de chaves ficam fora do repositório, na pasta local `Documentos\revisao-vps-registro`.
- Usuário `rvadmin` com chave SSH e `sudo`. Root e senha desativados no SSH (`AuthenticationMethods publickey`, `AllowUsers rvadmin`).
- `ufw` ativo, entrada negada, só `22/tcp`. `fail2ban` ativo para o SSH.
- PostgreSQL **17.12** nativo (PGDG), só em `127.0.0.1:5432`, `shared_buffers` 512 MB, `max_connections` 40, SCRAM-SHA-256, `pg_stat_statements`.
- Banco `revisao` e papéis `revisao_migrator` (dono) e `revisao_app` (somente `CONNECT` e `USAGE`), sem superusuário.
- PostgreSQL 16 instalado como dependência foi desativado e mascarado.
- A Vercel **não** alcança o banco: a porta 5432 não está exposta. A decisão da API na VPS ou da Vercel continua em aberto.
- Reinício feito e serviços verificados depois dele.
