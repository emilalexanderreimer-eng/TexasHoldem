/* =========================================================
   Texas Hold'em Poker – app.js
   ========================================================= */

'use strict';

/* ── Constants ──────────────────────────────────────────── */
const SUITS     = ['♠', '♥', '♦', '♣'];
const RANKS     = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
const RANK_VAL  = { 2:2,3:3,4:4,5:5,6:6,7:7,8:8,9:9,10:10,J:11,Q:12,K:13,A:14 };

const BOT_NAMES      = ['Nova', 'Rex', 'Jade', 'Blaze', 'Ace'];
const STRENGTH_DESCS = {
  weak:   'Bots spielen zufällig',
  medium: 'Bots spielen solide',
  strong: 'Bots spielen aggressiv',
  expert: 'Bots blueffen & trappen',
};
const BLINDS_MAP = {
  low:   { sb: 10,  bb: 20  },
  med:   { sb: 25,  bb: 50  },
  high:  { sb: 50,  bb: 100 },
  turbo: { sb: 100, bb: 200 },
};
const PHASE_LABELS = {
  preflop:  'Pre-Flop',
  flop:     'Flop',
  turn:     'Turn',
  river:    'River',
  showdown: 'Showdown',
  done:     'Hand beendet',
  idle:     '',
};

/* ── State ───────────────────────────────────────────────── */
let state    = null;
let botTimer = null;

/* ── Utility ─────────────────────────────────────────────── */
const rand    = n => Math.floor(Math.random() * n);
const shuffle = arr => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/* ── Deck ────────────────────────────────────────────────── */
function createDeck() {
  const d = [];
  for (const s of SUITS)
    for (const r of RANKS)
      d.push({ rank: r, suit: s, val: RANK_VAL[r] });
  return shuffle(d);
}

function cardColor(suit) {
  return (suit === '♥' || suit === '♦') ? 'red' : '';
}

/* ── HTML Helpers ────────────────────────────────────────── */
function smallCardHtml(card, hidden = false) {
  if (hidden) return `<div class="card back"></div>`;
  return `<div class="card ${cardColor(card.suit)}">
    <span>${card.rank}</span><span>${card.suit}</span>
  </div>`;
}

function communityCardHtml(card) {
  if (!card) return `<div class="community-card empty"></div>`;
  return `<div class="community-card ${cardColor(card.suit)}">
    <span>${card.rank}</span><span>${card.suit}</span>
  </div>`;
}

function bigCardHtml(card) {
  return `<div class="my-card ${cardColor(card.suit)}">
    <span style="font-size:14px">${card.rank}</span>
    <span>${card.suit}</span>
  </div>`;
}

function dealerBadge() {
  return `<span class="dealer-btn">D</span>`;
}

/* ── Settings helpers ────────────────────────────────────── */
function getBlinds() {
  return BLINDS_MAP[document.getElementById('blindsLevel').value] || BLINDS_MAP.med;
}
function getStrength() {
  return document.getElementById('botStrength').value;
}
function getNumBots() {
  return parseInt(document.getElementById('numBots').value, 10);
}

/* ── Game Init ───────────────────────────────────────────── */
function initGame() {
  clearTimeout(botTimer);
  const { sb, bb } = getBlinds();
  const strength   = getStrength();
  const numBots    = getNumBots();

  state = {
    players:    [],
    deck:       [],
    community:  [],
    pot:        0,
    phase:      'idle',
    currentBet: 0,
    dealerIdx:  0,
    activeIdx:  -1,
    strength,
    sb, bb,
    roundNum:   0,
    actionLock: false,
  };

  const startChips = 1000;
  state.players.push({
    name: 'Du', chips: startChips, bet: 0, folded: false,
    allIn: false, eliminated: false, isHuman: true, cards: [],
    acted: false,
  });
  for (let i = 0; i < numBots; i++) {
    state.players.push({
      name: BOT_NAMES[i], chips: startChips, bet: 0, folded: false,
      allIn: false, eliminated: false, isHuman: false, cards: [],
      strength, acted: false,
    });
  }

  document.getElementById('logArea').innerHTML = '';
  hideOverlay();
  startRound();
}

