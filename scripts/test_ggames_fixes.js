// Tests for the ggames host fixes: empty-ticket void, host reserve-and-refund,
// split funding (public pool + personal allocation), and the daily cap binding
// prizes (not rolls). Fixtures use generic roles (hosta/hostb/winnera) and the
// exact prize/roll numbers of the incidents they regress — no test depends on
// which player is hosting.
// Run: node scripts/test_ggames_fixes.js
// Self-contained: stubs the kolmafia module (the repo has no kolmafia npm
// package, so the older test files cannot even load chatbot.js as-is).
// Note: chatbot.js defines its own kmail/chatGames/putShopConfirm, which
// shadow the kolmafia globals — so sends are observed via the visitUrl calls
// they make (sendmessage.php / managestore.php / chatMacro), not via stubs.
const Module = require("module");

let F = null;
function resetFixture() {
  F = {
    globalObjJson: null,
    savedJson: null,
    inboxHtml: "",
    meat: 1000000,
    shop: {},
    shopLog: [],
    stock: {},
    stockItem: null, // the one ticket item with 10+ in stock, if any
    listedItem: null,
    listSucceeds: true,
    refreshCount: 0,
    sellPlan: null, // {at: refreshCount, amount: 0} — clear listing at that refresh
    chatPrivateCalls: [],
    chatMacroCalls: [],
    visits: [],
    randomValues: [],
    randomIdx: 0,
  };
}
resetFixture();

const kolmafiaStub = {
  fileToBuffer: () => F.globalObjJson,
  bufferToFile: (s) => { F.savedJson = s; },
  chatPrivate: (to, msg) => { F.chatPrivateCalls.push({ to, msg }); },
  chatGames: (msg) => { F.chatMacroCalls.push("/games " + msg); },
  chatMacro: (msg) => { F.chatMacroCalls.push(msg); },
  kmail: (to, msg, meat) => { F.visits.push("sendmessage.php?towho=" + to + "&sendmeat=" + (meat || 0)); return true; },
  visitUrl: (url) => {
    F.visits.push(url);
    if (url === "messages.php") return F.inboxHtml;
    if (url.includes("managestore.php")) {
      // The local putShopConfirm lists via this URL; simulate the listing.
      const qty = parseInt((url.match(/qty1=(\d+)/) || [0, 0])[1], 10);
      if (F.listSucceeds && F.stockItem) { F.shop[F.stockItem] = qty; F.listedItem = F.stockItem; }
      F.refreshCount = 0; // fresh count per listing, so sellPlan.at is loop-relative
      return "listed";
    }
    return "";
  },
  myMeat: () => F.meat,
  myHash: () => "fakehash",
  use: () => {},
  uneffect: () => {},
  cliExecute: () => {},
  cliExecuteOutput: () => "",
  getPlayerRonin: () => false,
  print: () => {},
  toInt: (x) => { const n = parseInt(x, 10); return isNaN(n) ? 0 : n; },
  Item: { get: (name) => ({ name }) },
  itemAmount: (item) => F.stock[item.name] || 0,
  refreshShop: () => {
    F.refreshCount++;
    if (F.sellPlan && F.refreshCount >= F.sellPlan.at && F.listedItem && F.shop[F.listedItem]) {
      if (F.sellPlan.amount === 0) delete F.shop[F.listedItem];
      else F.shop[F.listedItem] = F.sellPlan.amount;
    }
  },
  getShop: () => Object.assign({}, F.shop),
  getShopLog: () => F.shopLog.slice(),
  putShopConfirm: () => "listed",
  takeShop: (item) => { delete F.shop[item.name]; },
  shopAmount: (item) => F.shop[item.name] || 0,
  wait: () => {},
};

const origLoad = Module._load;
Module._load = function (req, ...args) {
  if (req === "kolmafia") return kolmafiaStub;
  return origLoad.call(this, req, ...args);
};
Math.random = () => {
  if (F.randomIdx < F.randomValues.length) return F.randomValues[F.randomIdx++];
  return 0.5;
};

