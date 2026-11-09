Object.assign(globalThis, require("kolmafia"));
const GAME_TIME = 5; //minutes
var ticketList = ["red drunki-bear", "yellow drunki-bear", "green drunki-bear", "gnocchetti di Nietzsche", "glistening fish meat", "gingerbread nylons", "ghostly ectoplasm", "frozen danish", "frat brats", "expired MRE", "enticing mayolus", "eagle's milk", "crudles", "cream of pointy mushroom soup", "chaos popcorn", "candy carrot", "bowl of prescription candy", "bowl of maggots", "badass pie", "alien sandwich", "small box", "large box", "jumping horseradish", "perfect cosmopolitan", "perfect dark and stormy", "perfect mimosa", "perfect negroni", "perfect old-fashioned", "perfect paloma", "Sacramento wine", "hacked gibson", "red pixel potion", "octolus oculus", "spooky hi mein", "stinky hi mein", "hot hi mein", "cold hi mein", "sleazy hi mein", "zombie", "elemental caipiroska", "perfect ice cube", "golden gum", "snow berries", "Game Grid ticket", "scrumptious reagent", "milk of magnesium", "tiny bottle of absinthe", "Bloody Nora", "llama lama gong", "van key", "tattered scrap of paper", "ice harvest"]

// Help text constants
var helpTexts = {
    help: "available commands: help, host, roll, howmuchmeat, ticketlist, hostlimit, howmanygames, jackpot, makepublic, stats, leaderboard. use 'command help' for specific help. admin commands: allocreport.",
    host: "host [amount] - host a ggame with specified meat prize (e.g. host 100k). minimum 50k required. you can use daily free hosting (700k/day) or your personal allocation from donations.",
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
var runningGame = false
var oldData = fileToBuffer("./ggamesGlobalObj.json")
var globalObj = oldData ? JSON.parse(oldData) : {}
globalObj.gamesCount = globalObj.gamesCount ? globalObj.gamesCount : 0
globalObj.donorTable = globalObj.donorTable ? globalObj.donorTable : {}
globalObj.publicPool = globalObj.publicPool ? globalObj.publicPool : 0
globalObj.publicPoolUsage = globalObj.publicPoolUsage ? globalObj.publicPoolUsage : {}
globalObj.jackpotStreak = globalObj.jackpotStreak ? globalObj.jackpotStreak : 0
globalObj.jackpot = globalObj.jackpot ? globalObj.jackpot : 0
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
        grandTotal: totalUserAllocations + (globalObj.publicPool || 0)
    };
}

