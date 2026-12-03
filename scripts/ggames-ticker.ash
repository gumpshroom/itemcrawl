// ggames-ticker.ash — the game clock (2026-12-03).
//
// KoLmafia's JavaScript sandbox exposes no Java access at all (neither a
// `java` global nor `Packages` — verified live and on a stock build), so
// the chatbot script cannot run a timer. What it CAN do is react to
// events, and this script manufactures one: a self-PM every 30 seconds.
// chatbot.js treats that PM as a clock tick and advances any live game's
// state machine. Same loop skeleton as heartbeat.ash (which this
// replaces — it was never wired into this installation's startup, and
// its 10-minute cadence was too slow to run games on anyway).
//
// Started from login.txt, right after `chat`. The counter makes every
// PM unique — the chat server silently drops identical repeats, which
// is why heartbeat.ash's PMs carried an incrementing number too.
void main()
{
	print("ggames ticker started");
	int tick = 0;
	int rollover = 1400 - gametime_to_int() / 60 / 1000;
	while (rollover > 10)
	{
		Waitq(30);
		tick += 1;
		chat_private("ggames", "ggames-tick " + tick);
		rollover = 1400 - gametime_to_int() / 60 / 1000;
	}
}
