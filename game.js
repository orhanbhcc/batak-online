// İhaleli Batak oyun motoru (sunucu tarafı, tek otorite)
'use strict';

const SUITS = ['S', 'H', 'D', 'C']; // Maça, Kupa, Karo, Sinek
const MIN_BID = 5;
const MAX_BID = 13;

function makeDeck() {
  const deck = [];
  for (const s of SUITS) for (let r = 2; r <= 14; r++) deck.push(s + r);
  return deck;
}
const suitOf = (c) => c[0];
const rankOf = (c) => parseInt(c.slice(1), 10);

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sortHand(hand) {
  const order = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) => order[suitOf(a)] - order[suitOf(b)] || rankOf(b) - rankOf(a));
}

// Elin (trick) şu ana kadarki kazananı
function trickWinner(trick, trump) {
  const led = suitOf(trick[0].card);
  let best = trick[0];
  for (const t of trick.slice(1)) {
    const s = suitOf(t.card), bs = suitOf(best.card);
    if (s === bs) {
      if (rankOf(t.card) > rankOf(best.card)) best = t;
    } else if (s === trump) {
      best = t;
    }
    void led;
  }
  return best;
}

// Kurallara uygun kartlar:
// - Koz kırılmadan koz ile başlanamaz (elde sadece koz yoksa).
// - Yerden gelen renge uyulur; mümkünse yükseltmek zorunlu.
// - Renk yoksa koz atmak zorunlu; mümkünse masadaki kozu geçmek zorunlu.
function legalCards(hand, trick, trump, trumpBroken) {
  if (trick.length === 0) {
    const nonTrump = hand.filter((c) => suitOf(c) !== trump);
    if (!trumpBroken && nonTrump.length > 0) return nonTrump;
    return hand.slice();
  }
  const led = suitOf(trick[0].card);
  const best = trickWinner(trick, trump);
  const sameSuit = hand.filter((c) => suitOf(c) === led);
  if (sameSuit.length > 0) {
    if (suitOf(best.card) !== led) return sameSuit; // koz ile kesilmiş, yükseltme şartı yok
    const higher = sameSuit.filter((c) => rankOf(c) > rankOf(best.card));
    return higher.length ? higher : sameSuit;
  }
  const trumps = hand.filter((c) => suitOf(c) === trump);
  if (trumps.length > 0) {
    if (suitOf(best.card) === trump) {
      const higher = trumps.filter((c) => rankOf(c) > rankOf(best.card));
      return higher.length ? higher : trumps;
    }
    return trumps;
  }
  return hand.slice();
}

class BatakGame {
  constructor({ rounds = 10 } = {}) {
    this.totalRounds = rounds;
    this.round = 0;
    this.dealer = Math.floor(Math.random() * 4);
    this.scores = [0, 0, 0, 0];
    this.history = []; // her elin özeti
    this.phase = 'idle';
  }

  startRound() {
    this.round += 1;
    this.dealer = (this.dealer + 1) % 4;
    const deck = shuffle(makeDeck());
    this.hands = [0, 1, 2, 3].map((i) => sortHand(deck.slice(i * 13, i * 13 + 13)));
    this.phase = 'bidding';
    this.bids = [null, null, null, null]; // sayı veya 'pas'
    this.passed = [false, false, false, false];
    this.highBid = 0;
    this.bidder = null;
    this.turn = (this.dealer + 1) % 4;
    this.trump = null;
    this.trumpBroken = false;
    this.trick = [];
    this.lastTrick = null;
    this.tricksWon = [0, 0, 0, 0];
    this.roundResult = null;
    this.playedCards = new Set();
  }

  // Sıradaki oyuncunun ihalede verebileceği seçenekler
  bidOptions(seat) {
    if (this.phase !== 'bidding' || seat !== this.turn) return null;
    const min = Math.max(MIN_BID, this.highBid + 1);
    const values = [];
    for (let v = min; v <= MAX_BID; v++) values.push(v);
    const othersPassed = this.passed.filter((p, i) => p && i !== seat).length;
    const canPass = !(othersPassed === 3 && this.highBid === 0); // herkes pas geçtiyse son kişi zorunlu
    return { values, canPass };
  }