/* ── Round ───────────────────────────────────────────────── */
function startRound() {
  clearTimeout(botTimer);
  const s = state;
  s.roundNum++;

  const alive = s.players.filter(p => !p.eliminated);
  if (alive.length < 2) { showGameOver(alive[0]); return; }

  s.deck       = createDeck();
  s.community  = [];
  s.pot        = 0;
  s.currentBet = 0;
  s.phase      = 'preflop';
  s.actionLock = false;

  for (const p of s.players) {
    p.bet  = 0; p.folded = p.eliminated; p.allIn = false;
    p.cards = []; p.acted = false; p.handScore = 0; p.handName = '';
  }

  // Deal 2 cards each
  const active = s.players.filter(p => !p.eliminated);
  for (let i = 0; i < 2; i++) for (const p of active) p.cards.push(s.deck.pop());

  // Advance dealer button
  const aliveIdxs = s.players.map((p, i) => p.eliminated ? -1 : i).filter(i => i >= 0);
  let di = aliveIdxs.indexOf(s.dealerIdx);
  di = (di + 1) % aliveIdxs.length;
  s.dealerIdx = aliveIdxs[di];

  // Post blinds
  const sbIdx = nextAlive(s.dealerIdx);
  const bbIdx = nextAlive(sbIdx);
  postBlind(sbIdx, s.sb);
  postBlind(bbIdx, s.bb);
  s.currentBet = s.bb;

  // UTG acts first
  const utg = nextAlive(bbIdx);
  s.activeIdx = utg;
  for (const p of s.players) p.acted = false;

  log(`--- Runde ${s.roundNum} --- Dealer: ${s.players[s.dealerIdx].name} ---`);
  log(`${s.players[sbIdx].name} postet SB ${s.sb}. ${s.players[bbIdx].name} postet BB ${s.bb}.`, true);

  render();
  scheduleAction();
}

function postBlind(idx, amount) {
  const s  = state;
  const p  = s.players[idx];
  const a  = Math.min(amount, p.chips);
  p.chips -= a; p.bet += a; s.pot += a;
  if (p.chips === 0) p.allIn = true;
}

/* ── Navigation ──────────────────────────────────────────── */
function nextAlive(fromIdx) {
  const s = state;
  let idx = (fromIdx + 1) % s.players.length;
  for (let t = 0; t < s.players.length; t++) {
    if (!s.players[idx].folded && !s.players[idx].eliminated) return idx;
    idx = (idx + 1) % s.players.length;
  }
  return fromIdx;
}

function activePlayers() {
  return state.players.filter(p => !p.folded && !p.eliminated);
}

/* ── Action Loop ─────────────────────────────────────────── */
function scheduleAction() {
  const s = state;
  if (s.actionLock) return;
  const p = s.players[s.activeIdx];
  if (!p || p.folded || p.eliminated || p.allIn) { advanceAction(); return; }
  if (p.isHuman) { render(); return; }
  botTimer = setTimeout(() => doBotAction(), 700 + rand(600));
}

function advanceAction() {
  const s      = state;
  const active = activePlayers();

  if (active.length === 1) { awardPot(active); return; }

  const canAct    = active.filter(p => !p.allIn && p.chips > 0);
  const allActed  = canAct.every(p => p.acted && p.bet >= s.currentBet);

  if (allActed || canAct.length === 0) { nextPhase(); return; }

  // Find next player who still needs to act
  let idx   = (s.activeIdx + 1) % s.players.length;
  let tries = 0;
  while (tries < s.players.length) {
    const p = s.players[idx];
    if (!p.folded && !p.eliminated && !p.allIn && p.chips > 0) {
      if (!p.acted || p.bet < s.currentBet) {
        s.activeIdx = idx;
        render();
        scheduleAction();
        return;
      }
    }
    idx = (idx + 1) % s.players.length;
    tries++;
  }
  nextPhase();
}

