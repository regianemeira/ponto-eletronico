# Ponto Eletrônico

Sistema de ponto eletrônico para controle de horas de funcionários.

## Funcionalidades

- **Registro de ponto** — entrada, intervalo e saída com horário automático
- **Painel do funcionário** — visualização de registros, horas trabalhadas e banco de horas
- **Painel administrativo** — gestão de funcionários, edição de registros e relatórios mensais
- **Cálculo automático** — horas trabalhadas, extras, atrasos e banco de horas
- **Exportação CSV** — relatórios exportáveis para planilha
- **Responsivo** — funciona em desktop e celular
- **Dark mode** — tema claro e escuro automático

## Stack

- **Backend:** Node.js + Express
- **Banco de dados:** SQLite (better-sqlite3)
- **Autenticação:** bcrypt + express-session
- **Frontend:** HTML/CSS/JS (SPA)

## Instalação

### Com Docker (recomendado)

```bash
git clone https://github.com/regianemeira/ponto-eletronico.git
cd ponto-eletronico
docker compose up -d
```

Os dados ficam persistidos em um volume Docker (`ponto-data`).

### Sem Docker

```bash
git clone https://github.com/regianemeira/ponto-eletronico.git
cd ponto-eletronico
npm install
npm start
```

O servidor roda em `http://localhost:3000`.

## Acesso padrão

- **Usuário:** `admin`
- **PIN:** `1234`

## API

| Método | Rota | Descrição |
|--------|------|-----------|
| POST | `/api/login` | Login |
| POST | `/api/logout` | Logout |
| GET | `/api/me` | Usuário logado |
| GET | `/api/clock/status` | Status do ponto hoje |
| POST | `/api/clock/:action` | Bater ponto (entry, break_start, break_end, exit) |
| GET | `/api/my-records` | Registros do funcionário |
| GET | `/api/employees` | Listar funcionários (admin) |
| POST | `/api/employees` | Criar funcionário (admin) |
| PUT | `/api/employees/:id` | Editar funcionário (admin) |
| DELETE | `/api/employees/:id` | Excluir funcionário (admin) |
| GET | `/api/records` | Listar registros (admin) |
| POST | `/api/records` | Criar registro (admin) |
| PUT | `/api/records/:id` | Editar registro (admin) |
| DELETE | `/api/records/:id` | Excluir registro (admin) |
| GET | `/api/reports` | Relatório mensal (admin) |

## Deploy em servidor com nginx

1. Crie um subdomínio no DNS apontando para o IP do servidor (ex: `ponto.seudominio.com.br`)
2. No servidor:

```bash
git clone https://github.com/regianemeira/ponto-eletronico.git
cd ponto-eletronico
chmod +x deploy.sh
sudo ./deploy.sh ponto.seudominio.com.br
```

O script sobe o container Docker, configura o nginx como reverse proxy e ativa HTTPS com Certbot.

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `PORT` | `3000` | Porta do servidor |
| `SESSION_SECRET` | (interno) | Secret para cookies de sessão |
| `DB_PATH` | `./ponto.db` | Caminho do banco de dados SQLite |
