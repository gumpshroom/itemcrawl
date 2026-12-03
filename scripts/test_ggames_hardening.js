// Tests for the 2026-12-03 ggames hardening + timer-driven game engine:
// ticket bargain gate, dynamic minimum prize, global cooldown, strict
// amount parsing, exactly-once donation crediting, guarded draw with
// void+refund, host exclusion, winner sit-out, restock caps, self-guard,
// allocation-report grand total, talkie test mode, timer resume.
// Run: node scripts/test_ggames_hardening.js
// Self-contained kolmafia stub (same pattern as test_ggames_fixes.js),
// extended with per-item prices, a buy() recorder, and a fake
// java.util.Timer the tests fire manually.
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
    logFrozenAt: null,
    noSerials: false,
    stock: {},
    prices: {}, // name -> {autosell, mall}
    idToName: {},
    nameToId: {},
    nextId: 1000,
    listSucceeds: true,
    refreshCount: 0,
    sellPlan: null, // {at, amount, entries} applied by refreshShop
    chatPrivateCalls: [],
    chatMacroCalls: [],
    visits: [],
    buyCalls: [],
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
      const qty = parseInt((url.match(/qty1=(\d+)/) || [0, 0])[1], 10);
      const id = (url.match(/item1=(\d+)/) || [0, 0])[1];
      const name = F.idToName[id];
      if (F.listSucceeds && name) { F.shop[name] = qty; F.planArmed = true; F.planArmCount = 0; }
      F.refreshCount = 0;
      return "listed";
    }
    return "";
  },
  myMeat: () => F.meat,
  myHash: () => "fakehash",
  myName: () => "ggames",
  myId: () => 3394189,
  use: () => {},
  uneffect: () => {},
  cliExecute: () => {},
  cliExecuteOutput: () => "",
  getPlayerRonin: () => false,
  print: () => {},
  toInt: (x) => {
    if (x && typeof x === "object" && x.name) return F.nameToId[x.name] || 0;
    const n = parseInt(x, 10); return isNaN(n) ? 0 : n;
  },
  Item: { get: (name) => {
    if (!F.nameToId[name]) { F.nameToId[name] = F.nextId; F.idToName[F.nextId] = name; F.nextId++; }
    return { name };
  } },
  itemAmount: (item) => F.stock[item.name] || 0,
  autosellPrice: (item) => (F.prices[item.name] || {}).autosell || 0,
  mallPrice: (item) => (F.prices[item.name] || {}).mall || 0,
  buy: (qty, item, maxPrice) => { F.buyCalls.push({ qty, name: item.name, maxPrice }); return true; },
  refreshShop: () => {
    F.refreshCount++;
    if (F.sellPlan && F.planArmed) {
      // the first armed refresh is the bot's own listing verification
      // (no sales yet); sales land from the second armed refresh on
      F.planArmCount++;
      if (F.planArmCount < 2) return;
      const plan = F.sellPlan; F.sellPlan = null; F.planArmed = false;
      const listed = Object.keys(F.shop)[0];
      if (listed) {
        if (plan.amount === 0) delete F.shop[listed];
        else F.shop[listed] = plan.amount;
      }
      if (plan.entries) for (const e of plan.entries) F.shopLog.push(e);
    }
  },
  getShop: () => Object.assign({}, F.shop),
  // the real log is newest-first with serial prefixes and dates:
  // "5570: 12/03/26 07:09:23 X bought 1 (item) for 100 Meat."
  // F.logFrozenAt = n: only the first n fixture entries are visible
  // (a stale/lagging log read). F.noSerials: lines lose their serial
  // prefixes (exercises the newest-sales fallback in the draw).
  getShopLog: () => {
    const srcLog = F.logFrozenAt != null ? F.shopLog.slice(0, F.logFrozenAt) : F.shopLog;
    return srcLog.map((line, i) => F.noSerials ? "12/03/26" + line : (i + 1) + ": 12/03/26" + line).reverse();
  },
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

