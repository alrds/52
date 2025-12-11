-- ═══════════════════════════════════════════════════════════
--  52! GAME - SCHEMA DO BANCO DE DADOS PostgreSQL
-- ═══════════════════════════════════════════════════════════

-- Habilitar extensões
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ═══════════════════════════════════════════════════════════
--  TABELA: users (Usuários)
-- ═══════════════════════════════════════════════════════════

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    
    -- Saldo
    balance DECIMAL(10, 2) DEFAULT 0.00 CHECK (balance >= 0),
    
    -- KYC/Compliance
    cpf VARCHAR(11) UNIQUE,
    phone VARCHAR(20),
    kyc_status VARCHAR(20) DEFAULT 'pending' CHECK (kyc_status IN ('pending', 'approved', 'rejected')),
    
    -- Controle
    is_active BOOLEAN DEFAULT true,
    is_banned BOOLEAN DEFAULT false,
    
    -- Timestamps
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMP,
    
    -- Índices
    CONSTRAINT valid_email CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_users_created_at ON users(created_at DESC);

-- ═══════════════════════════════════════════════════════════
--  TABELA: server_seeds (Seeds pré-gerados)
-- ═══════════════════════════════════════════════════════════

CREATE TABLE server_seeds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    server_seed VARCHAR(64) UNIQUE NOT NULL,
    server_seed_hash VARCHAR(64) UNIQUE NOT NULL,
    
    -- Controle de uso
    is_used BOOLEAN DEFAULT false,
    used_at TIMESTAMP,
    used_by_bet_id UUID,
    
    -- Timestamps
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Garantir que seeds usados não podem ser reutilizados
    CONSTRAINT no_reuse_check CHECK (
        (is_used = false AND used_at IS NULL) OR
        (is_used = true AND used_at IS NOT NULL)
    )
);

CREATE INDEX idx_server_seeds_unused ON server_seeds(is_used, created_at) WHERE is_used = false;
CREATE INDEX idx_server_seeds_hash ON server_seeds(server_seed_hash);

-- ═══════════════════════════════════════════════════════════
--  TABELA: bets (Apostas)
-- ═══════════════════════════════════════════════════════════

CREATE TABLE bets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    
    -- Dados da aposta
    bet_amount DECIMAL(10, 2) NOT NULL CHECK (bet_amount > 0),
    picks JSONB NOT NULL, -- [{value: '7', position: 0}, ...]
    
    -- Provably Fair
    server_seed_id UUID NOT NULL REFERENCES server_seeds(id),
    server_seed VARCHAR(64) NOT NULL, -- Revelado APÓS a aposta
    client_seed VARCHAR(255) NOT NULL,
    nonce INTEGER NOT NULL,
    
    -- Resultado
    drawn_cards JSONB NOT NULL, -- Array de 5 cartas reveladas
    hits INTEGER NOT NULL CHECK (hits >= 0 AND hits <= 3),
    payout DECIMAL(10, 2) NOT NULL CHECK (payout >= 0),
    profit DECIMAL(10, 2) NOT NULL, -- payout - bet_amount
    
    -- Timestamps
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Garantir unicidade de nonce por usuário
    CONSTRAINT unique_nonce_per_user UNIQUE (user_id, nonce)
);

CREATE INDEX idx_bets_user_id ON bets(user_id, created_at DESC);
CREATE INDEX idx_bets_created_at ON bets(created_at DESC);
CREATE INDEX idx_bets_hits ON bets(hits);
CREATE INDEX idx_bets_payout ON bets(payout DESC);

-- Índice GIN para busca em JSONB
CREATE INDEX idx_bets_picks ON bets USING GIN (picks);
CREATE INDEX idx_bets_drawn_cards ON bets USING GIN (drawn_cards);

-- ═══════════════════════════════════════════════════════════
--  TABELA: transactions (Transações financeiras)
-- ═══════════════════════════════════════════════════════════

CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    
    -- Tipo de transação
    type VARCHAR(20) NOT NULL CHECK (type IN ('deposit', 'withdrawal', 'bet', 'win', 'refund')),
    
    -- Valores
    amount DECIMAL(10, 2) NOT NULL,
    balance_before DECIMAL(10, 2) NOT NULL,
    balance_after DECIMAL(10, 2) NOT NULL,
    
    -- Referências
    bet_id UUID REFERENCES bets(id),
    payment_method VARCHAR(50), -- 'pix', 'credit_card', etc.
    external_id VARCHAR(255), -- ID da transação no gateway de pagamento
    
    -- Status
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
    
    -- Metadados
    metadata JSONB,
    
    -- Timestamps
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP
);

CREATE INDEX idx_transactions_user_id ON transactions(user_id, created_at DESC);
CREATE INDEX idx_transactions_type ON transactions(type);
CREATE INDEX idx_transactions_status ON transactions(status);
CREATE INDEX idx_transactions_external_id ON transactions(external_id);

-- ═══════════════════════════════════════════════════════════
--  TABELA: audit_log (Log de auditoria)
-- ═══════════════════════════════════════════════════════════

CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    
    -- Evento
    event_type VARCHAR(50) NOT NULL,
    event_data JSONB,
    
    -- Contexto
    ip_address INET,
    user_agent TEXT,
    
    -- Timestamp
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_audit_log_user_id ON audit_log(user_id, created_at DESC);
CREATE INDEX idx_audit_log_event_type ON audit_log(event_type);
CREATE INDEX idx_audit_log_created_at ON audit_log(created_at DESC);

-- ═══════════════════════════════════════════════════════════
--  VIEWS: Estatísticas e relatórios
-- ═══════════════════════════════════════════════════════════