function nextPhase() {
  const s = state;
  for (const p of s.players) { p.bet = 0; p.acted = false; }
  s.currentBet = 0;

  if      (s.phase === 'preflop') { s.phase = 'flop';  s.community.push(s.deck.pop(), s.deck.pop(), s.deck.pop()); log('--- Flop ---', true); }
  else if (s.phase === 'flop')    { s.phase = 'turn';  s.community.push(s.deck.pop()); log('--- Turn ---', true); }
  else if (s.phase === 'turn')    { s.phase = 'river'; s.community.push(s.deck.pop()); log('--- River ---', true); }
  else if (s.phase === 'river')   { showdown(); return; }

  s.activeIdx = nextAlive(s.dealerIdx);
  render();
  scheduleAction();
}

/* ── Showdown ────────────────────────────────────────────── */
function showdown() {
  const s      = state;
  s.phase      = 'showdown';
  const active = activePlayers();

  log('--- Showdown ---', true);
  let best = 0;
  let winners = [];

  for (const p of active) {
    const score  = fullHandEval(p.cards, s.community);
    p.handScore  = score;
    p.handName   = getHandName(p.cards, s.community);
    log(`${p.name}: ${p.handName}`);
    if (score > best)      { best = score; winners = [p]; }
    else if (score === best) winners.push(p);
  }

  awardPot(winners);
}

function awardPot(winners) {
  const s     = state;
  const share = Math.floor(s.pot / winners.length);
  for (const w of winners) {
    w.chips += share;
    log(`${w.name} gewinnt ${share} Chips!`, false, true);
  }
  s.pot   = 0;
  s.phase = 'done';

  for (const p of s.players)
    if (p.chips <= 0 && !p.eliminated) { p.eliminated = true; p.folded = true; log(`${p.name} ist eliminiert!`); }

  render();

  const alive = s.players.filter(p => !p.eliminated);
  if (alive.length < 2) { setTimeout(() => showGameOver(alive[0]), 500); return; }

  botTimer = setTimeout(() => startRound(), 2200);
}

/* ── Overlays ────────────────────────────────────────────── */
function showGameOver(winner) {
  const overlay = document.getElementById('messageOverlay');
  overlay.style.display = 'flex';
  overlay.innerHTML = `
    <div class="message-text">🏆 ${winner ? winner.name : '?'} gewinnt alles!</div>
    <div class="message-sub">${winner && winner.isHuman ? 'Herzlichen Glückwunsch!' : 'Besser beim nächsten Mal!'}</div>
    <button class="btn btn-deal" style="margin-top:12px" onclick="initGame()">Neues Spiel</button>`;
  state.phase = 'idle';
}

function hideOverlay() {
  const o = document.getElementById('messageOverlay');
  o.style.display = 'none';
  o.innerHTML = '';
}

/* ── Bot AI ───────────────────────────────────────────────── */
function doBotAction() {
  const s = state;
  if (!s || s.actionLock) return;
  const p = s.players[s.activeIdx];
  if (!p || p.folded || p.eliminated || p.isHuman) return;

  const hs       = evalBotHand(p.cards, s.community);
  const toCall   = s.currentBet - p.bet;
  const canCheck = toCall <= 0;
  const potOdds  = s.pot > 0 ? toCall / (s.pot + toCall) : 0;
  const action   = decideBotAction(p.strength, hs, toCall, canCheck, potOdds, s);
  executeBotAction(action, p, toCall);
}

function evalBotHand(cards, community) {
  if (!cards || cards.length < 2) return 0;
  let score = (cards[0].val + cards[1].val) / 28;

  if (cards[0].val === cards[1].val) score += 0.3;
  if (cards[0].suit === cards[1].suit) score += 0.1;
  const diff = Math.abs(cards[0].val - cards[1].val);
  if (diff <= 2) score += 0.1;

  if (community.length >= 3) {
    const all   = [...cards, ...community];
    const vals  = all.map(c => c.val);
    const suits = all.map(c => c.suit);
    const counts = {};
    for (const v of vals) counts[v] = (counts[v] || 0) + 1;
    const g = Object.values(counts).sort((a, b) => b - a);
    const suitMax = Math.max(...Object.values(suits.reduce((acc, s) => { acc[s] = (acc[s]||0)+1; return acc; }, {})));

    if      (g[0] >= 4)               score = 0.95;
    else if (g[0] >= 3 && g[1] >= 2)  score = 0.88;
    else if (suitMax >= 5)             score = Math.max(score, 0.82);
    else if (g[0] >= 3)               score = Math.max(score, 0.75);
    else if (g[0] >= 2 && g[1] >= 2)  score = Math.max(score, 0.55);
    else if (g[0] >= 2)               score = Math.max(score, 0.40);
  }

  return Math.min(1, score);
}

