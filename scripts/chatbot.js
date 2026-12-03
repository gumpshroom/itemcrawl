Object.assign(globalThis, require("kolmafia"));
// Hardening constants (2026-12-03, after the /games mod escalation):
// - A ticket is only a valid anti-raffle ticket while its mall price is at
//   least TICKET_MIN_BARGAIN x its minimum sale price (max(100, 2x autosell)).
//   Below that the "ticket" is just a paid raffle token. Checked live on
//   every pick and every restock, so a ticket whose price decays to mall
//   minimum drops out on its own.
// - Games are a fill-in for a quiet channel: at most one game per
//   GAME_COOLDOWN_MS, measured from when the last game ENDED (persisted in
//   ggamesGlobalObj.json, so it survives restarts).
// - MIN_PRIZE is dynamic: a game also buys its winner a shot at the whole
//   jackpot (rolled every game at 1-in-(50 - streak, min die 5)), so the
//   minimum prize is the greater of a flat floor and the jackpot's expected
//   payout this game (jackpot / current jackpot die). Cheap games cannot
//   snipe a ripe jackpot.
const GAME_TIME = 5; //minutes
const MIN_PRIZE_FLOOR = 50000;
const GAME_COOLDOWN_MS = 10 * 60 * 1000;
const TICKET_MIN_BARGAIN = 5;
const TICKET_MIN_MALL = 1000;
function currentJackpotDie() {
    return 50 - (globalObj.jackpotStreak > 45 ? 45 : globalObj.jackpotStreak);
}
function minimumPrize() {
    var expectedJackpotPayout = Math.ceil((globalObj.jackpot || 0) / currentJackpotDie());
    return Math.max(MIN_PRIZE_FLOOR, expectedJackpotPayout);
}
// Strict amount parser shared by host and roll: "100", "100k", "1.5m".
// Returns a floored integer, or null for anything malformed (the old
// suffix-juggling parser turned e.g. "1.5m" into 1).
function parseAmount(str) {
    var m = /^(\d+(?:\.\d+)?)([km])?$/.exec(String(str).toLowerCase());
    if (!m) return null;
    return Math.floor(parseFloat(m[1]) * (m[2] === "k" ? 1000 : m[2] === "m" ? 1000000 : 1));
}
var ticketList = ["red drunki-bear", "yellow drunki-bear", "green drunki-bear", "gnocchetti di Nietzsche", "glistening fish meat", "gingerbread nylons", "ghostly ectoplasm", "frozen danish", "frat brats", "expired MRE", "enticing mayolus", "eagle's milk", "crudles", "cream of pointy mushroom soup", "chaos popcorn", "candy carrot", "bowl of prescription candy", "bowl of maggots", "badass pie", "alien sandwich", "small box", "large box", "jumping horseradish", "perfect cosmopolitan", "perfect dark and stormy", "perfect mimosa", "perfect negroni", "perfect old-fashioned", "perfect paloma", "Sacramento wine", "hacked gibson", "red pixel potion", "octolus oculus", "spooky hi mein", "stinky hi mein", "hot hi mein", "cold hi mein", "sleazy hi mein", "zombie", "elemental caipiroska", "perfect ice cube", "golden gum", "snow berries", "Game Grid ticket", "scrumptious reagent", "milk of magnesium", "tiny bottle of absinthe", "Bloody Nora", "llama lama gong", "van key", "tattered scrap of paper", "ice harvest"]

function ticketMinPrice(item) {
    return Math.max(100, 2 * autosellPrice(item));
}
function ticketIsValid(item) {
    var mp = mallPrice(item);
    return mp >= TICKET_MIN_MALL && mp >= TICKET_MIN_BARGAIN * ticketMinPrice(item);
}
// Bounded scan of the ticket list in random order: returns the NAME of the
// first stocked item that currently passes the bargain check, or null.
// (The old picker looped forever when nothing qualified.)
function pickTicketName() {
    var order = ticketList.slice();
    for (var i = order.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    for (var k = 0; k < order.length; k++) {
        var candidate = Item.get(order[k]);
        if (itemAmount(candidate) >= 10 && ticketIsValid(candidate)) {
            return order[k];
        }
    }
    return null;
}

// Help text constants
var helpTexts = {
    help: "available commands: help, host, nwi, fof, roll, howmuchmeat, ticketlist, hostlimit, howmanygames, jackpot, makepublic, stats, leaderboard. use 'command help' for specific help. admin commands: allocreport.",
    nwi: "nwi - start a game of nobody wants it. i put 5 items from my stock on a shelf (one shiny one, some mid ones, some junk). the first 5 ppl to pm me 'join' play, then i pm the players and they pm me 'pick [item name]'. if ur the only one who picked an item, its urs!! games run at most once every 10 minutes like the raffles.",
    fof: "fof [friend/foe] - friend or foe. pm me 'fof friend' or 'fof foe' and ur choice is locked in secret. the next person to play is ur opponent: if u both pick friend u split 10,000 meat from the public pool, if one of u picks foe they take it all, and if u both pick foe nobody gets anything..",
    host: "host [amount] - host a ggame with specified meat prize (e.g. host 100k). the minimum prize is 50k, or the jackpot divided by the jackpot die if thats higher (a game has to stake at least what the jackpot is expected to pay out). games run at most once every 10 minutes (the cooldown starts when the last game ended). u can use daily free hosting (700k/day) or ur personal allocation from donations.",
    roll: "roll 1d[number] - roll a dice with specified sides (e.g. roll 1d100). add 'in games' to announce in games channel.",
    howmuchmeat: "howmuchmeat - shows how much meat i have, current jackpot amount, and public pool total.",
    ticketlist: "ticketlist - shows the list of items used as tickets for ggames.",
    hostlimit: "hostlimit - shows your daily free hosting limit remaining and any personal allocation from donations.",
    howmanygames: "howmanygames - shows the total number of ggames i have hosted so far.",
    jackpot: "jackpot - shows the current jackpot amount and how many games since it was last won.",
    makepublic: "makepublic [amount] - transfers meat from your personal allocation to the public pool (e.g. makepublic 100k).",
    stats: "stats - shows the total amount of meat that has been given away through ggames.",
    leaderboard: "leaderboard - shows the all-time top 10 donors via kmail."
}

// Helper function to check if help should be shown
function shouldShowHelp(args, command) {
    return args.length > 0 && args[0].toLowerCase() === "help";
}

/*
 * ALLOCATION TRACKING SYSTEM:
 * - calculateTotalAllocations(): Sums all user allocations, public pool, and jackpot
 * - generateAllocationReport(): Creates detailed report and auto-adjusts ggar's allocation if needed
 * - Admin command 'allocreport': Sends allocation summary to ggar via k-mail
 * - ggar hosting: Now properly deducts from ggar's allocation like other users
 * - Auto-adjustment: If total allocations exceed bot's meat, ggar's allocation is reduced automatically
 */
var oldData = fileToBuffer("./ggamesGlobalObj.json")
var globalObj = oldData ? JSON.parse(oldData) : {}
globalObj.gamesCount = globalObj.gamesCount ? globalObj.gamesCount : 0
globalObj.donorTable = globalObj.donorTable ? globalObj.donorTable : {}
globalObj.publicPool = globalObj.publicPool ? globalObj.publicPool : 0
globalObj.publicPoolUsage = globalObj.publicPoolUsage ? globalObj.publicPoolUsage : {}
globalObj.jackpotStreak = globalObj.jackpotStreak ? globalObj.jackpotStreak : 0
globalObj.jackpot = globalObj.jackpot ? globalObj.jackpot : 0
globalObj.lastGameEndAt = globalObj.lastGameEndAt ? globalObj.lastGameEndAt : 0
globalObj.lastTickAt = globalObj.lastTickAt ? globalObj.lastTickAt : 0
globalObj.tickSeq = globalObj.tickSeq ? globalObj.tickSeq : 0
globalObj.processedKmailIds = globalObj.processedKmailIds ? globalObj.processedKmailIds : []
globalObj.recentWinners = globalObj.recentWinners ? globalObj.recentWinners : []
globalObj.activeGame = globalObj.activeGame ? globalObj.activeGame : null
// a game live across a restart needs no resume code: its state is in
// ggamesGlobalObj.json and the ticker's next tick picks it up as-is
globalObj.fofPending = globalObj.fofPending ? globalObj.fofPending : null
globalObj.lastFofAt = globalObj.lastFofAt ? globalObj.lastFofAt : 0
globalObj.totalPaidOut = globalObj.totalPaidOut ? globalObj.totalPaidOut : 0
function todayStr() {
    var d = new Date();
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1);
    if (month.length === 1) month = "0" + month;
    var day = String(d.getDate());
    if (day.length === 1) day = "0" + day;
    return year + "-" + month + "-" + day;
}
function uneffect(str) {
    cliExecute("uneffect " + str)
}
function numberWithCommas(x) {
    var parts = x.toString().split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
}