-- View: Estatísticas por usuário
CREATE VIEW user_stats AS
SELECT 
    u.id,
    u.username,
    u.balance,
    COUNT(b.id) as total_bets,
    COALESCE(SUM(b.bet_amount), 0) as total_wagered,
    COALESCE(SUM(b.payout), 0) as total_won,
    COALESCE(SUM(b.profit), 0) as net_profit,
    COALESCE(AVG(b.hits), 0) as avg_hits
FROM users u
LEFT JOIN bets b ON u.id = b.user_id
GROUP BY u.id, u.username, u.balance;

-- View: Estatísticas globais do jogo
CREATE VIEW game_stats AS
SELECT 
    COUNT(DISTINCT user_id) as total_players,
    COUNT(*) as total_bets,
    SUM(bet_amount) as total_wagered,
    SUM(payout) as total_paid,
    SUM(bet_amount - payout) as house_profit,
    (SUM(bet_amount - payout) / NULLIF(SUM(bet_amount), 0) * 100) as house_edge_percent,
    COUNT(*) FILTER (WHERE hits = 0) as bets_0_hits,
    COUNT(*) FILTER (WHERE hits = 1) as bets_1_hit,
    COUNT(*) FILTER (WHERE hits = 2) as bets_2_hits,
    COUNT(*) FILTER (WHERE hits = 3) as bets_3_hits
FROM bets;

-- View: Top ganhadores
CREATE VIEW top_winners AS
SELECT 
    u.username,
    COUNT(b.id) as total_bets,
    SUM(b.payout) as total_winnings,
    MAX(b.payout) as biggest_win,
    SUM(b.profit) as net_profit
FROM users u
JOIN bets b ON u.id = b.user_id
GROUP BY u.id, u.username
ORDER BY total_winnings DESC
LIMIT 100;

-- ═══════════════════════════════════════════════════════════
--  TRIGGERS: Automação
-- ═══════════════════════════════════════════════════════════

-- Trigger: Atualizar saldo do usuário após aposta
CREATE OR REPLACE FUNCTION update_user_balance_after_bet()
RETURNS TRIGGER AS $$
BEGIN
    -- Débito da aposta
    UPDATE users 
    SET balance = balance - NEW.bet_amount
    WHERE id = NEW.user_id;
    
    -- Crédito do prêmio (se houver)
    IF NEW.payout > 0 THEN
        UPDATE users 
        SET balance = balance + NEW.payout
        WHERE id = NEW.user_id;
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_update_balance_after_bet
AFTER INSERT ON bets
FOR EACH ROW
EXECUTE FUNCTION update_user_balance_after_bet();

-- Trigger: Registrar transações automaticamente
CREATE OR REPLACE FUNCTION log_bet_transaction()
RETURNS TRIGGER AS $$
DECLARE
    balance_before DECIMAL(10, 2);
    balance_after DECIMAL(10, 2);
BEGIN
    -- Pegar saldo anterior
    SELECT balance INTO balance_before FROM users WHERE id = NEW.user_id;
    
    -- Registrar débito da aposta
    INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, bet_id, status)
    VALUES (
        NEW.user_id, 
        'bet', 
        -NEW.bet_amount, 
        balance_before,
        balance_before - NEW.bet_amount,
        NEW.id,
        'completed'
    );
    
    -- Se houver prêmio, registrar crédito
    IF NEW.payout > 0 THEN
        balance_after := balance_before - NEW.bet_amount + NEW.payout;
        INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, bet_id, status)
        VALUES (
            NEW.user_id,
            'win',
            NEW.payout,
            balance_before - NEW.bet_amount,
            balance_after,
            NEW.id,
            'completed'
        );
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_log_bet_transaction
AFTER INSERT ON bets
FOR EACH ROW
EXECUTE FUNCTION log_bet_transaction();

-- ═══════════════════════════════════════════════════════════
--  FUNÇÕES AUXILIARES
-- ═══════════════════════════════════════════════════════════

-- Função: Pré-gerar server seeds
CREATE OR REPLACE FUNCTION generate_server_seeds(quantity INTEGER)
RETURNS INTEGER AS $$
DECLARE
    i INTEGER := 0;
    new_seed VARCHAR(64);
    new_hash VARCHAR(64);
BEGIN
    FOR i IN 1..quantity LOOP
        new_seed := encode(gen_random_bytes(32), 'hex');
        new_hash := encode(digest(new_seed, 'sha256'), 'hex');
        
        INSERT INTO server_seeds (server_seed, server_seed_hash)
        VALUES (new_seed, new_hash)
        ON CONFLICT DO NOTHING;
    END LOOP;
    
    RETURN quantity;
END;
$$ LANGUAGE plpgsql;

-- Gerar 1000 seeds iniciais
SELECT generate_server_seeds(1000);

-- ═══════════════════════════════════════════════════════════
--  COMENTÁRIOS E DOCUMENTAÇÃO
-- ═══════════════════════════════════════════════════════════

COMMENT ON TABLE users IS 'Usuários do sistema';
COMMENT ON TABLE server_seeds IS 'Seeds pré-gerados para sistema Provably Fair';
COMMENT ON TABLE bets IS 'Histórico de apostas realizadas';
COMMENT ON TABLE transactions IS 'Registro de todas as transações financeiras';
COMMENT ON TABLE audit_log IS 'Log de auditoria para compliance';

COMMENT ON COLUMN bets.picks IS 'Array JSON com os palpites do jogador';
COMMENT ON COLUMN bets.drawn_cards IS 'Array JSON com as 5 cartas reveladas';
COMMENT ON COLUMN bets.nonce IS 'Contador único por usuário para Provably Fair';