function decideBotAction(strength, hs, toCall, canCheck, potOdds) {
  const bluffRate  = { weak: 0.05, medium: 0.12, strong: 0.20, expert: 0.28 }[strength];
  const aggression = { weak: 0.30, medium: 0.50, strong: 0.70, expert: 0.85 }[strength];
  const isBluff    = Math.random() < bluffRate;
  const eff        = isBluff ? Math.min(1, hs + 0.4) : hs;

  switch (strength) {
    case 'weak':
      if (canCheck) return Math.random() < 0.7 ? 'check' : (eff > 0.5 ? 'raise' : 'check');
      if (eff > 0.6) return 'call';
      if (eff > 0.3 && potOdds < 0.3) return 'call';
      return Math.random() < 0.4 ? 'call' : 'fold';

    case 'medium':
      if (canCheck) return (eff > 0.65 && Math.random() < aggression) ? 'raise' : 'check';
      if (eff > 0.7 && Math.random() < aggression) return 'raise';
      return (eff > 0.45 || potOdds < 0.25) ? 'call' : 'fold';

    case 'strong':
      if (canCheck) return (eff > 0.55 && Math.random() < aggression) ? 'raise' : 'check';
      if (eff > 0.75 && Math.random() < aggression) return 'raise';
      return (eff > 0.38 || potOdds < 0.22) ? 'call' : 'fold';

    case 'expert':
    default:
      if (canCheck) {
        if (eff > 0.5 && Math.random() < aggression) return 'raise';
        if (isBluff && Math.random() < 0.35) return 'raise';
        return 'check';
      }
      if (eff > 0.8 && Math.random() < aggression) return 'raise';
      if (eff > 0.35 || potOdds < 0.2) return 'call';
      if (isBluff && Math.random() < 0.4) return 'raise';
      return 'fold';
  }
}

function executeBotAction(action, p, toCall) {
  const s       = state;
  const { bb }  = s;

  if (action === 'fold') {
    p.folded = true; p.acted = true;
    log(`${p.name} foldet.`);

  } else if (action === 'check') {
    p.acted = true;
    log(`${p.name} checkt.`);

  } else if (action === 'call') {
    const a = Math.min(toCall, p.chips);
    p.chips -= a; p.bet += a; s.pot += a; p.acted = true;
    if (p.chips === 0) p.allIn = true;
    log(`${p.name} callt ${a}.`);

  } else if (action === 'raise') {
    const sizeMult = { weak:1.5, medium:2, strong:2.5, expert:3 }[p.strength || 'medium'];
    let raiseTotal = Math.round(s.currentBet * sizeMult + rand(Math.max(1, Math.floor(s.pot / 4))));
    raiseTotal     = Math.max(s.currentBet + bb, raiseTotal);
    raiseTotal     = Math.min(p.chips + p.bet, raiseTotal);
    const added    = raiseTotal - p.bet;
    p.chips -= added; p.bet = raiseTotal; s.pot += added;
    s.currentBet = raiseTotal; p.acted = true;
    if (p.chips === 0) p.allIn = true;
    for (const op of s.players)
      if (op !== p && !op.folded && !op.eliminated && !op.allIn) op.acted = false;
    log(`${p.name} raised auf ${raiseTotal}.`, true);
  }

  advanceAction();
}