let currentMain = null;
function loadBot(startObj) {
  delete require.cache[require.resolve("./chatbot.js")];
  F.globalObjJson = JSON.stringify(startObj);
  F.savedJson = null;
  currentMain = require("./chatbot.js").main;
  return currentMain;
}
function savedState() { return JSON.parse(F.savedJson); }
function baseState(overrides) {
  return Object.assign(
    { gamesCount: 0, donorTable: {}, publicPool: 0, publicPoolUsage: {}, jackpotStreak: 0, jackpot: 0 },
    overrides || {}
  );
}
function entry(buyer, time, item) {
  return ` ${time} ${buyer} bought 1 (${item || "milk of magnesium"})`;
}
function sentTo(name) { return F.visits.filter((u) => u.includes("sendmessage.php") && u.includes("towho=" + name)); }
function paidMeat(name, meat, notePart) {
  return sentTo(name).some((u) => u.includes("sendmeat=" + meat) && (!notePart || u.includes(notePart)));
}
function pmTo(name, part) {
  return F.chatPrivateCalls.some((c) => c.to === name && c.msg.includes(part));
}
function announced(part) { return F.chatMacroCalls.some((m) => m.includes(part)); }
// the live game clock is the bot PMing ITSELF "ggames-tick N" (the
// chain advances the game state machine one step per tick event);
// the tests drive the exact same path through main()
let tickCounter = 0;
function fireTicks(n) {
  if (!currentMain) throw new Error("no bot loaded");
  for (let i = 0; i < (n || 1); i++) currentMain("ggames", "ggames-tick " + (++tickCounter));
}
// pickTicketName shuffles the 52-item list: exactly 51 randoms, then the
// draw consumes winPick, amountRoll, jackpotRoll in that order. If the
// ticket list changes size, the winner checks below fail loudly.
function rigRandom(winPick, amountRoll, jackpotRoll) {
  F.randomValues = Array(51).fill(0.5).concat([winPick, amountRoll, jackpotRoll]);
  F.randomIdx = 0;
}
function stockValidItem() {
  F.prices["milk of magnesium"] = { autosell: 100, mall: 7000 };
  F.stock["milk of magnesium"] = 20;
}
function stockInvalidItem() {
  F.prices["glistening fish meat"] = { autosell: 50, mall: 100 };
  F.stock["glistening fish meat"] = 20;
}

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("✓ " + name);
  else { failures++; console.log("✗ " + name + (extra !== undefined ? " — " + JSON.stringify(extra) : "")); }
}

// ---------- 1. ticket gate: only an invalid item stocked ----------
resetFixture(); stockInvalidItem();
let main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
check("gate: host told no valid tickets", pmTo("hosta", "no valid tickets in stock rn"));
check("gate: nothing listed", !F.visits.some((u) => u.includes("managestore.php")));
check("gate: no game started", !F.savedJson || !savedState().activeGame);

// ---------- 2. listing at minimum sale price ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
check("listing: managestore url carries price1=200", F.visits.some((u) => u.includes("managestore.php") && u.includes("price1=200")));
check("listing: game state saved", !!savedState().activeGame && savedState().activeGame.itemName === "milk of magnesium");
check("listing: announcement names the item", announced("milk of magnesium") && announced("/games"));