// Calculate total allocated meat across all users
function calculateTotalAllocations() {
    var totalUserAllocations = 0;
    for (var user in globalObj.donorTable) {
        totalUserAllocations += globalObj.donorTable[user].allocated || 0;
    }
    return {
        totalUserAllocations: totalUserAllocations,
        publicPool: globalObj.publicPool || 0,
        jackpot: globalObj.jackpot || 0,
        grandTotal: totalUserAllocations + (globalObj.publicPool || 0) + (globalObj.jackpot || 0)
    };
}

// Generate all-time leaderboard for public consumption
function generateLeaderboard() {
    var leaderboard = "ALL-TIME TOP 10 DONORS:\n\n";
    var sortedAllTimeDonors = Object.entries(globalObj.donorTable).sort((a, b) => ((b[1].total || 0) - (a[1].total || 0)));
    var userCount = 0;
    
    for (var i = 0; i < sortedAllTimeDonors.length; i++) {
        if (userCount >= 10) {
            break;
        }
        var user = sortedAllTimeDonors[i][0];
        var total = sortedAllTimeDonors[i][1].total || 0;
        if (total !== 0) {
            leaderboard += (userCount + 1) + ". " + user + ": " + numberWithCommas(total) + " meat donated\n";
            userCount++;
        }
    }
    
    if (userCount === 0) {
        leaderboard += "No donors yet.\n";
    }
    
    leaderboard += "\nThank you to all our generous donors!";
    return leaderboard;
}