/* ── Human Actions ───────────────────────────────────────── */
function humanAction(type) {
  const s = state;
  if (s.actionLock) return;
  const p = s.players[0];
  if (s.activeIdx !== 0 || !p.isHuman || p.folded || p.eliminated) return;

  const toCall = s.currentBet - p.bet;

  if (type === 'fold') {
    p.folded = true; p.acted = true;
    log('Du foldest.');

  } else if (type === 'check') {
    if (toCall > 0) { alert('Check nicht möglich – du musst callen oder folden.'); return; }
    p.acted = true;
    log('Du checkst.');

  } else if (type === 'call') {
    const a = Math.min(toCall, p.chips);
    p.chips -= a; p.bet += a; s.pot += a; p.acted = true;
    if (p.chips === 0) p.allIn = true;
    log(`Du callst ${a}.`);

  } else if (type === 'raise') {
    const input    = document.getElementById('raiseInput');
    const raiseTo  = parseInt(input.value, 10);
    const minRaise = s.currentBet + s.bb;
    if (isNaN(raiseTo) || raiseTo < minRaise) { alert(`Minimum Raise: ${minRaise}`); return; }
    const capped   = Math.min(raiseTo, p.chips + p.bet);
    const added    = capped - p.bet;
    p.chips -= added; p.bet = capped; s.pot += added;
    s.currentBet = capped; p.acted = true;
    if (p.chips === 0) p.allIn = true;
    for (const op of s.players)
      if (op !== p && !op.folded && !op.eliminated && !op.allIn) op.acted = false;
    log(`Du raisest auf ${capped}.`, true);

  } else if (type === 'allin') {
    const all = p.chips;
    p.bet += all; s.pot += all; p.chips = 0; p.allIn = true; p.acted = true;
    if (p.bet > s.currentBet) {
      s.currentBet = p.bet;
      for (const op of s.players)
        if (op !== p && !op.folded && !op.eliminated && !op.allIn) op.acted = false;
    }
    log(`Du gehst ALL IN mit ${p.bet}!`, true);
  }

  advanceAction();
}

/* ── Hand Evaluator ──────────────────────────────────────── */
function fullHandEval(hole, community) {
  const all = [...hole, ...community];
  if (all.length < 5) return simpleScore(hole);
  const combos = getCombos(all, 5);
  return combos.reduce((best, c) => Math.max(best, scoreHand(c)), 0);
}

function getCombos(arr, k) {
  if (k === 0) return [[]];
  if (arr.length === 0) return [];
  const [head, ...tail] = arr;
  return [
    ...getCombos(tail, k - 1).map(c => [head, ...c]),
    ...getCombos(tail, k),
  ];
}

function scoreHand(cards) {
  const vals  = cards.map(c => c.val).sort((a, b) => b - a);
  const suits = cards.map(c => c.suit);
  const cnt   = {};
  for (const v of vals) cnt[v] = (cnt[v] || 0) + 1;
  const groups = Object.entries(cnt)
    .map(([v, c]) => ({ v: +v, c }))
    .sort((a, b) => b.c - a.c || b.v - a.v);
  const g     = groups.map(x => x.c);
  const flush = suits.every(s => s === suits[0]);
  const str   = isStraight(vals);
  const hi    = vals[0];

  if (flush && str && hi === 14 && vals[4] === 10) return 9_000_000;
  if (flush && str)                return 8_000_000 + hi;
  if (g[0] === 4)                  return 7_000_000 + groups[0].v * 100 + groups[1].v;
  if (g[0] === 3 && g[1] === 2)   return 6_000_000 + groups[0].v * 100 + groups[1].v;
  if (flush)                       return 5_000_000 + vals.reduce((a, v, i) => a + v * 10 ** (4 - i), 0);
  if (str)                         return 4_000_000 + hi;
  if (g[0] === 3)                  return 3_000_000 + groups[0].v * 1000 + vals[0] * 10 + vals[1];
  if (g[0] === 2 && g[1] === 2)   return 2_000_000 + groups[0].v * 1000 + groups[1].v * 100 + groups[2].v;
  if (g[0] === 2)                  return 1_000_000 + groups[0].v * 10000 + vals.slice(0, 4).reduce((a, v, i) => a + v * 10 ** (3 - i), 0);
  return vals.reduce((a, v, i) => a + v * 10 ** (4 - i), 0);
}