// ---------- 3. full sellout game: winner paid, stale entries ignored ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
F.shopLog = [entry("stalewinner", "01:00:00"), entry("oldbuyer", "01:01:00", "red drunki-bear")];
const buyers = ["b1","b2","b3","b4","b5","b6","b7","b8","b9","b10"];
F.sellPlan = { at: 1, amount: 0, entries: buyers.map((b, i) => entry(b, "02:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
fireTicks(1);
check("sellout: winner b1 paid 45,000 (roll 50,001)", paidMeat("b1", 45000, "you won ggame"));
check("sellout: stale pre-game buyer never paid", sentTo("stalewinner").length === 0 && sentTo("oldbuyer").length === 0);
check("sellout: host charged the roll", savedState().donorTable.hosta.allocated === 500000 - 50001);
check("sellout: jackpot grew by 10%", savedState().jackpot === 5001);
check("sellout: gamesCount 1, game closed, cooldown set", savedState().gamesCount === 1 && !savedState().activeGame && Math.abs(savedState().lastGameEndAt - Date.now()) < 60000);

// ---------- 4. void + refund when the log does not match ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const seven = ["v1","v2","v3","v4","v5","v6","v7"];
F.sellPlan = { at: 1, amount: 0, entries: seven.map((b, i) => entry(b, "03:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
fireTicks(6); // settle retries the short log read 3 times, then voids
check("void: announced", announced("game void"));
check("void: every buyer refunded the 200 ticket price", seven.every((b) => paidMeat(b, 200)));
check("void: no winner paid, no game counted", !F.visits.some((u) => u.includes("you won ggame")) && savedState().gamesCount === 0);

// ---------- 5. host excluded from own draw ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const withHost = ["hosta","h1","h2","h3","h4","h5","h6","h7","h8","h9"];
F.sellPlan = { at: 1, amount: 0, entries: withHost.map((b, i) => entry(b, "04:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
fireTicks(1);
check("host exclusion: first eligible buyer wins, not the host", paidMeat("h1", 45000, "you won ggame") && !paidMeat("hosta", 45000));

// ---------- 6. recent winner sits out ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const withWinner = ["winnera","c1","c2","c3","c4","c5","c6","c7","c8","c9"];
F.sellPlan = { at: 1, amount: 0, entries: withWinner.map((b, i) => entry(b, "05:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } }, recentWinners: ["winnera"] }));
main("hosta", "host 100k");
fireTicks(1);
check("sit-out: recent winner skipped, c1 wins", paidMeat("c1", 45000, "you won ggame") && !paidMeat("winnera", 45000));

// ---------- 7. cooldown ----------
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } }, lastGameEndAt: Date.now() - 5 * 60000 }));
main("hosta", "host 100k");
check("cooldown: 5 min after a game is denied", pmTo("hosta", "on cooldown") && !F.visits.some((u) => u.includes("managestore.php")));
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } }, lastGameEndAt: Date.now() - 11 * 60000 }));
main("hosta", "host 100k");
check("cooldown: 11 min after a game is allowed", !!savedState().activeGame);

// ---------- 8. dynamic minimum prize ----------
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 900000 } }, jackpot: 3000000, jackpotStreak: 40 }));
main("hosta", "host 250k");
check("dynamic min: 250k rejected when jackpot EV is 300k", pmTo("hosta", "300,000"));
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 900000 } }, jackpot: 3000000, jackpotStreak: 40 }));
F.meat = 4000000;
main("hosta", "host 300k");
check("dynamic min: 300k accepted", !!savedState().activeGame && savedState().activeGame.prize === 300000);
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 900000 } } }));
main("hosta", "host 49k");
check("floor: 49k rejected at an empty jackpot", pmTo("hosta", "50,000"));

// ---------- 9. strict amount parsing ----------
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 2000000 } } }));
F.meat = 3000000;
main("hosta", "host 100kk");
check("parser: 100kk is invalid format", pmTo("hosta", "invalid prize amount"));
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 2000000 } } }));
F.meat = 3000000;
main("hosta", "host 1.5m");
check("parser: 1.5m parses to 1,500,000", !!savedState().activeGame && savedState().activeGame.prize === 1500000);
resetFixture();
main = loadBot(baseState({}));
main("p1", "roll 1d1.5m");
check("parser: roll 1d1.5m rolls out of 1,500,000", pmTo("p1", "out of 1,500,000"));
resetFixture();
main = loadBot(baseState({}));
main("p1", "roll 1d100kk");
check("parser: roll 1d100kk is invalid format", pmTo("p1", "invalid roll format"));