  placeBid(seat, value) {
    const opts = this.bidOptions(seat);
    if (!opts) throw new Error('Sıra sende değil');
    if (value === 'pas') {
      if (!opts.canPass) throw new Error('Herkes pas geçti, ihale almak zorundasın');
      this.passed[seat] = true;
      this.bids[seat] = 'pas';
    } else {
      value = Number(value);
      if (!opts.values.includes(value)) throw new Error('Geçersiz ihale');
      this.highBid = value;
      this.bidder = seat;
      this.bids[seat] = value;
    }
    const active = [0, 1, 2, 3].filter((i) => !this.passed[i]);
    if (this.highBid === MAX_BID || (active.length === 1 && this.bidder === active[0])) {
      this.passed = this.passed.map((p, i) => i !== this.bidder);
      this.phase = 'trump';
      this.turn = this.bidder;
      return;
    }
    let next = (seat + 1) % 4;
    while (this.passed[next]) next = (next + 1) % 4;
    this.turn = next;
  }

  chooseTrump(seat, suit) {
    if (this.phase !== 'trump' || seat !== this.bidder) throw new Error('Kozu ihaleyi alan seçer');
    if (!SUITS.includes(suit)) throw new Error('Geçersiz koz');
    this.trump = suit;
    this.phase = 'playing';
    this.turn = this.bidder;
  }

  legalFor(seat) {
    if (this.phase !== 'playing' || seat !== this.turn) return [];
    return legalCards(this.hands[seat], this.trick, this.trump, this.trumpBroken);
  }

  // Kart oynar. Dönüş: { trickDone, winner }
  playCard(seat, card) {
    if (this.phase !== 'playing') throw new Error('Şu an kart oynanmaz');
    if (seat !== this.turn) throw new Error('Sıra sende değil');
    if (!this.legalFor(seat).includes(card)) throw new Error('Bu kartı oynayamazsın');
    this.hands[seat] = this.hands[seat].filter((c) => c !== card);
    this.trick.push({ seat, card });
    this.playedCards.add(card);
    if (suitOf(card) === this.trump) this.trumpBroken = true;
    if (this.trick.length < 4) {
      this.turn = (seat + 1) % 4;
      return { trickDone: false };
    }
    const winner = trickWinner(this.trick, this.trump).seat;
    this.tricksWon[winner] += 1;
    this.lastTrick = { cards: this.trick, winner };
    this.trick = [];
    this.turn = winner;
    if (this.hands.every((h) => h.length === 0)) this.finishRound();
    return { trickDone: true, winner };
  }

  // Puanlama:
  // İhaleyi alan: tutturursa aldığı el kadar artı, tutturamazsa ihale kadar eksi.
  // Diğerleri: aldıkları el kadar artı; hiç el alamayan (batak) ihale kadar eksi.
  finishRound() {
    const delta = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const t = this.tricksWon[i];
      if (i === this.bidder) delta[i] = t >= this.highBid ? t : -this.highBid;
      else delta[i] = t > 0 ? t : -this.highBid;
    }
    for (let i = 0; i < 4; i++) this.scores[i] += delta[i];
    this.roundResult = {
      round: this.round,
      bidder: this.bidder,
      bid: this.highBid,
      trump: this.trump,
      tricks: this.tricksWon.slice(),
      delta,
      made: this.tricksWon[this.bidder] >= this.highBid,
    };
    this.history.push(this.roundResult);
    this.phase = this.round >= this.totalRounds ? 'gameover' : 'roundover';
  }
}

module.exports = { BatakGame, legalCards, trickWinner, suitOf, rankOf, SUITS, MIN_BID, MAX_BID };