function isStraight(sortedVals) {
  const v = [...new Set(sortedVals)];
  for (let i = 0; i <= v.length - 5; i++)
    if (v[i] - v[i + 4] === 4) return true;
  // Wheel: A-2-3-4-5
  if (v[0] === 14 && v[1] === 5 && v[2] === 4 && v[3] === 3 && v[4] === 2) return true;
  return false;
}

function simpleScore(cards) {
  if (!cards || cards.length < 2) return 0;
  return (cards[0].val + cards[1].val) * 100 + (cards[0].val === cards[1].val ? 10000 : 0);
}

function getHandName(hole, community) {
  const all = [...hole, ...community];
  if (all.length < 5) {
    if (hole[0] && hole[1] && hole[0].val === hole[1].val) return `Paar ${hole[0].rank}`;
    return hole[0] ? `${hole[0].rank} High` : '?';
  }
  const s = fullHandEval(hole, community);
  if (s >= 9_000_000) return 'Royal Flush';
  if (s >= 8_000_000) return 'Straight Flush';
  if (s >= 7_000_000) return 'Vierling';
  if (s >= 6_000_000) return 'Full House';
  if (s >= 5_000_000) return 'Flush';
  if (s >= 4_000_000) return 'Straße';
  if (s >= 3_000_000) return 'Drilling';
  if (s >= 2_000_000) return 'Zwei Paare';
  if (s >= 1_000_000) return 'Ein Paar';
  return 'High Card';
}

function quickHandHint(cards, community) {
  if (!cards || cards.length < 2) return '';
  if (community.length === 0) {
    if (cards[0].val === cards[1].val) return `Paar ${cards[0].rank}`;
    const suited = cards[0].suit === cards[1].suit ? ' suited' : '';
    return `${cards[0].rank}${cards[1].rank}${suited}`;
  }
  return getHandName(cards, community);
}

/* ── Render ──────────────────────────────────────────────── */
function render() {
  if (!state) return;
  const s     = state;
  const human = s.players[0];

  renderBots();
  renderCommunity();
  renderPotPhase();
  renderHumanArea();
}

function renderBots() {
  const s    = state;
  const bots = s.players.slice(1);
  const isShowdown = s.phase === 'showdown' || s.phase === 'done';

  document.getElementById('botRow').innerHTML = bots.map((p, i) => {
    const pi       = i + 1;
    const isActive = s.activeIdx === pi && s.phase !== 'done' && s.phase !== 'idle';
    const showCards = isShowdown && !p.folded;
    const isDealer  = pi === s.dealerIdx;

    let cls = 'player-info';
    if      (p.eliminated)   cls += ' eliminated';
    else if (p.folded)       cls += ' folded';
    else if (isActive)       cls += ' active';

    const cardsHtml = p.cards.length
      ? (showCards ? p.cards.map(c => smallCardHtml(c)).join('') : smallCardHtml(null, true) + smallCardHtml(null, true))
      : '';
    const betTxt    = p.bet > 0 ? `<div class="player-bet">Bet: ${p.bet}</div>` : '';
    const statusTxt = p.allIn ? '<div class="player-status">ALL IN</div>'
      : (p.folded && !p.eliminated ? '<div class="player-status">Fold</div>' : '');
    const handTxt   = (showCards && p.handName) ? `<div class="player-status">${p.handName}</div>` : '';

    return `<div class="player-slot">
      <div class="bot-cards">${cardsHtml}</div>
      <div class="${cls}">
        <div class="player-name">${p.name}${isDealer ? dealerBadge() : ''}</div>
        <div class="player-chips">💰 ${p.chips}</div>
        ${betTxt}${statusTxt}${handTxt}
      </div>
    </div>`;
  }).join('');
}

function renderCommunity() {
  const s     = state;
  const cards = [...s.community];
  while (cards.length < 5) cards.push(null);
  document.getElementById('communityCards').innerHTML = cards.map(communityCardHtml).join('');
}

function renderPotPhase() {
  const s = state;
  document.getElementById('potDisplay').textContent  = `Pot: ${s.pot}`;
  document.getElementById('phaseLabel').textContent  = PHASE_LABELS[s.phase] || '';
}

