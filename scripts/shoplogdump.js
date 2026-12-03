// diagnostic (2026-12-03): dump the real shop log shape to the console
const { getShopLog, print } = require("kolmafia");
const log = getShopLog();
print("SHOPLOG length=" + log.length);
if (log.length > 0) {
    print("SHOPLOG first: " + log[0]);
    print("SHOPLOG last: " + log[log.length - 1]);
    for (let i = 0; i < log.length; i++) {
        if (log[i].includes("golden gum")) print("SHOPLOG gum[" + i + "]: " + log[i]);
    }
}
print("SHOPLOG-DUMP-DONE");