// ---------- 10. exactly-once donation crediting ----------
function donationHtml(id, from, meat) {
  return `<input type="checkbox" name="sel${id}"></td><td class=small><b>From</b> <a href="showplayer.php?who=1234">${from}</a> x <b>Date:</b> <b>Dec 3</b><!--2026-12-03--><br><blockquote>hi <b>You gain ${meat} Meat.</b> thx</blockquote>`;
}
resetFixture();
F.inboxHtml = donationHtml(111, "DonorA", "1,000,000");
main = loadBot(baseState({}));
main("DonorA", "New message received from DonorA");
let st = savedState();
check("donation: credited once (1,000,000 / 750,000 / +250,000 pool)", st.donorTable.donora.total === 1000000 && st.donorTable.donora.allocated === 750000 && st.publicPool === 250000);
check("donation: one thank-you, one forward", sentTo("DonorA").length === 1 && sentTo("ggar").length === 1);
main = loadBot(st);
main("DonorA", "New message received from DonorA");
st = savedState();
check("donation: same event again credits nothing", st.donorTable.donora.total === 1000000 && sentTo("DonorA").length === 1);
F.inboxHtml = donationHtml(111, "DonorA", "1,000,000") + donationHtml(222, "DonorB", "500,000");
main = loadBot(st);
main("DonorB", "New message received from DonorB");
st = savedState();
check("donation: a second, distinct donation credits normally", st.donorTable.donorb.total === 500000 && st.donorTable.donorb.allocated === 375000 && st.publicPool === 375000 && st.donorTable.donora.total === 1000000);

// ---------- 11. self-guard ----------
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { ggar: { total: 0, allocated: 500000 } } }));
main("ggames", "host 100k");
check("self-guard: the bot ignores its own messages", F.visits.length === 0 && F.chatPrivateCalls.length === 0);

// ---------- 12. restock gate + price cap ----------
resetFixture(); stockInvalidItem(); stockValidItem();
main = loadBot(baseState({}));
main("ggar", "restock");
check("restock: invalid item skipped in the bot's voice", pmTo("ggar", "not a bargain rn"));
check("restock: valid item bought with cap = its mall price", F.buyCalls.length === 1 && F.buyCalls[0].name === "milk of magnesium" && F.buyCalls[0].maxPrice === 7000, F.buyCalls);

// ---------- 13. allocation report counts the jackpot ----------
resetFixture(); F.meat = 1000000;
main = loadBot(baseState({ jackpot: 400000, publicPool: 100000, donorTable: { donora: { total: 200000, allocated: 200000 } } }));
main("ggar", "allocreport");
check("allocreport: available meat is 300,000 (jackpot counted)", F.visits.some((u) => u.includes("Available Meat: 300,000")), F.visits.filter((u) => u.includes("Available")));

