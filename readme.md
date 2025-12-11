# 52! Game Backend - Sistema Provably Fair

## 🚀 Instalação

### 1. Pré-requisitos

```bash
- Node.js 18+
- PostgreSQL 14+
- npm ou yarn
```

### 2. Clone e instale dependências

```bash
npm install
```

### 3. Configure as variáveis de ambiente

Crie um arquivo `.env`:

```env
# Database
DATABASE_URL=postgresql://your_db_user:your_db_password@localhost:5432/your_database_name
DB_HOST=localhost
DB_PORT=5432
DB_NAME=your_database_name
DB_USER=your_db_user
DB_PASSWORD=your_db_password

# Server
PORT=3001
NODE_ENV=development

# JWT
JWT_SECRET=your_jwt_secret_here_minimum_32_characters

# Rate Limiting
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=100
```

### 4. Crie o banco de dados

```bash
# No PostgreSQL
createdb game_52

# Execute o schema
psql -d game_52 -f src/database/schema.sql
```

### 5. Inicie o servidor

```bash
# Desenvolvimento
npm run dev

# Produção
npm start
```

## 📡 API Endpoints

### **POST /api/game/bet**
Realizar uma aposta

**Request:**
```json
{
  "userId": "uuid-do-usuario",
  "picks": [
    { "value": "7", "position": 0 },
    { "value": "K", "position": 2 },
    { "value": "A", "position": 4 }
  ],
  "clientSeed": "random_string_min_10_chars"
}
```

**Response:**
```json
{
  "success": true,
  "betId": "uuid-da-aposta",
  "result": {
    "hits": 2,
    "payout": 3.00,
    "profit": 2.00,
    "drawnCards": [
      { "value": "7", "suit": "♠", "full": "7♠" },
      { "value": "3", "suit": "♥", "full": "3♥" },
      { "value": "K", "suit": "♦", "full": "K♦" },
      { "value": "9", "suit": "♣", "full": "9♣" },
      { "value": "2", "suit": "♠", "full": "2♠" }
    ]
  },
  "picks": [...],
  "balance": {
    "before": 10.00,
    "after": 12.00
  },
  "provablyFair": {
    "serverSeed": "abc123...",
    "serverSeedHash": "def456...",
    "clientSeed": "random_string",
    "nonce": 42
  }
}
```

### **GET /api/game/server-seed-hash**
Obter hash do próximo server seed (antes de apostar)

**Response:**
```json
{
  "serverSeedHash": "abc123def456..."
}
```

### **POST /api/game/verify**
Verificar resultado de uma aposta

**Request:**
```json
{
  "betId": "uuid-da-aposta"
}
```

**Response:**
```json
{
  "valid": true,
  "bet": {
    "id": "uuid",
    "picks": [...],
    "drawnCards": [...],
    "hits": 2,
    "payout": 3.00
  },
  "verification": {
    "serverSeed": "revealed_seed",
    "serverSeedHash": "hash_calculado",
    "clientSeed": "client_seed",
    "nonce": 42,
    "recalculatedHits": 2,
    "recalculatedPayout": 3.00
  }
}
```

### **GET /api/game/history/:userId**
Histórico de apostas do usuário

**Query Params:**
- `limit` (default: 50)
- `offset` (default: 0)

### **GET /api/game/stats**
Estatísticas globais do jogo

## 🔒 Sistema Provably Fair

### Como funciona:

1. **Antes da aposta:**
   - Servidor gera `serverSeed` e envia apenas o **hash** ao cliente
   - Cliente gera seu próprio `clientSeed`

2. **Durante a aposta:**
   - Combinação `serverSeed + clientSeed + nonce` gera resultado determinístico
   - Ninguém pode manipular o resultado

3. **Após a aposta:**
   - `serverSeed` completo é revelado
   - Qualquer pessoa pode verificar o resultado usando a função de hash

### Verificação manual:

```javascript
const crypto = require('crypto');

// Dados da aposta
const serverSeed = "abc123...";
const clientSeed = "random_string";
const nonce = 42;

// 1. Verificar hash do server seed
const calculatedHash = crypto.createHash('sha256')
  .update(serverSeed)
  .digest('hex');

console.log('Hash válido?', calculatedHash === serverSeedHashRecebido);

// 2. Recalcular resultado
const GameEngine = require('./gameEngine');
const engine = new GameEngine();

const result = engine.playRound(picks, serverSeed, clientSeed, nonce);
console.log('Resultado:', result);
```

## 🧪 Testes

```bash
# Rodar todos os testes
npm test

# Teste de cobertura
npm test -- --coverage

# Testar o engine isoladamente
node src/engine/gameEngine.js
```

## 📊 Monitoramento

### Queries úteis:

```sql
-- House Edge real
SELECT 
  (SUM(bet_amount - payout) / SUM(bet_amount) * 100) as house_edge_percent
FROM bets 
WHERE created_at > NOW() - INTERVAL '24 hours';

-- Top 10 maiores prêmios
SELECT username, payout, hits, created_at
FROM bets b
JOIN users u ON b.user_id = u.id
ORDER BY payout DESC
LIMIT 10;

-- Distribuição de acertos
SELECT 
  hits,
  COUNT(*) as quantidade,
  ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER (), 2) as percentual
FROM bets
GROUP BY hits
ORDER BY hits;
```

## 🛡️ Segurança

- ✅ Rate limiting implementado
- ✅ SQL Injection protegido (prepared statements)
- ✅ XSS protegido (helmet.js)
- ✅ CORS configurado
- ✅ Transações ACID no PostgreSQL
- ✅ Validação de entrada em todos os endpoints

## 📈 Performance

- Índices otimizados no banco de dados
- Connection pooling no PostgreSQL
- Server seeds pré-gerados (evita latência)
- Queries com `FOR UPDATE` para evitar race conditions

## 🐛 Troubleshooting

### Erro: "Nenhum server seed disponível"
```bash
# Gerar mais seeds
psql -d game_52 -c "SELECT generate_server_seeds(1000);"
```

### Erro: "Saldo insuficiente"
```bash
# Adicionar saldo ao usuário de teste
UPDATE users SET balance = balance + 100 WHERE username = 'teste';
```

## 📞 Suporte

Para dúvidas ou issues, abra um ticket no repositório.