// Return a whole reserved prize to the host's limit. Used when a game is voided
// or cannot be listed: the host pays nothing. The unspent remainder goes back
// to the funding balance the host drew on (public pool / personal allocation) —
// never to a player as meat. The daily public allowance is refunded here too
// (no game happened), unlike the normal settlement, where the allowance keeps
// the full prize so the 700k/day cap binds prizes, not rolls.
function refundReservation(sender, prize, funding) {
    if (funding === "public") {
        globalObj.publicPool = (globalObj.publicPool || 0) + prize;
        var usage = globalObj.publicPoolUsage && globalObj.publicPoolUsage[sender.toLowerCase()];
        if (usage) usage.used = Math.max(0, (usage.used || 0) - prize);
    } else if (funding === "ggar") {
        if (globalObj.donorTable["ggar"]) globalObj.donorTable["ggar"].allocated += prize;
    } else if (funding === "personal") {
        var donor = globalObj.donorTable[sender.toLowerCase()];
        if (donor) donor.allocated += prize;
    }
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
        

        if (author !== "Peace and Love") {
            var msg = visitUrl("messages.php")
            var rgx = /<b>From<\/b>.*?!--([^<]*)--><br><blockquote>(.*?)<\/blockquote>/
            var match = msg.match(rgx)
            print("sending message to ggar")
            if (match) {
                var date = match[1]
                var contents = match[2]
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
            
            var prize = parseInt(args[0].slice(0, args[0].length - 1) + args[0].charAt(args[0].length - 1).replace("k", "000").replace("m", "000000"))
            print(myMeat())
            
            // Check if bot has enough total meat (jackpot + prize + buffer)
            var totals = calculateTotalAllocations();
            var botHasEnoughMeat = (myMeat() - globalObj.jackpot) + 50 >= prize;
            if (!botHasEnoughMeat) {
               chatPrivate(sender, "i dont have enough meat or the prize amount is invalid. (i have " + numberWithCommas(myMeat()) + " meat)");
               break;
            }

            var validPrice = false; // Start with false
            
            // Basic prize validation
            if (!prize || prize < 50000) {
               chatPrivate(sender, "invalid prize amount (must be > 50,000)");
               break;
            }

            // Funding source for this game, set when the prize is reserved.
            var funding = null; // "public" | "personal" | "ggar"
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
               // Reserve the full prize from ggar's allocation now; the unspent
               // remainder goes back to the allocation at game end.
               if (sender === "ggar") {
                  globalObj.donorTable["ggar"].allocated -= prize;
                  funding = "ggar";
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
                  // Reserve the full prize now: the daily allowance is charged
                  // the prize (so the 700k/day cap binds prizes, not rolls)
                  // and the pool is charged the prize too; the unspent
                  // remainder goes back to the pool at game end.
                  isPublic = true
                  funding = "public";
                  globalObj.publicPool -= prize;
                  globalObj.publicPoolUsage[sender.toLowerCase()].used += prize;
               } else {
                  // Fallback to personal allocation
                  var donor = globalObj.donorTable[sender.toLowerCase()];
                  if (donor && donor.allocated >= prize) {
                     validPrice = true;
                     // Reserve the full prize from the allocation now; the
                     // unspent remainder goes back to it at game end.
                     funding = "personal";
                     donor.allocated -= prize;
                  }
               }

               if (!validPrice) {
                  chatPrivate(sender, "...not have enough hosting funds. u may host up to 700k per day from public pool or use ur allocated funds from donations..");
               }
            }
            if (validPrice) { //50 meat for package, if winner in ronin
                // Pick a ticket item with 10+ in stock. Shuffled scan, not a
                // random-pick loop: the old loop spun forever when no ticket
                // item had 10+ in stock (one cause of the Oct 18 freeze).
                var shuffledTickets = ticketList.slice();
                for (var si = shuffledTickets.length - 1; si > 0; si--) {
                    var sj = Math.floor(Math.random() * (si + 1));
                    var tmp = shuffledTickets[si]; shuffledTickets[si] = shuffledTickets[sj]; shuffledTickets[sj] = tmp;
                }
                var foundItem = false;
                var item;
                for (var ti = 0; ti < shuffledTickets.length; ti++) {
                    var candidate = Item.get(shuffledTickets[ti]);
                    if (itemAmount(candidate) >= 10) {
                        item = candidate;
                        foundItem = true;
                        break;
                    }
                }
                if (!foundItem) {
                    // No tickets in stock: refund the full reservation to the
                    // host limit and do not start a game.
                    refundReservation(sender, prize, funding);
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                    chatPrivate(sender, "out of tickets right now, please tell ggar to restock. your hosting funds were not used.");
                    break;
                }
                refreshShop();
                if (!runningGame && Object.keys(getShop()).length === 0) {
                    print(putShopConfirm(100, 1, 10, item));
                    // Verify the listing actually landed. A failed listing used
                    // to leave runningGame=true with an empty shop, so the game
                    // ended at once and paid the previous game's winner from
                    // the stale shop log.
                    refreshShop();
                    if (shopAmount(item) < 10) {
                        refundReservation(sender, prize, funding);
                        bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                        chatPrivate(sender, "couldn't list the tickets, game cancelled. your hosting funds were not used.");
                        break;
                    }
                    runningGame = true;
                    chatGames("AR requested by " + sender + " with prize 1d" + numberWithCommas(prize) + " meat !!")
                    var cycles = 0;
                    var gameSize = 10;
                    while (runningGame) {
                        refreshShop();
                        if (Object.keys(getShop()).length === 0) {
                            runningGame = false;
                            //post game handle
                            if (gameSize <= 0) {
                                // Nobody bought a ticket: void the game. No
                                // winner, no payout, no jackpot roll, no game
                                // counted — and the host's full prize goes
                                // back to their host limit.
                                refundReservation(sender, prize, funding);
                                bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                                chatGames("no tickets sold, game cancelled. no winner, no payout.");
                                break;
                            }
                            var shopLog = getShopLog()
                            //print(shopInv)
                            var winnerIndex = Math.floor(Math.random() * gameSize) + 1
                            var match = (shopLog[winnerIndex - 1] || "").match(/ (\d\d:\d\d:\d\d) (.*) bought (\d*) \((.*)\)/)
                            if (!match) {
                                // Shop log entry missing or unparsable: void
                                // instead of paying a stale winner.
                                refundReservation(sender, prize, funding);
                                bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                                chatGames("couldn't read the ticket sales, game cancelled. no winner, no payout.");
                                break;
                            }
                            var winner = match[2]
                            var boughtTime = match[1]
                            var ticketName = match[4]
                            var amount = Math.floor(Math.random() * prize) + 1
                            var playerAmount = Math.floor(amount * 0.9)
                            var jackpotAmount = amount - playerAmount
                            var msg = "game ended !! rolling 1d" + gameSize + " gives " +  ((gameSize + 1) - winnerIndex) + "..."
                            chatGames(msg)
                            wait(5)
                            globalObj.gamesCount++
                            msg = winner + " bought " + match[3] + " " + ticketName + " at " + boughtTime + " and won " + numberWithCommas(playerAmount) + " meat. "
                            msg += numberWithCommas(jackpotAmount) + " meat has been added to the jackpot, "
                            msg += "rolling 1d" + numberWithCommas(50 - (globalObj.jackpotStreak > 45 ? 45 : globalObj.jackpotStreak)) + " for the jackpot..."
                            globalObj.jackpot += jackpotAmount
                            chatGames(msg)
                            wait(5)
                            var jackpotRoll = Math.floor(Math.random() * (50 - (globalObj.jackpotStreak > 45 ? 45 : globalObj.jackpotStreak))) + 1
                            var jackpotmsg = ""
                            if (jackpotRoll === 1) {
                                globalObj.jackpotStreak = 0
                                jackpotmsg += "rolled a 1!! JACKPOT!! " + numberWithCommas(globalObj.jackpot) + " meat has been won by " + winner + "!!"
                                print(kmail(winner, "you won the jackpot of " + numberWithCommas(globalObj.jackpot) + " meat!!", globalObj.jackpot, '"ggames is the best"'))
                                globalObj.jackpot = 0
                            } else {
                                
                                jackpotmsg += "rolled a " + jackpotRoll + " on a 1d" + numberWithCommas(50 - (globalObj.jackpotStreak > 45 ? 45 : globalObj.jackpotStreak)) + " (payout on 1). pot is now at " + numberWithCommas(globalObj.jackpot) + " meat. the last win was " + numberWithCommas(globalObj.jackpotStreak) + " ggames ago. better luck next time..."
                                globalObj.jackpotStreak++
                            }
                            jackpotmsg += "congrats on ggame #" + numberWithCommas(globalObj.gamesCount) + "!!"
                            chatGames(jackpotmsg)

                            // Settlement: only the rolled amount leaves the host's
                            // funds. The rest of the reserved prize goes back to
                            // the host's limit (public pool / personal allocation)
                            // — never to a player as meat. The daily public
                            // allowance was already charged the full prize at
                            // acceptance and is not refunded, so the 700k/day cap
                            // binds prizes, not rolls.
                            var remainder = prize - amount;
                            if (funding === "public") {
                                globalObj.publicPool += remainder;
                            } else if (funding === "ggar") {
                                if (globalObj.donorTable["ggar"]) globalObj.donorTable["ggar"].allocated += remainder;
                            } else if (globalObj.donorTable[sender.toLowerCase()]) {
                                globalObj.donorTable[sender.toLowerCase()].allocated += remainder;
                            }
                            
                            bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json")
                            //kmail

                            /*if (getPlayerRonin(winner)) {
                                print("Winner in Ronin")
                                
                                sendKmail(winner, "You won the AR hosted by " + sender + " with prize 1d" + prize + " meat !!")
                            } else {
                                cliExecute("csend " + amount + " meat to " + winner + "|you won!!!")
                            }*/
                            
                            print(kmail(winner, "you won ggame #" + numberWithCommas(globalObj.gamesCount) + "!!", playerAmount, '"ggames is the best"'))
                            break
                        }
                        cycles++;
                        wait(5)
                        if (cycles === 12 * GAME_TIME + 1) {
                            chatGames("pulling in 1 minute.")
                        } else if (cycles === 12 * GAME_TIME + 18 + 1) {
                            chatGames("pulling in 30 seconds.")
                        } else if (cycles > 12 * GAME_TIME + 24) {
                            chatGames("pulling tickets.")
                            gameSize = 10 - shopAmount(item)
                            takeShop(item)
                        }
                        if (cycles > 12 * GAME_TIME + 60) {
                            // Safety valve: never spin forever. Pull whatever is
                            // left, refund the host in full, and stop.
                            takeShop(item)
                            runningGame = false;
                            refundReservation(sender, prize, funding);
                            bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                            chatGames("game timed out, cancelled. hosting funds were not used.");
                            break;
                        }
                        
                    }
                } else {
                    // A game is already running, or a stale listing is wedging
                    // the shop. Either way the host pays nothing: the prize was
                    // reserved before this check, so refund it in full.
                    refundReservation(sender, prize, funding);
                    bufferToFile(JSON.stringify(globalObj), "./ggamesGlobalObj.json");
                    if (!runningGame) {
                        // No game is running but the shop is not empty: a previous
                        // game crashed or timed out leaving tickets listed. Clear
                        // them so the next host can play instead of hitting this
                        // branch (and leaking a reservation) forever.
                        var stale = getShop();
                        for (var staleItem in stale) takeShop(Item.get(staleItem));
                        chatPrivate(sender, "the shop had a stale listing from a crashed game, i cleared it. your hosting funds were not used — please host again.");
                    } else {
                        chatPrivate(sender, "game already running");
                    }
                }
            }
            break;
        case "roll":
            if (shouldShowHelp(args, "roll")) {
                chatPrivate(sender, helpTexts.roll);
                break;
            }
            
            if (args && args.length > 0 && args[0].startsWith("1d") && parseInt(args[0].split("d")[1]) && !args[0].includes(" ")) {
                var r = args[0].split("d")[1]
                var roll = parseInt(r.slice(0, r.length - 1) + r.charAt(r.length - 1).replace("k", "000").replace("m", "000000"))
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
                        if (itemAmount(Item.get(ticketList[i])) < 50) {
                            buy(args.length > 0 ? parseInt(args[0]) : 100, Item.get(ticketList[i]), 10000)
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
            chatPrivate(sender, "my ticket list: https://pastebin.com/rkMzXye9")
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
                var amt = args[0].replace("k", "000").replace("m", "000000");
                if (parseInt(amt) && parseInt(amt) > 0) {
                    if (!globalObj.donorTable[sender.toLowerCase()] || globalObj.donorTable[sender.toLowerCase()].allocated < parseInt(amt)) {
                        chatPrivate(sender, "you dont have enough personal allocation for that amount. use 'hostlimit' to check your available allocation.");
                        break;
                    }
                    var alloc = Math.min(parseInt(amt), globalObj.donorTable[sender.toLowerCase()].allocated);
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
            // Calculate total given away: donations - current meat
            var totalGivenAway = totalDonations - myMeat();
            chatPrivate(sender, "total meat given away through ggames: " + numberWithCommas(totalGivenAway) + " meat (from " + numberWithCommas(totalDonations) + " meat donated)");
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
        default:
            chatPrivate(sender, "??? i dont know that command")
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