function loadBot(startObj) {
  delete require.cache[require.resolve("./chatbot.js")];
  F.globalObjJson = JSON.stringify(startObj);
  F.savedJson = null;
  return require("./chatbot.js").main;
}
function savedState() { return JSON.parse(F.savedJson); }
function baseState(overrides) {
  return Object.assign(
    { gamesCount: 0, donorTable: {}, publicPool: 0, publicPoolUsage: {}, jackpotStreak: 0, jackpot: 0 },
    overrides || {}
  );
}
function shopLogEntry(winner, time) {
  return ` ${time} ${winner} bought 1 (red drunki-bear)`;
}
// Sends observed via visitUrl: the local kmail() builds sendmessage.php URLs.
function sentTo(name) { return F.visits.filter((u) => u.includes("sendmessage.php") && u.includes("towho=" + name)); }
function winnerPaid(name, meat) {
  return sentTo(name).some((u) => u.includes("sendmeat=" + meat) && u.includes("you won ggame"));
}

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("✓ " + name);
  else { failures++; console.log("✗ " + name + (extra !== undefined ? " — " + JSON.stringify(extra) : "")); }
}

// --- 1. Normal game: reserve prize, settle roll, remainder to host limit, cap charged prize ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 }; // all 10 sell on the first loop iteration
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("somebuyer" + i, "12:00:0" + i));
  F.shopLog[3] = shopLogEntry("winnera", "12:00:03");
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5]; // 51 = ticketList.length-1 shuffle draws, then winnerIndex=4, amount=40001, jackpot roll 26
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hosta", "host 100k");
  const st = savedState();
  check("settle: game counted", st.gamesCount === 1, st.gamesCount);
  check("settle: pool = 1,000,000 - 40,001 (roll only)", st.publicPool === 959999, st.publicPool);
  check("settle: daily allowance charged full prize 100,000", st.publicPoolUsage["hosta"] && st.publicPoolUsage["hosta"].used === 100000, st.publicPoolUsage);
  check("settle: jackpot grew by 4,001", st.jackpot === 4001, st.jackpot);
  check("settle: winner paid 36,000 (90% of 40,001)", winnerPaid("winnera", 36000), sentTo("winnera"));
})();

// --- 2. Empty-ticket void: no sales, no payout, full refund (regression: a zero-sale game once paid the previous game's winner from the stale shop log, game #21,909) ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.shopLog = [shopLogEntry("prevwinner", "11:00:00")]; // stale entry from a previous game
  F.randomValues = [...Array(51).fill(0.9), 0.5, 0.5, 0.5];
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hostb", "host 100k");
  const st = savedState();
  check("void: game not counted", st.gamesCount === 0, st.gamesCount);
  check("void: pool fully refunded (1,000,000)", st.publicPool === 1000000, st.publicPool);
  check("void: daily allowance fully refunded (0)", st.publicPoolUsage["hostb"] && st.publicPoolUsage["hostb"].used === 0, st.publicPoolUsage);
  check("void: jackpot untouched", st.jackpot === 0, st.jackpot);
  check("void: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
  check("void: stale winner not paid", sentTo("prevwinner").length === 0, sentTo("prevwinner"));
  check("void: announced in /games", F.chatMacroCalls.some((m) => m.includes("no tickets sold")), F.chatMacroCalls);
})();

// --- 3. Stale/unparsable shop log voids instead of paying a stale winner ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 };
  F.shopLog = []; // sales happened but the log has no entries
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5];
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hostb", "host 100k");
  const st = savedState();
  check("stale-log: game not counted", st.gamesCount === 0, st.gamesCount);
  check("stale-log: pool fully refunded", st.publicPool === 1000000, st.publicPool);
  check("stale-log: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
})();

// --- 4. Out of tickets: no spin, full refund, no game ---
(function () {
  resetFixture();
  F.stock = {}; // nothing has 10+ in stock
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hostb", "host 100k");
  const st = savedState();
  check("no-tickets: game not counted", st.gamesCount === 0, st.gamesCount);
  check("no-tickets: pool untouched", st.publicPool === 1000000, st.publicPool);
  check("no-tickets: host told to restock", F.chatPrivateCalls.some((c) => c.msg.includes("out of tickets")), F.chatPrivateCalls);
})();

// --- 5. Listing failure: refund, no game ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.listSucceeds = false;
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hostb", "host 100k");
  const st = savedState();
  check("listing-fail: game not counted", st.gamesCount === 0, st.gamesCount);
  check("listing-fail: pool untouched", st.publicPool === 1000000, st.publicPool);
  check("listing-fail: host told game cancelled", F.chatPrivateCalls.some((c) => c.msg.includes("couldn't list the tickets")), F.chatPrivateCalls);
})();

