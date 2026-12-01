import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const { chromium } = await import(process.env.MARKET_PLAYWRIGHT_PATH ? pathToFileURL(process.env.MARKET_PLAYWRIGHT_PATH).href : "playwright-core");
const sha = data => createHash("sha256").update(data).digest("hex");
const browser = await chromium.launch({executablePath:process.env.MARKET_CHROME || undefined, args:process.env.MARKET_HTTP1 ? ["--disable-http2","--disable-quic"] : []});
try {
  for (const width of Array(6).fill(390)) {
    const page = await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:"block",locale:"fa-IR"});
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    let start, documentId;
    const chunks = [];
    const critical = new Map();
    const resHashes = new Map();
    page.on("response", r => {
      const p=new URL(r.url()).pathname;
      if (p.endsWith(".css") || r.request().isNavigationRequest()) resHashes.set(p, r.body().then(body=>({sha256:sha(body),bytes:body.length,shellSha256:p==="/market" ? sha(body.subarray(0, 10000)) : undefined})).catch(()=>null));
    });
    const relative = t=>Math.round((t-start)*1000);
    cdp.on("Network.requestWillBeSent", e=>{
      if (e.type==="Document" && !start) {documentId=e.requestId;start=e.timestamp;}
      const url = new URL(e.request.url);
      if (url.pathname.endsWith(".css") || url.pathname.endsWith(".woff2") || url.pathname === "/api/market/headline" || url.pathname === "/market") {
        critical.set(e.requestId,{type:e.type,path:url.pathname, start:relative(e.timestamp)});
      }
    });
    cdp.on("Network.responseReceived", e=> {const r=critical.get(e.requestId); if (r) Object.assign(r,{headers:relative(e.timestamp),status:e.response.status,protocol:e.response.protocol,edge:e.response.headers["x-vercel-id"]});});
    cdp.on("Network.dataReceived", e=>{if(e.requestId===documentId) chunks.push([relative(e.timestamp),e.dataLength,e.encodedDataLength]);});
    cdp.on("Network.loadingFinished", e=>{const r=critical.get(e.requestId);if(r)r.end=relative(e.timestamp);});
    await page.addInitScript(() => {
      function observe() {
        const card = document.querySelector("[data-headline-key] [data-value]");
        if (card && !window.marketInsertedMs) window.marketInsertedMs = Math.round(performance.now());
      }
      new MutationObserver(observe).observe(document,{subtree:true,childList:true});
      function frame() {
        const card = document.querySelector("[data-headline-key] [data-value]");
        if (card?.getClientRects().length && getComputedStyle(card).visibility === "visible" && card.getBoundingClientRect().top < innerHeight) {
          window.marketVisibleMs = Math.round(performance.now());
        }
        if (!window.marketVisibleMs) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    const url = new URL("/market",process.argv[2] || "https://arashsafari.org");
    const startWall = Date.now();
    const response = await page.goto(url.href, {waitUntil:"commit",timeout:35000});
    await page.waitForFunction(()=>window.marketVisibleMs,null,{timeout:35000}).catch(()=>{});
    await page.waitForLoadState("load",{timeout:5000}).catch(()=>{});
    const result = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0];
      return {firstCardInsertedMs:window.marketInsertedMs??null,firstCardVisibleMs:window.marketVisibleMs??null,ttfbMs:Math.round(n.responseStart),responseEndMs:Math.round(n.responseEnd)||null,loadMs:Math.round(n.loadEventEnd)||null,paint:performance.getEntriesByType("paint").map(e=>[e.name,Math.round(e.startTime)])};
    });
    const readyHashes = await Promise.all([...resHashes].map(async ([path, hash])=>[path, await Promise.race([hash,new Promise(resolve=>setTimeout(()=>resolve(null),300))])]));
    console.log(JSON.stringify({version:process.env.MARKET_EXPECTED_SHA ?? null, hashes:Object.fromEntries(readyHashes),checkedAt:new Date().toISOString(),width,elapsedMs:Date.now()-startWall,status:response.status(),...result,critical:[...critical.values()],documentChunks:chunks}));
    await page.close();
  }
} finally { await browser.close(); }