// Generate allocation report and adjust ggar's allocation if needed
function generateAllocationReport() {
    var totals = calculateTotalAllocations();
    var currentMeat = myMeat();
    var report = "";
    
    // User allocations
    report += "USERS:\n";
    var userCount = 0;
    report += "Top 10 allocated:\n";
    var sortedDonors = Object.entries(globalObj.donorTable).sort((a, b) => ((b[1].allocated || 0) - (a[1].allocated || 0)));
for (var i = 0; i < sortedDonors.length; i++) {
    if (userCount >= 10) {
        report += "- ...and " + (sortedDonors.length - 10) + " more users (showing top 10)\n";
        break;
    }
    var user = sortedDonors[i][0];
    var allocation = sortedDonors[i][1].allocated || 0;
    var total = sortedDonors[i][1].total || 0;
    if (allocation !== 0)
        report += "- " + user + ": " + numberWithCommas(allocation) + " meat (donated: " + numberWithCommas(total) + ")\n";
    userCount++;
}
report += "\nTop 10 all time:\n";
userCount = 0;
    var sortedAllTimeDonors = Object.entries(globalObj.donorTable).sort((a, b) => ((b[1].total || 0) - (a[1].total || 0)));
for (var i = 0; i < sortedAllTimeDonors.length; i++) {
    if (userCount >= 10) {
        break;
    }
    var user = sortedAllTimeDonors[i][0];
    var total = sortedAllTimeDonors[i][1].total || 0;
    if (total !== 0)
        report += "- " + user + ": " + numberWithCommas(total) + " meat donated\n";
    userCount++;
}
    if (userCount === 0) {
        report += "- No users with allocations\n";
    }
    
    report += "\nSUMMARY:\n";
    report += "- Total User Allocations: " + numberWithCommas(totals.totalUserAllocations) + " meat\n";
    report += "- Public Pool: " + numberWithCommas(totals.publicPool) + " meat\n";
    report += "- Jackpot: " + numberWithCommas(totals.jackpot) + " meat\n";
    report += "- Grand Total Allocated: " + numberWithCommas(totals.grandTotal) + " meat\n";
    report += "- Bot's Actual Meat: " + numberWithCommas(currentMeat) + " meat\n";
    report += "- Available Meat: " + numberWithCommas(Math.max(0, currentMeat - totals.grandTotal)) + " meat\n";
    
    // Check if adjustment needed
    if (totals.grandTotal > currentMeat) {
        var difference = totals.grandTotal - currentMeat;
        report += "\n!!! ALLOCATION EXCEEDS MEAT !!!\n";
        report += "Overage: " + numberWithCommas(difference) + " meat\n";
        
        // Adjust ggar's allocation
        if (!globalObj.donorTable["ggar"]) {
            globalObj.donorTable["ggar"] = { total: 0, allocated: 0 };
        }
        
        var ggarOldAllocation = globalObj.donorTable["ggar"].allocated || 0;
        var adjustment = Math.min(difference, Math.max(0, ggarOldAllocation));
        
        if (adjustment > 0) {
            globalObj.donorTable["ggar"].allocated -= adjustment;
            report += "Adjusting ggar's allocation: -" + numberWithCommas(adjustment) + " meat\n";
            report += "ggar's new allocation: " + numberWithCommas(globalObj.donorTable["ggar"].allocated) + " meat\n";
        }
        
        if (adjustment < difference) {
            report += "WARNING: Could not fully adjust difference!\n";
            report += "Remaining overage: " + numberWithCommas(difference - adjustment) + " meat\n";
            report += "This indicates a serious allocation problem that needs manual review.\n";
        }
        
        // Save changes if any adjustment was made
        if (adjustment > 0) {
            bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
            report += "Global storage updated with adjustment.\n";
        }
    } else {
        report += "\nAllocation status: ✓ OK (within bot meat limits)\n";
    }
    
    var ggarAllocation = globalObj.donorTable["ggar"] ? globalObj.donorTable["ggar"].allocated : 0;
    report += "\nggar's current allocation: " + numberWithCommas(ggarAllocation) + " meat";
    
    if (ggarAllocation < 0) {
        report += " (NEGATIVE - needs attention!)";
    }
    
    return report;
}
function main(sender, message) {
    // Never react to our own messages: replying to ourselves is what caused
    // the reply-loop StackOverflowError behind the 2026-12-02 chat ban.
    // game clock tick: the bot PMs ITSELF "ggames-tick N" and each of
    // those events advances any live game's state machine a step, then
    // sends the next tick — a self-sustaining chain (see sendTick). Only
    // the bot itself can send it (the sender is server-set), and it is
    // never treated as a player message or replied to.
    if ((sender === myName() || (/^\d+$/.test(sender) && toInt(sender) === myId())) && /^ggames-tick( \d+)?$/.test(message.trim())) {
        globalObj.lastTickAt = Date.now()
        tickGame()
        if (globalObj.activeGame) {
            saveGlobal()
            sendTick()
        }
        return
    }
    if (sender === myName()) {
        return
    }
    if (/^\d+$/.test(sender) && toInt(sender) === myId()) {
        return
    }
    if (globalObj.activeGame && Date.now() - (globalObj.lastTickAt || 0) > 45000) {
        // the tick chain broke (a PM got dropped somewhere) — reseed it
        sendTick()
    }
    if (message.includes("New message received from")) {
        //open package
        var author = message.match(/New message received from (.*)/)[1]
        var prevMeat = myMeat()
        use(Item.get("plain brown wrapper"))
        use(Item.get("less-than-three-shaped box"))
        use(Item.get("exactly-three-shaped box"))
        use(Item.get("chocolate box"))
        use(Item.get("miniature coffin"))
        use(Item.get("solid asbestos box"))
        use(Item.get("solid linoleum box"))
        use(Item.get("solid chrome box"))
        use(Item.get("cryptic puzzle box"))
        use(Item.get("refrigerated biohazard container"))
        use(Item.get("magnetic field"))
        use(Item.get("black velvet box"))
        

        // Exactly-once kmail processing (2026-12-03): every inbox message
        // carries an id (sel<ID>); an id is credited and forwarded only the
        // first time it is seen, then remembered in ggamesGlobalObj.json.
        // The old code re-read the top inbox message on every kmail event
        // and credited it again each time (donations were credited up to
        // 6x in November), and it credited the event's author even when the
        // top message was actually from someone else.
        var inboxPage = visitUrl("messages.php")
        var mailRgx = /name="sel(\d+)"><\/td><td class=small><b>From<\/b> <a href="showplayer\.php\?who=\d+">([^<]+)<\/a>[\s\S]*?<b>Date:<\/b> [\s\S]*?<\/b><!--([^<]*)--><br><blockquote>([\s\S]*?)<\/blockquote>/g
        var mailMatch
        var anyMail = false
        while ((mailMatch = mailRgx.exec(inboxPage)) !== null) {
            anyMail = true
            var mailId = mailMatch[1]
            if (globalObj.processedKmailIds.indexOf(mailId) !== -1) {
                continue
            }
            globalObj.processedKmailIds.push(mailId)
            var author = mailMatch[2]
            if (author === "Peace and Love") {
                continue
            }
            {
                var date = mailMatch[3]
                var contents = mailMatch[4]
                print(contents)
                print("does the meat match?")
                var meatmatch = contents.match(/>You gain (.*) Meat\.</)
                if (meatmatch) {
                    print("i gotta add stuff to the donor table")
                   if (!globalObj.donorTable[author.toLowerCase()]) {
                       globalObj.donorTable[author.toLowerCase()] = { total: 0, allocated: 0 };
                   }
                    var meat = parseInt(meatmatch[1].replace(/,/g, ""));
                    globalObj.donorTable[author.toLowerCase()].total += meat;
                    var alloc = Math.floor(meat * 0.75);
                    globalObj.donorTable[author.toLowerCase()].allocated += alloc;
                    globalObj.publicPool = (globalObj.publicPool || 0) + (meat - alloc);
                    kmail(author, "yo thanks for helping out! " + numberWithCommas(alloc) + " Meat has been allocated to for your personal hosting limit (your total allowance: " + numberWithCommas(globalObj.donorTable[author.toLowerCase()].allocated) + " Meat). the rest has been added to the public pool. pm me 'hostlimit' at any time to see this,", 0, "yo thanks for helping out!")
                }
                contents = contents.replace(/<br>/g, "\n")
                contents = contents.replace(/<.*?>/g, "")
                var replyStr = author + " said at " + date + ":\n" + contents
                kmail("ggar", replyStr, 0, "reply")
            }
        }
        if (!anyMail) {
            print("WARNING: kmail event but no message ids parsed from inbox page; nothing credited")
        }
        if (globalObj.processedKmailIds.length > 1000) {
            globalObj.processedKmailIds = globalObj.processedKmailIds.slice(-1000)
        }
        bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json")

        return
    } else if(message.includes("has hit you") || message.includes("sent you a really") || message.includes("plastered you") || message.includes("has blessed")) {
        var from = message.match(/(.*) has hit you/)[1] || message.match(/(.*) sent you a really/)[1] || message.match(/(.*) plastered you/)[1] || message.match(/(.*) has blessed/)[1]
        chatPrivate(from, "think you funny huh?")
        uneffect("Bruised Jaw")
        uneffect("Harpooned and Marooned")
        uneffect("Unmotivated")
        uneffect("B-b-brr!")
        uneffect("On Safari")
        return
    }
    print("ayo")
    var args = message.split(" ");
    var cmd = args[0];
    args = args.slice(1);

    switch (cmd) {
        case "exec":
            if (sender === "ggar" || toInt(sender) === "3118267") {
                var result = cliExecuteOutput(args.join(" "))
                print(result)
                chatPrivate(sender, result)
            } else {
                chatPrivate(sender, "hey hey hey wait.. you cant tell me what to do...")
            }
            break;
        case "help":
            chatPrivate(sender, helpTexts.help)
            break;
        case "setdonorlevel":
            // Usage: setdonorlevel [amount] [username]
            if (args.length > 1) {
                if (sender === "ggar") {
                    var allocAmount = parseInt(args[0]);
                    var userName = args.slice(1).join(" ").toLowerCase();
                    if (!globalObj.donorTable[userName]) {
                        globalObj.donorTable[userName] = { total: 0, allocated: 0 };
                    }
                    globalObj.donorTable[userName].allocated = allocAmount;
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                    chatPrivate("ggar", "set allocation for " + userName + " to " + numberWithCommas(allocAmount));
                }
            }
            break;
        case "setpublicpool":
            // Usage: setpublicpool [amount]
            if (args.length === 1) {
                if (sender === "ggar") {
                    var poolAmount = parseInt(args[0]);
                    globalObj.publicPool = poolAmount;
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                    chatPrivate("ggar", "set public pool to " + numberWithCommas(poolAmount));
                }
            }
            break;
        case "setjackpot":
            if (args.length === 1) {
                if (sender === "ggar") {
                    globalObj.jackpot = parseInt(args[0]);
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                    chatPrivate("ggar", "set jackpot to " + numberWithCommas(parseInt(args[0])));
                }
            }
            break;
        case "host":
            if (shouldShowHelp(args, "host")) {
                chatPrivate(sender, helpTexts.host);
                break;
            }
            
            if (args.length === 0) {
                chatPrivate(sender, "please specify a prize amount. " + helpTexts.host);
                break;
            }
            
            var prize = parseAmount(args[0])
            print(myMeat())
            if (prize === null) {
               chatPrivate(sender, "invalid prize amount. use a plain number or a k/m suffix (e.g. host 100k, host 1.5m). " + helpTexts.host);
               break;
            }
            var testMode = message.toLowerCase().includes("in talkie")
            if (testMode && !(sender === "ggar" || toInt(sender) === "3118267")) {
               chatPrivate(sender, "test games in talkie are admin only..");
               break;
            }
            // Minimum prize: never below the floor, and at least the
            // jackpot's expected payout this game (jackpot / jackpot die),
            // so a cheap game cannot snipe a ripe jackpot.
            var minPrizeNow = minimumPrize()
            if (prize < minPrizeNow) {
               chatPrivate(sender, "invalid prize amount (minimum rn is " + numberWithCommas(minPrizeNow) + ".. the jackpot is " + numberWithCommas(globalObj.jackpot) + " and the jackpot roll is 1d" + currentJackpotDie() + " so a game has to stake at least what the jackpot is expected to pay out, floor is " + numberWithCommas(MIN_PRIZE_FLOOR) + ")");
               break;
            }
            // Global cooldown, skipped for admin talkie tests: the bot
            // fills in when chat is quiet — at most one game per
            // GAME_COOLDOWN_MS, measured from when the last game ENDED and
            // persisted in ggamesGlobalObj.json, so it survives restarts.
            if (!testMode) {
               var sinceLastGame = Date.now() - (globalObj.lastGameEndAt || 0)
               if (sinceLastGame < GAME_COOLDOWN_MS) {
                  chatPrivate(sender, "ggames is on cooldown.. the last game ended " + Math.floor(sinceLastGame / 60000) + " minute(s) ago and games only run once every 10 minutes (im here for when chat dies). try again in " + Math.ceil((GAME_COOLDOWN_MS - sinceLastGame) / 60000) + " minute(s)..");
                  break;
               }
            }

            // Check if bot has enough total meat (jackpot + prize + buffer)
            var totals = calculateTotalAllocations();
            var botHasEnoughMeat = (myMeat() - globalObj.jackpot) + 50 >= prize;
            if (!botHasEnoughMeat) {
               chatPrivate(sender, "i dont have enough meat or the prize amount is invalid. (i have " + numberWithCommas(myMeat()) + " meat)");
               break;
            }

            var validPrice = false; // Start with false

            // Admin/ggar handling - still need to track allocation for ggar
            if (sender === "ggar" || toInt(sender) === "3118267") {
               // For ggar, we need to track allocation like a normal user
               if (sender === "ggar") {
                  // Initialize ggar in donor table if not exists
                  if (!globalObj.donorTable["ggar"]) {
                     globalObj.donorTable["ggar"] = { total: 0, allocated: 0 };
                  }
                  // Check if ggar has enough allocation
                  if (globalObj.donorTable["ggar"].allocated < prize) {
                     chatPrivate(sender, "insufficient allocation to host this game. you need " + numberWithCommas(prize) + " but only have " + numberWithCommas(globalObj.donorTable["ggar"].allocated) + " allocated. use 'allocreport' to check status.");
                     validPrice = false;
                     break;
                  }
               }
               validPrice = true;
            } else {
               // New funding system for everyone else
               var isPublic = false
               // Initialize public pool usage tracking
               if (!globalObj.publicPoolUsage) globalObj.publicPoolUsage = {};
               if (!globalObj.publicPoolUsage[sender.toLowerCase()] || globalObj.publicPoolUsage[sender.toLowerCase()].date !== todayStr()) {
                  globalObj.publicPoolUsage[sender.toLowerCase()] = { date: todayStr(), used: 0 };
               }
               var pubUsed = globalObj.publicPoolUsage[sender.toLowerCase()].used || 0;

               // Try public pool first (700k/day limit)
               if (pubUsed + prize <= 700000 && (globalObj.publicPool || 0) >= prize) {
                  validPrice = true;
                  // Deduct from public pool
                  isPublic = true
                  
               } else {
                  // Fallback to personal allocation
                  var donor = globalObj.donorTable[sender.toLowerCase()];
                  if (donor && donor.allocated >= prize) {
                     validPrice = true;
                     // Deduct from personal allocation
                     
                  }
               }

               if (!validPrice) {
                  chatPrivate(sender, "...not have enough hosting funds. u may host up to 700k per day from public pool or use ur allocated funds from donations..");
               }
            }
            if (validPrice) { //50 meat for package, if winner in ronin
                refreshShop();
                var shopClear = !globalObj.activeGame && Object.keys(getShop()).length === 0
                var ticketItemName = shopClear ? pickTicketName() : null
                if (shopClear && ticketItemName === null) {
                    chatPrivate(sender, "no valid tickets in stock rn.. a ticket only gets used while its mall price is at least " + numberWithCommas(TICKET_MIN_MALL) + " meat and at least " + TICKET_MIN_BARGAIN + "x its minimum sale price so every ticket is a real bargain. try again later..")
                } else if (shopClear) {
                    var item = Item.get(ticketItemName)
                    var ticketPrice = ticketMinPrice(item)
                    // Tick-driven state machine (2026-12-03): the game
                    // state lives in ggamesGlobalObj.json and the bot's
                    // self-PM tick chain advances it (tickGame) — main()
                    // returns NOW, so donations and other commands keep
                    // processing while a game runs. The old blocking wait
                    // loop stalled the whole event queue ~7 min per game.
                    // The serial is captured and the game ANNOUNCED before
                    // the tickets are listed: the announcement only needs
                    // the item and price, and in production it was
                    // reaching /games after games had ended because it
                    // queued behind the listing fetches.
                    globalObj.activeGame = {
                        type: "ar",
                        phase: "open",
                        host: sender,
                        prize: prize,
                        isPublic: !!isPublic,
                        testMode: testMode,
                        itemName: ticketItemName,
                        ticketPrice: ticketPrice,
                        logSerial: shopLogSerial(),
                        gameSize: 10,
                        startedAt: Date.now(),
                        warned60: false,
                        warned30: false,
                        pulled: false,
                        pullAt: 0,
                        settleAttempts: 0
                    }
                    saveGlobal()
                    gameAnnounce(globalObj.activeGame, "AR requested by " + sender + " with prize 1d" + numberWithCommas(prize) + " meat !! tickets r " + ticketItemName + " at " + numberWithCommas(ticketPrice) + " meat each in my store (mall price ~" + numberWithCommas(mallPrice(item)) + "), limit 1 per person" + (globalObj.recentWinners.length > 0 ? ".. sitting out this draw (won recently): " + globalObj.recentWinners.join(", ") : ""))
                    print(putShopConfirm(ticketPrice, 1, 10, item));
                    refreshShop();
                    if (Object.keys(getShop()).length === 0) {
                        gameAnnounce(globalObj.activeGame, "game cancelled.. i couldnt list the tickets, nothing was charged")
                        chatPrivate(sender, "couldnt list the tickets, game cancelled. nothing was charged..")
                        globalObj.activeGame = null
                        saveGlobal()
                    } else {
                        sendTick()
                    }
                } else {
                    chatPrivate(sender, "game already running")
                }
            } else {
                chatPrivate(sender, "i dont have enough meat or prize amt is invalid. (i have " + numberWithCommas(myMeat()) + " meat, " + numberWithCommas(globalObj.jackpot) + " is jackpot, " + numberWithCommas(globalObj.publicPool) + " is public)")
            }
            break;
        case "roll":
            if (shouldShowHelp(args, "roll")) {
                chatPrivate(sender, helpTexts.roll);
                break;
            }
            
            if (args && args.length > 0 && args[0].startsWith("1d") && !args[0].includes(" ")) {
                var roll = parseAmount(args[0].split("d")[1])
                if (roll === null || roll <= 0) {
                    chatPrivate(sender, "invalid roll format. " + helpTexts.roll)
                    break;
                }
                var result = Math.floor(Math.random() * roll) + 1
                if(message.includes("in games")) {
                    var msg = sender + " rolled " + numberWithCommas(result) + " out of " + numberWithCommas(roll)
                    msg += Math.random() > 0.5 ? ". (._.)-b" : ". :]"
                    chatGames(msg)
                } else {
                    chatPrivate(sender, "you rolled " + numberWithCommas(result) + " out of " + numberWithCommas(roll) + ".")
                }
                
            } else {
                chatPrivate(sender, "invalid roll format. " + helpTexts.roll)
            }
            break;
        case "restock":
            if (sender === "ggar" || toInt(sender) === "3118267") {
                var beforeMeat = myMeat()
                var spent = 0
                for (var i = 0; i < ticketList.length; i++) {
                    try {
                        var restockItem = Item.get(ticketList[i])
                        if (!ticketIsValid(restockItem)) {
                            chatPrivate(sender, "skipped " + ticketList[i] + " (not a bargain rn)")
                        } else if (itemAmount(restockItem) < 50) {
                            buy(args.length > 0 ? parseInt(args[0]) : 100, restockItem, Math.min(10000, mallPrice(restockItem)))
                            print("bought " + ticketList[i])
                            chatPrivate(sender, "bought " + ticketList[i] + " x" + (args.length > 0 ? parseInt(args[0]) : 100))
                        } else {
                            chatPrivate(sender, "skipped " + ticketList[i] + " (more than 50 left)")
                        }
                    } catch(e) {
                        chatPrivate(sender, e)
                    }
                    var currMeat = myMeat()
                    if (beforeMeat - currMeat > 0) {
                        spent += beforeMeat - currMeat
                    }
                    beforeMeat = currMeat
                }
                globalObj.publicPool -= spent
                bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json")
                chatPrivate(sender, "spent a total of " + numberWithCommas(spent))
            } else {
                chatPrivate(sender, "hey hey hey wait.. you cant tell me what to do...")
            }
            break;
        case "howmuchmeat":
            if (shouldShowHelp(args, "howmuchmeat")) {
                chatPrivate(sender, helpTexts.howmuchmeat);
                break;
            }
            chatPrivate(sender, "i have " + numberWithCommas(myMeat()) + " meat, " + numberWithCommas(globalObj.jackpot) + " is jackpot, " + numberWithCommas(globalObj.publicPool) + " is public..")
            break;
        case "ticketlist":
            if (shouldShowHelp(args, "ticketlist")) {
                chatPrivate(sender, helpTexts.ticketlist);
                break;
            }
            chatPrivate(sender, "my ticket list: https://github.com/gumpshroom/itemcrawl/blob/js/TICKETS.md")
            chatPrivate(sender, "a ticket only gets used while its mall price is at least " + numberWithCommas(TICKET_MIN_MALL) + " meat and at least " + TICKET_MIN_BARGAIN + "x its minimum sale price (100 meat or 2x autosell, whichever is higher) so every ticket is a genuine bargain..")
            break;
        case "hostlimit":
            if (shouldShowHelp(args, "hostlimit")) {
                chatPrivate(sender, helpTexts.hostlimit);
                break;
            }
            var personal = globalObj.donorTable[sender.toLowerCase()];
            var dailyUsage = globalObj.publicPoolUsage[sender.toLowerCase()]
            if (!dailyUsage || dailyUsage.date !== todayStr()) {
                dailyUsage = { date: todayStr(), used: 0 };
            }

            var msg = "you have " + numberWithCommas(700000 - dailyUsage.used) + " daily free host remaining. ";
            if (personal) msg += " you also have " + numberWithCommas(personal.allocated) + " meat allocated.. you have donated a total of " + numberWithCommas(personal.total) + "!! thank you!!";
            chatPrivate(sender, msg);
            break;
        case "howmanygames":
            if (shouldShowHelp(args, "howmanygames")) {
                chatPrivate(sender, helpTexts.howmanygames);
                break;
            }
            chatPrivate(sender, "i have hosted " + numberWithCommas(globalObj.gamesCount) + " ggames so far!!")
            break;
        case "jackpot":
            if (shouldShowHelp(args, "jackpot")) {
                chatPrivate(sender, helpTexts.jackpot);
                break;
            }
            chatPrivate(sender, "the jackpot is currently at " + numberWithCommas(globalObj.jackpot) + " meat and was last won " + numberWithCommas(globalObj.jackpotStreak) + " ggames ago.")
            break;
        case "send":
            if (args.length > 0) {
                if (sender === "ggar" || toInt(sender) === "3118267") {
                    var amt = parseInt(args[0])
                    
                    kmail("ggar", "debug", amt, "debug")
                }
            }
            break;
        case "donor":
            if (args.length > 0) {
               if (sender === "ggar" || toInt(sender) === "3118267") {
                  var donor = args.join(" ")
                  var entry = globalObj.donorTable[donor.toLowerCase()];
                  if (entry) {
                     chatPrivate(sender, donor + " has contributed a total of " + numberWithCommas(entry.total) +
                        " meat and has " + numberWithCommas(entry.allocated) + " meat available for personal hosting.");
                  } else {
                     chatPrivate(sender, donor + " is not a donor.");
                  }
               }
            } else {
               chatPrivate(sender, "please provide a name")
            }
            break;
        case "makepublic":
            if (shouldShowHelp(args, "makepublic")) {
                chatPrivate(sender, helpTexts.makepublic);
                break;
            }
            //transfers from user's personal allocation to public pool (non-admin)
            if (args.length > 0) {
                var amt = parseAmount(args[0]);
                if (amt && amt > 0) {
                    if (!globalObj.donorTable[sender.toLowerCase()] || globalObj.donorTable[sender.toLowerCase()].allocated < amt) {
                        chatPrivate(sender, "you dont have enough personal allocation for that amount. use 'hostlimit' to check your available allocation.");
                        break;
                    }
                    var alloc = Math.min(amt, globalObj.donorTable[sender.toLowerCase()].allocated);
                    globalObj.donorTable[sender.toLowerCase()].allocated -= alloc;
                    globalObj.publicPool += alloc;
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json")
                    chatPrivate(sender, "successfully transferred " + numberWithCommas(alloc) + " meat from your personal allocation to the public pool.");
                } else {
                    chatPrivate(sender, "invalid amount. " + helpTexts.makepublic)
                }
            } else {
                chatPrivate(sender, "please specify an amount. " + helpTexts.makepublic);
            }
            break;

        case "global":
            if (sender === "ggar" || toInt(sender) === "3118267") {
                print(JSON.stringify(globalObj, null, 4))
                chatPrivate(sender, JSON.stringify(globalObj, null, 4))
                kmail(sender, JSON.stringify(globalObj, null, 4), 0, "debug")
            }
            break;
        case "allocreport":
            if (sender === "ggar" || toInt(sender) === "3118267") {
                var report = generateAllocationReport();
                print(report);
                chatPrivate(sender, "Allocation report generated and sent to ggar");
                kmail("ggar", report, 0, "Allocation Report");
            } else {
                chatPrivate(sender, "hey hey hey wait.. you cant tell me what to do...")
            }
            break;
        case "stats":
            if (shouldShowHelp(args, "stats")) {
                chatPrivate(sender, helpTexts.stats);
                break;
            }
            // Calculate total donations from all users
            var totalDonations = 0;
            for (var user in globalObj.donorTable) {
                totalDonations += globalObj.donorTable[user].total || 0;
            }
            chatPrivate(sender, "total meat given away through ggames: " + numberWithCommas(globalObj.totalPaidOut || 0) + " meat paid out to winners (from " + numberWithCommas(totalDonations) + " meat donated).. i have " + numberWithCommas(myMeat()) + " meat rn, " + numberWithCommas(globalObj.jackpot) + " is jackpot, " + numberWithCommas(globalObj.publicPool) + " is public pool");
            break;
        case "leaderboard":
            if (shouldShowHelp(args, "leaderboard")) {
                chatPrivate(sender, helpTexts.leaderboard);
                break;
            }
            var leaderboardText = generateLeaderboard();
            kmail(sender, leaderboardText, 0, "All-Time Leaderboard");
            chatPrivate(sender, "leaderboard sent via kmail!");
            break;
        case "nwi":
            if (shouldShowHelp(args, "nwi")) {
                chatPrivate(sender, helpTexts.nwi);
                break;
            }
            var nwiTest = message.toLowerCase().includes("in talkie")
            if (nwiTest && !(sender === "ggar" || toInt(sender) === 3118267)) {
                chatPrivate(sender, "test games in talkie are admin only..")
                break
            }
            if (globalObj.activeGame) {
                chatPrivate(sender, "game already running")
                break
            }
            if (!nwiTest && Date.now() - (globalObj.lastGameEndAt || 0) < GAME_COOLDOWN_MS) {
                var nwiSince = Date.now() - (globalObj.lastGameEndAt || 0)
                chatPrivate(sender, "ggames is on cooldown.. the last game ended " + Math.floor(nwiSince / 60000) + " minute(s) ago and games only run once every 10 minutes (im here for when chat dies). try again in " + Math.ceil((GAME_COOLDOWN_MS - nwiSince) / 60000) + " minute(s)..")
                break
            }
            refreshShop()
            if (Object.keys(getShop()).length !== 0) {
                chatPrivate(sender, "my store isnt empty rn so i cant set up the shelf.. try again in a bit")
                break
            }
            var shelf = buildShelf()
            if (shelf === null) {
                chatPrivate(sender, "cant stock a good shelf rn.. i need one shiny item and a spread of cheaper ones in stock")
                break
            }
            var shelfNames = []
            var shelfValues = {}
            for (var sh = 0; sh < shelf.length; sh++) {
                shelfNames.push(shelf[sh].name)
                shelfValues[shelf[sh].name] = shelf[sh].mall
                print(putShopConfirm(999999999, 1, 1, Item.get(shelf[sh].name)))
            }
            refreshShop()
            if (Object.keys(getShop()).length < 5) {
                for (var sh2 = 0; sh2 < shelfNames.length; sh2++) takeShop(Item.get(shelfNames[sh2]))
                chatPrivate(sender, "couldnt set up the shelf, game cancelled..")
                break
            }
            globalObj.activeGame = {
                type: "nwi",
                phase: "join",
                host: sender,
                testMode: nwiTest,
                players: [],
                picks: {},
                shelf: shelfNames,
                shelfValues: shelfValues,
                startedAt: Date.now(),
                phaseAt: Date.now()
            }
            saveGlobal()
            sendTick()
            gameAnnounce(globalObj.activeGame, "nobody wants it!! first 5 ppl to pm me 'join' play.. the shelf: " + shelfNames.map(function (n) { return n + " (" + numberWithCommas(shelfValues[n]) + " meat)" }).join(", ") + ". when everyones in ill pm the players, then u pm me ur pick and if ur the only one who picked it, its urs!!")
            break;
        case "join":
            var jg = globalObj.activeGame
            if (jg && jg.type === "nwi" && jg.phase === "join") {
                if (jg.players.indexOf(sender) !== -1) {
                    chatPrivate(sender, "ur already in!!")
                } else if (jg.players.length >= 5) {
                    chatPrivate(sender, "sorry, the game is full..")
                } else {
                    jg.players.push(sender)
                    saveGlobal()
                    chatPrivate(sender, "ur in!! (" + jg.players.length + "/5) wait for my pm when the picking starts..")
                    if (jg.players.length >= 5) startNWIPickPhase(jg)
                }
            } else {
                chatPrivate(sender, "theres no nobody wants it game taking players rn..")
            }
            break;
        case "pick":
            var pg = globalObj.activeGame
            if (pg && pg.type === "nwi" && pg.phase === "pick" && pg.players.indexOf(sender) !== -1) {
                var pickName = args.join(" ")
                var pickMatch = null
                for (var pm2 = 0; pm2 < pg.shelf.length; pm2++) {
                    if (pg.shelf[pm2].toLowerCase() === pickName.toLowerCase()) pickMatch = pg.shelf[pm2]
                }
                if (pickMatch === null) {
                    chatPrivate(sender, "thats not on the shelf.. the shelf is: " + pg.shelf.join(", "))
                } else {
                    pg.picks[sender] = pickMatch
                    saveGlobal()
                    chatPrivate(sender, "got it, ur pick is locked in..")
                    var allPicked = true
                    for (var pp = 0; pp < pg.players.length; pp++) {
                        if (!pg.picks[pg.players[pp]]) allPicked = false
                    }
                    if (allPicked) resolveNWI(pg)
                }
            } else {
                chatPrivate(sender, "theres no pick to make rn..")
            }
            break;
        case "fof":
            if (shouldShowHelp(args, "fof")) {
                chatPrivate(sender, helpTexts.fof);
                break;
            }
            var fofChoice = (args[0] || "").toLowerCase()
            if (fofChoice !== "friend" && fofChoice !== "foe") {
                chatPrivate(sender, "pm me 'fof friend' or 'fof foe' to play friend or foe..")
                break
            }
            if (globalObj.fofPending && Date.now() - globalObj.fofPending.at > 10 * 60 * 1000) {
                globalObj.fofPending = null
                saveGlobal()
            }
            if (globalObj.fofPending) {
                var fofFirst = globalObj.fofPending
                if (fofFirst.player === sender) {
                    chatPrivate(sender, "ur already locked in, waiting for an opponent..")
                    break
                }
                // resolve the pairing
                var fofPrize = 10000
                globalObj.fofPending = null
                globalObj.lastFofAt = Date.now()
                if (fofFirst.choice === "friend" && fofChoice === "friend") {
                    globalObj.publicPool -= fofPrize
                    print(kmail(fofFirst.player, "u both picked friend in friend or foe so u split the prize..", fofPrize / 2, '"ggames is the best"'))
                    print(kmail(sender, "u both picked friend in friend or foe so u split the prize..", fofPrize / 2, '"ggames is the best"'))
                    globalObj.totalPaidOut = (globalObj.totalPaidOut || 0) + fofPrize
                    chatGames("friend or foe: " + fofFirst.player + " and " + sender + " both picked friend and split " + numberWithCommas(fofPrize) + " meat!!")
                } else if (fofFirst.choice !== fofChoice) {
                    globalObj.publicPool -= fofPrize
                    var fofWinner = fofFirst.choice === "foe" ? fofFirst.player : sender
                    var fofLoser = fofFirst.choice === "foe" ? sender : fofFirst.player
                    print(kmail(fofWinner, "u picked foe and they picked friend in friend or foe so u take the whole prize..", fofPrize, '"ggames is the best"'))
                    print(kmail(fofLoser, "they picked foe in friend or foe and took the whole prize.. u get nothing this time", 0, '"ggames is the best"'))
                    globalObj.totalPaidOut = (globalObj.totalPaidOut || 0) + fofPrize
                    chatGames("friend or foe: " + fofWinner + " stabbed " + fofLoser + " and takes " + numberWithCommas(fofPrize) + " meat!!")
                } else {
                    chatGames("friend or foe: " + fofFirst.player + " and " + sender + " both picked foe.. nobody gets anything lol")
                }
                saveGlobal()
            } else {
                if (Date.now() - (globalObj.lastFofAt || 0) < 5 * 60 * 1000) {
                    chatPrivate(sender, "friend or foe is on a lil cooldown rn, try again in a few minutes..")
                    break
                }
                if (globalObj.publicPool < 10000) {
                    chatPrivate(sender, "the public pool cant cover a friend or foe game rn..")
                    break
                }
                globalObj.fofPending = { player: sender, choice: fofChoice, at: Date.now() }
                saveGlobal()
                chatPrivate(sender, "ur locked in (i wont tell anyone what u picked).. waiting for an opponent, first person to pm me 'fof friend' or 'fof foe' plays u for 10,000 meat from the public pool")
            }
            break;
        default:
            chatPrivate(sender, "??? i dont know that command")
    }
}