// --- 6. Cap sequence: daily cap binds PRIZES (78,172 + 621,828 = 700,000; third host blocked; personal allocation untouched) ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 };
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.randomValues = Array(300).fill(0.5); // all rolls 0.5: amounts 39,087 and 310,915
  const main = loadBot(baseState({ publicPool: 1000000, donorTable: { hosta: { total: 0, allocated: 28172 } } }));
  main("hosta", "host 78172");
  let st = savedState();
  check("cap: host 1 accepted, used = 78,172", st.publicPoolUsage["hosta"] && st.publicPoolUsage["hosta"].used === 78172, st.publicPoolUsage);
  check("cap: host 1 pool = 1,000,000 - 39,087", st.publicPool === 960913, st.publicPool);
  main("hosta", "host 621828");
  st = savedState();
  check("cap: host 2 accepted, used = 700,000", st.publicPoolUsage["hosta"].used === 700000, st.publicPoolUsage);
  check("cap: host 2 pool = 960,913 - 310,915", st.publicPool === 649998, st.publicPool);
  check("cap: two games counted", st.gamesCount === 2, st.gamesCount);
  main("hosta", "host 591717");
  st = savedState();
  check("cap: host 3 rejected (would pass 700,000 in prizes)", st.gamesCount === 2, st.gamesCount);
  check("cap: host 3 pool untouched", st.publicPool === 649998, st.publicPool);
  check("cap: host 3 used still 700,000", st.publicPoolUsage["hosta"].used === 700000, st.publicPoolUsage);
  check("cap: host 3 told insufficient funds", F.chatPrivateCalls.some((c) => c.msg.includes("not have enough hosting funds")), F.chatPrivateCalls);
  check("cap: host 3 personal allocation untouched (28,172)", st.donorTable["hosta"] && st.donorTable["hosta"].allocated === 28172, st.donorTable);
})();

// --- 7. Stale listing (crashed game left tickets listed): host refunded in full, listing cleared ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.shop = { "red drunki-bear": 10 }; // stale listing, no game running
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("hostb", "host 100k");
  const st = savedState();
  check("stale: game not counted", st.gamesCount === 0, st.gamesCount);
  check("stale: pool fully refunded (1,000,000)", st.publicPool === 1000000, st.publicPool);
  check("stale: daily allowance fully refunded (0)", st.publicPoolUsage["hostb"] && st.publicPoolUsage["hostb"].used === 0, st.publicPoolUsage);
  check("stale: shop cleared", Object.keys(F.shop).length === 0, F.shop);
  check("stale: host told to host again", F.chatPrivateCalls.some((c) => c.msg.includes("stale listing") && c.msg.includes("host again")), F.chatPrivateCalls);
  check("stale: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
})();


// --- 8. Split funding: prize spans public allowance and personal allocation ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 };
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.shopLog[5] = shopLogEntry("winnera", "12:00:05");
  F.randomValues = Array(300).fill(0.5); // winnerIndex 6, amounts 100,001 then 300,001
  const main = loadBot(baseState({ publicPool: 1000000, donorTable: { hostc: { total: 0, allocated: 100000 } } }));
  main("hostc", "host 200k");
  let st = savedState();
  check("split: game 1 accepted, used = 200,000", st.publicPoolUsage["hostc"] && st.publicPoolUsage["hostc"].used === 200000, st.publicPoolUsage);
  check("split: game 1 pool = 1,000,000 - 100,001", st.publicPool === 899999, st.publicPool);
  main("hostc", "host 600k");
  st = savedState();
  check("split: game 2 accepted, used = 700,000", st.publicPoolUsage["hostc"].used === 700000, st.publicPoolUsage);
  check("split: game 2 pool = 899,999 - 300,001 (roll only)", st.publicPool === 599998, st.publicPool);
  check("split: game 2 allocation fully restored (100,000; roll paid from public share)", st.donorTable["hostc"] && st.donorTable["hostc"].allocated === 100000, st.donorTable);
  check("split: two games counted", st.gamesCount === 2, st.gamesCount);
  check("split: winner paid 270,000 (90% of 300,001)", winnerPaid("winnera", 270000), sentTo("winnera"));
})();

