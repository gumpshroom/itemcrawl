// Tests for the ggames fixes: donation-handler dedup, empty-ticket void,
// host reserve-and-refund, and the daily cap binding prizes (not rolls).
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
    { gamesCount: 0, donorTable: {}, publicPool: 0, publicPoolUsage: {}, jackpotStreak: 0, jackpot: 0, processedKmails: {} },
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

// --- 3. Normal game: reserve prize, settle roll, remainder to host limit, cap charged prize ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 }; // all 10 sell on the first loop iteration
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("somebuyer" + i, "12:00:0" + i));
  F.shopLog[3] = shopLogEntry("testwinner", "12:00:03");
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5]; // 51 = ticketList.length-1 shuffle draws, then winnerIndex=4, amount=40001, jackpot roll 26
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("poopyfartbutt", "host 100k");
  const st = savedState();
  check("settle: game counted", st.gamesCount === 1, st.gamesCount);
  check("settle: pool = 1,000,000 - 40,001 (roll only)", st.publicPool === 959999, st.publicPool);
  check("settle: daily allowance charged full prize 100,000", st.publicPoolUsage["poopyfartbutt"] && st.publicPoolUsage["poopyfartbutt"].used === 100000, st.publicPoolUsage);
  check("settle: jackpot grew by 4,001", st.jackpot === 4001, st.jackpot);
  check("settle: winner paid 36,000 (90% of 40,001)", winnerPaid("testwinner", 36000), sentTo("testwinner"));
})();

// --- 4. Empty-ticket void: game #21,909 replay — no sales, no payout, full refund ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.shopLog = [shopLogEntry("v01dst4r", "11:00:00")]; // stale entry from a previous game
  F.randomValues = [...Array(51).fill(0.9), 0.5, 0.5, 0.5];
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("arlannah", "host 100k");
  const st = savedState();
  check("void: game not counted", st.gamesCount === 0, st.gamesCount);
  check("void: pool fully refunded (1,000,000)", st.publicPool === 1000000, st.publicPool);
  check("void: daily allowance fully refunded (0)", st.publicPoolUsage["arlannah"] && st.publicPoolUsage["arlannah"].used === 0, st.publicPoolUsage);
  check("void: jackpot untouched", st.jackpot === 0, st.jackpot);
  check("void: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
  check("void: stale winner not paid", sentTo("v01dst4r").length === 0, sentTo("v01dst4r"));
  check("void: announced in /games", F.chatMacroCalls.some((m) => m.includes("no tickets sold")), F.chatMacroCalls);
})();

// --- 5. Stale/unparsable shop log voids instead of paying a stale winner ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 };
  F.shopLog = []; // sales happened but the log has no entries
  F.randomValues = [...Array(51).fill(0.9), 0.3, 0.4, 0.5];
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("arlannah", "host 100k");
  const st = savedState();
  check("stale-log: game not counted", st.gamesCount === 0, st.gamesCount);
  check("stale-log: pool fully refunded", st.publicPool === 1000000, st.publicPool);
  check("stale-log: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
})();

// --- 6. Out of tickets: no spin, full refund, no game ---
(function () {
  resetFixture();
  F.stock = {}; // nothing has 10+ in stock
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("arlannah", "host 100k");
  const st = savedState();
  check("no-tickets: game not counted", st.gamesCount === 0, st.gamesCount);
  check("no-tickets: pool untouched", st.publicPool === 1000000, st.publicPool);
  check("no-tickets: host told to restock", F.chatPrivateCalls.some((c) => c.msg.includes("out of tickets")), F.chatPrivateCalls);
})();

// --- 7. Listing failure: refund, no game ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.listSucceeds = false;
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("arlannah", "host 100k");
  const st = savedState();
  check("listing-fail: game not counted", st.gamesCount === 0, st.gamesCount);
  check("listing-fail: pool untouched", st.publicPool === 1000000, st.publicPool);
  check("listing-fail: host told game cancelled", F.chatPrivateCalls.some((c) => c.msg.includes("couldn't list the tickets")), F.chatPrivateCalls);
})();

// --- 8. pOOpyfartbutt sequence: daily cap binds PRIZES (78,172 + 621,828 = 700,000; third host blocked) ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.sellPlan = { at: 2, amount: 0 };
  F.shopLog = [];
  for (let i = 0; i < 10; i++) F.shopLog.push(shopLogEntry("buyer" + i, "12:00:0" + i));
  F.randomValues = Array(300).fill(0.5); // all rolls 0.5: amounts 39,087 and 310,915
  const main = loadBot(baseState({ publicPool: 1000000, donorTable: { poopyfartbutt: { total: 0, allocated: 28172 } } }));
  main("poopyfartbutt", "host 78172");
  let st = savedState();
  check("cap: host 1 accepted, used = 78,172", st.publicPoolUsage["poopyfartbutt"] && st.publicPoolUsage["poopyfartbutt"].used === 78172, st.publicPoolUsage);
  check("cap: host 1 pool = 1,000,000 - 39,087", st.publicPool === 960913, st.publicPool);
  main("poopyfartbutt", "host 621828");
  st = savedState();
  check("cap: host 2 accepted, used = 700,000", st.publicPoolUsage["poopyfartbutt"].used === 700000, st.publicPoolUsage);
  check("cap: host 2 pool = 960,913 - 310,915", st.publicPool === 649998, st.publicPool);
  check("cap: two games counted", st.gamesCount === 2, st.gamesCount);
  main("poopyfartbutt", "host 591717");
  st = savedState();
  check("cap: host 3 rejected (would pass 700,000 in prizes)", st.gamesCount === 2, st.gamesCount);
  check("cap: host 3 pool untouched", st.publicPool === 649998, st.publicPool);
  check("cap: host 3 used still 700,000", st.publicPoolUsage["poopyfartbutt"].used === 700000, st.publicPoolUsage);
  check("cap: host 3 told insufficient funds", F.chatPrivateCalls.some((c) => c.msg.includes("not have enough hosting funds")), F.chatPrivateCalls);
  check("cap: host 3 personal allocation untouched (28,172)", st.donorTable["poopyfartbutt"] && st.donorTable["poopyfartbutt"].allocated === 28172, st.donorTable);
})();

// --- 9. Stale listing (crashed game left tickets listed): host refunded in full, listing cleared ---
(function () {
  resetFixture();
  F.stock = { "red drunki-bear": 10 };
  F.stockItem = "red drunki-bear";
  F.shop = { "red drunki-bear": 10 }; // stale listing, no game running
  const main = loadBot(baseState({ publicPool: 1000000 }));
  main("arlannah", "host 100k");
  const st = savedState();
  check("stale: game not counted", st.gamesCount === 0, st.gamesCount);
  check("stale: pool fully refunded (1,000,000)", st.publicPool === 1000000, st.publicPool);
  check("stale: daily allowance fully refunded (0)", st.publicPoolUsage["arlannah"] && st.publicPoolUsage["arlannah"].used === 0, st.publicPoolUsage);
  check("stale: shop cleared", Object.keys(F.shop).length === 0, F.shop);
  check("stale: host told to host again", F.chatPrivateCalls.some((c) => c.msg.includes("stale listing") && c.msg.includes("host again")), F.chatPrivateCalls);
  check("stale: no winner kmail sent", !F.visits.some((u) => u.includes("you won ggame")), F.visits);
})();

