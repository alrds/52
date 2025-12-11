const crypto = require('crypto');

/**
 * ═══════════════════════════════════════════════════════════
 *  52! GAME ENGINE - PROVABLY FAIR SYSTEM
 * ═══════════════════════════════════════════════════════════
 */

class GameEngine {
  constructor() {
    // Configuração do jogo
    this.DECK_SIZE = 52;
    this.CARDS_TO_DRAW = 5; // Total de cartas reveladas
    this.PICKS_REQUIRED = 3; // Jogador faz 3 palpites
    
    // Tabela de pagamentos (R$)
    this.PAYOUTS = {
      0: 0,   // 0 acertos
      1: 0,   // 1 acerto
      2: 3,   // 2 acertos
      3: 50   // 3 acertos (jackpot)
    };
    
    // Valores das cartas (13 valores × 4 naipes = 52)
    this.VALUES = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    this.SUITS = ['♠', '♥', '♦', '♣'];
  }

  /**
   * ETAPA 1: Gerar Server Seed (antes da aposta)
   */
  generateServerSeed() {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * ETAPA 2: Hash do Server Seed (enviado ao cliente ANTES da aposta)
   */
  hashServerSeed(serverSeed) {
    return crypto.createHash('sha256').update(serverSeed).digest('hex');
  }

  /**
   * ETAPA 3: Gerar baralho embaralhado de forma determinística
   * @param {string} serverSeed - Seed do servidor
   * @param {string} clientSeed - Seed do cliente
   * @param {number} nonce - Contador único por aposta
   */
  generateDeck(serverSeed, clientSeed, nonce) {
    // Criar todas as 52 cartas
    const deck = [];
    for (let suit of this.SUITS) {
      for (let value of this.VALUES) {
        deck.push({ value, suit, full: `${value}${suit}` });
      }
    }

    // Embaralhar usando Fisher-Yates com seed determinístico
    const seed = `${serverSeed}:${clientSeed}:${nonce}`;
    const rng = this._createSeededRNG(seed);
    
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }

    return deck;
  }

  /**
   * ETAPA 4: Validar palpites e calcular resultado
   * @param {Array} picks - [{value: '7', position: 0}, {value: 'K', position: 2}, ...]
   * @param {string} serverSeed
   * @param {string} clientSeed
   * @param {number} nonce
   */
  playRound(picks, serverSeed, clientSeed, nonce) {
    // Validação de entrada
    if (!this._validatePicks(picks)) {
      throw new Error('Palpites inválidos');
    }

    // Gerar deck embaralhado
    const deck = this.generateDeck(serverSeed, clientSeed, nonce);
    
    // Pegar as primeiras 5 cartas
    const drawnCards = deck.slice(0, this.CARDS_TO_DRAW);
    
    // Contar acertos
    let hits = 0;
    const results = picks.map(pick => {
      const card = drawnCards[pick.position];
      const isHit = card.value === pick.value;
      if (isHit) hits++;
      
      return {
        pick: pick,
        card: card,
        hit: isHit
      };
    });

    // Calcular pagamento
    const payout = this.PAYOUTS[hits] || 0;

    return {
      hits,
      payout,
      drawnCards,
      results,
      verifiable: {
        serverSeed,
        clientSeed,
        nonce,
        serverSeedHash: this.hashServerSeed(serverSeed)
      }
    };
  }

  /**
   * ETAPA 5: Verificar resultado (função pública para auditoria)
   */
  verifyRound(picks, serverSeed, clientSeed, nonce, claimedResult) {
    const actualResult = this.playRound(picks, serverSeed, clientSeed, nonce);
    
    return {
      valid: actualResult.hits === claimedResult.hits &&
             actualResult.payout === claimedResult.payout,
      actualResult,
      claimedResult
    };
  }

  /**
   * ═══════════════════════════════════════════════════════════
   *  FUNÇÕES AUXILIARES PRIVADAS
   * ═══════════════════════════════════════════════════════════
   */

  /**
   * Cria gerador de números pseudo-aleatórios a partir de seed
   */
  _createSeededRNG(seed) {
    const hash = crypto.createHash('sha256').update(seed).digest('hex');
    let index = 0;
    
    return function() {
      // Usar 8 caracteres hex = 32 bits
      const hexChunk = hash.substr((index * 8) % hash.length, 8);
      index++;
      
      // Converter para número entre 0 e 1
      const num = parseInt(hexChunk, 16) / 0xFFFFFFFF;
      return num;
    };
  }