// ---- game engine (2026-12-03) ----
// Games are tick-driven state machines persisted in ggamesGlobalObj.json
// (globalObj.activeGame). main() starts a game and returns immediately;
// the bot's self-PM tick chain (see sendTick) advances tickGame() every
// few seconds while a game is live. This replaces the old blocking
// in-main() game loop, which stalled every other event for the length
// of a game.
// The shop log is NEWEST-first and every entry is prefixed with a
// serial number ("5570: 12/03/26 07:09:23 X bought 1 (item) for ...") —
// both facts proven live 2026-12-03 via a console dump. A game's sales
// are the entries with serials greater than the serial at game start.
function shopLogSerial() {
    const log = getShopLog()
    if (!log || log.length === 0) return 0
    const m = String(log[0]).match(/^(\d+):/)
    return m ? toInt(m[1]) : 0
}
function saveGlobal() {
    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json")
}
// The game clock (2026-12-03): the bot PMs ITSELF the next tick. Each
// tick event advances the state machine and, while a game is live,
// sends the next tick — a self-sustaining chain with a ~5-10s cycle
// (chat round trip + poller). The number makes each PM unique (the
// chat server drops identical repeats). Two earlier designs died live:
// a Java timer (this runtime's JS sandbox exposes no Java at all) and
// an ASH ticker script (aborted by a ConcurrentModificationException
// minutes after boot). This one uses only the bot's normal PM path.
function sendTick() {
    globalObj.tickSeq = (globalObj.tickSeq || 0) + 1
    chatPrivate(myName(), "ggames-tick " + globalObj.tickSeq)
}
function gameAnnounce(g, msg) {
    if (g && g.testMode) {
        chatMacro("/talkie " + msg)
    } else {
        chatGames(msg)
    }
}
function refundBuyers(entries, ticketPrice) {
    var done = {}
    for (var ri = 0; ri < entries.length; ri++) {
        var rb = entries[ri].buyer
        if (!done[rb]) {
            done[rb] = true
            print(kmail(rb, "the ggame u bought a ticket for got voided so heres ur " + numberWithCommas(ticketPrice) + " meat back", ticketPrice, '"ggames is the best"'))
        }
    }
}
var gameTickBusy = false
function tickGame() {
    var g = globalObj.activeGame
    if (!g) return
    if (gameTickBusy) return
    gameTickBusy = true
    try {
        if (g.type === "ar") {
            tickAR(g)
        } else if (g.type === "nwi") {
            tickNWI(g)
        }
    } finally {
        gameTickBusy = false
    }
}
function tickAR(g) {
    if (g.phase === "settling") {
        settleAR(g)
        return
    }
    var elapsed = (Date.now() - g.startedAt) / 1000
    var needShop = g.pulled || elapsed >= 400 || (!g.warned60 && elapsed >= 280) || (!g.warned30 && elapsed >= 370) || (Math.floor(elapsed) % 30) < 8
    if (needShop) {
        refreshShop()
        if (Object.keys(getShop()).length === 0) {
            settleAR(g)
            return
        }
    }
    if (!g.pulled) {
        if (!g.warned60 && elapsed >= 300) {
            g.warned60 = true
            saveGlobal()
            gameAnnounce(g, "pulling in 1 minute.")
        } else if (!g.warned30 && elapsed >= 390) {
            g.warned30 = true
            saveGlobal()
            gameAnnounce(g, "pulling in 30 seconds.")
        } else if (elapsed >= 420) {
            gameAnnounce(g, "pulling tickets.")
            g.gameSize = 10 - shopAmount(Item.get(g.itemName))
            takeShop(Item.get(g.itemName))
            g.pulled = true
            g.pullAt = Date.now()
            saveGlobal()
        }
    } else if (Date.now() - g.pullAt > 30000) {
        // the pull didnt empty the shop — try again, and give up (void)
        // rather than leaving a game stuck open forever
        takeShop(Item.get(g.itemName))
        if (Date.now() - g.pullAt > 120000) {
            g.gameSize = -1
            settleAR(g)
        }
    }
}
// Collect this game's ticket sales from the shop log. The log is
// newest-first and serial-prefixed (proven live 2026-12-03), but its
// fetches can come back TRUNCATED under load — a truncated read loses
// the newest sales and understates the newest serial, which poisoned
// both directions of a naive serial window in production (games
// voiding with "0 sales logged", and a game-start serial captured
// below older sales of the same item). So the draw only pays when
// the evidence is consistent:
//   window == sold:  sales with serials above the game-start serial
//                    are exactly the tickets sold — pay from them.
//   window >  sold:  the start serial was understated (truncated
//                    capture); this game's sales are still the
//                    NEWEST sales of the item — pay from those,
//                    after checking they all sit above the serial.
//   window <  sold:  the log read cannot prove who bought — never
//                    guess. settleAR retries, then voids + refunds.
function collectSaleEntries(g) {
    var fullLog = getShopLog()
    var all = []
    for (var li = 0; li < fullLog.length; li++) {
        var line = String(fullLog[li])
        var em = line.match(/ (\d\d:\d\d:\d\d) (.*) bought (\d+) \((.*)\)/)
        if (!em || em[4] !== g.itemName) continue
        var sm = line.match(/^(\d+):/)
        all.push({ time: em[1], buyer: em[2], qty: em[3], serial: sm ? toInt(sm[1]) : 0 })
    }
    var windowed = []
    for (var wi = 0; wi < all.length; wi++) {
        if (all[wi].serial > (g.logSerial || 0)) windowed.push(all[wi])
    }
    var entries = []
    var mode = "short"
    if (g.gameSize > 0 && windowed.length === g.gameSize) {
        entries = windowed
        mode = "window"
    } else if (g.gameSize > 0 && windowed.length > g.gameSize) {
        var newest = all.slice(0, g.gameSize)
        var allAbove = newest.length === g.gameSize
        for (var ni = 0; ni < newest.length; ni++) {
            if (newest[ni].serial <= (g.logSerial || 0)) allAbove = false
        }
        if (allAbove) {
            entries = newest
            mode = "newest"
        }
    }
    entries.sort(function (a, b) { return a.serial - b.serial })
    var refundList = windowed.slice()
    refundList.sort(function (a, b) { return a.serial - b.serial })
    var newestSm = fullLog.length > 0 ? String(fullLog[0]).match(/^(\d+):/) : null
    return { entries: entries, refundList: refundList, logLength: fullLog.length, newestSerial: newestSm ? toInt(newestSm[1]) : 0, windowCount: windowed.length, mode: mode }
}
function settleAR(g) {
    var sender = g.host
    var prize = g.prize
    var isPublic = g.isPublic
    var testMode = g.testMode
    var ticketItemName = g.itemName
    var ticketPrice = g.ticketPrice
    var gameSize = g.gameSize
    // hardened draw: only this game's own sales count, and the count
    // must match the tickets actually sold; anything else voids the
    // game with refunds instead of paying a stale or wrong winner.
    // The host and the last two games' winners sit out the draw.
    var found = collectSaleEntries(g)
    var saleEntries = found.entries
    print("settle check: sold=" + gameSize + " entries=" + saleEntries.length + " window=" + found.windowCount + " mode=" + found.mode + " logLength=" + found.logLength + " newestSerial=" + found.newestSerial + " gameSerial=" + (g.logSerial || 0) + " attempt=" + (g.settleAttempts || 0))
    if (gameSize > 0 && saleEntries.length < gameSize && (g.settleAttempts || 0) < 3) {
        // the shop log read can lag or come back stale under load —
        // production games voided with "0 sales logged" while their
        // tickets had really sold (2026-12-03). Retry on the next
        // ticks before voiding a game whose buyers are real.
        g.settleAttempts = (g.settleAttempts || 0) + 1
        g.phase = "settling"
        saveGlobal()
        return
    }
    g.phase = "settling"
    saveGlobal()
    if (gameSize <= 0 || saleEntries.length < gameSize) {
        gameAnnounce(g, "game void.. the ticket sales didnt check out (" + found.windowCount + " of " + gameSize + " sales logged) so im refunding all the buyers, no prize paid")
        refundBuyers(found.refundList, ticketPrice)
        if (!testMode) { globalObj.lastGameEndAt = Date.now() }
        globalObj.activeGame = null
        saveGlobal()
        return
    }
    if (saleEntries.length > gameSize) saleEntries = saleEntries.slice(0, gameSize)
    var eligible = []
    for (var ei = 0; ei < saleEntries.length; ei++) {
        var eb = saleEntries[ei].buyer
        if (eb.toLowerCase() === sender.toLowerCase()) continue
        if (globalObj.recentWinners.indexOf(eb.toLowerCase()) !== -1) continue
        eligible.push(saleEntries[ei])
    }
    if (eligible.length === 0) {
        gameAnnounce(g, "game void.. no eligible buyers (the host and recent winners sit out the draw) so im refunding all the buyers, no prize paid")
        refundBuyers(saleEntries, ticketPrice)
        if (!testMode) { globalObj.lastGameEndAt = Date.now() }
        globalObj.activeGame = null
        saveGlobal()
        return
    }
    var winEntry = eligible[Math.floor(Math.random() * eligible.length)]
    var winner = winEntry.buyer
    var boughtTime = winEntry.time
    var winnerIndex = eligible.indexOf(winEntry) + 1
    var amount = Math.floor(Math.random() * prize) + 1
    var playerAmount = Math.floor(amount * 0.9)
    var jackpotAmount = amount - playerAmount
    var msg = "game ended !! rolling 1d" + eligible.length + " gives " + ((eligible.length + 1) - winnerIndex) + "..."
    gameAnnounce(g, msg)
    wait(5)
    globalObj.gamesCount++
    msg = winner + " bought " + winEntry.qty + " " + ticketItemName + " at " + boughtTime + " and won " + numberWithCommas(playerAmount) + " meat. "
    msg += numberWithCommas(jackpotAmount) + " meat has been added to the jackpot, "
    msg += "rolling 1d" + numberWithCommas(currentJackpotDie()) + " for the jackpot..."
    globalObj.jackpot += jackpotAmount
    gameAnnounce(g, msg)
    wait(5)
    var jackpotRoll = Math.floor(Math.random() * currentJackpotDie()) + 1
    var jackpotPaid = 0
    var jackpotmsg = ""
    if (jackpotRoll === 1) {
        globalObj.jackpotStreak = 0
        jackpotmsg += "rolled a 1!! JACKPOT!! " + numberWithCommas(globalObj.jackpot) + " meat has been won by " + winner + "!!"
        print(kmail(winner, "you won the jackpot of " + numberWithCommas(globalObj.jackpot) + " meat!!", globalObj.jackpot, '"ggames is the best"'))
        jackpotPaid = globalObj.jackpot
        globalObj.jackpot = 0
    } else {
        jackpotmsg += "rolled a " + jackpotRoll + " on a 1d" + numberWithCommas(currentJackpotDie()) + " (payout on 1). pot is now at " + numberWithCommas(globalObj.jackpot) + " meat. the last win was " + numberWithCommas(globalObj.jackpotStreak) + " ggames ago. better luck next time..."
        globalObj.jackpotStreak++
    }
    jackpotmsg += "congrats on ggame #" + numberWithCommas(globalObj.gamesCount) + "!!"
    gameAnnounce(g, jackpotmsg)
    globalObj.totalPaidOut = (globalObj.totalPaidOut || 0) + playerAmount + jackpotPaid
    if (isPublic) {
        globalObj.publicPool -= amount
        globalObj.publicPoolUsage[sender.toLowerCase()].used += amount;
    } else if (sender === "ggar") {
        // Deduct from ggar's allocation
        if (globalObj.donorTable["ggar"]) {
            globalObj.donorTable["ggar"].allocated -= amount;
        }
    } else if (globalObj.donorTable[sender.toLowerCase()]) {
        globalObj.donorTable[sender.toLowerCase()].allocated -= amount;
    } else {
        // host had no donor record (id-form admin edge):
        // charge the public pool rather than crash after the draw
        print("warning: no donor record for host " + sender + ", charging public pool")
        globalObj.publicPool -= amount
    }
    globalObj.recentWinners.push(winner.toLowerCase())
    if (globalObj.recentWinners.length > 2) globalObj.recentWinners = globalObj.recentWinners.slice(-2)
    if (!testMode) { globalObj.lastGameEndAt = Date.now() }
    globalObj.activeGame = null
    saveGlobal()
    print(kmail(winner, "you won ggame #" + numberWithCommas(globalObj.gamesCount) + "!!", playerAmount, '"ggames is the best"'))
}