function renderHumanArea() {
  const s     = state;
  const human = s.players[0];
  const pa    = document.getElementById('playerArea');
  const isShowdown = s.phase === 'showdown' || s.phase === 'done';

  if (s.phase === 'idle') {
    pa.className = 'player-area';
    pa.innerHTML = `<div style="text-align:center;width:100%">
      <button class="btn btn-deal" onclick="initGame()">🃏 Neues Spiel starten</button>
    </div>`;
    return;
  }

  if (human.eliminated) {
    pa.className = 'player-area';
    pa.innerHTML = `<div class="idle-msg">Du bist ausgeschieden.</div>`;
    return;
  }

  const isMyTurn = s.activeIdx === 0 && !human.folded && !human.allIn
    && s.phase !== 'done' && s.phase !== 'showdown';
  const toCall   = s.currentBet - human.bet;
  const canCheck = toCall <= 0;
  const isDealer = s.dealerIdx === 0;

  const handHint  = isShowdown
    ? getHandName(human.cards, s.community)
    : quickHandHint(human.cards, s.community);
  const handHtml  = handHint ? `<div class="hand-rank">${handHint}</div>` : '';
  const betHtml   = human.bet > 0 ? `<div class="my-bet">Dein Bet: ${human.bet}</div>` : '';
  const allInBadge = human.allIn ? `<span class="status-allin">ALL IN</span>` : '';

  const minRaiseTo = Math.min(human.chips + human.bet, s.currentBet + s.bb * 2);
  const maxRaiseTo = human.chips + human.bet;

  let actionsHtml = '';
  if (isMyTurn) {
    actionsHtml = `<div class="actions">
      <button class="btn btn-fold"  onclick="humanAction('fold')">Fold</button>
      ${canCheck
        ? `<button class="btn btn-check" onclick="humanAction('check')">Check</button>`
        : `<button class="btn btn-call"  onclick="humanAction('call')">Call ${toCall}</button>`}
      <input class="raise-input" id="raiseInput" type="number"
        value="${minRaiseTo}" min="${minRaiseTo}" max="${maxRaiseTo}" step="${s.bb}" />
      <button class="btn btn-raise" onclick="humanAction('raise')">Raise</button>
      <button class="btn btn-allin" onclick="humanAction('allin')">All In</button>
    </div>`;
  } else {
    const waitMsg = human.folded ? 'Gefoldet'
      : (human.allIn ? 'All In – warte auf andere…' : 'Warte auf andere Spieler…');
    actionsHtml = `<div class="action-wait">${waitMsg}</div>`;
  }

  pa.className = 'player-area' + (isMyTurn ? ' active-turn' : '');
  pa.innerHTML = `
    <div class="my-cards">
      ${human.cards.map(bigCardHtml).join('')}
    </div>
    <div class="player-stats">
      <div class="player-label">Du${isDealer ? dealerBadge() : ''}</div>
      <div class="my-chips">💰 ${human.chips} Chips</div>
      ${betHtml}${allInBadge}${handHtml}
      ${actionsHtml}
    </div>`;
}

/* ── Log ─────────────────────────────────────────────────── */
function log(msg, important = false, win = false) {
  const la  = document.getElementById('logArea');
  const div = document.createElement('div');
  div.className = 'log-entry' + (important ? ' important' : '') + (win ? ' win' : '');
  div.textContent = msg;
  la.appendChild(div);
  la.scrollTop = la.scrollHeight;
  if (la.children.length > 60) la.removeChild(la.firstChild);
}

/* ── Settings listeners ──────────────────────────────────── */
document.getElementById('botStrength').addEventListener('change', function () {
  document.getElementById('strengthDesc').textContent = STRENGTH_DESCS[this.value];
  if (state) state.players.slice(1).forEach(p => p.strength = this.value);
});

/* ── Boot ────────────────────────────────────────────────── */
(function boot() {
  // Show start button
  const pa = document.getElementById('playerArea');
  pa.innerHTML = `<div style="text-align:center;width:100%">
    <button class="btn btn-deal" onclick="initGame()">🃏 Neues Spiel starten</button>
  </div>`;
})();