  /**
   * Valida estrutura dos palpites
   */
  _validatePicks(picks) {
    if (!Array.isArray(picks) || picks.length !== this.PICKS_REQUIRED) {
      return false;
    }

    const positions = new Set();
    
    for (let pick of picks) {
      // Verificar estrutura
      if (!pick.value || typeof pick.position !== 'number') {
        return false;
      }

      // Verificar valor válido
      if (!this.VALUES.includes(pick.value)) {
        return false;
      }

      // Verificar posição válida
      if (pick.position < 0 || pick.position >= this.CARDS_TO_DRAW) {
        return false;
      }

      // Verificar posições duplicadas
      if (positions.has(pick.position)) {
        return false;
      }
      positions.add(pick.position);
    }

    return true;
  }

  /**
   * Calcula probabilidades teóricas (para testes)
   */
  calculateProbabilities() {
    const prob1 = 4 / 52;
    const prob2 = 4 / 51;
    const prob3 = 4 / 50;

    return {
      exactly0: Math.pow(1 - prob1, 3),
      exactly1: 3 * prob1 * Math.pow(1 - prob2, 2),
      exactly2: 3 * prob1 * prob2 * (1 - prob3),
      exactly3: prob1 * prob2 * prob3
    };
  }

  /**
   * Calcula House Edge teórico
   */
  calculateHouseEdge() {
    const probs = this.calculateProbabilities();
    const expectedPayout = 
      probs.exactly0 * this.PAYOUTS[0] +
      probs.exactly1 * this.PAYOUTS[1] +
      probs.exactly2 * this.PAYOUTS[2] +
      probs.exactly3 * this.PAYOUTS[3];
    
    const betAmount = 1.0;
    const houseEdge = ((betAmount - expectedPayout) / betAmount) * 100;

    return {
      expectedPayout: expectedPayout.toFixed(4),
      houseEdge: houseEdge.toFixed(2) + '%',
      rtp: (100 - houseEdge).toFixed(2) + '%',
      probabilities: {
        '0_hits': (probs.exactly0 * 100).toFixed(4) + '%',
        '1_hit': (probs.exactly1 * 100).toFixed(4) + '%',
        '2_hits': (probs.exactly2 * 100).toFixed(4) + '%',
        '3_hits': (probs.exactly3 * 100).toFixed(4) + '%'
      }
    };
  }
}

module.exports = GameEngine;

// ═══════════════════════════════════════════════════════════
//  EXEMPLO DE USO
// ═══════════════════════════════════════════════════════════

if (require.main === module) {
  const engine = new GameEngine();
  
  console.log('╔═══════════════════════════════════════════════════════╗');
  console.log('║         52! GAME ENGINE - TESTE DE FUNCIONAMENTO      ║');
  console.log('╚═══════════════════════════════════════════════════════╝\n');

  // 1. Gerar seeds
  const serverSeed = engine.generateServerSeed();
  const serverSeedHash = engine.hashServerSeed(serverSeed);
  const clientSeed = 'player_random_seed_123';
  const nonce = 1;

  console.log('1️⃣  SEEDS GERADOS:');
  console.log(`   Server Seed Hash: ${serverSeedHash.substr(0, 32)}...`);
  console.log(`   Client Seed: ${clientSeed}`);
  console.log(`   Nonce: ${nonce}\n`);

  // 2. Jogador faz palpites
  const picks = [
    { value: '7', position: 0 },  // 1ª carta = 7
    { value: 'K', position: 2 },  // 3ª carta = K
    { value: 'A', position: 4 }   // 5ª carta = A
  ];

  console.log('2️⃣  PALPITES DO JOGADOR:');
  picks.forEach((p, i) => {
    console.log(`   Palpite ${i+1}: Carta ${p.position + 1} = ${p.value}`);
  });
  console.log();

  // 3. Processar rodada
  const result = engine.playRound(picks, serverSeed, clientSeed, nonce);

  console.log('3️⃣  CARTAS REVELADAS:');
  result.drawnCards.forEach((card, i) => {
    console.log(`   Carta ${i + 1}: ${card.full}`);
  });
  console.log();

  console.log('4️⃣  RESULTADO:');
  console.log(`   ✓ Acertos: ${result.hits}/3`);
  console.log(`   ✓ Pagamento: R$ ${result.payout.toFixed(2)}`);
  console.log();

  // 4. Mostrar análise matemática
  console.log('5️⃣  ANÁLISE MATEMÁTICA:');
  const stats = engine.calculateHouseEdge();
  console.log(`   House Edge: ${stats.houseEdge}`);
  console.log(`   RTP: ${stats.rtp}`);
  console.log(`   Probabilidades:`);
  Object.entries(stats.probabilities).forEach(([key, val]) => {
    console.log(`     - ${key}: ${val}`);
  });
  console.log();

  // 5. Verificação Provably Fair
  console.log('6️⃣  VERIFICAÇÃO PROVABLY FAIR:');
  console.log(`   Server Seed: ${serverSeed}`);
  console.log(`   ✅ Qualquer pessoa pode verificar este resultado!`);
}