// ---- nobody wants it (2026-12-03) ----
// The prizes ARE items, so there is no meat-prize math: the bot curates a
// shelf from its own stock with a deliberate value gradient (one shiny
// item, two mid, two junk) — the gradient is what makes the pick a game
// of reading the other players instead of just grabbing the best item.
function buildShelf() {
    var cands = []
    for (var i = 0; i < ticketList.length; i++) {
        var it = Item.get(ticketList[i])
        var mp = mallPrice(it)
        if (itemAmount(it) >= 1 && mp >= 5000) cands.push({ name: ticketList[i], mall: mp })
    }
    cands.sort(function (a, b) { return b.mall - a.mall })
    var top = null
    for (var ci = 0; ci < cands.length; ci++) {
        if (cands[ci].mall <= 300000) { top = cands[ci]; break }
    }
    if (!top) return null
    var shelf = [top]
    var bands = [[0.35, 0.65], [0.2, 0.4], [0.05, 0.2], [0.03, 0.15]]
    for (var bi = 0; bi < bands.length; bi++) {
        var lo = top.mall * bands[bi][0]
        var hi = top.mall * bands[bi][1]
        for (var cj = 0; cj < cands.length; cj++) {
            var c = cands[cj]
            if (shelf.indexOf(c) !== -1) continue
            if (c.mall >= lo && c.mall <= hi) { shelf.push(c); break }
        }
    }
    if (shelf.length < 5) {
        // no clean gradient in stock — fall back to the 5 most valuable
        // stocked candidates rather than refusing to run at all
        if (cands.length >= 5) return cands.slice(0, 5)
        return null
    }
    return shelf
}
function sendItemGift(to, item, note) {
    // modeled on the gift-package fallback inside kmail()
    var url = "town_sendgift.php?pwd=&towho=" + to + "&note=" + note + "&insidenote=" + '"ggames is the best"' + "&whichpackage=1&fromwhere=0&howmany1=1&whichitem1=" + toInt(item) + "&sendmeat=0&action=Yep."
    return visitUrl(url)
}
function startNWIPickPhase(g) {
    g.phase = "pick"
    g.phaseAt = Date.now()
    saveGlobal()
    var shelfText = g.shelf.join(", ")
    for (var pi = 0; pi < g.players.length; pi++) {
        chatPrivate(g.players[pi], "picking time!! the shelf: " + shelfText + ". pm me 'pick [item name]' in the next 2 minutes.. if ur the only one who picked it, its urs!!")
    }
    gameAnnounce(g, "nwi: the players r locked in (" + g.players.join(", ") + "), picking has started..")
}
function resolveNWI(g) {
    if (g.phase === "settling") return
    g.phase = "settling"
    saveGlobal()
    for (var si = 0; si < g.shelf.length; si++) {
        takeShop(Item.get(g.shelf[si]))
    }
    var tally = {}
    for (var pk in g.picks) {
        if (!tally[g.picks[pk]]) tally[g.picks[pk]] = []
        tally[g.picks[pk]].push(pk)
    }
    var results = []
    for (var wi = 0; wi < g.shelf.length; wi++) {
        var itemName = g.shelf[wi]
        var pickers = tally[itemName] || []
        if (pickers.length === 1) {
            print(sendItemGift(pickers[0], Item.get(itemName), "u won this in nobody wants it!!"))
            results.push(itemName + ": won by " + pickers[0] + "!!")
        } else if (pickers.length === 0) {
            results.push(itemName + ": nobody picked it")
        } else {
            results.push(itemName + ": " + pickers.join(", ") + " wanted it so it stays with me")
        }
    }
    gameAnnounce(g, "nwi results!! " + results.join(" .. "))
    if (!g.testMode) { globalObj.lastGameEndAt = Date.now() }
    globalObj.activeGame = null
    saveGlobal()
}
function tickNWI(g) {
    var elapsed = (Date.now() - g.phaseAt) / 1000
    if (g.phase === "join") {
        if (elapsed >= 180) {
            if (g.players.length >= 3) {
                startNWIPickPhase(g)
            } else {
                for (var si = 0; si < g.shelf.length; si++) {
                    takeShop(Item.get(g.shelf[si]))
                }
                gameAnnounce(g, "nwi cancelled.. not enough players joined")
                if (!g.testMode) { globalObj.lastGameEndAt = Date.now() }
                globalObj.activeGame = null
                saveGlobal()
            }
        }
    } else if (g.phase === "pick") {
        if (elapsed >= 120) {
            resolveNWI(g)
        }
    }
}