// ---------- 14. jackpot win pays out and resets ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0);
F.sellPlan = { at: 1, amount: 0, entries: buyers.map((b, i) => entry(b, "06:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } }, jackpot: 100000, jackpotStreak: 9 }));
main("hosta", "host 100k");
fireTicks(1);
st = savedState();
check("jackpot: winner paid the whole pot (105,001)", paidMeat("b1", 105001, "you won the jackpot"));
check("jackpot: pot and streak reset, paid-out tracked", st.jackpot === 0 && st.jackpotStreak === 0 && st.totalPaidOut === 45000 + 105001);

// ---------- 15. talkie test mode ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
main = loadBot(baseState({ donorTable: { ggar: { total: 0, allocated: 500000 } }, lastGameEndAt: Date.now() }));
main("ggar", "host 100k in talkie");
check("talkie: admin test game starts despite cooldown", !!savedState().activeGame && savedState().activeGame.testMode === true);
check("talkie: announcements go to /talkie, not /games", announced("/talkie AR requested") && !announced("/games AR requested"));
resetFixture(); stockValidItem();
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k in talkie");
check("talkie: non-admin test game refused", pmTo("hosta", "admin only") && (!F.savedJson || !savedState().activeGame));

// ---------- 16. timeout pull: partial sales settle on sold count ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const sevenBuyers = ["t1","t2","t3","t4","t5","t6","t7"];
F.sellPlan = { at: 1, amount: 3, entries: sevenBuyers.map((b, i) => entry(b, "07:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
st = savedState(); st.activeGame.startedAt = Date.now() - 421000;
main = loadBot(st);
fireTicks(4); // sales land, both pull warnings, the pull itself, then settle
check("pull: partial game settles on 7 sales", paidMeat("t1", 45000, "you won ggame") && savedState().gamesCount === 1);

// ---------- 17. a game live across a restart resumes on the next tick ----------
resetFixture(); stockValidItem();
F.shop["milk of magnesium"] = 10;
main = loadBot(baseState({ activeGame: { type: "ar", phase: "open", host: "hosta", prize: 100000, isPublic: false, testMode: false, itemName: "milk of magnesium", ticketPrice: 200, logMark: 0, gameSize: 10, startedAt: Date.now() - 500000, warned60: true, warned30: true, pulled: false, pullAt: 0 } }));
fireTicks(2); // pull (0 sold -> gameSize 0), then the void settle
check("resume: persisted game is picked up and voided by ticks", announced("game void") && !savedState().activeGame);

// ---------- 18. friend or foe ----------
resetFixture();
main = loadBot(baseState({ publicPool: 50000 }));
main("alice", "fof friend");
check("fof: first choice locks in secretly", pmTo("alice", "locked in") && savedState().fofPending.player === "alice");
main("alice", "fof foe");
check("fof: same player cannot play themselves", pmTo("alice", "already locked in"));
main("bob", "fof friend");
check("fof: both friend splits 10,000", paidMeat("alice", 5000) && paidMeat("bob", 5000) && savedState().publicPool === 40000);
check("fof: split announced", announced("both picked friend"));
resetFixture();
main = loadBot(baseState({ publicPool: 50000 }));
main("alice", "fof foe");
main("bob", "fof friend");
check("fof: foe takes all from a friend", paidMeat("alice", 10000) && savedState().publicPool === 40000 && announced("stabbed"));
resetFixture();
main = loadBot(baseState({ publicPool: 50000 }));
main("alice", "fof foe");
main("bob", "fof foe");
check("fof: both foe pays nobody and charges nothing", savedState().publicPool === 50000 && !F.visits.some((u) => u.includes("sendmeat=10000")));
main("carol", "fof friend");
check("fof: mini-cooldown after a game", pmTo("carol", "lil cooldown"));

// ---------- 19. nobody wants it ----------
function stockShelf() {
  F.prices["ice harvest"] = { autosell: 100, mall: 200000 }; F.stock["ice harvest"] = 3;
  F.prices["zombie"] = { autosell: 100, mall: 90000 }; F.stock["zombie"] = 2;
  F.prices["Game Grid ticket"] = { autosell: 100, mall: 50000 }; F.stock["Game Grid ticket"] = 2;
  F.prices["chaos popcorn"] = { autosell: 100, mall: 15000 }; F.stock["chaos popcorn"] = 2;
  F.prices["milk of magnesium"] = { autosell: 100, mall: 7000 }; F.stock["milk of magnesium"] = 20;
}
resetFixture(); stockShelf();
main = loadBot(baseState({}));
main("hosta", "nwi");
st = savedState();
check("nwi: shelf curated with the value gradient", JSON.stringify(st.activeGame.shelf) === JSON.stringify(["ice harvest", "zombie", "Game Grid ticket", "chaos popcorn", "milk of magnesium"]), st.activeGame && st.activeGame.shelf);
check("nwi: shelf displayed at max price", F.visits.filter((u) => u.includes("managestore.php") && u.includes("price1=999999999")).length === 5);
check("nwi: announced in /games", announced("nobody wants it"));
for (const p of ["p1", "p2", "p3", "p4", "p5"]) main(p, "join");
check("nwi: fifth join starts the picking", savedState().activeGame.phase === "pick" && pmTo("p1", "picking time"));
main("p1", "pick ice harvest");
main("p2", "pick ice harvest");
main("p3", "pick zombie");
main("p4", "pick milk of magnesium");
st = savedState(); st.activeGame.phaseAt = Date.now() - 121000;
main = loadBot(st);
fireTicks(1);
check("nwi: unique pick wins the item as a gift", F.visits.some((u) => u.includes("town_sendgift.php") && u.includes("towho=p3") && u.includes("whichitem1=" + F.nameToId["zombie"])));
check("nwi: collided item is not gifted", !F.visits.some((u) => u.includes("town_sendgift.php") && u.includes("whichitem1=" + F.nameToId["ice harvest"])));
check("nwi: results announced, shelf taken down, game closed", announced("nwi results") && Object.keys(F.shop).length === 0 && !savedState().activeGame);

// ---------- 20. nwi cancels without enough players ----------
resetFixture(); stockShelf();
main = loadBot(baseState({}));
main("hosta", "nwi");
main("p1", "join");
main("p2", "join");
st = savedState(); st.activeGame.phaseAt = Date.now() - 181000;
main = loadBot(st);
fireTicks(1);
check("nwi: under 3 players cancels and clears the shelf", announced("nwi cancelled") && Object.keys(F.shop).length === 0 && !savedState().activeGame);

// ---------- 21. nwi shelf fallback: no gradient, still a shelf ----------
resetFixture();
for (const n of ["ice harvest", "zombie", "Game Grid ticket", "chaos popcorn", "milk of magnesium"]) {
  F.prices[n] = { autosell: 100, mall: 6000 }; F.stock[n] = 2;
}
main = loadBot(baseState({}));
main("hosta", "nwi");
check("nwi fallback: flat stock still forms a 5-item shelf", !!savedState().activeGame && savedState().activeGame.shelf.length === 5);


// ---------- 22. settle retry: a stale shop log read must not void a sold game ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const rb = ["r1","r2","r3","r4","r5","r6","r7","r8","r9","r10"];
F.sellPlan = { at: 1, amount: 0, entries: rb.map((b, i) => entry(b, "05:0" + i + ":00")) };
F.logFrozenAt = 0; // the log read shows nothing sold, though all 10 sold
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
fireTicks(3);
check("retry: no void while the log read is stale", !announced("game void") && !!savedState().activeGame);
check("retry: nobody paid yet", !paidMeat("r1", 45000));
F.logFrozenAt = null; // the log catches up
fireTicks(3);
check("retry: winner paid once the log catches up", paidMeat("r1", 45000, "you won ggame"));
check("retry: game closed, counted", savedState().gamesCount === 1 && !savedState().activeGame);

// ---------- 23. unparseable serials: no trustworthy anchor, so never pay ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
F.noSerials = true;
const fb = ["f1","f2","f3","f4","f5","f6","f7","f8","f9","f10"];
F.sellPlan = { at: 1, amount: 0, entries: fb.map((b, i) => entry(b, "06:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
fireTicks(6); // settle retries, then voids rather than guessing a winner
check("unanchored: game voided, nobody paid", announced("game void") && !paidMeat("f1", 45000) && savedState().gamesCount === 0);

// ---------- 25. polluted window: start serial understated by a truncated capture ----------
resetFixture(); stockValidItem(); rigRandom(0, 0.5, 0.5);
const olds = ["o1","o2","o3","o4"];
F.shopLog = olds.map((b, i) => entry(b, "07:0" + i + ":00"));
F.logFrozenAt = 2; // the game-start capture only sees serials 1-2 of 1-4
const pb = ["p1","p2","p3","p4","p5","p6","p7","p8","p9","p10"];
F.sellPlan = { at: 1, amount: 0, entries: pb.map((b, i) => entry(b, "08:0" + i + ":00")) };
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
F.logFrozenAt = null; // the settle read is complete: window holds 12, sold is 10
fireTicks(3);
check("polluted window: newest buyer p1 paid, not an old buyer", paidMeat("p1", 45000, "you won ggame") && !paidMeat("o3", 45000) && !paidMeat("o4", 45000));

// ---------- 24. ticket floor: 9x the minimum but under 1,000 meat is still junk ----------
resetFixture();
F.prices["candy carrot"] = { autosell: 50, mall: 900 };
F.stock["candy carrot"] = 20;
main = loadBot(baseState({ donorTable: { hosta: { total: 0, allocated: 500000 } } }));
main("hosta", "host 100k");
check("floor: host told no valid tickets", pmTo("hosta", "no valid tickets in stock rn"));
check("floor: no game started", !F.savedJson || !savedState().activeGame);

console.log(failures === 0 ? "\nALL HARDENING TESTS PASSED" : "\n" + failures + " FAILURES");
process.exit(failures === 0 ? 0 : 1);
