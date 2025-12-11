const express = require('express');
const router = express.Router();
const GameEngine = require('../engine/gameEngine');
const db = require('../database/connection');

const engine = new GameEngine();

/**
 * ═══════════════════════════════════════════════════════════
 *  POST /api/game/bet - Realizar uma aposta
 * ═══════════════════════════════════════════════════════════
 */
router.post('/bet', async (req, res) => {
  const client = await db.getClient();
  
  try {
    await client.query('BEGIN');
    
    const { userId, picks, clientSeed } = req.body;
    const betAmount = 1.00; // Fixo em R$ 1,00

    // ─────────────────────────────────────────────────────────
    // VALIDAÇÕES
    // ─────────────────────────────────────────────────────────
    
    // Validar userId
    if (!userId) {
      return res.status(400).json({ error: 'userId é obrigatório' });
    }

    // Validar picks
    if (!Array.isArray(picks) || picks.length !== 3) {
      return res.status(400).json({ 
        error: 'Envie exatamente 3 palpites no formato: [{value, position}, ...]' 
      });
    }

    // Validar clientSeed
    if (!clientSeed || clientSeed.length < 10) {
      return res.status(400).json({ 
        error: 'clientSeed inválido (mínimo 10 caracteres)' 
      });
    }

    // ─────────────────────────────────────────────────────────
    // VERIFICAR SALDO
    // ─────────────────────────────────────────────────────────
    
    const userResult = await client.query(
      'SELECT id, username, balance FROM users WHERE id = $1 AND is_active = true FOR UPDATE',
      [userId]
    );

    if (userResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuário não encontrado ou inativo' });
    }

    const user = userResult.rows[0];

    if (user.balance < betAmount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ 
        error: 'Saldo insuficiente',
        balance: parseFloat(user.balance),
        required: betAmount
      });
    }

    // ─────────────────────────────────────────────────────────
    // OBTER SERVER SEED NÃO UTILIZADO
    // ─────────────────────────────────────────────────────────
    
    const seedResult = await client.query(
      `SELECT id, server_seed, server_seed_hash 
       FROM server_seeds 
       WHERE is_used = false 
       ORDER BY created_at ASC 
       LIMIT 1 
       FOR UPDATE`
    );

    if (seedResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(500).json({ 
        error: 'Nenhum server seed disponível. Contate o administrador.' 
      });
    }

    const seed = seedResult.rows[0];

    // ─────────────────────────────────────────────────────────
    // CALCULAR NONCE (único por usuário)
    // ─────────────────────────────────────────────────────────
    
    const nonceResult = await client.query(
      'SELECT COALESCE(MAX(nonce), 0) + 1 as next_nonce FROM bets WHERE user_id = $1',
      [userId]
    );
    const nonce = nonceResult.rows[0].next_nonce;

    // ─────────────────────────────────────────────────────────
    // PROCESSAR RODADA
    // ─────────────────────────────────────────────────────────
    
    const result = engine.playRound(picks, seed.server_seed, clientSeed, nonce);

    // ─────────────────────────────────────────────────────────
    // SALVAR APOSTA NO BANCO
    // ─────────────────────────────────────────────────────────
    
    const betResult = await client.query(
      `INSERT INTO bets (
        user_id, bet_amount, picks, server_seed_id, server_seed, 
        client_seed, nonce, drawn_cards, hits, payout, profit
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING id, created_at`,
      [
        userId,
        betAmount,
        JSON.stringify(picks),
        seed.id,
        seed.server_seed,
        clientSeed,
        nonce,
        JSON.stringify(result.drawnCards),
        result.hits,
        result.payout,
        result.payout - betAmount
      ]
    );

    const betId = betResult.rows[0].id;

    // ─────────────────────────────────────────────────────────
    // MARCAR SERVER SEED COMO USADO
    // ─────────────────────────────────────────────────────────
    
    await client.query(
      `UPDATE server_seeds 
       SET is_used = true, used_at = CURRENT_TIMESTAMP, used_by_bet_id = $1 
       WHERE id = $2`,
      [betId, seed.id]
    );

    // ─────────────────────────────────────────────────────────
    // ATUALIZAR SALDO DO USUÁRIO
    // ─────────────────────────────────────────────────────────
    
    const newBalance = parseFloat(user.balance) - betAmount + result.payout;
    
    await client.query(
      'UPDATE users SET balance = $1 WHERE id = $2',
      [newBalance, userId]
    );

    // ─────────────────────────────────────────────────────────
    // COMMIT DA TRANSAÇÃO
    // ─────────────────────────────────────────────────────────
    
    await client.query('COMMIT');

    // ─────────────────────────────────────────────────────────
    // RESPOSTA
    // ─────────────────────────────────────────────────────────
    
    res.status(200).json({
      success: true,
      betId: betId,
      result: {
        hits: result.hits,
        payout: result.payout,
        profit: result.payout - betAmount,
        drawnCards: result.drawnCards
      },
      picks: picks,
      balance: {
        before: parseFloat(user.balance),
        after: newBalance
      },
      provablyFair: {
        serverSeed: seed.server_seed,
        serverSeedHash: seed.server_seed_hash,
        clientSeed: clientSeed,
        nonce: nonce
      },
      timestamp: betResult.rows[0].created_at
    });

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Erro ao processar aposta:', error);
    
    res.status(500).json({ 
      error: 'Erro ao processar aposta',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  } finally {
    client.release();
  }
});

