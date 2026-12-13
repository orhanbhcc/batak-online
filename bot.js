// Basit ama makul oynayan bilgisayar oyuncusu
'use strict';
const { legalCards, trickWinner, suitOf, rankOf, SUITS } = require('./game');

function suitCards(hand, s) {
  return hand.filter((c) => suitOf(c) === s);
}

// Elin kabaca kaç el (trick) alacağını tahmin eder, en iyi koz ile
function evaluateHand(hand) {
  let best = { suit: 'S', est: 0 };
  for (const trump of SUITS) {
    let est = 0;
    for (const s of SUITS) {
      const cards = suitCards(hand, s).map(rankOf);
      const len = cards.length;
      if (s === trump) {
        est += cards.filter((r) => r >= 12).length; // A, K, Q kozda
        est += Math.max(0, len - 3); // uzun koz
        if (cards.includes(11) && len >= 4) est += 0.5;
      } else {
        if (cards.includes(14)) est += 1;
        if (cards.includes(13) && len >= 2) est += cards.includes(14) ? 1 : 0.6;
        if (cards.includes(12) && len >= 3 && cards.includes(13)) est += 0.4;
        if (len <= 1) est += 0.5 * (suitCards(hand, trump).length >= 3 ? 1 : 0); // kesme şansı
      }
    }
    if (est > best.est) best = { suit: trump, est };
  }
  return best;
}

function chooseBid(game, seat) {
  const opts = game.bidOptions(seat);
  const { est } = evaluateHand(game.hands[seat]);
  const target = Math.floor(est);
  const min = opts.values[0];
  if (target >= min && min <= 13) return min; // gerekenden fazlasını söyleme
  if (!opts.canPass) return min;
  return 'pas';
}

function chooseTrump(game, seat) {
  return evaluateHand(game.hands[seat]).suit;
}

function lowest(cards, trump) {
  // Önce koz olmayan en küçük kart
  const nonTrump = cards.filter((c) => suitOf(c) !== trump);
  const pool = nonTrump.length ? nonTrump : cards;
  return pool.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a));
}

function chooseCard(game, seat) {
  const hand = game.hands[seat];
  const trump = game.trump;
  const legal = legalCards(hand, game.trick, trump, game.trumpBroken);
  if (legal.length === 1) return legal[0];

  if (game.trick.length === 0) {
    // Başlarken: koz olmayan asları çek, sonra kozun büyüğü varsa onu, yoksa en uzun rengin küçüğü
    const aces = legal.filter((c) => rankOf(c) === 14 && suitOf(c) !== trump);
    if (aces.length) return aces[0];
    const topTrump = legal.filter((c) => suitOf(c) === trump && rankOf(c) >= 13);
    if (topTrump.length && seat === game.bidder) return topTrump[0];
    const kings = legal.filter((c) => rankOf(c) === 13 && suitOf(c) !== trump && playedCard(game, suitOf(c) + '14'));
    if (kings.length) return kings[0];
    let bestSuit = null, bestLen = -1;
    for (const s of SUITS) {
      const l = legal.filter((c) => suitOf(c) === s).length;
      if (l > bestLen && (s !== trump || legal.every((c) => suitOf(c) === trump))) { bestLen = l; bestSuit = s; }
    }
    const pool = legal.filter((c) => suitOf(c) === bestSuit);
    return lowest(pool.length ? pool : legal, trump);
  }

  // Takip ederken: kazanabiliyorsan en küçük kazanan kartı oyna, yoksa en küçüğü at
  const winners = legal.filter((c) => {
    const t = game.trick.concat([{ seat, card: c }]);
    return trickWinner(t, trump).seat === seat;
  });
  if (winners.length) {
    const isLast = game.trick.length === 3;
    const sorted = winners.slice().sort((a, b) => {
      const ta = suitOf(a) === trump ? 1 : 0, tb = suitOf(b) === trump ? 1 : 0;
      return ta - tb || rankOf(a) - rankOf(b);
    });
    // Sonda değilsek ve yalnızca küçük bir kartla kazanıyorsak yine de büyük oynamak daha güvenli
    if (!isLast) {
      const strong = sorted.filter((c) => rankOf(c) >= 13 || suitOf(c) === trump);
      if (strong.length) return strong[0];
    }
    return sorted[0];
  }
  return lowest(legal, trump);
}

function playedCard(game, card) {
  return game.playedCards && game.playedCards.has(card);
}

module.exports = { chooseBid, chooseTrump, chooseCard, evaluateHand };