// --- 9. Split funding void: both shares refunded, allowance refunded ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.shopLog = [shopLogEntry("prevwinner", "11:00:00")]; // stale entry, no sales
  F.randomValues = [...Array(51).fill(0.9), 0.5, 0.5, 0.5];
  const main = loadBot(baseState({ publicPool: 1000000, donorTable: { hostc: { total: 0, allocated: 100000 } } }));
  main("hostc", "host 800k"); // 700,000 public + 100,000 personal
  const st = savedState();
  check("split-void: game not counted", st.gamesCount === 0, st.gamesCount);
  check("split-void: pool fully refunded (1,000,000)", st.publicPool === 1000000, st.publicPool);
  check("split-void: allocation fully refunded (100,000)", st.donorTable["hostc"] && st.donorTable["hostc"].allocated === 100000, st.donorTable);
  check("split-void: daily allowance fully refunded (0)", st.publicPoolUsage["hostc"] && st.publicPoolUsage["hostc"].used === 0, st.publicPoolUsage);
  check("split-void: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
  check("split-void: announced in /games (game was accepted, then voided)", F.chatMacroCalls.some((m) => m.includes("no tickets sold")), F.chatMacroCalls);
})();

// --- 10. Operator hosts through the same path: no special case, no allocation needed ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 }; // all 10 sell on the first loop iteration
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.shopLog[3] = shopLogEntry("winnera", "12:00:03");
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5]; // winnerIndex=4, amount=40,001, jackpot roll 26
  const main = loadBot(baseState({ publicPool: 1000000 })); // no donor entry at all
  main("ggar", "host 100k");
  const st = savedState();
  check("operator: game counted", st.gamesCount === 1, st.gamesCount);
  check("operator: pool = 1,000,000 - 40,001 (roll only)", st.publicPool === 959999, st.publicPool);
  check("operator: daily allowance charged 100,000", st.publicPoolUsage["ggar"] && st.publicPoolUsage["ggar"].used === 100000, st.publicPoolUsage);
  check("operator: winner paid 36,000 (90% of 40,001)", winnerPaid("winnera", 36000), sentTo("winnera"));
  check("operator: no donor-table entry created for the operator", !st.donorTable["ggar"], st.donorTable);
})();

// --- 11. Pool-bound split: pool smaller than prize, personal share pays part of the roll ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 }; // all 10 sell on the first loop iteration
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.shopLog[3] = shopLogEntry("winnera", "12:00:03");
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.5, 0.5]; // winnerIndex=4, amount=300,001, jackpot roll 26
  const main = loadBot(baseState({ publicPool: 300000, donorTable: { hostc: { total: 0, allocated: 500000 } } }));
  main("hostc", "host 600k"); // 300,000 public (pool-bound) + 300,000 personal
  const st = savedState();
  check("pool-split: game counted", st.gamesCount === 1, st.gamesCount);
  check("pool-split: pool = 0 (public share fully spent)", st.publicPool === 0, st.publicPool);
  check("pool-split: allocation = 499,999 (personal share paid 1 of the roll)", st.donorTable["hostc"] && st.donorTable["hostc"].allocated === 499999, st.donorTable);
  check("pool-split: daily allowance charged 300,000", st.publicPoolUsage["hostc"] && st.publicPoolUsage["hostc"].used === 300000, st.publicPoolUsage);
  check("pool-split: winner paid 270,000 (90% of 300,001)", winnerPaid("winnera", 270000), sentTo("winnera"));
})();

// --- 12. Negative allocation does not block a fully public-funded game ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 }; // all 10 sell on the first loop iteration
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.shopLog[3] = shopLogEntry("winnera", "12:00:03");
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5]; // winnerIndex=4, amount=40,001, jackpot roll 26
  // A negative allocation is reachable (admin setdonorlevel has no validation);
  // it must never block hosting when the prize is fully public-funded.
  const main = loadBot(baseState({ publicPool: 1000000, donorTable: { hostc: { total: 0, allocated: -5000 } } }));
  main("hostc", "host 100k");
  const st = savedState();
  check("neg-alloc: game counted", st.gamesCount === 1, st.gamesCount);
  check("neg-alloc: pool = 1,000,000 - 40,001 (roll only)", st.publicPool === 959999, st.publicPool);
  check("neg-alloc: daily allowance charged 100,000", st.publicPoolUsage["hostc"] && st.publicPoolUsage["hostc"].used === 100000, st.publicPoolUsage);
  check("neg-alloc: negative allocation untouched (-5,000)", st.donorTable["hostc"] && st.donorTable["hostc"].allocated === -5000, st.donorTable);
  check("neg-alloc: winner paid 36,000 (90% of 40,001)", winnerPaid("winnera", 36000), sentTo("winnera"));
})();