/**
 * ═══════════════════════════════════════════════════════════
 *  GET /api/game/server-seed-hash - Obter hash do próximo seed
 * ═══════════════════════════════════════════════════════════
 */
router.get('/server-seed-hash', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT server_seed_hash 
       FROM server_seeds 
       WHERE is_used = false 
       ORDER BY created_at ASC 
       LIMIT 1`
    );

    if (result.rows.length === 0) {
      return res.status(500).json({ error: 'Nenhum seed disponível' });
    }

    res.json({
      serverSeedHash: result.rows[0].server_seed_hash
    });
  } catch (error) {
    console.error('Erro ao obter server seed hash:', error);
    res.status(500).json({ error: 'Erro interno' });
  }
});

/**
 * ═══════════════════════════════════════════════════════════
 *  POST /api/game/verify - Verificar resultado de aposta
 * ═══════════════════════════════════════════════════════════
 */
router.post('/verify', async (req, res) => {
  try {
    const { betId } = req.body;

    if (!betId) {
      return res.status(400).json({ error: 'betId é obrigatório' });
    }

    // Buscar aposta no banco
    const result = await db.query(
      `SELECT 
        picks, server_seed, client_seed, nonce, 
        drawn_cards, hits, payout
       FROM bets 
       WHERE id = $1`,
      [betId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Aposta não encontrada' });
    }

    const bet = result.rows[0];

    // Recalcular resultado
    const verification = engine.playRound(
      bet.picks,
      bet.server_seed,
      bet.client_seed,
      bet.nonce
    );

    // Comparar
    const isValid = 
      verification.hits === bet.hits &&
      verification.payout === parseFloat(bet.payout) &&
      JSON.stringify(verification.drawnCards) === JSON.stringify(bet.drawn_cards);

    res.json({
      valid: isValid,
      bet: {
        id: betId,
        picks: bet.picks,
        drawnCards: bet.drawn_cards,
        hits: bet.hits,
        payout: parseFloat(bet.payout)
      },
      verification: {
        serverSeed: bet.server_seed,
        serverSeedHash: engine.hashServerSeed(bet.server_seed),
        clientSeed: bet.client_seed,
        nonce: bet.nonce,
        recalculatedHits: verification.hits,
        recalculatedPayout: verification.payout
      }
    });

  } catch (error) {
    console.error('Erro ao verificar aposta:', error);
    res.status(500).json({ error: 'Erro ao verificar' });
  }
});

/**
 * ═══════════════════════════════════════════════════════════
 *  GET /api/game/history/:userId - Histórico de apostas
 * ═══════════════════════════════════════════════════════════
 */
router.get('/history/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const { limit = 50, offset = 0 } = req.query;

    const result = await db.query(
      `SELECT 
        id, picks, drawn_cards, hits, payout, 
        profit, created_at, nonce
       FROM bets 
       WHERE user_id = $1 
       ORDER BY created_at DESC 
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );

    res.json({
      bets: result.rows,
      count: result.rows.length
    });

  } catch (error) {
    console.error('Erro ao buscar histórico:', error);
    res.status(500).json({ error: 'Erro ao buscar histórico' });
  }
});

/**
 * ═══════════════════════════════════════════════════════════
 *  GET /api/game/stats - Estatísticas globais
 * ═══════════════════════════════════════════════════════════
 */
router.get('/stats', async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM game_stats');
    
    res.json(result.rows[0] || {});
  } catch (error) {
    console.error('Erro ao buscar estatísticas:', error);
    res.status(500).json({ error: 'Erro ao buscar estatísticas' });
  }
});

module.exports = router;