function chatGames(msg) {
    //visitUrl("submitnewchat.php?playerid=" + myId() + "&pwd=" + myHash() + "&graf=/games " + msg + "&j=1", false);
    //chatPrivate("ggar", msg)
    chatMacro("/games " + msg)
}
function putShopConfirm(price, limit, qty, item) {
    print(toInt(item))
    return visitUrl("managestore.php?item1=" + toInt(item) + "&price1=" + price + "&qty1=" + qty + "&limit1=" + limit + "&pwd=" + myHash() + "&neveragain=0&priceok=0&action=additem&ajax=1&_=" + Date.now());
}
function getPlayerRonin(name) {
    var profile = visitUrl("showplayer.php?who=" + getPlayerId(name));
    if (profile && profile.includes("<b>(In Ronin)</b>") || profile.includes("<b>(Hardcore)</b>")) {
        return true;
    }
    return false;
}
function kmail(to, message, meat, insidenote) {
    if (meat > myMeat()) {
        return false;
    }
    var reqUrl = "sendmessage.php?pwd=&action=send&towho=" + to + "&message=" + message + "&savecopy=on&sendmeat=" + meat
    print(reqUrl)
    var res = visitUrl(reqUrl);
    if (res.includes("That player cannot receive Meat or items")) {
        print("player cannot receive meat or items. sending gift")
        return visitUrl("town_sendgift.php?pwd=&towho=" + to + "&note=" + message + "&insidenote=" + insidenote + "&whichpackage=1&fromwhere=0&howmany1=1&whichitem1=0&sendmeat=" + meat + "&action=Yep.");
    } else {
        return res
    }
}
module.exports = { main }
